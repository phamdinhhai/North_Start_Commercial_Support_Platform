import { withBoundedFixtureRelay } from '../hybrid-sdk/bounded-fixture-relay';

// Read-only adaptation of the Pancake POS MCP client. See UPSTREAM.md and LICENSE.pancake-pos-mcp.
const MAX_PAGE_SIZE = 100;
const ID = /^[1-9][0-9]{0,19}$/u;
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;
const FIXTURE_KEY = /^pancake-pos-fixture(?:-[A-Za-z0-9_-]{1,128})?$/u;

type Failure = 'CONFIG_INVALID' | 'INPUT_INVALID' | 'NOT_FOUND' | 'FORBIDDEN' |
  'RATE_LIMITED' | 'PROVIDER_UNAVAILABLE' | 'SCHEMA_INVALID' | 'SCOPE_MISMATCH';

export class PancakePosReadError extends Error {
  constructor(readonly code: Failure) {
    super(code);
    this.name = 'PancakePosReadError';
  }
}

interface PancakePosFixtureConfig {
  readonly baseUrl: string;
  readonly shopId: string;
  readonly apiKey: string;
}

export interface PancakePosOrder {
  readonly orderId: string;
  readonly status?: number;
}

export interface PancakePosOrderPage {
  readonly orders: readonly PancakePosOrder[];
  readonly pageNumber: number;
  readonly totalPages: number;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function nativeId(value: unknown): string | undefined {
  if (typeof value === 'number' && Number.isSafeInteger(value)) value = String(value);
  return typeof value === 'string' && ID.test(value) ? value : undefined;
}

function nonnegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export class PancakePosOrders {
  private readonly config: PancakePosFixtureConfig;

  constructor(config: PancakePosFixtureConfig) {
    const port = Number(/^http:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})\/?$/u.exec(config.baseUrl)?.[1]);
    if (!Number.isInteger(port) || port > 65535 || port === 80 ||
      typeof config.shopId !== 'string' || !ID.test(config.shopId) ||
      typeof config.apiKey !== 'string' || !FIXTURE_KEY.test(config.apiKey)) {
      throw new PancakePosReadError('CONFIG_INVALID');
    }
    this.config = { ...config };
  }

  async list(input: { pageNumber: number; pageSize?: number }): Promise<PancakePosOrderPage> {
    const { pageNumber, pageSize = 30 } = input;
    if (!nonnegativeInteger(pageNumber) || pageNumber === 0 ||
      !nonnegativeInteger(pageSize) || pageSize === 0 || pageSize > MAX_PAGE_SIZE) {
      throw new PancakePosReadError('INPUT_INVALID');
    }
    const response = await this.read('orders', {
      page_number: pageNumber,
      page_size: pageSize,
      fields: ['id', 'shop_id', 'status'],
    });
    const { data, page_number, total_pages } = response;
    if (response.success !== true || !Array.isArray(data) || data.length > pageSize || page_number !== pageNumber ||
      !nonnegativeInteger(total_pages) || (data.length > 0 && total_pages < pageNumber)) {
      throw new PancakePosReadError('SCHEMA_INVALID');
    }
    const orders = data.map(value => this.parseOrder(value));
    if (new Set(orders.map(order => order.orderId)).size !== orders.length) {
      throw new PancakePosReadError('SCHEMA_INVALID');
    }
    return { orders, pageNumber, totalPages: total_pages };
  }

  async listProductVariations(input: { pageNumber: number; pageSize: number }) {
    const { pageNumber, pageSize } = input;
    if (!nonnegativeInteger(pageNumber) || pageNumber === 0 ||
        !nonnegativeInteger(pageSize) || pageSize === 0 || pageSize > MAX_PAGE_SIZE) {
      throw new PancakePosReadError('INPUT_INVALID');
    }
    const response = await this.read('products/variations', { page_number: pageNumber, page_size: pageSize });
    const { data, page_number, total_pages } = response;
    if (response.success !== true || !Array.isArray(data) || data.length > pageSize || page_number !== pageNumber ||
        !nonnegativeInteger(total_pages) || (data.length > 0 && total_pages < pageNumber)) {
      throw new PancakePosReadError('SCHEMA_INVALID');
    }
    const variations = data.map((value: unknown) => {
      if (!isObject(value) || typeof value.id !== 'string' || !UUID.test(value.id) ||
          typeof value.product_id !== 'string' || !UUID.test(value.product_id) ||
          typeof value.is_hidden !== 'boolean' || typeof value.is_locked !== 'boolean') {
        throw new PancakePosReadError('SCHEMA_INVALID');
      }
      if (value.shop_id !== undefined && nativeId(value.shop_id) !== this.config.shopId) {
        throw new PancakePosReadError('SCOPE_MISMATCH');
      }
      return { id: value.id, productId: value.product_id, hidden: value.is_hidden, locked: value.is_locked };
    });
    if (new Set(variations.map(item => item.id)).size !== variations.length) throw new PancakePosReadError('SCHEMA_INVALID');
    return { variations, pageNumber, totalPages: total_pages };
  }

  async get(orderId: string): Promise<PancakePosOrder> {
    if (typeof orderId !== 'string' || !ID.test(orderId)) throw new PancakePosReadError('INPUT_INVALID');
    const response = await this.read(`orders/${orderId}`);
    const order = this.parseOrder(response);
    if (order.orderId !== orderId) throw new PancakePosReadError('SCOPE_MISMATCH');
    return order;
  }

  private parseOrder(value: unknown): PancakePosOrder {
    if (!isObject(value)) throw new PancakePosReadError('SCHEMA_INVALID');
    const orderId = nativeId(value.id);
    if (!orderId) throw new PancakePosReadError('SCHEMA_INVALID');
    const shopId = nativeId(value.shop_id);
    if (!shopId) throw new PancakePosReadError('SCHEMA_INVALID');
    if (shopId !== this.config.shopId) throw new PancakePosReadError('SCOPE_MISMATCH');
    if (value.status === undefined) return { orderId };
    if (typeof value.status !== 'number' || !Number.isSafeInteger(value.status)) {
      throw new PancakePosReadError('SCHEMA_INVALID');
    }
    return { orderId, status: value.status };
  }

  private async read(path: string, queryParams?: Record<string, number | readonly string[]>): Promise<Record<string, unknown>> {
    const { baseUrl, shopId, apiKey } = this.config;
    try {
      return await withBoundedFixtureRelay(baseUrl, async relayUrl => {
        // Adapted from upstream buildRequestUrl: bound GET paths to the configured shops scope.
        const safePath = path.split('/').map(encodeURIComponent).join('/');
        const relativePath = `api/v1/shops/${encodeURIComponent(shopId)}/${safePath}`;
        const url = new URL(relativePath, `${relayUrl}/`);
        url.searchParams.set('api_key', apiKey);
        for (const [key, value] of Object.entries(queryParams ?? {})) {
          if (typeof value === 'number') {
            url.searchParams.append(key, String(value));
          } else {
            for (const item of value) url.searchParams.append(`${key}[]`, item);
          }
        }
        const response = await fetch(url, {
          method: 'GET', redirect: 'error', signal: AbortSignal.timeout(2500),
        });
        if (!response.ok) {
          await response.body?.cancel().catch(() => undefined);
          if (response.status === 404) throw new PancakePosReadError('NOT_FOUND');
          if (response.status === 401 || response.status === 403) throw new PancakePosReadError('FORBIDDEN');
          if (response.status === 429) throw new PancakePosReadError('RATE_LIMITED');
          throw new PancakePosReadError('PROVIDER_UNAVAILABLE');
        }
        const value: unknown = await response.json().catch(() => undefined);
        if (!isObject(value)) throw new PancakePosReadError('SCHEMA_INVALID');
        if (value.success === false) throw new PancakePosReadError('PROVIDER_UNAVAILABLE');
        if (value.success !== undefined && value.success !== true) throw new PancakePosReadError('SCHEMA_INVALID');
        if (value.shop_id !== undefined && nativeId(value.shop_id) !== shopId) {
          throw new PancakePosReadError('SCOPE_MISMATCH');
        }
        return value;
      });
    } catch (error) {
      if (error instanceof PancakePosReadError) throw error;
      // Fetch errors can include the URL and provider query credential.
      throw new PancakePosReadError('PROVIDER_UNAVAILABLE');
    }
  }
}
