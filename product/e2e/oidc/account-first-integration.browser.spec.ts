import { test, expect, type Page } from "@playwright/test";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";

const FRONTEND_DIST = path.resolve(__dirname, "../../../frontend/dist");
const SCREENSHOT_DIR = path.resolve(__dirname, "../../../docs/reports/external-v2-2026-12-15/screenshots");

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".json": "application/json",
};

function startStaticFrontendServer(): Promise<{ server: http.Server; baseUrl: string }> {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url ?? "/").split("?")[0];
      const rel = urlPath.replace(/^\/v1\/app\/?/, "");
      const candidate = path.join(FRONTEND_DIST, rel || "index.html");
      const filePath = fs.existsSync(candidate) && fs.statSync(candidate).isFile()
        ? candidate
        : path.join(FRONTEND_DIST, "index.html");
      const ext = path.extname(filePath);
      res.writeHead(200, { "Content-Type": MIME[ext] ?? "application/octet-stream" });
      fs.createReadStream(filePath).pipe(res);
    });
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : 4190;
      resolve({ server, baseUrl: `http://127.0.0.1:${port}` });
    });
  });
}

function buildCatalog() {
  const baseCaps = {
    authMethod: "oauth2" as const,
    accountDiscovery: true,
    resourceDiscovery: true,
    initialSync: true,
    incrementalSync: true,
    webhooks: false,
    historicalBackfill: true,
    read: true,
    write: false,
    reauthorization: true,
    disconnection: true,
    credentialRefresh: true,
  };
  return {
    workspaceId: "owner-live-commercial",
    environment: "pilot",
    completeness: "UNKNOWN",
    providers: [
      {
        id: "meta",
        name: "Meta Ads",
        scopeSummary: "Quảng cáo Facebook và Instagram",
        status: "AVAILABLE",
        liveConnectable: true,
        syntheticVerified: true,
        activeConnectionCount: 0,
        destinationModules: ["ads"],
        requirementsSummary: "System User Token hoặc OAuth",
        missingPrerequisites: [],
        nextAction: "Kết nối",
        connectors: [
          {
            connectorId: "meta-ads-mcp",
            providerId: "meta",
            displayName: "Meta Ads (Tài khoản quảng cáo)",
            version: "2.0.0",
            official: true,
            authStrategies: ["system-user-token"],
            executionMechanisms: ["graph-api"],
            runtimeLocation: "server",
            fields: [],
            status: "AVAILABLE",
            implemented: true,
            syntheticVerified: true,
            liveVerified: false,
            capabilities: baseCaps,
            prerequisites: [],
            syncExecutable: true,
          },
          {
            connectorId: "meta-ads-oauth",
            providerId: "meta",
            displayName: "Meta Ads OAuth",
            version: "2.0.0",
            official: true,
            authStrategies: ["oauth2-auth-code"],
            executionMechanisms: ["graph-api"],
            runtimeLocation: "server",
            fields: [],
            status: "AVAILABLE",
            implemented: true,
            syntheticVerified: true,
            liveVerified: false,
            capabilities: baseCaps,
            prerequisites: [],
            syncExecutable: true,
          },
        ],
      },
      {
        id: "pancake",
        name: "Pancake Chat",
        scopeSummary: "Hội thoại và chăm sóc khách hàng",
        status: "AVAILABLE",
        liveConnectable: true,
        syntheticVerified: true,
        activeConnectionCount: 0,
        destinationModules: ["inbox"],
        requirementsSummary: "User Access Token Pancake",
        missingPrerequisites: [],
        nextAction: "Kết nối",
        connectors: [
          {
            connectorId: "pancake-page-token-api",
            providerId: "pancake",
            displayName: "Pancake Chat",
            version: "2.0.0",
            official: true,
            authStrategies: ["api-key"],
            executionMechanisms: ["rest-api"],
            runtimeLocation: "server",
            fields: [],
            status: "AVAILABLE",
            implemented: true,
            syntheticVerified: true,
            liveVerified: false,
            capabilities: { ...baseCaps, authMethod: "provider-api-key" as const },
            prerequisites: [],
            syncExecutable: true,
          },
        ],
      },
      {
        id: "tiktok",
        name: "TikTok Ads",
        scopeSummary: "Chiến dịch quảng cáo TikTok",
        status: "AVAILABLE",
        liveConnectable: true,
        syntheticVerified: true,
        activeConnectionCount: 0,
        destinationModules: ["ads"],
        requirementsSummary: "Đăng nhập 1 chạm TikTok",
        missingPrerequisites: [],
        nextAction: "Kết nối",
        connectors: [
          {
            connectorId: "tiktok-ads-mcp",
            providerId: "tiktok",
            displayName: "TikTok Ads",
            version: "2.0.0",
            official: true,
            authStrategies: ["oauth2-pkce"],
            executionMechanisms: ["rest-api"],
            runtimeLocation: "server",
            fields: [],
            status: "AVAILABLE",
            implemented: true,
            syntheticVerified: true,
            liveVerified: false,
            capabilities: baseCaps,
            prerequisites: [],
            syncExecutable: true,
          },
        ],
      },
      {
        id: "google-ads",
        name: "Google Ads",
        scopeSummary: "Tài khoản và hiệu suất quảng cáo",
        status: "AVAILABLE",
        liveConnectable: true,
        syntheticVerified: true,
        activeConnectionCount: 0,
        destinationModules: ["ads"],
        requirementsSummary: "Google OAuth",
        missingPrerequisites: [],
        nextAction: "Kết nối",
        connectors: [
          {
            connectorId: "google-ads-oauth",
            providerId: "google-ads",
            displayName: "Google Ads",
            version: "2.0.0",
            official: true,
            authStrategies: ["oauth2-pkce"],
            executionMechanisms: ["rest-api"],
            runtimeLocation: "server",
            fields: [],
            status: "AVAILABLE",
            implemented: true,
            syntheticVerified: true,
            liveVerified: false,
            capabilities: baseCaps,
            prerequisites: [],
            syncExecutable: true,
          },
        ],
      },
    ],
  };
}

