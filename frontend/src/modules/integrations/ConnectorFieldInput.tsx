import { Lock } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { ConnectorFieldSchema, ConnectorManifest } from './ProviderCatalog';

export interface SyntheticProfile {
  readonly provider: string;
  readonly route: string;
  readonly accountLabel: string;
  readonly placeholder: string;
  readonly accountFieldName?: string;
}

const SYNTHETIC_PLACEHOLDER_RE = /(page-demo-1|127\.0\.0\.1|localhost|synthetic|demo-token|shop-1001|act_1000001|7000000001|zalo-acct-1)/i;

const NEUTRAL_FIELD_PLACEHOLDERS: Readonly<Record<string, string>> = {
  pageId: 'Nhập mã Trang Pancake',
  pageAccessToken: 'Nhập mã truy cập từ Pancake',
  mcpToken: 'Nhập mã truy cập từ Pancake',
  shopId: 'Nhập mã cửa hàng Pancake POS',
  posApiKey: 'Nhập API Key cửa hàng Pancake POS',
  adAccountId: 'Nhập mã tài khoản quảng cáo (act_...)',
  systemUserToken: 'Nhập System User Token chỉ đọc',
  advertiserId: 'Nhập mã Advertiser TikTok',
  customerId: 'Nhập Google Ads Customer ID (10 chữ số)',
  portalId: 'Nhập HubSpot Portal ID',
  privateAppToken: 'Nhập Private App Token chỉ đọc',
  baseUrl: 'Nhập địa chỉ HTTPS của dịch vụ',
};

export function sanitizeConnectorField(
  field: ConnectorFieldSchema,
  environment?: 'isolated-synthetic' | 'pilot' | 'production',
): ConnectorFieldSchema {
  if (environment === 'isolated-synthetic') return field;
  const rawPlaceholder = field.placeholder ?? '';
  const hasSyntheticPlaceholder = SYNTHETIC_PLACEHOLDER_RE.test(rawPlaceholder);
  const neutralPlaceholder = NEUTRAL_FIELD_PLACEHOLDERS[field.name]
    ?? (field.type === 'secret' ? 'Nhập mã truy cập chỉ đọc' : field.type === 'url' ? 'Nhập địa chỉ HTTPS của dịch vụ' : '');
  const placeholder = hasSyntheticPlaceholder || !rawPlaceholder.trim() ? neutralPlaceholder : rawPlaceholder;
  const rawHelper = field.helperText ?? '';
  const helperText = SYNTHETIC_PLACEHOLDER_RE.test(rawHelper)
    ? (field.name === 'pageId'
        ? 'Nhập mã định danh Trang từ quản trị Pancake hoặc chọn từ danh sách khám phá.'
        : 'Nhập thông tin kết nối chỉ đọc từ trang quản trị nền tảng.')
    : rawHelper;
  if (placeholder === field.placeholder && helperText === field.helperText) return field;
  return { ...field, placeholder, helperText };
}

export const syntheticProfileByProvider: Readonly<Record<string, SyntheticProfile>> = {
  meta: {
    provider: 'meta-ads',
    route: 'meta-ads-reporting',
    accountLabel: 'Mã tài khoản quảng cáo Meta (act_...)',
    placeholder: 'act_1000001',
    accountFieldName: 'adAccountId',
  },
  'google-ads': {
    provider: 'google-ads',
    route: 'google-ads-reporting',
    accountLabel: 'Google Ads Customer ID (10 chữ số)',
    placeholder: '1234567890',
    accountFieldName: 'customerId',
  },
  tiktok: {
    provider: 'tiktok-ads',
    route: 'tiktok-ads-reporting',
    accountLabel: 'TikTok Advertiser ID',
    placeholder: '7000000001',
    accountFieldName: 'advertiserId',
  },
  pancake: {
    provider: 'pancake',
    route: 'pancake-synthetic',
    accountLabel: 'Mã Trang Pancake',
    placeholder: 'page-demo-1',
    accountFieldName: 'pageId',
  },
  'zalo-personal': {
    provider: 'zalo-personal',
    route: 'zalo-personal-synthetic',
    accountLabel: 'Mã tài khoản Zalo thử nghiệm',
    placeholder: 'zalo-acct-1',
    accountFieldName: 'accountAlias',
  },
};

