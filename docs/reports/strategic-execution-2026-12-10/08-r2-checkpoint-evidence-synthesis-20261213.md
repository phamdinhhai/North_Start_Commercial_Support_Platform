# North Start R2 â€” Tá»•ng há»£p checkpoint vĂ  evidence

**NgĂ y:** 13/12/2026 ICT
**Candidate:** `candidate/strategic-epx-rcx-r1`
**HEAD kiá»ƒm tra:** `f209fcffc522a63c30734ebf950e18c9000e141c`
**Remote candidate:** `origin/candidate/strategic-r2-operational` táº¡i cĂ¹ng SHA
**Evidence class:** engineering/WIP vĂ  fixture Ä‘Æ°á»£c kiá»ƒm tra cá»¥c bá»™. ChÆ°a cĂ³ live provider, Owner UAT hoáº·c production authorization.

## 1. TĂ¬nh tráº¡ng hiá»‡n táº¡i

Candidate sáº¡ch táº¡i thá»i Ä‘iá»ƒm kiá»ƒm tra. Checkpoint WIP secret-free lĂ  `734fe6fd46408371896781aed85f234504031bed`, remote ref `checkpoint/r2-operational-20261213`. Checkout gá»‘c cĂ³ cherry-pick dá»Ÿ Ä‘Æ°á»£c giá»¯ nguyĂªn ngoĂ i candidate.

Hosted CI run [49081739293](https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/actions/runs/49081739293) Ä‘Ă£ hoĂ n táº¥t thĂ nh cĂ´ng trĂªn Ä‘Ăºng SHA `f209fcf`. Product, browser operator, frontend build/contract vĂ  focused J02/Ads PostgreSQL Ä‘á»u xanh. Káº¿t quáº£ nĂ y chá»‰ Ă¡p dá»¥ng cho SHA `f209fcf`, khĂ´ng gá»™p káº¿t quáº£ cá»§a SHA cÅ© `53038f1`, `2371785` hoáº·c snapshot WIP trÆ°á»›c Ä‘Ă³ vĂ o gate cá»§a á»©ng viĂªn hiá»‡n táº¡i.

## 2. Storage vĂ  runtime

- CĂ²n khoáº£ng **20.80 GiB** trĂªn C vĂ  **25.25 GiB** trĂªn D.
- Docker Desktop Ä‘Ă£ Ä‘Æ°á»£c Owner báº­t. Dung lÆ°á»£ng Docker ghi nháº­n qua `docker system df` lĂ  image 36.36 GB, container 1.341 GB vĂ  build cache 5.101 GB, trong Ä‘Ă³ pháº§n reclaimable chá»‰ Ä‘Æ°á»£c ghi nháº­n, chÆ°a tá»± Ä‘á»™ng dá»n.
- CĂ¡c container North Start `ns-op-pg-55460` vĂ  `ns-op-kc-keycloak-1` Ä‘Ă£ Ä‘Æ°á»£c khá»Ÿi Ä‘á»™ng láº¡i sau khi kiá»ƒm tra ownership, volume, image vĂ  port. API/worker listener Ä‘Æ°á»£c khá»Ÿi Ä‘á»™ng sau Ä‘Ă³ trĂªn 3000.
- KhĂ´ng táº¡o worktree má»›i. CĂ³ 145 worktree cÅ© Ä‘Æ°á»£c giá»¯ nguyĂªn.
- Hai `node_modules` khoáº£ng 739,190,721 byte vĂ  hai thÆ° má»¥c build khoáº£ng 19,120,131 byte. ChÆ°a xĂ³a vĂ¬ chĂºng phá»¥c vá»¥ build/gate hiá»‡n táº¡i.
- PostgreSQL dump Ä‘Ă£ Ä‘Æ°á»£c Ä‘á»c kiá»ƒm tra báº±ng PostgreSQL 16.16. Restore rehearsal `north_start_op_pre056.dump` thĂ nh cĂ´ng trĂªn cluster táº¡m, ICU vĂ  truy váº¥n â€œÄĂ  Náºµngâ€ hoáº¡t Ä‘á»™ng. Cluster táº¡m Ä‘Ă£ dá»«ng.

