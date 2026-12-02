import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { PancakePosOrders } from './pancake-pos-orders';

const apiKey = 'pancake-pos-fixture-test';
const servers: Server[] = [];

async function endpoint(listener: RequestListener): Promise<string> {
  const server = createServer(listener);
  servers.push(server);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map(server => {
    server.closeAllConnections();
    return new Promise<void>(resolve => server.close(() => resolve()));
  }));
});

describe('Pancake POS fixture order reads', () => {
  it('executes shop-scoped list and detail requests and minimizes provider fields', async () => {
    const requests: { method: string | undefined; url: URL }[] = [];
    const baseUrl = await endpoint((request, response) => {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1');
      requests.push({ method: request.method, url });
      const order = { id: 42, shop_id: 99, status: 1, creator_id: apiKey, bill_phone_number: 'synthetic-phone' };
      response.end(JSON.stringify(url.pathname.endsWith('/42')
        ? order
        : { success: true, data: [order], page_number: 2, total_pages: 3 }));
    });
    const orders = new PancakePosOrders({ baseUrl, shopId: '99', apiKey });

    await expect(orders.list({ pageNumber: 2, pageSize: 20 })).resolves.toEqual({
      orders: [{ orderId: '42', status: 1 }], pageNumber: 2, totalPages: 3,
    });
    await expect(orders.get('42')).resolves.toEqual({ orderId: '42', status: 1 });
    expect(requests.map(({ method, url }) => [method, url.pathname])).toEqual([
      ['GET', '/api/v1/shops/99/orders'], ['GET', '/api/v1/shops/99/orders/42'],
    ]);
    expect(requests[0]!.url.searchParams.get('page_number')).toBe('2');
    expect(requests[0]!.url.searchParams.get('page_size')).toBe('20');
    expect(requests[0]!.url.searchParams.getAll('fields[]')).toEqual(['id', 'shop_id', 'status']);
    expect(requests.map(({ url }) => url.searchParams.get('api_key'))).toEqual([apiKey, apiKey]);
  });

  it('rejects invalid credentials, egress configuration and order inputs before dispatch', async () => {
    let requests = 0;
    const baseUrl = await endpoint((_request, response) => {
      requests++;
      response.end('{}');
    });
    expect(() => new PancakePosOrders({ baseUrl: 'https://pos.pages.fm', shopId: '99', apiKey })).toThrow('CONFIG_INVALID');
    expect(() => new PancakePosOrders({ baseUrl, shopId: '99', apiKey: 'unexpected-key' })).toThrow('CONFIG_INVALID');
    const orders = new PancakePosOrders({ baseUrl, shopId: '99', apiKey });

    await expect(orders.get('../42')).rejects.toMatchObject({ code: 'INPUT_INVALID' });
    await expect(orders.list({ pageNumber: 1, pageSize: 101 })).rejects.toMatchObject({ code: 'INPUT_INVALID' });
    expect(requests).toBe(0);
  });

  it.each([
    [{ id: 43, shop_id: 99 }, 'SCOPE_MISMATCH'],
    [{ id: 42, shop_id: 100 }, 'SCOPE_MISMATCH'],
    [{ id: 42 }, 'SCHEMA_INVALID'],
    [{ id: '42', shop_id: '99', status: 'confirmed' }, 'SCHEMA_INVALID'],
    [{ success: true, data: { id: 42, shop_id: 99 } }, 'SCHEMA_INVALID'],
    [{ success: false, error: { message: apiKey } }, 'PROVIDER_UNAVAILABLE'],
  ])('rejects an invalid detail envelope without returning provider errors', async (payload, code) => {
    const baseUrl = await endpoint((_request, response) => response.end(JSON.stringify(payload)));
    const orders = new PancakePosOrders({ baseUrl, shopId: '99', apiKey });
    await expect(orders.get('42')).rejects.toMatchObject({ code, message: code });
  });

  it('rejects inconsistent pagination and duplicate IDs', async () => {
    let page = { success: true, data: [{ id: 42, shop_id: 99 }], page_number: 2, total_pages: 3 };
    const baseUrl = await endpoint((_request, response) => response.end(JSON.stringify(page)));
    const orders = new PancakePosOrders({ baseUrl, shopId: '99', apiKey });
    await expect(orders.list({ pageNumber: 1 })).rejects.toMatchObject({ code: 'SCHEMA_INVALID' });
    page = { ...page, data: [{ id: 42, shop_id: 99 }, { id: 42, shop_id: 99 }] };
    await expect(orders.list({ pageNumber: 2 })).rejects.toMatchObject({ code: 'SCHEMA_INVALID' });
    page = { ...page, data: [{ id: 42, shop_id: 100 }] };
    await expect(orders.list({ pageNumber: 2 })).rejects.toMatchObject({ code: 'SCOPE_MISMATCH' });
  });

  it('does not follow redirects or retry rate limits and preserves not-found', async () => {
    let redirected = 0;
    const target = await endpoint((_request, response) => {
      redirected++;
      response.end('{}');
    });
    let requests = 0;
    const baseUrl = await endpoint((_request, response) => {
      requests++;
      switch (requests) {
        case 1: response.writeHead(302, { location: target }).end(); break;
        case 2: response.writeHead(429).end(apiKey); break;
        default: response.writeHead(404).end(apiKey);
      }
    });
    const orders = new PancakePosOrders({ baseUrl, shopId: '99', apiKey });
    await expect(orders.get('42')).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
    await expect(orders.get('42')).rejects.toMatchObject({ code: 'RATE_LIMITED', message: 'RATE_LIMITED' });
    await expect(orders.get('42')).rejects.toMatchObject({ code: 'NOT_FOUND', message: 'NOT_FOUND' });
    expect(requests).toBe(3);
    expect(redirected).toBe(0);
  });
});
