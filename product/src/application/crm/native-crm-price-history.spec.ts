import { describe, expect, it, vi } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import { NativeCrmService } from './native-crm.service';

describe('NativeCrmService.listCatalogPriceHistory input validation (GR02-F-03)', () => {
  const sales: AuthContext = { workspaceId: 'ws-a', userId: 'u-sales', role: 'sales', isDemo: false };

  it('rejects non-UUID productId with HTTP 400 INPUT_INVALID before querying store', async () => {
    const getCatalogItem = vi.fn();
    const listCatalogPriceHistory = vi.fn();
    const service = new NativeCrmService(
      { getCatalogItem, listCatalogPriceHistory } as never,
      {} as never,
      {} as never,
      () => ({ dataClassification: 'real' }),
    );

    await expect(service.listCatalogPriceHistory(sales, 'not-a-uuid')).rejects.toMatchObject({
      code: 'INPUT_INVALID',
      status: 400,
    });
    expect(getCatalogItem).not.toHaveBeenCalled();
    expect(listCatalogPriceHistory).not.toHaveBeenCalled();
  });
});