Runtime Owner Ä‘Ă£ Ä‘Æ°á»£c phá»¥c há»“i á»Ÿ tráº¡ng thĂ¡i local operational, khĂ´ng pháº£i production hoáº·c live-provider qualification. API `127.0.0.1:3000` tráº£ readiness vĂ  `/v1/app/` HTTP 200, Keycloak discovery `north-start` HTTP 200, PostgreSQL Ä‘Ăºng `127.0.0.1:55460/north_start_op` vá»›i 56 migration, vĂ  managed sync worker heartbeat Ä‘ang tÆ°Æ¡i. Hiá»‡u lá»±c runtime xĂ¡c nháº­n `PROVIDER_EXECUTION_MODE=disabled`, credential custody `postgres-aes-256-gcm`, session custody PostgreSQL vĂ  digest keyring durable. Artifact backend/frontend cĂ¹ng SHA `f209fcf`, frontend 67 assets, `index.html` SHA-256 `c9fdeb59bf44bffb1f47f3e12221a432748afbf76c3f273a373b89b0bd7483fb`.

Runtime status Ä‘áº§u tiĂªn cá»§a code SHA `f209fcf` Ä‘Ă£ Ä‘Æ°á»£c lá»c secrets vĂ  lÆ°u táº¡i [r2-runtime-status-f209fcf.json](r2-runtime-status-f209fcf.json). Snapshot `c89abce` táº¡i [r2-runtime-status-c89abce.json](r2-runtime-status-c89abce.json) lĂ  evidence trung gian sau docs-only commit. Sau commit tĂ i liá»‡u cuá»‘i cá»§a checkpoint, artifact Ä‘Æ°á»£c rebuild láº¡i Ä‘Ăºng SHA hiá»‡n hĂ nh vĂ  kiá»ƒm tra `matchesHead=true`. CĂ¡c file status chá»‰ giá»¯ identity, readiness, artifact digest, migration, custody mode, worker vĂ  endpoint status.

## 3. Engineering evidence

| Khu vá»±c | Evidence hiá»‡n cĂ³ | Má»©c káº¿t luáº­n |
|---|---|---|
| Provider/route authority | Commit `3e72535`, schedule/dispatcher kiá»ƒm tra connector, resource, credential version, quyá»n sync vĂ  lease; Ads reporting synthetic tĂ¡ch khá»i conversation intake | Implemented + protocol/PG fixture verified. ECD-02 váº«n má»Ÿ |
| Ads reporting | `PgLiveAdsAuthority` vĂ  `PgLiveAdsReportingAdapter` ghi observation/delivery/revision theo transaction, fixture cĂ³ replay, revision vĂ  revoke | Fixture verified cho bounded Meta shape |
| Pancake scheduling | HTTP controller + PostgreSQL custody + loopback REST emulator ghi receipt, revoke cháº·n request tiáº¿p theo | Fixture/protocol verified |
| Native CRM / CCX W1 | Browser fixture táº¡o Product, tĂ¬m sau reload, kiá»ƒm PostgreSQL ID/giĂ¡; Sales chá»‰ Ä‘á»c vĂ  workspace khĂ¡c khĂ´ng tháº¥y | UI fixture verified, chÆ°a pháº£i Owner runtime |
| Restore/locale | PostgreSQL 16.16 ICU, dump `pre056`, tĂ¬m â€œÄĂ  Náºµngâ€ | Restore rehearsal verified |

## 4. Provider readiness

| Provider | Method Æ°u tiĂªn | Evidence cao nháº¥t hiá»‡n táº¡i | Tráº¡ng thĂ¡i cĂ²n thiáº¿u |
|---|---|---|---|
| Pancake Chat | Page Access Token REST má»™t Page, MCP lĂ  phÆ°Æ¡ng Ă¡n Ä‘á»§ Ä‘iá»u kiá»‡n sau Ä‘Ă³ | Loopback REST/MCP fixture, Page binding, Inbox receipt vĂ  local revoke | OD-04, runtime Ä‘á»§ Ä‘iá»u kiá»‡n, authorized read, retained history, provider revoke |
| Meta Ads | Official Ads MCP hoáº·c qualified native Marketing API | PostgreSQL fixture cho má»™t ngĂ y, replay/revision/revoke | Bounded backfill, timezone/currency, scheduled recovery, live account |
| TikTok Ads | Official Business MCP Layered/Flat, DCR/PKCE hoáº·c qualified direct token | OAuth/discovery fixture | Durable grant/refresh, reporting adapter, pagination/chunking, Ads readback |
| Google Ads | Native REST OAuth fallback hoáº·c supervised operator-hosted MCP sidecar | REST discovery/MCC fixture vĂ  MCP adapter fixture | Pinned sidecar, health/restart/egress, Cloud Project entitlement, authorized customer |

