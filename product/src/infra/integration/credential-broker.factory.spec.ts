import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { CredentialBrokerError } from '../../ports/connector-credential-bundle';
import { AesGcmCredentialBroker } from '../../ports/connector-credential-crypto';
import type { PostgresService } from '../postgres/postgres.service';
import { createCredentialBroker, UnavailableCredentialBroker } from './credential-broker.factory';
import { PgCredentialBroker } from './pg-credential-broker';

const KEY_1 = randomBytes(32).toString('base64');
const KEY_2 = randomBytes(32).toString('base64');
const VALID_PG_URL = 'postgresql://north_star:secret@127.0.0.1:5432/north_star';
const stubDb = {} as unknown as PostgresService;

describe('createCredentialBroker (fail-closed §5.1)', () => {
  it('never silently downgrades invalid PostgreSQL configuration to in-memory storage', () => {
    expect(() =>
      createCredentialBroker(stubDb, {
        DEPLOYMENT_MODE: 'development',
        DATABASE_URL: 'not-a-valid-url',
        CREDENTIAL_CUSTODY_KEY: KEY_1,
      }),
    ).toThrowError(CredentialBrokerError);

    expect(() =>
      createCredentialBroker(stubDb, {
        DEPLOYMENT_MODE: 'development',
        DATABASE_URL: 'https://not-postgres.example/db',
        CREDENTIAL_CUSTODY_KEY: KEY_1,
      }),
    ).toThrowError(CredentialBrokerError);

    expect(() =>
      createCredentialBroker(stubDb, {
        DEPLOYMENT_MODE: 'development',
        PILOT_STORE: 'postgres',
        CREDENTIAL_CUSTODY_KEY: KEY_1,
      }),
    ).toThrowError(CredentialBrokerError);

    expect(() =>
      createCredentialBroker(stubDb, {
        DEPLOYMENT_MODE: 'test',
        PILOT_STORE_MODE: 'postgres',
        CREDENTIAL_CUSTODY_KEY: KEY_1,
      }),
    ).toThrowError(CredentialBrokerError);

    // Unset PILOT_STORE_MODE without DB must fail closed instead of silently falling back to memory.
    expect(() =>
      createCredentialBroker(stubDb, {
        DEPLOYMENT_MODE: 'test',
      }),
    ).toThrowError(CredentialBrokerError);
  });

  it('requires PostgreSQL and explicit strict custody keyring when providerExecutionMode=live', () => {
    expect(() =>
      createCredentialBroker(stubDb, {
        DEPLOYMENT_MODE: 'development',
        PROVIDER_EXECUTION_MODE: 'live',
        PILOT_STORE_MODE: 'memory',
        CREDENTIAL_CUSTODY_KEY: KEY_1,
      }),
    ).toThrowError(CredentialBrokerError);

    expect(() =>
      createCredentialBroker(stubDb, {
        DEPLOYMENT_MODE: 'development',
        PROVIDER_EXECUTION_MODE: 'live',
        DATABASE_URL: VALID_PG_URL,
      }),
    ).toThrowError(CredentialBrokerError);

    const broker = createCredentialBroker(stubDb, {
      DEPLOYMENT_MODE: 'development',
      PROVIDER_EXECUTION_MODE: 'live',
      DATABASE_URL: VALID_PG_URL,
      CREDENTIAL_CUSTODY_KEYRING: `k2:${KEY_2},k1:${KEY_1}`,
    });
    expect(broker).toBeInstanceOf(PgCredentialBroker);
  });

  it('requires PostgreSQL and explicit strict custody keyring in pilot, staging, and production', () => {
    for (const deployment of ['pilot', 'staging', 'production']) {
      expect(() =>
        createCredentialBroker(stubDb, {
          DEPLOYMENT_MODE: deployment,
          PILOT_STORE_MODE: 'memory',
          CREDENTIAL_CUSTODY_KEY: KEY_1,
        }),
      ).toThrowError(CredentialBrokerError);

      expect(() =>
        createCredentialBroker(stubDb, {
          DEPLOYMENT_MODE: deployment,
          DATABASE_URL: VALID_PG_URL,
        }),
      ).toThrowError(CredentialBrokerError);

      const broker = createCredentialBroker(stubDb, {
        DEPLOYMENT_MODE: deployment,
        DATABASE_URL: VALID_PG_URL,
        CREDENTIAL_CUSTODY_KEY: KEY_1,
      });
      expect(broker).toBeInstanceOf(PgCredentialBroker);
    }
  });

  it('forbids in-memory custody in sandbox and rejects invalid/mixed provider modes', () => {
    expect(() =>
      createCredentialBroker(stubDb, {
        DEPLOYMENT_MODE: 'sandbox',
        PILOT_STORE_MODE: 'memory',
        CREDENTIAL_CUSTODY_KEY: KEY_1,
      }),
    ).toThrowError(CredentialBrokerError);

    expect(() =>
      createCredentialBroker(stubDb, {
        DEPLOYMENT_MODE: 'development',
        PROVIDER_EXECUTION_MODE: 'live',
        SOURCE_INTEGRATION_SYNTHETIC_ENABLED: 'true',
        DATABASE_URL: VALID_PG_URL,
        CREDENTIAL_CUSTODY_KEY: KEY_1,
      }),
    ).toThrowError(CredentialBrokerError);

    expect(() =>
      createCredentialBroker(stubDb, {
        DEPLOYMENT_MODE: 'production',
        PROVIDER_EXECUTION_MODE: 'synthetic',
        DATABASE_URL: VALID_PG_URL,
        CREDENTIAL_CUSTODY_KEY: KEY_1,
      }),
    ).toThrowError(CredentialBrokerError);
  });

  it('allows AesGcmCredentialBroker only in test/development with PILOT_STORE_MODE=memory and non-live execution', () => {
    const testMemory = createCredentialBroker(stubDb, {
      DEPLOYMENT_MODE: 'test',
      PILOT_STORE_MODE: 'memory',
      PROVIDER_EXECUTION_MODE: 'disabled',
    });
    expect(testMemory).toBeInstanceOf(AesGcmCredentialBroker);

    // Development in-memory still requires an explicit key (no ephemeral fallback outside test).
    expect(() =>
      createCredentialBroker(stubDb, {
        DEPLOYMENT_MODE: 'development',
        PILOT_STORE_MODE: 'memory',
        PROVIDER_EXECUTION_MODE: 'synthetic',
      }),
    ).toThrowError(CredentialBrokerError);

    const devMemory = createCredentialBroker(stubDb, {
      DEPLOYMENT_MODE: 'development',
      PILOT_STORE_MODE: 'memory',
      PROVIDER_EXECUTION_MODE: 'synthetic',
      CREDENTIAL_CUSTODY_KEY: KEY_1,
    });
    expect(devMemory).toBeInstanceOf(AesGcmCredentialBroker);
  });

  it('returns UnavailableCredentialBroker (never memory downgrade) in non-live local postgres without custody key', async () => {
    const broker = createCredentialBroker(stubDb, {
      DEPLOYMENT_MODE: 'local',
      PILOT_STORE_MODE: 'postgres',
      PROVIDER_EXECUTION_MODE: 'synthetic',
      DATABASE_URL: VALID_PG_URL,
    });
    expect(broker).toBeInstanceOf(UnavailableCredentialBroker);
    await expect(
      broker.inspect({ workspaceId: 'ws-1', userId: 'u-1', role: 'admin', isDemo: false }, '00000000-0000-4000-8000-000000000001'),
    ).rejects.toMatchObject({ code: 'CREDENTIAL_UNAVAILABLE', status: 503 });
  });
});
