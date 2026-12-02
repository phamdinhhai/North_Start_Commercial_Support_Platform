import type {IntegrationScope} from './integration';
export const HYBRID_FIXTURE_READER = Symbol('HYBRID_FIXTURE_READER');

export type HybridFixtureFacts = Readonly<Record<string, string | number |
  Readonly<Record<string, string | Readonly<Record<string, string>>>>>>;

/** Only the composition root supplies this reader; clients cannot submit API authority. */
export interface HybridFixtureReader {
  supports?(scope: IntegrationScope): boolean;
  read(scope: IntegrationScope, beforeDispatch?: () => Promise<void>): Promise<{
    native: Readonly<Record<string, string>>;
    facts?: HybridFixtureFacts;
  }>;
}
