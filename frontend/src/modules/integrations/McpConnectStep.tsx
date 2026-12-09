import type { FormEventHandler, ReactNode } from 'react';
import type { ConnectorManifest } from './ProviderCatalog';
import { PlatformLogo } from '@/components/PlatformLogo';

export function McpConnectStep({ connectorId, onSubmit, children }: {
  readonly connectorId: string;
  readonly onSubmit: FormEventHandler<HTMLFormElement>;
  readonly children: ReactNode;
}) {
  return (
    <form className="space-y-3 rounded-lg border p-3" onSubmit={onSubmit} autoComplete="off">
      <div className="flex items-center gap-2 text-sm font-medium">
        <PlatformLogo platform={connectorId} size="sm" />
        Kết nối máy chủ MCP
      </div>
      <p className="text-xs text-muted-foreground">
        Chọn tài nguyên và dùng token có quyền đọc. Máy chủ kiểm tra URL MCP và danh sách công cụ trước khi kết nối.
      </p>
      {children}
    </form>
  );
}

export function ConnectorCredentialForm({ connector, onSubmit, children }: {
  readonly connector: ConnectorManifest;
  readonly onSubmit: FormEventHandler<HTMLFormElement>;
  readonly children: ReactNode;
}) {
  return connector.authStrategies.includes('mcp-token')
    ? <McpConnectStep connectorId={connector.connectorId} onSubmit={onSubmit}>{children}</McpConnectStep>
    : <form className="space-y-3" onSubmit={onSubmit}>{children}</form>;
}