export const syntheticProfileByConnector: Readonly<Record<string, SyntheticProfile>> = {
  'meta-ads-oauth': syntheticProfileByProvider.meta,
  'meta-lead-ads-oauth': {
    provider: 'meta-page',
    route: 'meta-page-synthetic',
    accountLabel: 'Facebook Page ID',
    placeholder: '109876543210987',
    accountFieldName: 'pageId',
  },
  'google-ads-oauth': syntheticProfileByProvider['google-ads'],
  'tiktok-ads-oauth': syntheticProfileByProvider.tiktok,
  'pancake-page-token-api': syntheticProfileByProvider.pancake,
  'pancake-pos-api': {
    provider: 'pancake',
    route: 'pancake-synthetic',
    accountLabel: 'Pancake POS Shop ID',
    placeholder: 'shop-1001',
    accountFieldName: 'shopId',
  },
  'zalo-personal-companion': syntheticProfileByProvider['zalo-personal'],
};

export function initialFieldValues(
  connector: ConnectorManifest | undefined,
  fallbackProfile: SyntheticProfile | undefined,
  environment: 'isolated-synthetic' | 'pilot' | 'production' = 'pilot',
): Record<string, string> {
  const values: Record<string, string> = {};
  const isSynthetic = environment === 'isolated-synthetic';
  if (!connector) {
    if (isSynthetic && fallbackProfile) values.accountId = fallbackProfile.placeholder;
    return values;
  }
  for (const field of connector.fields) {
    if (field.type === 'secret') {
      values[field.name] = '';
    } else if (field.type === 'select') {
      values[field.name] = field.options?.[0]?.value ?? '';
    } else if (isSynthetic && fallbackProfile && field.name === fallbackProfile.accountFieldName) {
      values[field.name] = field.placeholder || fallbackProfile.placeholder;
    } else {
      values[field.name] = '';
    }
  }
  return values;
}

export function clearSecretFieldValues(
  connector: ConnectorManifest | undefined,
  fieldValues: Readonly<Record<string, string>>,
): Record<string, string> {
  const cleared: Record<string, string> = { ...fieldValues };
  if (!connector) return cleared;
  for (const field of connector.fields) {
    if (field.type === 'secret') {
      cleared[field.name] = '';
    }
  }
  return cleared;
}

export function resolveAccountId(
  connector: ConnectorManifest | undefined,
  syntheticProfile: SyntheticProfile | undefined,
  fieldValues: Readonly<Record<string, string>>,
): string {
  if (!connector) return (fieldValues.accountId ?? '').trim();
  const preferredKey = syntheticProfile?.accountFieldName;
  if (preferredKey && fieldValues[preferredKey]?.trim()) {
    return fieldValues[preferredKey].trim();
  }
  const firstNonSecret = connector.fields.find(field => field.type !== 'secret' && field.type !== 'select');
  if (firstNonSecret && fieldValues[firstNonSecret.name]?.trim()) {
    return fieldValues[firstNonSecret.name].trim();
  }
  return '';
}

export function ConnectorFieldInput({
  field,
  value,
  onChange,
  disabled,
}: {
  readonly field: ConnectorFieldSchema;
  readonly value: string;
  readonly onChange: (next: string) => void;
  readonly disabled: boolean;
}) {
  const inputId = `wizard-field-${field.name}`;
  return (
    <div className="max-w-md space-y-1.5">
      <Label htmlFor={inputId} className="flex items-center gap-1.5">
        {field.type === 'secret' && <Lock className="size-3.5 text-muted-foreground" aria-hidden="true" />}
        <span>{field.label}</span>
        {field.required && <span className="text-xs text-amber-700">*</span>}
      </Label>
      {field.type === 'select' ? (
        <select
          id={inputId}
          value={value}
          disabled={disabled}
          onChange={event => onChange(event.target.value)}
          className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50"
        >
          {(field.options ?? []).map(option => (
            <option key={option.value} value={option.value}>{option.label}</option>
          ))}
        </select>
      ) : (
        <Input
          id={inputId}
          type={field.type === 'secret' ? 'password' : field.type === 'url' ? 'url' : 'text'}
          value={value}
          disabled={disabled}
          autoComplete="off"
          spellCheck={false}
          onChange={event => onChange(event.target.value)}
          placeholder={field.placeholder}
        />
      )}
      <p className="text-xs text-muted-foreground">
        {field.helperText}
        {field.type === 'secret' && ' Giá trị bí mật không được hiển thị lại hoặc ghi vào nhật ký.'}
      </p>
    </div>
  );
}
