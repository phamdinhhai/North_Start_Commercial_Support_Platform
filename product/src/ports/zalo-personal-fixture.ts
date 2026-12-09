import type { SourceObservation } from './source-observation';

export interface ZaloPersonalFixtureDecoder {
  readonly example: Readonly<Record<string, unknown>>;
  decode(input: unknown, expectedAccountId?: string): SourceObservation;
}

export const ZALO_PERSONAL_FIXTURE_DECODER = Symbol('ZALO_PERSONAL_FIXTURE_DECODER');