Táº¥t cáº£ bá»‘n provider hiá»‡n cĂ³ evidence cao nháº¥t lĂ  `IMPLEMENTED`, `FIXTURE_VERIFIED` hoáº·c `RUNTIME_COMPOSED` tĂ¹y capability. `LIVE_AUTHORIZED`, `LIVE_READ_VERIFIED`, `LIVE_SYNC_VERIFIED`, `OWNER_ACCEPTED` Ä‘á»u chÆ°a Ä‘áº¡t. MarCom-OS live claims khĂ´ng Ä‘Æ°á»£c chuyá»ƒn sang North Start.

## 5. UI, RCX vĂ  CCX

Catalog, disabled banner, Ads readback vĂ  Inbox readback lĂ  fixture hoáº·c snapshot lá»‹ch sá»­. ChĂºng chÆ°a chá»©ng minh UI-only connect â†’ resource select â†’ sync â†’ destination readback trĂªn runtime Owner. G3 Pancake emulator journey cĂ²n pháº£i cháº¡y vĂ  lÆ°u receipt, áº£nh sanitized, repeat, pause/rotate/reconnect vĂ  revoke.

Manager/Sales vĂ  Product Catalog cĂ³ browser fixture evidence. Báº£y persona, Customer Care háº­u mĂ£i, dashboard semantic reconciliation, Quote/Order/Collection semantics vĂ  cĂ¡c OD liĂªn quan váº«n chÆ°a Ä‘áº¡t acceptance Ä‘áº§y Ä‘á»§.

## 6. Blocker vĂ  hĂ nh Ä‘á»™ng káº¿ tiáº¿p

1. Giá»¯ run 49081739293 lĂ m engineering convergence evidence cá»§a `f209fcf`. Release váº«n cáº§n residual register vĂ  quyáº¿t Ä‘á»‹nh merge há»¯u háº¡n.
2. Giá»¯ local Owner runtime cháº¡y vá»›i outbound disabled, bá»• sung runtime screenshot/readback vĂ  xĂ¡c minh restart/stop an toĂ n.
3. Cháº¡y G3 Pancake UI-only trĂªn emulator trong database riĂªng.
4. HoĂ n thiá»‡n ECD-02 residual matrix gá»“m retained-history access, multi-page/in-flight fencing, hard stop vĂ  exact connector/resource/credential generation.
5. Chuáº©n bá»‹ tá»«ng gĂ³i OD-04 cho Pancake hoáº·c Meta trÆ°á»›c khi dĂ¹ng credential tháº­t. KhĂ´ng Ä‘Æ°a credential vĂ o chat, source, log, screenshot hoáº·c report.
6. TikTok reporting, Google managed sidecar, Meta backfill, RCX báº£y persona vĂ  CCX successor slices tiáº¿p tá»¥c Ä‘á»™c láº­p.

## 7. TĂ i liá»‡u nguá»“n

- [00 â€” Tá»•ng há»£p bĂ¡o cĂ¡o vĂ  báº±ng chá»©ng](00-bao-cao-va-bang-chung.md)
- [01 â€” Integrated execution/recovery register](01-execution-recovery-register.md)
- [02 â€” EPX backend/provider matrix](02-epx-backend-and-provider-matrix.md)
- [03 â€” RCX seven-persona matrix](03-rcx-7-persona-matrix.md)
- [04 â€” CCX domain RFC](04-ccx-domain-rfc.md)
- [05 â€” MarCom-OS absorption register](05-marcom-os-absorption-register.md)
- [06 â€” Provider intelligence and currency register](06-provider-intelligence-and-currency-register.md)
- [07 â€” ECDOE activation and live pilot package](07-ecdoe-activation-and-live-pilot-package.md)
- [Evidence manifest](evidence-manifest.json)

