import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle, Building2, CheckCircle2, History, Layers, Rocket, ShieldCheck, SlidersHorizontal,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ErrorNotice, useRemote } from '@/app/shared';
import { northStart, useSession } from '@/providers/north-start';
import {
  resolveProfileCustomFields, resolveProfilePipelines,
  type CrmBranch, type CrmCockpitLayoutPreset, type CrmConfigImpactPreview, type CrmCustomFieldDefinition,
  type CrmProfileResponse, type CrmStarterKitDefinition, type CrmWorkspaceConfigVersionRecord,
} from '@/api/crm-types';
import { CrmConfigBusinessTier, parseEditableStage, toEditableStages, type EditableStage } from './CrmConfigBusinessTier';

type ConfigTier = 'tier1' | 'tier2' | 'tier3';

export function CrmWorkspaceConfigPanel() {
  const { session, generation } = useSession();
  const role = session.context?.role;
  const isAdmin = role === 'admin';
  const isManager = role === 'manager';

  const [tier, setTier] = useState<ConfigTier>('tier1');
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [selectedKitKey, setSelectedKitKey] = useState('');
  const [branchesEnabled, setBranchesEnabled] = useState(false);
  const [layoutPreset, setLayoutPreset] = useState<CrmCockpitLayoutPreset>('standard_cockpit');
  const [activePipelineId, setActivePipelineId] = useState('');
  const [draftStages, setDraftStages] = useState<EditableStage[]>([]);
  const [draftCustomFields, setDraftCustomFields] = useState<CrmCustomFieldDefinition[]>([]);
  const [changeSummary, setChangeSummary] = useState('');
  const [impactPreview, setImpactPreview] = useState<CrmConfigImpactPreview | null>(null);

  const [branchCode, setBranchCode] = useState('');
  const [branchName, setBranchName] = useState('');
  const [branchTz, setBranchTz] = useState('Asia/Ho_Chi_Minh');

  const canView = role !== 'sales' && (isAdmin || isManager);

  const profile = useRemote<CrmProfileResponse>(canView ? '/v1/crm/profile' : null, revision);
  const starterKits = useRemote<{ items?: CrmStarterKitDefinition[] }>(canView && isAdmin ? '/v1/crm/starter-kits' : null, revision);
  const branches = useRemote<{ items?: CrmBranch[] }>(canView && (branchesEnabled || profile.data?.branchesEnabled) ? '/v1/crm/branches' : null, revision);
  const versions = useRemote<{ items?: CrmWorkspaceConfigVersionRecord[] }>(canView ? '/v1/crm/profile/versions' : null, revision);

  const pipelines = useMemo(() => resolveProfilePipelines(profile.data), [profile.data]);
  const savedCustomFieldKeys = useMemo(() => new Set(resolveProfileCustomFields(profile.data).map(f => f.key)), [profile.data]);
  const kitItems = starterKits.data?.items ?? [];
  const branchItems = branches.data?.items ?? [];
  const versionItems = versions.data?.items ?? [];

  useEffect(() => { setError(''); setNotice(''); setImpactPreview(null); }, [generation]);

  useEffect(() => {
    if (!profile.data) return;
    setBranchesEnabled(Boolean(profile.data.branchesEnabled));
    setLayoutPreset(profile.data.layoutPreset ?? 'standard_cockpit');
    setDraftCustomFields([...resolveProfileCustomFields(profile.data)]);
    const resolved = resolveProfilePipelines(profile.data);
    const chosen = resolved.find(p => p.id === activePipelineId) ?? resolved.find(p => p.isDefault) ?? resolved[0];
    if (chosen) {
      setActivePipelineId(chosen.id);
      setDraftStages(toEditableStages(chosen));
    }
  }, [profile.data]);

  // Progressive Disclosure (§4): Ordinary Sales users NEVER see admin CRM configuration.
  if (!canView) return null;

  function selectPipelineForEdit(id: string) {
    setActivePipelineId(id);
    const chosen = pipelines.find(p => p.id === id);
    if (chosen) setDraftStages(toEditableStages(chosen));
    setImpactPreview(null);
  }

  function updateStageField(idx: number, field: keyof EditableStage, value: string) {
    setDraftStages(prev => prev.map((s, i) => (i === idx ? { ...s, [field]: value } : s)));
    setImpactPreview(null);
  }

  function addStage(stage: EditableStage) {
    setDraftStages(prev => [...prev, { ...stage, order: prev.length + 1 }]);
    setImpactPreview(null);
  }

  function removeStage(idx: number) {
    setDraftStages(prev => (prev.length <= 1 ? prev : prev.filter((_, i) => i !== idx)));
    setImpactPreview(null);
  }

  function moveStage(idx: number, direction: -1 | 1) {
    setDraftStages(prev => {
      const target = idx + direction;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      const [moved] = next.splice(idx, 1);
      next.splice(target, 0, moved);
      return next.map((s, i) => ({ ...s, order: i + 1 }));
    });
    setImpactPreview(null);
  }

  function addCustomField(field: CrmCustomFieldDefinition) {
    setDraftCustomFields(prev => [...prev, field]);
    setImpactPreview(null);
  }

  function updateCustomField(idx: number, patch: Partial<CrmCustomFieldDefinition>) {
    setDraftCustomFields(prev => prev.map((f, i) => (i === idx ? { ...f, ...patch } : f)));
    setImpactPreview(null);
  }

  function removeCustomField(idx: number) {
    setDraftCustomFields(prev => {
      const target = prev[idx];
      if (!target) return prev;
      // §9.1: Never silently destroy a published field; archive (deprecated: true) instead.
      if (savedCustomFieldKeys.has(target.key)) {
        return prev.map((f, i) => (i === idx ? { ...f, deprecated: true } : f));
      }
      return prev.filter((_, i) => i !== idx);
    });
    setImpactPreview(null);
  }

  function buildProfilePayload() {
    const p = profile.data;
    const updatedPipelines = pipelines.map(pipe => ({
      id: pipe.id,
      name: pipe.name,
      stages: (pipe.id === activePipelineId ? draftStages : toEditableStages(pipe)).map(parseEditableStage),
    }));
    const normalizedFields = draftCustomFields.map(f => ({
      key: f.key,
      label: f.label.trim() || f.key,
      type: f.type && ['text', 'select', 'date', 'number', 'boolean'].includes(f.type) ? f.type : 'text',
      required: f.mandatoryContext !== undefined ? f.mandatoryContext === 'intake' : Boolean(f.required),
      ...(f.mandatoryContext ? { mandatoryContext: f.mandatoryContext } : {}),
      ...(f.type === 'select' && f.options?.length ? { options: f.options } : {}),
      ...(f.tier ? { tier: f.tier } : {}),
      ...(f.sensitivity ? { sensitivity: f.sensitivity } : {}),
      ...(f.reportEligible !== undefined ? { reportEligible: f.reportEligible } : {}),
      ...(f.deprecated !== undefined ? { deprecated: f.deprecated } : {}),
      ...(f.defaultVisibleInCockpit !== undefined ? { defaultVisibleInCockpit: f.defaultVisibleInCockpit } : {}),
    }));
    return {
      profileKey: p?.profileKey ?? p?.templateKey ?? p?.starterKitKey ?? 'general_sales_default',
      displayName: p?.displayName ?? p?.templateName ?? 'Cấu hình quy trình bán hàng',
      operatingMode: p?.operatingMode ?? 'native_crm',
      ...(p?.starterKitKey ? { starterKitKey: p.starterKitKey } : {}),
      layoutPreset,
      branchesEnabled,
      customFields: normalizedFields,
      pipelines: updatedPipelines,
      ...(changeSummary.trim() ? { changeSummary: changeSummary.trim() } : {}),
    };
  }

  async function applyStarterKit(kitKey: string) {
    if (!isAdmin || busy || !kitKey) return;
    const ticket = northStart.generation;
    setBusy(true); setError(''); setNotice('');
    try {
      await northStart.request('/v1/crm/starter-kits/apply', {
        method: 'POST',
        body: JSON.stringify({
          starterKitKey: kitKey, seedCatalog: true, seedSmartViews: true,
          changeSummary: `Áp dụng Starter Kit ${kitKey} từ Cài đặt quản trị`,
        }),
        redirectOnForbidden: false,
      });
      if (ticket !== northStart.generation) return;
      setNotice(`Đã áp dụng Starter Kit "${kitKey}" thành phiên bản cấu hình mới (có lưu lịch sử kiểm toán).`);
      setImpactPreview(null); setRevision(v => v + 1);
    } catch (cause: any) {
      if (ticket !== northStart.generation) return;
      if (cause?.status === 409 && cause?.body?.details?.impact) {
        setImpactPreview(cause.body.details.impact as CrmConfigImpactPreview); setTier('tier3');
      }
      setError(cause?.message || 'Không thể áp dụng Starter Kit.');
    } finally { if (ticket === northStart.generation) setBusy(false); }
  }

  async function addBranch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !branchCode.trim() || !branchName.trim()) return;
    const ticket = northStart.generation;
    setBusy(true); setError(''); setNotice('');
    try {
      await northStart.request('/v1/crm/branches', {
        method: 'POST',
        body: JSON.stringify({
          code: branchCode.trim().toUpperCase(), name: branchName.trim(),
          timezone: branchTz.trim() || 'Asia/Ho_Chi_Minh', active: true,
        }),
        redirectOnForbidden: false,
      });
      if (ticket !== northStart.generation) return;
      setBranchCode(''); setBranchName('');
      setNotice('Đã thêm Chi nhánh / Cơ sở mới vào Workspace.'); setRevision(v => v + 1);
    } catch (cause: any) {
      if (ticket !== northStart.generation) return;
      setError(cause?.message || 'Không thể thêm Chi nhánh / Cơ sở.');
    } finally { if (ticket === northStart.generation) setBusy(false); }
  }

  async function runImpactPreview() {
    if (!isAdmin || busy) return;
    const ticket = northStart.generation;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const preview = await northStart.request<CrmConfigImpactPreview>('/v1/crm/profile/preview-impact', {
        method: 'POST',
        body: JSON.stringify(buildProfilePayload()),
        redirectOnForbidden: false,
      });
      if (ticket !== northStart.generation) return;
      setImpactPreview(preview);
      setNotice(preview.safeToPublish
        ? `Kiểm tra tác động hoàn tất: An toàn để phát hành v${preview.nextConfigVersion}.`
        : 'Cảnh báo: Có giai đoạn bị gỡ đang chứa cơ hội mở — không thể phát hành cho tới khi xử lý.');
    } catch (cause: any) {
      if (ticket !== northStart.generation) return;
      setError(cause?.message || 'Không thể chạy kiểm tra tác động cấu hình.');
    } finally {
      if (ticket === northStart.generation) setBusy(false);
    }
  }

  async function publishProfile() {
    if (!isAdmin || busy) return;
    const ticket = northStart.generation;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await northStart.request('/v1/crm/profile', {
        method: 'POST',
        body: JSON.stringify(buildProfilePayload()),
        redirectOnForbidden: false,
      });
      if (ticket !== northStart.generation) return;
      setChangeSummary('');
      setImpactPreview(null);
      setNotice('Đã phát hành phiên bản cấu hình quy trình bán hàng mới (lưu lịch sử không ghi đè).');
      setRevision(v => v + 1);
    } catch (cause: any) {
      if (ticket !== northStart.generation) return;
      if (cause?.status === 409 && cause?.body?.details?.impact) {
        setImpactPreview(cause.body.details.impact as CrmConfigImpactPreview);
      }
      setError(cause?.message || 'Không thể phát hành cấu hình quy trình bán hàng.');
    } finally {
      if (ticket === northStart.generation) setBusy(false);
    }
  }

  return (
    <Card id="crm-workspace-config" className="mt-6 max-w-4xl shadow-panel" data-testid="crm-workspace-config-panel">
      <CardHeader className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <SlidersHorizontal className="size-4 text-primary" />
            Cấu hình quy trình bán hàng &amp; CRM
          </CardTitle>
          <div className="flex flex-wrap gap-1.5">
            <Badge variant="outline">v{profile.data?.configVersion ?? 1}</Badge>
            <Badge variant="secondary">{isAdmin ? 'Admin · Toàn quyền 3 cấp' : 'Manager · Xem tóm tắt & Chi nhánh'}</Badge>
          </div>
        </div>
        <p className="text-xs text-muted-foreground">
          Cấu hình quy trình theo 3 cấp độ tăng dần — ẩn hoàn toàn với tài khoản Sales thông thường để giảm tải nhận thức.
        </p>
      </CardHeader>

      <CardContent className="space-y-4">
        <ErrorNotice message={error || profile.error} />
        {notice && <p role="status" className="rounded-lg border border-teal-200 bg-teal-50 p-3 text-xs text-teal-900">{notice}</p>}
        <div aria-live="polite" aria-atomic="true">
          {profile.loading && <p className="text-xs text-muted-foreground">Đang tải cấu hình quy trình bán hàng…</p>}
        </div>

        <Tabs value={tier} onValueChange={v => setTier(v as ConfigTier)}>
          <TabsList
          aria-label="3 cấp cấu hình quy trình bán hàng"
          className="flex-wrap justify-start gap-1 max-w-full group-data-[orientation=horizontal]/tabs:h-auto min-h-9 [&_[data-slot=tabs-trigger]]:h-auto [&_[data-slot=tabs-trigger]]:min-h-8 [&_[data-slot=tabs-trigger]]:flex-none"
        >
            <TabsTrigger value="tier1" data-testid="crm-config-tier1-tab">
              <Rocket className="mr-1.5 size-3.5" /> Cấp 1 · Thiết lập cơ bản
            </TabsTrigger>
            <TabsTrigger value="tier2" data-testid="crm-config-tier2-tab">
              <Layers className="mr-1.5 size-3.5" /> Cấp 2 · Cấu hình nghiệp vụ
            </TabsTrigger>
            <TabsTrigger value="tier3" data-testid="crm-config-tier3-tab">
              <ShieldCheck className="mr-1.5 size-3.5" /> Cấp 3 · Quản trị nâng cao
            </TabsTrigger>
          </TabsList>

          <TabsContent value="tier1" className="mt-4 space-y-4" data-testid="crm-config-tier1-panel">
            {isAdmin && (
              <div className="space-y-3 rounded-lg border p-4">
                <h3 className="text-sm font-semibold">Bộ khởi tạo theo ngành (Business Starter Kits)</h3>
                {kitItems.length > 0 ? (
                  <div className="grid gap-3 sm:grid-cols-2">
                    {kitItems.map(kit => {
                      const title = kit.displayName ?? kit.name ?? kit.key;
                      const active = (selectedKitKey || profile.data?.starterKitKey) === kit.key;
                      return (
                        <div key={kit.key} className={`rounded-lg border p-3 text-xs ${active ? 'border-primary bg-teal-50/40' : 'bg-background'}`}>
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold">{title}</span>
                            {kit.version && <Badge variant="outline" className="text-[10px]">{kit.version}</Badge>}
                          </div>
                          {kit.description && <p className="mt-1 text-muted-foreground">{kit.description}</p>}
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            <Badge variant="secondary" className="text-[10px]">{kit.pipelines?.length ?? 1} pipeline</Badge>
                            <Badge variant="outline" className="text-[10px]">{kit.customFields?.length ?? 0} trường dữ liệu</Badge>
                          </div>
                          <Button type="button" size="sm" variant={active ? 'default' : 'outline'} className="mt-3 h-7 text-xs" disabled={busy} onClick={() => { setSelectedKitKey(kit.key); void applyStarterKit(kit.key); }} data-testid={`apply-starter-kit-${kit.key}`}>
                            Áp dụng Starter Kit
                          </Button>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground">Chưa có danh sách Starter Kit hoặc đang tải.</p>
                )}
              </div>
            )}

            <div className="space-y-3 rounded-lg border p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="flex items-center gap-1.5 text-sm font-semibold">
                    <Building2 className="size-4 text-primary" /> Chế độ Đa Chi nhánh / Cơ sở (tùy chọn)
                  </h3>
                  <p className="text-xs text-muted-foreground">Chỉ bật khi doanh nghiệp cần lọc Pipeline và Báo cáo theo từng chi nhánh/cơ sở.</p>
                </div>
                <label className="flex items-center gap-2 text-xs font-medium">
                  <input type="checkbox" checked={branchesEnabled} disabled={!isAdmin} onChange={e => { setBranchesEnabled(e.target.checked); setImpactPreview(null); }} data-testid="branches-enabled-toggle" />
                  <span>{branchesEnabled ? 'Đang bật đa chi nhánh' : 'Đang tắt'}</span>
                </label>
              </div>
              {branchesEnabled && (
                <div className="space-y-3 border-t pt-3">
                  <div className="flex flex-wrap gap-1.5">
                    {branchItems.length > 0
                      ? branchItems.map(b => <Badge key={b.id ?? b.branchId ?? b.code} variant="secondary">{b.code ? `[${b.code}] ` : ''}{b.name}</Badge>)
                      : <span className="text-xs text-muted-foreground">Chưa có chi nhánh nào.</span>}
                  </div>
                  <form className="grid gap-2 sm:grid-cols-4" onSubmit={event => void addBranch(event)}>
                    <Input value={branchCode} onChange={e => setBranchCode(e.target.value)} placeholder="Mã (VD: HCM_Q1)" required className="h-8 text-xs" />
                    <Input value={branchName} onChange={e => setBranchName(e.target.value)} placeholder="Tên chi nhánh / cơ sở *" required className="h-8 text-xs sm:col-span-2" />
                    <div className="flex gap-1.5">
                      <Input value={branchTz} onChange={e => setBranchTz(e.target.value)} placeholder="Asia/Ho_Chi_Minh" className="hidden h-8 text-xs" />
                      <Button type="submit" size="sm" className="h-8 w-full text-xs" disabled={busy} data-testid="add-branch-btn">Thêm chi nhánh</Button>
                    </div>
                  </form>
                </div>
              )}
            </div>
          </TabsContent>

          <TabsContent value="tier2" className="mt-4">
            <CrmConfigBusinessTier
              isAdmin={isAdmin}
              layoutPreset={layoutPreset}
              pipelines={pipelines}
              activePipelineId={activePipelineId}
              draftStages={draftStages}
              customFields={draftCustomFields}
              savedCustomFieldKeys={savedCustomFieldKeys}
              onLayoutPresetChange={preset => { setLayoutPreset(preset); setImpactPreview(null); }}
              onPipelineSelect={selectPipelineForEdit}
              onStageFieldChange={updateStageField}
              onAddStage={addStage}
              onRemoveStage={removeStage}
              onMoveStage={moveStage}
              onAddCustomField={addCustomField}
              onUpdateCustomField={updateCustomField}
              onRemoveCustomField={removeCustomField}
            />
          </TabsContent>

          <TabsContent value="tier3" className="mt-4 space-y-4" data-testid="crm-config-tier3-panel">
            {isAdmin && (
              <div className="space-y-3 rounded-lg border p-4">
                <h3 className="text-sm font-semibold">Kiểm tra tác động &amp; Phát hành phiên bản (Non-Destructive Governance)</h3>
                <div className="grid gap-1.5">
                  <Label htmlFor="crm-change-summary">Tóm tắt thay đổi cho nhật ký kiểm toán</Label>
                  <Input id="crm-change-summary" value={changeSummary} onChange={e => setChangeSummary(e.target.value)} placeholder="VD: Bổ sung SLA rotting 5 ngày và điều chỉnh nhãn tầng tư vấn" className="text-xs" />
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void runImpactPreview()} data-testid="preview-config-impact-btn">
                    Kiểm tra tác động (Impact Preview)
                  </Button>
                  <Button type="button" size="sm" disabled={busy || impactPreview?.safeToPublish === false} onClick={() => void publishProfile()} data-testid="publish-config-btn">
                    Phát hành phiên bản cấu hình mới
                  </Button>
                </div>

                {impactPreview && (
                  <div className={`space-y-2 rounded-lg border p-3 text-xs ${impactPreview.safeToPublish ? 'border-teal-200 bg-teal-50/60' : 'border-red-300 bg-red-50/70'}`} data-testid="config-impact-preview-result">
                    <div className="flex items-center gap-1.5 font-semibold">
                      {impactPreview.safeToPublish
                        ? <><CheckCircle2 className="size-4 text-teal-700" /> An toàn để phát hành v{impactPreview.nextConfigVersion}</>
                        : <><AlertTriangle className="size-4 text-red-700" /> Bị chặn phát hành — có cơ hội đang mở ở giai đoạn bị gỡ</>}
                    </div>
                    {impactPreview.removedStagesWithActiveDeals.length > 0 && (
                      <ul className="list-disc pl-5 text-red-900">
                        {impactPreview.removedStagesWithActiveDeals.map(item => (
                          <li key={`${item.pipelineId}-${item.stageKey}`}>
                            Giai đoạn <strong>{item.stageLabel}</strong> ({item.stageKey}) đang có <strong>{item.affectedDealCount}</strong> cơ hội mở.
                          </li>
                        ))}
                      </ul>
                    )}
                    {(impactPreview.deprecatedCustomFieldKeys?.length ?? 0) > 0 && (
                      <p className="text-teal-900">
                        Lưu trữ không phá hủy (deprecated): <strong>{impactPreview.deprecatedCustomFieldKeys!.join(', ')}</strong> (dữ liệu lịch sử &amp; báo cáo giữ nguyên).
                      </p>
                    )}
                    {impactPreview.warnings.length > 0 && (
                      <ul className="list-disc pl-5 text-amber-900">
                        {impactPreview.warnings.map((w, idx) => <li key={idx}>{w}</li>)}
                      </ul>
                    )}
                  </div>
                )}
              </div>
            )}

            <div className="space-y-2 rounded-lg border p-4 text-xs" data-testid="config-version-history">
              <h3 className="flex items-center gap-1.5 text-sm font-semibold">
                <History className="size-4 text-primary" /> Lịch sử phiên bản cấu hình (Append-only)
              </h3>
              {versionItems.length > 0 ? (
                <ul className="space-y-2">
                  {versionItems.map((ver, idx) => (
                    <li key={ver.id ?? `${ver.version ?? ver.configVersion}-${idx}`} className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-muted/20 px-3 py-2">
                      <div>
                        <span className="font-semibold">v{ver.version ?? ver.configVersion ?? '?'}</span>
                        {ver.starterKitKey && <Badge variant="outline" className="ml-2 text-[10px]">{ver.starterKitKey}</Badge>}
                        <p className="mt-0.5 text-muted-foreground">{ver.changeSummary ?? ver.summary ?? 'Cập nhật cấu hình quy trình bán hàng'}</p>
                      </div>
                      <span className="text-[11px] text-muted-foreground">
                        {ver.publishedBy ?? ver.actorUserId ?? 'admin'} · {ver.publishedAt ?? ver.createdAt ?? ''}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-muted-foreground">Chưa có lịch sử phiên bản phát hành nào được ghi nhận.</p>
              )}
            </div>
          </TabsContent>
        </Tabs>
      </CardContent>
    </Card>
  );
}
