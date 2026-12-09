import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { ArrowUpRight, BarChart3 } from 'lucide-react';
import { Card, CardHeader, CardContent, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useRemote, ErrorNotice, EmptyState } from '@/app/shared';
import { PageHeader, PermissionRecoveryNotice, StatusChip } from '@/design-system/components';
import { stripInlineUuid, type SemanticTone } from '@/design-system/terminology';
import { northStart, useSession, NorthStartPermissionProvider, workspaceClassification } from '@/providers/north-start';
import { CommercialFunnelReportsPanel } from './CommercialFunnelReportsPanel';
import { resolveAssigneeDisplayName } from '@/modules/crm/assignee-display';
import { useAssigneeDirectory } from '@/modules/crm/use-assignee-directory';

interface ManagerException {
  leadId: string;
  displayName: string;
  observations: readonly string[];
  awaitingSince?: string;
}

type Classification = 'real' | 'synthetic' | 'unknown' | 'all';
type ExceptionCategory = 'all' | 'responsibility' | 'work' | 'attention' | 'evidence' | 'unknown';

const exceptionCategories: Readonly<Record<ExceptionCategory, readonly string[] | null>> = {
  all: null,
  responsibility: ['owner_unassigned', 'awaiting_acceptance', 'recipient_inactive', 'recipient_unknown'],
  work: ['overdue_open_work', 'claimed_outcome_with_open_work'],
  attention: ['attention_breaching', 'attention_reconciliation_required'],
  evidence: ['source_evidence_missing', 'context_unknown', 'source_unknown'],
  unknown: ['unknown'],
};

interface ManagerExceptionPage {
  items: readonly ManagerException[];
  scannedLeads: number;
  asOf: string;
  hasMore: boolean;
  nextAfter?: string;
}

interface DistributionProposalResult {
  kind: 'proposed' | 'replayed_inactive' | 'refused';
  proposal?: { proposalId: string; proposedRecipientUserId: string; fairnessDisclosure?: { strategy: string; selectedUserId: string } };
  code?: string;
  message?: string;
}

// Governance boundary: Attention obligations remain read-only projections and never mutate CE-1 canonical Lead state.
// UNKNOWN exception observations are surfaced explicitly without fabricating inferred records.
const observations: Readonly<Record<string, readonly [string, string, SemanticTone]>> = {
  owner_unassigned: ['Chưa có người phụ trách', 'Mở hồ sơ để kiểm tra trách nhiệm hiện tại.', 'warning'],
  awaiting_acceptance: ['Đang chờ nhận bàn giao', 'Kiểm tra người nhận và thời điểm bàn giao trong hồ sơ.', 'warning'],
  recipient_inactive: ['Người nhận không còn đủ điều kiện', 'Kiểm tra người nhận hiện tại trước khi xử lý bàn giao.', 'danger'],
  recipient_unknown: ['Chưa xác minh được người nhận', 'Kiểm tra hồ sơ và quyền của người nhận.', 'warning'],
  overdue_open_work: ['Công việc đang mở đã quá hạn', 'Kiểm tra thời hạn và bước theo dõi trong hồ sơ.', 'danger'],
  claimed_outcome_with_open_work: ['Đã ghi nhận kết quả, còn công việc mở', 'Đối chiếu kết quả đã ghi nhận với các việc chưa hoàn thành.', 'info'],
  attention_breaching: ['Nghĩa vụ phản hồi đã quá hạn cấu hình', 'Mở hồ sơ để kiểm tra nghĩa vụ phản hồi đang mở. Thao tác này không tự thay đổi trạng thái Lead.', 'danger'],
  attention_reconciliation_required: ['Nghĩa vụ phản hồi cần đối chiếu phạm vi', 'Liên kết nguồn đã thay đổi; mở hồ sơ để kiểm tra bằng chứng và xử lý đối chiếu thủ công.', 'warning'],
  source_evidence_missing: ['Thiếu bằng chứng nguồn', 'Kiểm tra bằng chứng và liên kết nguồn trong hồ sơ.', 'info'],
  context_unknown: ['Chưa rõ ngữ cảnh', 'Kiểm tra thông tin đã ghi nhận trong hồ sơ.', 'neutral'],
  source_unknown: ['Chưa rõ nguồn hội thoại', 'Kiểm tra liên kết nguồn trong hồ sơ.', 'neutral'],
};

