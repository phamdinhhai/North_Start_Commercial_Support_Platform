# Shared PG16.16 verification lane

The retained fixture cluster is owned by External and is available for Core's exclusive acceptance run. It was stopped at inspection. Core may take the lane after announcing the exact candidate and run owner. External will leave the cluster idle pending that handoff. Use the Windows runbook's tooling and provenance sections for reference. The retained lane uses the isolated runner below.

- Root `D:/AI-for-Enterprise/ns-ep-pg16-1202`.
- Server `package/native/bin/pg_ctl.exe`, with `postgres.exe` and `initdb.exe` alongside it.
- Clients `pgsql/bin/psql.exe`, `createdb.exe`, `pg_dump.exe` and `pg_restore.exe` from PostgreSQL 16.16.
- Cluster `data`, with loopback only on `127.0.0.1:55445`. Evidence and temporary products use `wave5-temp` on D.

## Host reservation before startup

Core owns the shared helper at `product/scripts/shared-pg16-lane.mjs`. As observed at `c547ffe5e6ee4176e80d3730a26452976c04ca13`, its acquisition error handler can remove the winner's marker if another process wins `mkdir`. The helper needs to separate failed `mkdir` from failed state initialization and leave an incomplete reservation blocking acquisition until the initiating owner can resolve it. A missing owner file must report an incomplete reservation while the directory exists. Heartbeat expiry carries no stop or cleanup authority.

After Core lands the correction, reserve the lane using `NS_PG16_LANE_OWNER` with a unique run ID, `NS_PG16_LANE_CANDIDATE_SHA` with the exact candidate and `node scripts/shared-pg16-lane.mjs acquire`. Run the commands below only with the reservation held. Keep the same reservation through serial PostgreSQL and Chromium work. After owned runtime and database teardown, release it with the same owner, candidate and `node scripts/shared-pg16-lane.mjs release`.

## Run an immutable candidate

Run from the verified candidate's `product/` directory with the existing Node 22 and dependencies available. Build first when enabling worker assertions. Capture `git rev-parse HEAD` in the run log. Use one heavyweight lane at a time and do builds and Chromium serially with suite execution.

```powershell
$pgRoot = 'D:/AI-for-Enterprise/ns-ep-pg16-1202'
$pgCtl = Join-Path $pgRoot 'package/native/bin/pg_ctl.exe'
$pgData = Join-Path $pgRoot 'data'
$testLog = Join-Path $pgRoot ('shared-pg16-' + (git rev-parse --short HEAD) + '.log')
if ((Get-NetTCPConnection -LocalPort 55445 -State Listen -ErrorAction SilentlyContinue) -or
    (Test-Path (Join-Path $pgData 'postmaster.pid'))) { throw 'PG lane already in use' }
Remove-Item Env:TEST_DATABASE_URL, Env:DATABASE_URL -ErrorAction SilentlyContinue
$env:NS_EXTERNAL_PG_ADMIN_URL = 'postgresql://postgres@127.0.0.1:55445/postgres'
$env:TEMP = Join-Path $pgRoot 'wave5-temp'
$env:TMP = $env:TEMP
$env:NS_EXTERNAL_PANCAKE_PROCESS_VERIFICATION = 'true'
$env:NS_EXTERNAL_META_PROCESS_VERIFICATION = 'true'
git rev-parse HEAD | Tee-Object $testLog
& $pgCtl -D $pgData -l (Join-Path $pgRoot 'shared-pg16-server.log') -o '-p 55445 -h 127.0.0.1' -w start
if ($LASTEXITCODE -ne 0) { throw 'PG16 startup failed' }
try {
  $suites = @(
    'src/infra/sync/pancake-technical-schedule.integration.spec.ts'
    'src/infra/integration/pancake-pos-mcp.integration.spec.ts'
    'src/infra/sync/managed-pancake-schedule.integration.spec.ts'
    'src/infra/observability/operator-health.qa.integration.spec.ts'
    'src/infra/sync/sync-checkpoint.integration.spec.ts'
  )
  if (@($suites | Where-Object { -not (Test-Path -LiteralPath $_) }).Count) { throw 'Candidate lacks required suite' }
  node scripts/external-focused-pg.mjs @suites 2>&1 | Tee-Object $testLog -Append
  if ($LASTEXITCODE -ne 0) { throw 'Focused verification failed' }
  $psql = Join-Path $pgRoot 'pgsql/bin/psql.exe'
  $query = @'
SELECT count(*) FROM pg_database WHERE datname ~ '^(qa_external_[a-f0-9]{18}|qa_browser_r414_[a-f0-9]{10})$'
'@
  $remaining = & $psql --no-psqlrc --tuples-only --no-align --dbname $env:NS_EXTERNAL_PG_ADMIN_URL --command $query
  if ($LASTEXITCODE -ne 0 -or $remaining -ne '0') { throw 'Generated database disposition requires review' }
  "Matching disposable databases: $remaining" | Tee-Object $testLog -Append
} finally {
  & $pgCtl -D $pgData -w stop
  if ($LASTEXITCODE -ne 0) { throw 'PG16 shutdown failed' }
  Remove-Item Env:NS_EXTERNAL_PG_ADMIN_URL, Env:NS_EXTERNAL_PANCAKE_PROCESS_VERIFICATION, Env:NS_EXTERNAL_META_PROCESS_VERIFICATION
}
if ((Get-NetTCPConnection -LocalPort 55445 -State Listen -ErrorAction SilentlyContinue) -or
    (Test-Path (Join-Path $pgData 'postmaster.pid'))) { throw 'PG16 teardown incomplete' }
```

The runner requires `/postgres` as the maintenance DB, rejects direct application or test database URLs, checks PG16 and creates, verifies and drops its own `qa_external_<18 hex>` databases. The loopback example uses the already configured local fixture role. Keep credentials and fixture custody keys private. The retained `north_start_ci` is outside this lane. The official Core gate at `9479f0f` has a separate `north_start_ci` sentinel contract.

The optional Pancake and Meta process assertions require `npm run build` for the exact candidate first. The newly added suites require registration by Core. On a candidate missing those suites, pass only the explicitly agreed suite paths that exist and report the reduced scope. For POS Chromium use `node scripts/hybrid-browser/pos-context-e2e.mjs` with `NS_EXTERNAL_PG_ADMIN_URL`, a built product and `R414_TEMP_ROOT` pointing into D. The harness creates/drops its own DB and reuses existing Chromium.

Preserve logs and teardown results and return the lane with zero owned processes, absent PID/listener, and no generated databases. Record failures with their exact SHA. Only the session that started the cluster should stop it, using the PID from its startup. If the port is already listening, treat it as owned until the session owner confirms release. Historical evidence remains in `final-continuity-pg.log`, `final-continuity-regression.log` and `wave5-temp/north-pos-context-kb4SqA/verification.json`.

## Shared lane ownership

Core's atomic lane helper and focused test are at `c547ffe5e6ee4176e80d3730a26452976c04ca13`. The helper must preserve a winner's marker if a concurrent initialization fails. A missing owner file inside an existing marker is an incomplete reservation and carries no stop or cleanup authority. Core should correct this edge before using the retained cluster. The External checkout leaves the cluster stopped and does not claim the lane.