async function mountMockApi(
  page: Page,
  state: {
    accounts: Record<string, unknown>[];
    bindingsCalledWith: unknown[];
    syncCalledWith: unknown[];
    metaAuthPayload: unknown[];
    pancakeAuthPayload: unknown[];
    tiktokGrantResources: Record<string, unknown>[];
    googleGrantResources: Record<string, unknown>[];
  },
) {
  const metaEightAccounts = Array.from({ length: 8 }, (_, idx) => ({
    resourceId: `act_90000000${idx + 1}`,
    displayName: `North Start Ad Account #${idx + 1}`,
    resourceType: "ad_account",
    parentOrgName: idx < 4 ? "North Start Holdings BM" : "Sashi Academy BM",
    currency: "VND",
    timezone: "Asia/Ho_Chi_Minh",
    status: "ACTIVE",
    isQueryable: true,
    alreadyBound: false,
    capabilities: ["account_metadata", "campaigns", "daily_insights"],
  }));

  const pancakePages = [
    {
      resourceId: "page_101",
      displayName: "Sashi Academy Official",
      resourceType: "page",
      parentOrgName: "Pancake Workspace",
      status: "ACTIVE",
      isQueryable: true,
      alreadyBound: false,
      capabilities: ["pages", "conversations", "messages", "customers"],
    },
    {
      resourceId: "page_102",
      displayName: "North Start B2B Desk",
      resourceType: "page",
      parentOrgName: "Pancake Workspace",
      status: "ACTIVE",
      isQueryable: true,
      alreadyBound: false,
      capabilities: ["pages", "conversations", "messages", "customers"],
    },
    {
      resourceId: "page_103",
      displayName: "Legacy Archived Fan Page",
      resourceType: "page",
      parentOrgName: "Pancake Workspace",
      status: "INACTIVATED",
      isQueryable: false,
      unavailableReason: "Trang đang ở trạng thái tạm ngừng kích hoạt trên Pancake.",
      alreadyBound: false,
      capabilities: ["pages"],
    },
  ];

  await page.route("**/v1/**", async (route) => {
    const url = new URL(route.request().url());
    const pathname = url.pathname;
    const method = route.request().method();
    if (pathname.startsWith("/v1/app")) return route.continue();

    if (pathname === "/v1/auth/session") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          authenticated: true,
          hasMembership: true,
          csrfToken: "csrf-e2e-account-first",
          sourceIntegration: true,
          context: {
            workspaceId: "owner-live-commercial",
            workspaceName: "North Start Live Commercial Workspace",
            role: "admin",
            userId: "14dbd9ec-dbfe-41b1-9f44-33ebef3272c9",
            displayName: "Product Owner",
          },
          runtime: {
            version: "0.1.0",
            deploymentMode: "development",
            authMode: "oidc-local-idp",
            providerExecutionMode: "live",
            dataClassification: "real",
            buildSource: "build-artifact",
            buildSha: "account-first-e2e",
          },
        }),
      });
    }

    if (pathname === "/v1/integrations/catalog") {
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(buildCatalog()) });
    }

    if (pathname === "/v1/integrations/eligibility") {
      const mkEntry = (connectorId: string, platformFamily: string) => ({
        connectorId,
        platformFamily,
        capabilityId: connectorId,
        eligibility: "enabled_live",
        setup: "configured",
        authentication: "not_authenticated",
        resourceBinding: "unbound",
        sync: "idle",
        dataAvailability: "none",
        workspaceActiveConnectionCount: 0,
        workspaceSyntheticConnectionCount: 0,
        primaryBlocker: null,
      });
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          workspaceId: "owner-live-commercial",
          providerExecutionMode: "live",
          connectors: [
            mkEntry("meta-ads-mcp", "meta"),
            mkEntry("meta-ads-oauth", "meta"),
            mkEntry("pancake-page-token-api", "pancake"),
            mkEntry("tiktok-ads-mcp", "tiktok"),
            mkEntry("google-ads-oauth", "google-ads"),
          ],
          providers: [
            { id: "meta", eligible: true, liveConnectable: true, activeConnectionCount: 0 },
            { id: "pancake", eligible: true, liveConnectable: true, activeConnectionCount: 0 },
            { id: "tiktok", eligible: true, liveConnectable: true, activeConnectionCount: 0 },
            { id: "google-ads", eligible: true, liveConnectable: true, activeConnectionCount: 0 },
          ],
          workspaceConnections: [],
          connections: [],
        }),
      });
    }

    if (pathname === "/v1/integrations/mcp/profiles") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          profiles: [
            {
              connectorId: "meta-ads-mcp",
              providerFamily: "meta",
              configured: true,
              oauthConfigured: false,
              supportsDcr: false,
              supportsDirectToken: true,
              source: "direct_token_only",
            },
            {
              connectorId: "tiktok-ads-mcp",
              providerFamily: "tiktok",
              configured: true,
              oauthConfigured: true,
              supportsDcr: true,
              supportsDirectToken: true,
              source: "dcr_automatic",
            },
          ],
        }),
      });
    }

    if (pathname.match(/^\/v1\/integrations\/oauth\/[^/]+\/status$/)) {
      const isGoogle = pathname.includes("google-ads-oauth");
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          connectorId: isGoogle ? "google-ads-oauth" : "meta-ads-oauth",
          configured: isGoogle,
          mode: isGoogle ? "interactive_oauth" : "token_paste_only",
        }),
      });
    }

    if (pathname === "/v1/source-integrations/connections") {
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ items: [] }) });
    }
    if (pathname === "/v1/source-integrations/sync-health") {
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ items: [] }) });
    }
    if (pathname === "/v1/integrations/accounts" && method === "GET") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ items: state.accounts, accounts: state.accounts }),
      });
    }

    if (pathname === "/v1/integrations/accounts/authenticate-token" && method === "POST") {
      const body = JSON.parse(route.request().postData() ?? "{}");
      if (body.connectorId === "meta-ads-mcp") {
        state.metaAuthPayload.push(body);
        const acct = {
          id: "11111111-1111-4111-8111-111111111111",
          providerFamily: "meta",
          connectorId: "meta-ads-mcp",
          authStrategy: "direct_token",
          principalLabel: "Meta Business System User (8 tài khoản)",
          lifecycleState: "RESOURCE_SELECTION_REQUIRED",
          discoveredCount: 8,
          boundCount: 0,
          lastDiscoveredAt: "2026-12-16T04:10:00Z",
          lastSyncedAt: null,
        };
        state.accounts = [acct, ...state.accounts.filter((a) => a.id !== acct.id)];
        return route.fulfill({
          status: 201,
          contentType: "application/json",
          body: JSON.stringify({
            parentAccountId: acct.id,
            grantId: "direct-grant-meta-1",
            connectorId: "meta-ads-mcp",
            providerFamily: "meta",
            principalLabel: acct.principalLabel,
            lifecycleState: "RESOURCE_SELECTION_REQUIRED",
            resources: metaEightAccounts,
          }),
        });
      }
      if (body.connectorId === "pancake-page-token-api") {
        state.pancakeAuthPayload.push(body);
        const acct = {
          id: "22222222-2222-4222-8222-222222222222",
          providerFamily: "pancake",
          connectorId: "pancake-page-token-api",
          authStrategy: "direct_token",
          principalLabel: "Pancake Account Owner (3 Trang)",
          lifecycleState: "RESOURCE_SELECTION_REQUIRED",
          discoveredCount: 3,
          boundCount: 0,
          lastDiscoveredAt: "2026-12-16T04:11:00Z",
          lastSyncedAt: null,
        };
        state.accounts = [acct, ...state.accounts.filter((a) => a.id !== acct.id)];
        return route.fulfill({
          status: 201,
          contentType: "application/json",
          body: JSON.stringify({
            parentAccountId: acct.id,
            grantId: "direct-grant-pancake-1",
            connectorId: "pancake-page-token-api",
            providerFamily: "pancake",
            principalLabel: acct.principalLabel,
            lifecycleState: "RESOURCE_SELECTION_REQUIRED",
            resources: pancakePages,
          }),
        });
      }
    }

    if (pathname.match(/^\/v1\/integrations\/accounts\/[^/]+\/bindings$/) && method === "POST") {
      const accountId = pathname.split("/")[4];
      const body = JSON.parse(route.request().postData() ?? "{}");
      state.bindingsCalledWith.push({ accountId, ...body });
      const items = (body.resources ?? []) as { resourceId: string; resourceName?: string }[];
      state.accounts = state.accounts.map((a) =>
        a.id === accountId ? { ...a, boundCount: items.length, lifecycleState: "CONNECTED" } : a,
      );
      return route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({
          parentAccountId: accountId,
          grantId: "direct-grant-1",
          connectorId: accountId.startsWith("1111") ? "meta-ads-mcp" : "pancake-page-token-api",
          activated: items.map((r, i) => ({
            resourceId: r.resourceId,
            displayName: r.resourceName ?? r.resourceId,
            connectionId: `00000000-0000-4000-8000-0000000000${String(i + 1).padStart(2, "0")}`,
          })),
          failed: [],
        }),
      });
    }

    if (pathname.match(/^\/v1\/integrations\/accounts\/[^/]+\/sync$/) && method === "POST") {
      const accountId = pathname.split("/")[4];
      const body = JSON.parse(route.request().postData() ?? "{}");
      state.syncCalledWith.push({ accountId, ...body });
      const connIds = (body.connectionIds ?? []) as string[];
      const isScaleAccount = accountId === "44444444-4444-4444-8444-444444444444";
      return route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({
          parentAccountId: accountId,
          triggered: connIds.map((cid, i) => ({
            connectionId: cid,
            resourceId: `res_${i + 1}`,
            syncJobId: `job-${i + 1}`,
            state: isScaleAccount && i === 0 ? "RUNNING" : "COMPLETED",
            recordsAcquired: isScaleAccount && i === 0 ? 0 : 12,
            recordsPersisted: isScaleAccount && i === 0 ? 0 : 12,
          })),
          failed: [],
        }),
      });
    }

    if (pathname === "/v1/integrations/oauth/grants/mcp-grant-tiktok-25/discover" && method === "POST") {
      return route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({
          principalLabel: "TikTok Business Center (25 Advertisers)",
          discoveryState: "RESOURCE_SELECTION_REQUIRED",
          resources: state.tiktokGrantResources,
        }),
      });
    }

    if (pathname === "/v1/integrations/oauth/grants/mcp-grant-tiktok-25/activate-bulk" && method === "POST") {
      const body = JSON.parse(route.request().postData() ?? "{}");
      state.bindingsCalledWith.push({ grantId: "mcp-grant-tiktok-25", ...body });
      const items = (body.resources ?? []) as { resourceId: string; resourceName?: string }[];
      return route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({
          parentAccountId: "33333333-3333-4333-8333-333333333333",
          grantId: "mcp-grant-tiktok-25",
          connectorId: "tiktok-ads-mcp",
          activated: items.map((r, i) => ({
            resourceId: r.resourceId,
            displayName: r.resourceName ?? r.resourceId,
            connectionId: `33330000-0000-4000-8000-0000000000${String(i + 1).padStart(2, "0")}`,
          })),
          failed: [],
        }),
      });
    }

    if (pathname === "/v1/integrations/oauth/grants/mcp-grant-tiktok-125/discover" && method === "POST") {
      const resources125 = Array.from({ length: 125 }, (_, i) => ({
        resourceId: `7700000000000000${String(i + 1).padStart(3, "0")}`,
        displayName: `TikTok Scale Advertiser #${i + 1}`,
        resourceType: "advertiser",
        parentOrgName: "Scale Agency BC",
        currency: "VND",
        timezone: "Asia/Ho_Chi_Minh",
        status: "ACTIVE",
        isQueryable: true,
        alreadyBound: false,
        capabilities: ["advertisers", "campaigns", "reports"],
      }));
      return route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({
          principalLabel: "TikTok Business Center (125 Advertisers)",
          discoveryState: "RESOURCE_SELECTION_REQUIRED",
          resources: resources125,
        }),
      });
    }

    if (pathname === "/v1/integrations/oauth/grants/mcp-grant-tiktok-125/activate-bulk" && method === "POST") {
      const body = JSON.parse(route.request().postData() ?? "{}");
      state.bindingsCalledWith.push({ grantId: "mcp-grant-tiktok-125", ...body });
      const items = (body.resources ?? []) as { resourceId: string; resourceName?: string }[];
      return route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({
          parentAccountId: "44444444-4444-4444-8444-444444444444",
          grantId: "mcp-grant-tiktok-125",
          connectorId: "tiktok-ads-mcp",
          activated: items.map((r, i) => ({
            resourceId: r.resourceId,
            displayName: r.resourceName ?? r.resourceId,
            connectionId: `44440000-0000-4000-8000-00000000${String(state.bindingsCalledWith.length * 100 + i + 1).padStart(4, "0")}`,
          })),
          failed: [],
        }),
      });
    }

    if (pathname === "/v1/integrations/accounts/44444444-4444-4444-8444-444444444444/bindings" && method === "POST") {
      const body = JSON.parse(route.request().postData() ?? "{}");
      state.bindingsCalledWith.push({ accountId: "44444444-4444-4444-8444-444444444444", ...body });
      const items = (body.resources ?? []) as { resourceId: string; resourceName?: string }[];
      return route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({
          parentAccountId: "44444444-4444-4444-8444-444444444444",
          grantId: "mcp-grant-tiktok-125",
          connectorId: "tiktok-ads-mcp",
          activated: items.map((r, i) => ({
            resourceId: r.resourceId,
            displayName: r.resourceName ?? r.resourceId,
            connectionId: `44440000-0000-4000-8000-00000000${String(state.bindingsCalledWith.length * 100 + i + 1).padStart(4, "0")}`,
          })),
          failed: [],
        }),
      });
    }

    if (pathname === "/v1/integrations/accounts/44444444-4444-4444-8444-444444444444/sync" && method === "POST") {
      const body = JSON.parse(route.request().postData() ?? "{}");
      state.syncCalledWith.push({ accountId: "44444444-4444-4444-8444-444444444444", ...body });
      const connIds = (body.connectionIds ?? []) as string[];
      return route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({
          parentAccountId: "44444444-4444-4444-8444-444444444444",
          triggered: connIds.map((cid, i) => ({
            connectionId: cid,
            resourceId: `scale_${i + 1}`,
            syncJobId: `scale-job-${i + 1}`,
            state: i === 0 ? "RUNNING" : "COMPLETED",
            recordsAcquired: i === 0 ? 0 : 12,
            recordsPersisted: i === 0 ? 0 : 12,
          })),
          failed: [],
        }),
      });
    }

    if (pathname === "/v1/integrations/oauth/grants/oauth-grant-google-mcc/discover" && method === "POST") {
      return route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({
          principalLabel: "Google Ads MCC Agency",
          discoveryState: "RESOURCE_SELECTION_REQUIRED",
          resources: state.googleGrantResources,
        }),
      });
    }

    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ items: [] }) });
  });
}

