import { useState } from 'react';
import { Link } from 'react-router';
import { useListContext, useRecordContext } from 'ra-core';
import { ArrowUpRight, Plus, Search } from 'lucide-react';
import { List } from '@/components/admin/list';
import { DataTable } from '@/components/admin/data-table';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { PageTitle, StatusBadge } from '@/app/shared';
import { NorthStartPermissionProvider, useSession, workspaceClassification, type LeadRecord } from '@/providers/north-start';

function LeadName() {
  const record = useRecordContext<LeadRecord>();
  return <div className="flex items-center gap-3 py-2">
    <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-full bg-accent text-sm font-semibold text-accent-foreground">
      {record?.displayName.slice(0, 2).toUpperCase()}
    </span>
    <div>
      <p className="font-semibold">{record?.displayName}</p>
      <p className="mt-1 font-mono text-xs text-muted-foreground">{record?.id}</p>
    </div>
  </div>;
}

function LeadStatus() {
  return <StatusBadge value={useRecordContext<LeadRecord>()?.status ?? 'UNKNOWN'} />;
}

function SearchableTable() {
  const { data = [], setFilters } = useListContext<LeadRecord>();
  const [query, setQuery] = useState('');
  return <>
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4">
      <div className="relative w-full sm:w-80">
        <Search className="absolute left-3 top-2.5 size-4 text-muted-foreground" />
        <Input aria-label="Tìm theo tên khách tiềm năng" placeholder="Tìm theo tên…" className="pl-9" value={query}
          onChange={event => {
            const value = event.target.value;
            setQuery(value);
            setFilters({ q: value }, { displayedFilters: {} });
          }} />
      </div>
      <p className="text-sm text-muted-foreground">{data.length} hồ sơ trong trang</p>
    </div>
    <DataTable data={data} bulkActionButtons={false} rowClick="show">
      <DataTable.Col label="Khách tiềm năng" disableSort><LeadName /></DataTable.Col>
      <DataTable.Col label="Trạng thái công việc" disableSort><LeadStatus /></DataTable.Col>
      <DataTable.Col source="ownerUserId" label="Người phụ trách" disableSort />
      <DataTable.Col source="version" label="Phiên bản" disableSort />
      <DataTable.Col label="" disableSort><ArrowUpRight className="size-4 text-muted-foreground" /></DataTable.Col>
    </DataTable>
  </>;
}

export function LeadList() {
  const { session } = useSession();
  const canCreate = NorthStartPermissionProvider.canIntake(session);
  const isReal = workspaceClassification(session) === 'real';
  return <>
    <PageTitle title="Khách tiềm năng" description="Xem các hồ sơ bạn được cấp quyền truy cập."
      action={canCreate && <Button render={<Link to="/leads/create" />} data-testid="lead-create-link"><Plus /> {isReal ? 'Tiếp nhận Lead' : 'Tạo Lead'}</Button>} />
    <List perPage={25} sort={{ field: 'id', order: 'ASC' }} disableBreadcrumb title={false} actions={false} exporter={false} storeKey={false}>
      <SearchableTable />
    </List>
  </>;
}