const CLASSIFICATION_LABELS: Readonly<Record<Classification, string>> = {
  real: 'Dữ liệu vận hành',
  synthetic: 'Dữ liệu giả lập',
  unknown: 'Chưa xác định',
  all: 'Tất cả phân loại',
};

function displayObservation(code: string): readonly [string, string, SemanticTone] {
  return Object.hasOwn(observations, code)
    ? observations[code]
    : ['Chưa xác định loại ngoại lệ', 'Mở hồ sơ để xem thông tin hiện có.', 'neutral'];
}

function observationTime(timestamp: string) {
  const date = new Date(timestamp);
  return Number.isFinite(date.getTime())
    ? <time dateTime={timestamp}>{date.toLocaleString('vi-VN')}</time>
    : 'Chưa rõ thời điểm';
}

export function ReportsPage({ intelligence = false }: { intelligence?: boolean }) {
  const { session } = useSession();
  const allowed = NorthStartPermissionProvider.canManage(session);
  const initialClassification = workspaceClassification(session);
  const [selectedClassification, setClassification] = useState<Classification>(initialClassification);
  const isolated = initialClassification === 'synthetic';
  const classification = isolated ? selectedClassification : initialClassification;
  const [category, setCategory] = useState<ExceptionCategory>('all');
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const [activeTab, setActiveTab] = useState<'funnel' | 'exceptions'>('funnel');
  const pageNumber = cursors.length;
  const cursor = cursors.at(-1);
  const sessionKey = [session.context?.workspaceId, session.context?.userId, session.context?.role].join(':');

  useEffect(() => {
    setCursors([undefined]);
  }, [classification, category, sessionKey]);

  const title = intelligence ? 'Thông tin thương mại' : 'Báo cáo thương mại';
  const description = intelligence
    ? 'Theo dõi bằng chứng thương mại và ngữ cảnh cần đối chiếu trong hồ sơ.'
    : 'Theo dõi tỷ lệ chuyển đổi phễu, cơ hội còn mở và danh sách ngoại lệ vận hành cần xử lý.';

  return (
    <div className="space-y-5">
      <PageHeader eyebrow="Báo cáo & Điều hành" title={title} description={description} />
      {!allowed ? (
        <PermissionRecoveryNotice
          title="Cần quyền Manager hoặc Admin"
          description="Báo cáo phễu thương mại và danh sách ngoại lệ vận hành chỉ dành cho Quản lý hoặc Quản trị viên. Bạn có thể quay về Tổng quan để tiếp tục công việc trong phạm vi quyền của mình."
          recoveryTo="/"
          recoveryLabel="Quay về Tổng quan"
        />
      ) : (
        <Tabs value={activeTab} onValueChange={(v) => setActiveTab(String(v) as 'funnel' | 'exceptions')} className="space-y-4">
          <TabsList>
            <TabsTrigger value="funnel" data-testid="reports-tab-funnel">Báo cáo phễu thương mại</TabsTrigger>
            <TabsTrigger value="exceptions" data-testid="reports-tab-exceptions">Ngoại lệ cần xử lý</TabsTrigger>
          </TabsList>
          <TabsContent value="funnel">
            <CommercialFunnelReportsPanel />
          </TabsContent>
          <TabsContent value="exceptions">
            <ExceptionPage
              key={classification + ':' + (cursor ?? 'first')}
              cursor={cursor}
              pageNumber={pageNumber}
              classification={classification}
              showClassification={isolated}
              category={category}
              onClassificationChange={(value) => {
                setCursors([undefined]);
                setClassification(value);
              }}
              onCategoryChange={(value) => {
                setCursors([undefined]);
                setCategory(value);
              }}
              onPrevious={() => setCursors((previous) => (previous.length > 1 ? previous.slice(0, -1) : previous))}
              onNext={(next) => setCursors((previous) => (previous.includes(next) ? previous : [...previous, next]))}
            />
          </TabsContent>
        </Tabs>
      )}
    </div>
  );
}

