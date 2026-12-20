import { expect, test, type Page } from "@playwright/test";

async function signIn(page: Page, account: string) {
  await page.goto("operator");
  await page.locator("#signin").click();
  await expect(page).toHaveURL(/127\.0\.0\.1:3411\/authorize/);
  await page.getByLabel("Account").selectOption(account);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.locator("#session-status")).toHaveText("Signed in.");
}

async function api(page: Page, path: string, init: RequestInit = {}) {
  return page.evaluate(
    async ({ path, init }) => {
      const session = await (await fetch("/v1/auth/session")).json();
      const response = await fetch(path, {
        ...init,
        credentials: "same-origin",
        headers: {
          ...(init.body
            ? {
                "content-type": "application/json",
                "X-CSRF-Token": session.csrfToken,
              }
            : {}),
          ...(init.headers ?? {}),
        },
      });
      return { status: response.status, body: await response.json() };
    },
    { path, init },
  );
}

test.skip(
  !process.env.NATIVE_CRM_E2E,
  "run with playwright.native-crm.config.ts",
);

test("React Native CRM independent business journeys (B, E, G) against real PostgreSQL with zero external CRM", async ({
  page,
}) => {
  // 1. Sign in as admin via OIDC same-tab login -> open Settings (#/settings)
  await signIn(page, "admin");
  await page.goto("app/#/settings");

  // Verify Guided Onboarding card & Progressive Disclosure 3-tier CRM Config panel (Tab 3: Cấu hình CRM)
  await expect(page.getByTestId("workspace-onboarding-card")).toBeVisible();
  await page.getByTestId("settings-tab-crm").click();
  await expect(page.getByTestId("crm-workspace-config-panel")).toBeVisible();
  await expect(page.getByTestId("crm-config-tier1-tab")).toBeVisible();
  await expect(page.getByTestId("crm-config-tier2-tab")).toBeVisible();
  await expect(page.getByTestId("crm-config-tier3-tab")).toBeVisible();

  // Apply Education Telesales starter kit via Tier 1
  const applyEduBtn = page.getByTestId("apply-starter-kit-education_telesales_sashi");
  await expect(applyEduBtn).toBeVisible();
  await applyEduBtn.click();
  await expect(page.getByRole("status").filter({ hasText: /education_telesales_sashi/i })).toBeVisible();

  // Tier 2: Create a custom field, then Tier 3: preview impact & publish versioned config
  await page.getByTestId("crm-config-tier2-tab").click();
  await expect(page.getByTestId("crm-custom-fields-editor")).toBeVisible();
  await page.getByTestId("new-custom-field-key").fill("placement_score");
  await page.getByTestId("new-custom-field-label").fill("Placement Score");
  await page.getByTestId("new-custom-field-type").selectOption("number");
  await page.getByTestId("add-custom-field-btn").click();
  await expect(page.getByTestId("custom-field-row-placement_score")).toBeVisible();

  await page.getByTestId("crm-config-tier3-tab").click();
  await page.getByTestId("preview-config-impact-btn").click();
  await expect(page.getByTestId("config-impact-preview-result")).toBeVisible();
  await expect(page.getByTestId("config-impact-preview-result")).toContainText(/An toàn để phát hành/i);
  await page.getByTestId("publish-config-btn").click();
  await expect(page.getByRole("status").filter({ hasText: /lưu lịch sử không ghi đè|append-only version history/i })).toBeVisible();
  await expect(page.getByTestId("config-version-history")).toContainText("education_telesales_sashi");

  // 2. Navigate to Leads -> Create Lead (#/leads/create), submit intake with dynamic profile fields -> open Lead Detail Cockpit
  await page.goto("app/#/leads/create");
  const isRealIntakeUi = await page.getByTestId("real-lead-intake-page").isVisible().catch(() => false);
  let createdLeadId = "";

  if (isRealIntakeUi) {
    await page.locator("#intake-display-name").fill("Tran Minh Khang");
    await page.locator("#intake-phone").fill("0901234567");
    await page.locator("#intake-utterance").fill("Can tu van lo trinh JLPT N3 buoi toi.");
    await page.getByTestId("intake-cf-placement_score").fill("0");
    await page.getByTestId("intake-create-deal-checkbox").check();
    await page.locator("#intake-expected-value").fill("12000000");
    await page.getByTestId("intake-submit-btn").click();
    await expect(page.getByTestId("intake-success-card")).toBeVisible();
    await page.getByRole("link", { name: /Mở hồ sơ Lead/i }).click();
    await expect(page).toHaveURL(/#\/leads\/[0-9a-f-]+\/show/i);
    createdLeadId = page.url().match(/\/leads\/([0-9a-f-]+)\/show/i)?.[1] ?? "";
  } else {
    // In DEPLOYMENT_MODE=test, #/leads/create renders synthetic intake; exercise it AND real Native CRM intake API with dynamic custom fields
    await expect(page.getByRole("heading", { name: /Tạo khách tiềm năng/i })).toBeVisible();
    const intake = await api(page, "/v1/crm/intake", {
      method: "POST",
      body: JSON.stringify({
        intakeMode: "manual_capture",
        displayName: "Tran Minh Khang",
        sourceChannel: "walk_in",
        phone: "0901234567",
        email: "khang@example.com",
        utterance: "Can tu van lo trinh JLPT N3 buoi toi.",
        customFieldValues: { placement_score: 0, current_level: "N5" },
        createDeal: true,
        expectedValueMinor: 12000000,
      }),
    });
    expect(intake.status).toBe(201);
    createdLeadId = intake.body.leadId as string;
    await page.goto(`app/#/leads/${createdLeadId}/show`);
  }

  expect(createdLeadId).toMatch(/^[0-9a-f-]{36}$/i);

  // Verify Lead Detail Cockpit (LeadCareCockpitBar) & PostgreSQL readback
  const cockpit = page.getByTestId("lead-care-cockpit-bar");
  await expect(cockpit).toBeVisible();
  await expect(cockpit).toContainText("Tran Minh Khang");
  await expect(cockpit.getByTestId("cockpit-move-stage-btn")).toBeVisible();

  const ctxReadback = await api(page, `/v1/crm/leads/${createdLeadId}/context`);
  expect(ctxReadback.status).toBe(200);
  expect(ctxReadback.body.extension?.customFieldValues?.placement_score).toBe(0);
  expect(ctxReadback.body.deals.length).toBeGreaterThanOrEqual(1);

  // 3. Navigate to Pipeline (#/pipeline) -> verify configurable stages & ADR-008 Forecast banner
  await page.goto("app/#/pipeline");
  await expect(page.getByTestId("education-pipeline-page")).toBeVisible();
  await expect(page.getByTestId("education-kanban-board")).toBeVisible();
  await expect(page.getByTestId("adr008-forecast-badge")).toContainText(
    /Dự báo Pipeline.*≠.*Doanh thu xác thực/i,
  );
  await expect(page.getByTestId("education-kanban-board")).toContainText("Tran Minh Khang");

  // 4. Navigate to Customer 360 (#/customers) -> create Customer 360 -> 1-click Repeat-Purchase episode
  await page.goto("app/#/customers");
  await expect(page.getByTestId("customer-directory-page")).toBeVisible();

  await page.getByTestId("create-customer-btn").click();
  await page.locator("#cust-name").fill("Nguyen Thi Lan");
  await page.locator("#cust-phone").fill("0988777666");
  await page.locator("#cust-email").fill("lan@example.com");
  await page.getByRole("button", { name: "Tạo Khách hàng 360" }).last().click();
  await expect(page.getByRole("status").filter({ hasText: /Khách hàng 360/i })).toBeVisible();
  await expect(page.getByText("Nguyen Thi Lan")).toBeVisible();

  // Trigger 1-click Repeat-Purchase episode for the created customer
  const repeatBtn = page.locator('[data-testid^="repeat-episode-btn-"]').first();
  await expect(repeatBtn).toBeVisible();
  const repeatTestId = (await repeatBtn.getAttribute("data-testid")) ?? "";
  const customerId = repeatTestId.replace("repeat-episode-btn-", "");
  await repeatBtn.click();

  await expect(page.getByTestId("repeat-episode-dialog")).toBeVisible();
  await page.locator("#repeat-episode-value").fill("15000000");
  await page.locator("#repeat-episode-reason").fill("Hoc vien hoan thanh N4, dang ky lo trinh N3");
  await page.locator("#repeat-episode-utterance").fill("Phu huynh nhan Zalo dang ky khoa tiep theo");
  await page.getByTestId("repeat-episode-submit-btn").click();
  await expect(page.getByRole("status").filter({ hasText: /không tự động gộp hồ sơ/i })).toBeVisible();

  // Verify PostgreSQL persistence: Customer 360 now has linked repeat Lead & Deal without overwriting history
  const customerDetail = await api(page, `/v1/crm/customers/${customerId}`);
  expect(customerDetail.status).toBe(200);
  expect(customerDetail.body.linkedLeadIds.length).toBeGreaterThanOrEqual(1);
  expect(customerDetail.body.deals.length).toBeGreaterThanOrEqual(1);
  expect(customerDetail.body.deals[0].episodeKind).toBe("repeat_purchase");

  // 5. Navigate to Reports (#/reports) -> verify all 4 Commercial Funnel Report cards render cleanly
  await page.goto("app/#/reports");
  await expect(page.getByTestId("commercial-funnel-reports-panel")).toBeVisible();
  await expect(page.getByTestId("funnel-adr008-truth-banner")).toContainText(
    /Dự báo Pipeline.*≠.*Doanh thu xác thực/i,
  );
  await expect(page.getByTestId("report-funnel-conversion")).toBeVisible();
  await expect(page.getByTestId("report-funnel-conversion")).toContainText(/Tỷ lệ chuyển đổi|Funnel Conversion/);
  await expect(page.getByTestId("report-funnel-status")).toBeVisible();
  await expect(page.getByTestId("report-funnel-status")).toContainText(/Phân bổ theo giai đoạn|Funnel Status/);
  await expect(page.getByTestId("report-status-occurrence")).toBeVisible();
  await expect(page.getByTestId("report-status-occurrence")).toContainText(/Biến động trạng thái|Status Occurrence/);
  await expect(page.getByTestId("report-remaining-status")).toBeVisible();
  await expect(page.getByTestId("report-remaining-status")).toContainText(/Cơ hội còn mở|Remaining Status/);
});
