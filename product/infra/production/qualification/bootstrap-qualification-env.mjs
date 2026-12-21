#!/usr/bin/env node
/**
 * Version-Controlled Qualification Environment Bootstrapper (Wave I / Section 1).
 *
 * Generates fresh, rotated, environment-isolated secrets & self-signed SAN TLS certificates
 * into the gitignored `.runtime-qual/` directory. NEVER commits credentials or private keys.
 */
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const runtimeDir = path.join(__dirname, '.runtime-qual');
const certsDir = path.join(runtimeDir, 'certs');
const envFile = path.join(runtimeDir, '.env.qual');

fs.mkdirSync(certsDir, { recursive: true });

const keyPath = path.join(certsDir, 'qual-key.pem');
const certPath = path.join(certsDir, 'qual-cert.pem');
const forceRotate = process.argv.includes('--rotate');

if (forceRotate || !fs.existsSync(keyPath) || !fs.existsSync(certPath)) {
  const opensslCfg = path.join(certsDir, 'san.cnf');
  fs.writeFileSync(
    opensslCfg,
    [
      '[req]',
      'default_bits = 2048',
      'prompt = no',
      'default_md = sha256',
      'distinguished_name = dn',
      'x509_extensions = v3_req',
      '[dn]',
      'CN = app.qual.localhost',
      '[v3_req]',
      'basicConstraints = critical,CA:TRUE',
      'keyUsage = critical,digitalSignature,keyEncipherment,keyCertSign',
      'extendedKeyUsage = serverAuth',
      'subjectAltName = DNS:app.qual.localhost,DNS:id.qual.localhost,DNS:localhost,IP:127.0.0.1',
    ].join('\n') + '\n',
    'utf8',
  );
  // Use openssl via Docker alpine/openssl or host openssl for zero platform dependency
  try {
    execFileSync(
      'openssl',
      ['req', '-x509', '-newkey', 'rsa:2048', '-sha256', '-days', '30', '-nodes', '-keyout', keyPath, '-out', certPath, '-config', opensslCfg],
      { stdio: 'pipe' },
    );
  } catch {
    execFileSync(
      'docker',
      [
        'run', '--rm', '-v', `${certsDir}:/certs`, 'alpine/openssl',
        'req', '-x509', '-newkey', 'rsa:2048', '-sha256', '-days', '30', '-nodes',
        '-keyout', '/certs/qual-key.pem', '-out', '/certs/qual-cert.pem', '-config', '/certs/san.cnf',
      ],
      { stdio: 'pipe' },
    );
  }
}

if (forceRotate || !fs.existsSync(envFile)) {
  const randHex = (n = 20) => randomBytes(n).toString('hex');
  const randB64 = () => randomBytes(32).toString('base64');
  const pgPass = `pg_${randHex(18)}`;
  const kcDbPass = `kcdb_${randHex(18)}`;
  const kcAdminPass = `kcadm_${randHex(18)}`;
  const imageTag = process.env.NORTH_START_IMAGE || 'north-start-api:qual';

  const lines = [
    `NORTH_START_IMAGE=${imageTag}`,
    'POSTGRES_DB=north_start_qual',
    'POSTGRES_USER=ns_qual_app',
    `POSTGRES_PASSWORD=${pgPass}`,
    `DATABASE_URL=postgresql://ns_qual_app:${pgPass}@qual-pg:5432/north_start_qual`,
    'KC_DB_NAME=keycloak_qual',
    'KC_DB_URL=jdbc:postgresql://qual-pg:5432/keycloak_qual',
    'KC_DB_USERNAME=kc_qual_app',
    `KC_DB_PASSWORD=${kcDbPass}`,
    'KC_BOOTSTRAP_ADMIN_USERNAME=ns-qual-idp-admin',
    `KC_BOOTSTRAP_ADMIN_PASSWORD=${kcAdminPass}`,
    `CREDENTIAL_CUSTODY_KEYRING=k1:${randB64()}`,
    `CONTENT_DIGEST_KEYS_JSON=[{"workspaceId":"ws-qual-default","activeKid":"k1","keys":[{"kid":"k1","secretBase64":"${randB64()}"}]}]`,
    `CONTENT_DIGEST_MASTER_KEY_BASE64=${randB64()}`,
    `BROWSER_SESSION_ENCRYPTION_KEY=${randB64()}`,
    `NORTH_START_CONTACT_HMAC_KEY=${randB64()}`,
    `AI_MODEL_CREDENTIAL_ENCRYPTION_KEY=${randB64()}`,
  ];
  fs.writeFileSync(envFile, lines.join('\n') + '\n', { mode: 0o600, encoding: 'utf8' });
}

console.log(JSON.stringify({
  bootstrapped: true,
  rotated: forceRotate,
  envFile,
  certPath,
  preCreatedUsersCount: 0,
}, null, 2));