function ExceptionPage({
  cursor,
  pageNumber,
  classification,
  showClassification,
  category,
  onClassificationChange,
  onCategoryChange,
  onPrevious,
  onNext,
}: {
  cursor?: string;
  pageNumber: number;
  classification: Classification;
  showClassification: boolean;
  category: ExceptionCategory;
  onClassificationChange: (value: Classification) => void;
  onCategoryChange: (value: ExceptionCategory) => void;
  onPrevious: () => void;
  onNext: (cursor: string) => void;
}) {
  const assigneeDirectory = useAssigneeDirectory();
  const [revision, setRevision] = useState(0);
  const proposalIntents = useRef(new Map<string, string>());
  const [proposalState, setProposalState] = useState<Record<string, { busy: boolean; message: string }>>({});

  const requestProposal = async (leadId: string) => {
    const intentKey = proposalIntents.current.get(leadId) ?? `manager-proposal-${leadId}-${crypto.randomUUID()}`;
    proposalIntents.current.set(leadId, intentKey);
    setProposalState((previous) => ({ ...previous, [leadId]: { busy: true, message: '' } }));
    try {
      const result = await northStart.request<DistributionProposalResult>('/v1/distribution/proposals', {
        method: 'POST',
        body: JSON.stringify({ leadId, idempotencyKey: intentKey }),
      });
      const recipientLabel = result.proposal?.proposedRecipientUserId
        ? resolveAssigneeDisplayName(result.proposal.proposedRecipientUserId, assigneeDirectory)
        : 'người nhận đủ điều kiện';
      setProposalState((previous) => ({
        ...previous,
        [leadId]: {
          busy: false,
          message: result.kind === 'proposed'
            ? `Đề xuất đã tạo cho ${recipientLabel}. Chưa thay đổi trách nhiệm.`
            : `Trạng thái đề xuất: ${result.kind}.`,
        },
      }));
    } catch (error: any) {
      setProposalState((previous) => ({
        ...previous,
        [leadId]: {
          busy: false,
          message: error?.status === 403 ? 'Bạn không có quyền tạo đề xuất.' : 'Không thể tạo đề xuất phân phối.',
        },
      }));
    }
  };

  const params = new URLSearchParams({ classification, limit: '50' });
  if (cursor) params.set('after', cursor);
  const { data, error, loading } = useRemote<ManagerExceptionPage>(
    '/v1/pilot/manager-exceptions?' + params,
    revision,
  );
  const next = data?.hasMore ? data.nextAfter : undefined;

  return (
    <Card className="border-border/80 shadow-panel">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <BarChart3 className="size-4 text-primary" aria-hidden="true" />
          Ngoại lệ cần xem xét
        </CardTitle>
        <div className="mt-2.5 flex flex-wrap gap-3 text-sm">
          {showClassification && (
            <label className="flex items-center gap-2 text-xs">
              <span className="font-medium text-muted-foreground">Phân loại dữ liệu</span>
              <select
                value={classification}
                onChange={(event) => onClassificationChange(event.target.value as Classification)}
                aria-label="Phân loại dữ liệu"
                className="h-8 rounded-md border bg-background px-2 text-xs"
              >
                <option value="real">Dữ liệu vận hành</option>
                <option value="synthetic">Dữ liệu giả lập</option>
                <option value="unknown">Chưa xác định</option>
                <option value="all">Tất cả</option>
              </select>
            </label>
          )}
          <label className="flex items-center gap-2 text-xs">
            <span className="font-medium text-muted-foreground">Nhóm ngoại lệ</span>
            <select
              value={category}
              onChange={(event) => onCategoryChange(event.target.value as ExceptionCategory)}
              aria-label="Nhóm ngoại lệ"
              className="h-8 rounded-md border bg-background px-2 text-xs"
            >
              <option value="all">Tất cả</option>
              <option value="responsibility">Trách nhiệm</option>
              <option value="work">Công việc</option>
              <option value="attention">Nghĩa vụ phản hồi</option>
              <option value="evidence">Bằng chứng</option>
              <option value="unknown">Chưa xác định</option>
            </select>
          </label>
        </div>
        <p className="text-xs text-muted-foreground">
          {classification === 'unknown'
            ? 'Dữ liệu chưa xác minh được hiển thị rõ, không tự suy diễn.'
            : classification === 'all'
              ? 'Hiển thị mọi phân loại; dữ liệu chưa xác minh được giữ nguyên.'
              : `Phạm vi: ${CLASSIFICATION_LABELS[classification]}.`}{' '}
          Mỗi trang chỉ phản ánh các Lead đã quét trong trang đó.
        </p>
      </CardHeader>
      <CardContent>
        <div aria-live="polite" aria-atomic="true">
          {loading && <p className="text-sm text-muted-foreground">Đang tải ngoại lệ…</p>}
        </div>
        {error && (
          <>
            <ErrorNotice message={error} />
            <Button type="button" size="sm" variant="outline" onClick={() => setRevision((value) => value + 1)}>Thử lại</Button>
          </>
        )}
        {data && (
          <>
            <p role="status" className="mb-4 text-xs text-muted-foreground">
              {data.items.length} Lead có ngoại lệ trong tối đa {data.scannedLeads} Lead đã quét
              {' · Cập nhật lúc '}{observationTime(data.asOf)}
            </p>
            {data.items.length
              ? (() => {
                  const filteredItems = data.items.flatMap((row) => {
                    const allowedCodes = exceptionCategories[category];
                    const observationsForCategory = allowedCodes === null
                      ? row.observations
                      : category === 'unknown'
                        ? row.observations.filter((code) => !Object.hasOwn(observations, code))
                        : row.observations.filter((code) => allowedCodes.includes(code));
                    return observationsForCategory.length ? [{ row, observations: observationsForCategory }] : [];
                  });
                  return filteredItems.length
                    ? (
                      <ul className="space-y-3">
                        {filteredItems.map(({ row, observations: rowObservations }) => (
                          <li key={row.leadId} className="flex flex-wrap items-start justify-between gap-4 rounded-lg border border-border/80 p-3.5">
                            <div className="min-w-0 flex-1 space-y-2">
                              <p className="break-words text-sm font-semibold">{stripInlineUuid(row.displayName) || row.displayName}</p>
                              <ul className="space-y-1.5">
                                {rowObservations.map((code) => {
                                  const [label, guidance, tone] = displayObservation(code);
                                  return (
                                    <li key={code} className="space-y-0.5 text-sm">
                                      <StatusChip label={label} tone={tone} />
                                      <p className="text-xs text-muted-foreground">{guidance}</p>
                                    </li>
                                  );
                                })}
                              </ul>
                              {row.awaitingSince && (
                                <p className="text-xs text-muted-foreground">
                                  Chờ từ {observationTime(row.awaitingSince)}
                                </p>
                              )}
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                              <Button size="sm" variant="outline" disabled={proposalState[row.leadId]?.busy} onClick={() => void requestProposal(row.leadId)}>
                                {proposalState[row.leadId]?.busy ? 'Đang tạo…' : 'Đề xuất phân phối'}
                              </Button>
                              <Button size="sm" variant="outline" render={<Link to={'/leads/' + encodeURIComponent(row.leadId) + '/show'} />}>
                                Mở hồ sơ <ArrowUpRight className="ml-1 size-3.5" />
                              </Button>
                              {proposalState[row.leadId]?.message && (
                                <p role="status" className="basis-full text-xs text-muted-foreground">
                                  {proposalState[row.leadId].message}
                                </p>
                              )}
                            </div>
                          </li>
                        ))}
                      </ul>
                    )
                    : (
                      <EmptyState title="Không có ngoại lệ thuộc nhóm đã chọn trong trang hiện tại">
                        {next ? 'Còn trang khác để xem.' : undefined}
                      </EmptyState>
                    );
                })()
              : (
                <EmptyState title="Không có ngoại lệ trong trang hiện tại">
                  {next ? 'Còn trang khác để xem.' : undefined}
                </EmptyState>
              )}
          </>
        )}
        <nav aria-label="Phân trang ngoại lệ" className="mt-5 flex flex-wrap items-center gap-3">
          <Button type="button" size="sm" variant="outline" disabled={loading || pageNumber === 1} onClick={onPrevious}>
            Trang trước
          </Button>
          <span className="text-xs text-muted-foreground">Trang {pageNumber}</span>
          <Button type="button" size="sm" variant="outline" disabled={!next} onClick={() => { if (next) onNext(next); }}>
            Trang sau
          </Button>
        </nav>
      </CardContent>
    </Card>
  );
}