test.describe("P0 Owner UAT Account-First 3-Stage Integration Center (§12, §23, §24)", () => {
  let server: http.Server;
  let baseUrl: string;

  test.beforeAll(async () => {
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
    const started = await startStaticFrontendServer();
    server = started.server;
    baseUrl = started.baseUrl;
  });

  test.afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  test("Meta 8-account direct token -> auto Stage 2 Resource Explorer -> bulk bind & sync all 8 + Pancake multi-page + TikTok 25 paginated + Google MCC", async ({ page }) => {
    const state = {
      accounts: [] as Record<string, unknown>[],
      bindingsCalledWith: [] as unknown[],
      syncCalledWith: [] as unknown[],
      metaAuthPayload: [] as unknown[],
      pancakeAuthPayload: [] as unknown[],
      tiktokGrantResources: Array.from({ length: 25 }, (_, i) => ({
        resourceId: `720000000000${String(i + 1).padStart(2, "0")}`,
        displayName: `TikTok Advertiser #${i + 1}`,
        resourceType: "advertiser",
        parentOrgName: "TikTok Agency BC",
        currency: "VND",
        timezone: "Asia/Ho_Chi_Minh",
        status: "STATUS_ENABLE",
        isQueryable: true,
        capabilities: ["advertiser_metadata", "campaigns", "daily_insights"],
      })),
      googleGrantResources: [
        {
          resourceId: "9001112222",
          displayName: "North Start MCC Manager",
          resourceType: "manager_account",
          manager: true,
          isQueryable: false,
          unavailableReason: "Tài khoản quản lý (MCC) — hãy chọn tài khoản con bên dưới.",
          capabilities: ["customer_hierarchy"],
        },
        {
          resourceId: "9001113333",
          displayName: "North Start Search Campaigns",
          resourceType: "customer_account",
          parentOrgName: "North Start MCC Manager",
          currency: "VND",
          isQueryable: true,
          capabilities: ["campaigns", "daily_insights"],
        },
      ],
    };

    await mountMockApi(page, state);

    // =========================================================================
    // 1. META ADS 8-ACCOUNT SCENARIO (§12) — Capturing Stage 1, Stage 2, Stage 3
    // =========================================================================
    await page.goto(`${baseUrl}/v1/app/#/integrations`);
    await expect(page.getByRole("button", { name: /Meta Ads/i }).first()).toBeVisible();
    await page.getByRole("button", { name: /Meta Ads/i }).first().click();

    // Stage 1: ONE active System User Token form, NO broken OAuth primary CTA, NO Ad Account ID input, NO MCP URL/header dropdown!
    await expect(page.getByTestId("account-auth-token-input")).toBeVisible();
    await expect(page.getByTestId("account-oauth-start-btn")).toHaveCount(0);
    await expect(page.locator("select")).toHaveCount(0);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, "stage1-meta-account-auth.png"), fullPage: true });

    // Paste 1 token -> submit -> MUST auto-advance to Stage 2 Resource Explorer with all 8 Meta accounts!
    await page.getByTestId("account-auth-token-input").fill("EAA_FABRICATED_META_SYSTEM_USER_TOKEN_8_ACCTS");
    await page.getByTestId("account-auth-submit-btn").click();

    await expect(page.getByTestId("resource-explorer-step")).toBeVisible();
    await expect(page.getByTestId("explorer-account-badge")).toContainText("Đã tìm thấy 8 nguồn dữ liệu");
    // ZERO single-select <select> dropdowns!
    await expect(page.locator("select")).toHaveCount(0);
    await expect(page.getByText("North Start Holdings BM")).toBeVisible();
    await expect(page.getByText("Sashi Academy BM")).toBeVisible();
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, "stage2-meta-8-accounts-explorer.png"), fullPage: true });

    // Search filter preserves selection across all 8 accounts!
    await page.getByTestId("multi-resource-select-all").click();
    await page.getByTestId("explorer-confirm-sync-btn").click();

    // Stage 3: Confirm & Sync summary shows all 8 activated & synced!
    await expect(page.getByTestId("done-resource-list")).toBeVisible();
    await expect(page.getByTestId("done-resource-list")).toContainText("North Start Ad Account #8");
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, "stage3-meta-8-accounts-done.png"), fullPage: true });

    expect(state.metaAuthPayload).toHaveLength(1);
    expect((state.bindingsCalledWith[0] as { resources: unknown[] }).resources).toHaveLength(8);
    expect((state.syncCalledWith[0] as { connectionIds: unknown[] }).connectionIds).toHaveLength(8);

    // Close wizard -> verify ParentAccountsStrip renders the connected parent account (`res.items`)!
    await page.getByRole("button", { name: /Hoàn tất|Đóng/i }).first().click();
    await page.getByRole("tab", { name: /Kết nối của tôi/i }).click();
    await expect(page.getByText("Meta Business System User (8 tài khoản)")).toBeVisible();

    // =========================================================================
    // 2. PANCAKE CHAT MULTI-PAGE SCENARIO (2 active + 1 inactivated disabled)
    // =========================================================================
    await page.getByRole("tab", { name: /Khám phá/i }).click();
    await page.getByRole("button", { name: /Pancake Chat/i }).first().click();

    await expect(page.getByTestId("account-auth-token-input")).toBeVisible();
    await page.getByTestId("account-auth-token-input").fill("PANCAKE_FABRICATED_USER_TOKEN_3_PAGES");
    await page.getByTestId("account-auth-submit-btn").click();

    await expect(page.getByTestId("resource-explorer-step")).toBeVisible();
    await expect(page.getByTestId("explorer-account-badge")).toContainText("Đã tìm thấy 3 nguồn dữ liệu");
    await expect(page.getByTestId("resource-checkbox-page_103")).toBeDisabled();
    await page.getByTestId("multi-resource-select-all").click();
    await page.getByTestId("explorer-confirm-sync-btn").click();
    await expect(page.getByTestId("done-resource-list")).toContainText("Sashi Academy Official");
    expect((state.bindingsCalledWith[1] as { resources: unknown[] }).resources).toHaveLength(2);

    // =========================================================================
    // 3. TIKTOK 25-ADVERTISER PAGINATED OAUTH CALLBACK SCENARIO
    // =========================================================================
    await page.goto("about:blank");
    await page.goto(`${baseUrl}/v1/app/#/integrations?mcpGrant=mcp-grant-tiktok-25&connectorId=tiktok-ads-mcp`);
    await expect(page.getByTestId("resource-explorer-step")).toBeVisible();
    await expect(page.getByTestId("explorer-account-badge")).toContainText("Đã tìm thấy 25 nguồn dữ liệu");
    await page.getByTestId("multi-resource-select-all").click();
    await page.getByTestId("explorer-confirm-sync-btn").click();
    await expect(page.getByTestId("done-resource-list")).toBeVisible();
    expect((state.bindingsCalledWith[2] as { resources: unknown[] }).resources).toHaveLength(25);

    // =========================================================================
    // 4. GOOGLE ADS MCC HIERARCHY (Manager disabled, child selectable)
    // =========================================================================
    await page.goto("about:blank");
    await page.goto(`${baseUrl}/v1/app/#/integrations?oauthGrant=oauth-grant-google-mcc&connectorId=google-ads-oauth`);
    await expect(page.getByTestId("resource-explorer-step")).toBeVisible();
    await expect(page.getByTestId("resource-checkbox-9001112222")).toBeDisabled();
    await expect(page.getByTestId("resource-checkbox-9001113333")).toBeEnabled();

    // =========================================================================
    // 5. SCALE > 50 RESOURCES (125 ADVERTISERS AUTO-BATCHED 50+50+25) + 365D HISTORY + TRUTHFUL RUNNING STATUS (§7–§9)
    // =========================================================================
    const bindCountBefore125 = state.bindingsCalledWith.length;
    await page.goto("about:blank");
    await page.goto(`${baseUrl}/v1/app/#/integrations?mcpGrant=mcp-grant-tiktok-125&connectorId=tiktok-ads-mcp`);
    await expect(page.getByTestId("resource-explorer-step")).toBeVisible();
    await expect(page.getByTestId("explorer-account-badge")).toContainText("Đã tìm thấy 125 nguồn dữ liệu");
    // Verify flexible history controls exist: 365d, custom range, and all available
    await expect(page.getByTestId("sync-window-365")).toBeVisible();
    await expect(page.getByTestId("sync-window-custom")).toBeVisible();
    await expect(page.getByTestId("sync-window-all")).toBeVisible();
    await page.getByTestId("sync-window-365").click();
    await page.getByTestId("multi-resource-select-all").click();
    await page.getByTestId("explorer-confirm-sync-btn").click();
    await expect(page.getByTestId("done-resource-list")).toBeVisible();
    // 125 resources must automatically partition into 3 sequential batches (50 + 50 + 25)
    const scaleBatches = state.bindingsCalledWith.slice(bindCountBefore125) as { resources: unknown[] }[];
    expect(scaleBatches.map((b) => b.resources.length)).toEqual([50, 50, 25]);
    // Because some jobs are RUNNING, Stage 3 headline MUST NOT falsely claim "hoàn tất đồng bộ"
    await expect(page.getByTestId("done-status-headline")).toContainText("Đang đồng bộ");
    await expect(page.getByTestId("done-truthful-counts")).toBeVisible();
  });
});
