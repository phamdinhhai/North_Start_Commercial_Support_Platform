# Disposable PostgreSQL 16 on Windows

For the retained shared cluster, use the [Core verification lane](external-shared-pg16-verification-lane.md). The fresh-cluster examples below preserve historical setup and verification instructions.

This setup runs North Star's existing database integration gate and its synthetic archive rehearsal without Docker. The cluster binds to IPv4 loopback. Use a dedicated directory and unused port with fixture data only. The examples use a local `postgres` role and trust authentication inside the disposable cluster.

- Server artifact `@embedded-postgres/windows-x64@16.16.0-beta.19` from npm, SHA-512 integrity `sha512-gZaGX69jDQLBTVfw0NjgmsJvMVSkdaS24z/jXRgfpQX4oiQ2KGIGsxEpAleCGGYC7ZxWEZcAo7yGHhE0IXGQhg==`. It contains `initdb.exe`, `pg_ctl.exe` and `postgres.exe` under `package/native/bin`. The running server reports PostgreSQL 16.16 and ICU provider `i`. [npm artifact](https://www.npmjs.com/package/@embedded-postgres/windows-x64/v/16.16.0-beta.19)
- Client artifact `postgresql-16.16-1-windows-x64-binaries.zip` from EnterpriseDB, observed SHA-256 `5c0d06f3d26a929ecb36dd931409f1e51a4181355794a259b90aae8bffc57a9f`. Extract `pgsql/bin` with its DLLs. Its PostgreSQL 16.16 `pg_dump.exe` and `pg_restore.exe` passed the full rehearsal. PostgreSQL 17 `createdb.exe` and `psql.exe` worked for basic database creation and queries. The rehearsal using PostgreSQL 17 dump/restore clients stopped at `restore-verify` against the 16 server. [EnterpriseDB archive](https://get.enterprisedb.com/postgresql/postgresql-16.16-1-windows-x64-binaries.zip)

## Start a fresh cluster

Run PowerShell. Issue the commands against a new disposable directory. Check each native command's exit code before moving to the next step.

```powershell
$epRoot = Join-Path $env:TEMP ('north-star-pg16-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $epRoot | Out-Null
Push-Location $epRoot
npm pack @embedded-postgres/windows-x64@16.16.0-beta.19 --ignore-scripts

$epArchive = Get-Item -LiteralPath 'embedded-postgres-windows-x64-16.16.0-beta.19.tgz'
$epSha = [Security.Cryptography.SHA512]::Create()
$epStream = $epArchive.OpenRead()
try {
    $epIntegrity = 'sha512-' + [Convert]::ToBase64String($epSha.ComputeHash($epStream))
} finally {
    $epStream.Dispose()
    $epSha.Dispose()
}
if ($epIntegrity -ne 'sha512-gZaGX69jDQLBTVfw0NjgmsJvMVSkdaS24z/jXRgfpQX4oiQ2KGIGsxEpAleCGGYC7ZxWEZcAo7yGHhE0IXGQhg==') {
    throw 'Unexpected server archive digest'
}
tar.exe -xf $epArchive.FullName

$epZip = Join-Path $epRoot 'edb-postgresql-16.16.zip'
curl.exe --fail --location --output $epZip https://get.enterprisedb.com/postgresql/postgresql-16.16-1-windows-x64-binaries.zip
if ((Get-FileHash -Algorithm SHA256 -LiteralPath $epZip).Hash -ine '5c0d06f3d26a929ecb36dd931409f1e51a4181355794a259b90aae8bffc57a9f') {
    throw 'Unexpected client archive digest'
}
tar.exe -xf $epZip pgsql/bin
Pop-Location

$epServer = Join-Path $epRoot 'package/native/bin'
$epClient = Join-Path $epRoot 'pgsql/bin'
$epData = Join-Path $epRoot 'data'
& "$epServer/initdb.exe" -D $epData -U postgres -A trust --encoding=UTF8 --locale-provider=icu --icu-locale=en-US --locale=C
& "$epServer/pg_ctl.exe" -D $epData -l (Join-Path $epData 'server.log') -o '-h 127.0.0.1 -p 55445' -w start
& "$epClient/createdb.exe" -h 127.0.0.1 -p 55445 -U postgres north_start_ci
& "$epClient/psql.exe" -h 127.0.0.1 -p 55445 -U postgres -d north_start_ci -tAc "select version(), current_setting('server_encoding'), ascii(lower(chr(272))), datlocprovider, daticulocale from pg_database where datname=current_database()"
```

The locale check should return `UTF8`, `273`, `i` and `en-US`. The integration runner creates a fresh database per suite from the cluster defaults. An initial libc C cluster returned `272` for the same check and failed the existing Vietnamese case-insensitive search test. ICU fixed the environment without a product code change. Keep PostgreSQL durability settings enabled. On Windows, check `server.log` for checkpoint and sync duration when a database creation or teardown times out. Run the full integration gate separately from builds and browser runs.

## Run integration, archive and browser checks

Use separate databases for independent browser or focused test runs. Keep `north_start_ci` empty. Run the following from `product/` after dependencies are installed.

```powershell
Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue
$env:CI = 'true'
$env:TEST_DATABASE_URL = 'postgresql://postgres@127.0.0.1:55445/north_start_ci'
npm run test:integration:ci

npm run build
Remove-Item Env:PG_DUMP, Env:PG_RESTORE -ErrorAction SilentlyContinue
npm run test:backup
$env:PG_DUMP = Join-Path $epClient 'pg_dump.exe'
$env:PG_RESTORE = Join-Path $epClient 'pg_restore.exe'
node scripts/restore-rehearsal.mjs

& "$epClient/createdb.exe" -h 127.0.0.1 -p 55445 -U postgres qa_browser_external_wave
$env:QA_DATABASE_URL = 'postgresql://postgres@127.0.0.1:55445/qa_browser_external_wave'
node e2e/external-platform/provider-reads.browser.mjs
Remove-Item Env:QA_DATABASE_URL -ErrorAction SilentlyContinue
node scripts/hybrid-browser/durable-e2e.mjs
```

The browser command also needs the frontend dependencies installed and Chromium available via Playwright. It runs the fixture IdP, Nest app, local provider emulators and Vite on loopback. Use a fresh `qa_browser_*` database per run. The archive rehearsal separately creates and drops its source and restore databases. Its result includes the archive hash, table snapshot comparison, restore replay checks and elapsed time. It establishes a synthetic round trip, with a production recovery SLA still unmeasured.

### Managed OAuth fixture

The browser runner creates a temporary fixture key, provider emulator and connection binding for the managed Pancake Conversations workflow. The official PostgreSQL gate also runs `managed-provider-read.integration.spec.ts`. It uses signed loopback OIDC, actual Nest HTTP, separate app/database pools, and a simulated authorization server with PKCE validation. Use these harnesses to verify the feature.

For local fixture composition, configure `DEPLOYMENT_MODE=test`, `PILOT_STORE_MODE=postgres`, `AUTH_MODE=oidc`, `EXTERNAL_OAUTH_FIXTURE_ENABLED=true` and an explicit IPv4 loopback `DATABASE_URL`. Apply migration 029. The separately supplied `EXTERNAL_OAUTH_FIXTURE_CUSTODY_KEY` must be a base64 encoding of 32 bytes. Reuse that same fixture key across an application restart when testing recovery. Keep it out of scripts, logs, browser state and database backups. Clearing the key disables decryption of existing ciphertext. Revoke can clear a stored grant without decrypting it.

`EXTERNAL_OAUTH_FIXTURE_JSON` supplies loopback authorization, callback and token URLs and the configured SourceIntegration connection identity. `pancakeReadBaseUrl` is an IPv4 loopback origin with a trailing slash. A managed read binds the configured Pancake account and page to the existing source connection, required `messages.read` scope and a server-allowlisted fixture conversation. Do not configure a static fixture credential for that connection. The managed path supports local fixture credentials and applies no production credential custody policy.

The managed Messenger history fixture uses `metaPageReadBaseUrl`, also an IPv4 loopback origin with a trailing slash. Its connection must be a `meta-page` SourceIntegration connection and the request must bind the same Page, a scoped conversation target and permission `pages_messaging`. The signed enrollment body carries neither the token nor the provider origin. A configured managed connection rejects static fixture credentials for that same binding.

The archive rehearsal seeds a configured encrypted grant at version 2 and a revoked tombstone. The isolated verifier uses the ephemeral fixture key to authenticate restored ciphertext, denies wrong or missing keys and foreign workspaces, rejects authenticated version tampering, and checks the audit trail and archive/decompressed SQL for plaintext. It revokes the older restored grant before the isolated restore is released, simulating a revocation that occurred after the snapshot. Keep provider custody disabled on recovered databases until all grants are quarantined and any usable grant has passed fresh authorization. The rehearsal validates this workflow in its isolated database. The normal application does not automatically recognize a restored snapshot.

For handoff of a recovered fixture database, start it with the provider OAuth and scheduled fixture flags off and withhold the custody key. The restore operator compares migration history and access controls, records quarantine and clears usable older grants through the existing revocation path before releasing the database. Verify no active ciphertext or refresh reservation survives quarantine. Resume only through fresh authorization scoped to an active current source connection. Never use database restoration itself as evidence of current external authorization.

## Cleanup

After the suites stop, shut down the exact cluster you created.

```powershell
& "$epServer/pg_ctl.exe" -D $epData -m fast -w stop
Remove-Item Env:TEST_DATABASE_URL, Env:QA_DATABASE_URL, Env:PG_DUMP, Env:PG_RESTORE -ErrorAction SilentlyContinue
$epRoot
```

The printed directory is the disposable cluster and tool cache. Retain it for investigation or remove that exact directory after verifying its path and the cluster shutdown.
