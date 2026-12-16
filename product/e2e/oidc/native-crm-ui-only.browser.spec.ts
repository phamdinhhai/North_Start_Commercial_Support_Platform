import { readFile } from "node:fs/promises";
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";

const BASE_URL = "http://127.0.0.1:3410/v1/";

async function openSignedInRole(
  browser: Browser,
  account: "bystander" | "owner" | "recipient" | "foreign",
): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({ baseURL: BASE_URL, acceptDownloads: true });
  const page = await context.newPage();
  await page.goto("operator");
  await page.locator("#signin").click();
  await expect(page).toHaveURL(/127\.0\.0\.1:3411\/authorize/);
  await page.getByLabel("Account").selectOption(account);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.locator("#session-status")).toHaveText("Signed in.");
  return { context, page };
}

async function readOwnUserIdFromSettingsUi(page: Page): Promise<string> {
  await page.goto("app/#/settings");
  const advancedSummary = page.locator("details summary", { hasText: /Quản trị kỹ thuật/i }).first();
  await advancedSummary.waitFor({ state: "visible" });
  await advancedSummary.click();
  await expect(page.getByTestId("logout-boundary-card")).toBeVisible();
  const userValue = page.getByTestId("technical-user-id");
  await expect(userValue).toBeVisible();
  const userId = (await userValue.innerText()).trim();
  expect(userId.length).toBeGreaterThan(0);
  return userId;
}

async function submitLeadCommandDialog(page: Page): Promise<void> {
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: /^Ghi nhận$/i }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("status").filter({ hasText: /Đã ghi nhận thay đổi|Đã ghi nhận vào PostgreSQL/i })).toBeVisible();
}

test.skip(
  !process.env.NATIVE_CRM_UI_ONLY_E2E,
  "run with playwright.native-crm-ui-only.config.ts",
);

test("Mandatory UI-only Native CRM business lifecycle across Manager, Sales, and RBAC isolation (ZERO API fallback)", async ({
  browser,
}) => {
  const sessions: BrowserContext[] = [];
  try {
    // Open isolated OIDC-authenticated browser contexts for Manager, two Sales users, and a cross-workspace user.
    const manager = await openSignedInRole(browser, "bystander");
    const salesOwner = await openSignedInRole(browser, "owner");
    const otherSales = await openSignedInRole(browser, "recipient");
    const foreignUser = await openSignedInRole(browser, "foreign");
    sessions.push(manager.context, salesOwner.context, otherSales.context, foreignUser.context);

    // Resolve Sales owner's internal userId strictly via Settings UI (zero direct API fetch).
    const salesOwnerUserId = await readOwnUserIdFromSettingsUi(salesOwner.page);

    // -------------------------------------------------------------------------
    // 1. Manager UI: Create Customer 360 -> reload -> confirm durable persistence
    // -------------------------------------------------------------------------
    await manager.page.goto("app/#/customers");
    await expect(manager.page.getByTestId("customer-directory-page")).toBeVisible();
    await manager.page.getByTestId("create-customer-btn").click();
    await manager.page.locator("#cust-name").fill("Pham Minh Thu");
    await manager.page.locator("#cust-phone").fill("0912345678");
    await manager.page.locator("#cust-email").fill("minhthu@example.com");
    await manager.page.locator("#cust-zalo").fill("zalo-minhthu");
    await manager.page.getByRole("button", { name: "Tạo Khách hàng 360" }).last().click();
    await expect(manager.page.getByRole("status").filter({ hasText: /Khách hàng 360/i })).toBeVisible();
    await expect(manager.page.getByText("Pham Minh Thu")).toBeVisible();

    await manager.page.reload();
    await expect(manager.page.getByTestId("customer-directory-page")).toBeVisible();
    const customerCard = manager.page.locator('[data-testid^="customer-card-"]', { hasText: "Pham Minh Thu" }).first();
    await expect(customerCard).toBeVisible();
    await expect(customerCard).toContainText("+8491***678");
    await expect(customerCard).toContainText("mi***@example.com");
    const customerCardTestId = (await customerCard.getAttribute("data-testid")) ?? "";
    const customerId = customerCardTestId.replace("customer-card-", "");
    expect(customerId.length).toBeGreaterThan(0);

    // -------------------------------------------------------------------------
    // 2. Manager UI: Create Lead + Deal via real LeadCreate form -> open LeadDetail
    // -------------------------------------------------------------------------
    await manager.page.goto("app/#/leads/create");
    await expect(manager.page.getByTestId("real-lead-intake-page")).toBeVisible();
    await manager.page.locator("#intake-display-name").fill("Le Hoang Nam");
    await manager.page.locator("#intake-source-channel").selectOption("hotline");
    await manager.page.locator("#intake-phone").fill("0933445566");
    await manager.page.locator("#intake-email").fill("hoangnam@example.com");
    await manager.page
      .locator("#intake-utterance")
      .fill("Khach goi hotline hoi goi tu van chuyen sau trong thang nay.");
    await manager.page.getByTestId("intake-cf-expected_budget").fill("25000000");
    await manager.page.getByTestId("intake-cf-decision_timeline").selectOption("This Month");
    await manager.page.getByTestId("intake-create-deal-checkbox").check();
    await manager.page.locator("#intake-expected-value").fill("25000000");
    await manager.page.getByTestId("intake-submit-btn").click();

    await expect(manager.page.getByTestId("intake-success-card")).toBeVisible();
    await manager.page.getByRole("link", { name: /Mở hồ sơ Lead/i }).click();
    await expect(manager.page).toHaveURL(/#\/leads\/[0-9a-f-]+\/show/i);
    const createdLeadId = manager.page.url().match(/\/leads\/([0-9a-f-]+)\/show/i)?.[1] ?? "";
    expect(createdLeadId).toMatch(/^[0-9a-f-]{36}$/i);

    await expect(manager.page.getByTestId("lead-care-cockpit-bar")).toBeVisible();
    await expect(manager.page.getByTestId("lead-care-cockpit-bar")).toContainText("Le Hoang Nam");
    await expect(manager.page.getByTestId("lead-crm-context-panel")).toBeVisible();
    await expect(manager.page.getByTestId("lead-crm-context-panel")).toContainText("25000000");
    await expect(manager.page.getByTestId("lead-crm-context-panel")).toContainText("This Month");

    // Manager enriches qualification context and hands off to Sales owner via UI.
    await manager.page.getByRole("button", { name: /Bổ sung/i }).click();
    await manager.page.locator("#text").fill("Manager da xac nhan nhu cau goi chuyen sau, ngan sach 25 trieu.");
    await manager.page.locator("#reason").fill("Cap nhat ngu canh tiep nhan truoc ban giao");
    await submitLeadCommandDialog(manager.page);
    await expect(manager.page.getByText("Manager da xac nhan nhu cau goi chuyen sau, ngan sach 25 trieu.")).toBeVisible();

    await manager.page.getByRole("button", { name: /Bàn giao Sales/i }).click();
    await manager.page.locator("#recipient").selectOption(salesOwnerUserId);
    await manager.page.locator("#context").fill("Khach goi hotline, uu tien tu van trong tuan nay.");
    await manager.page.locator("#action").fill("Goi xac nhan lo trinh voi Le Hoang Nam");
    await manager.page.locator("#reason").fill("Ban giao cho Sales phu trach cham soc");
    await submitLeadCommandDialog(manager.page);

    // -------------------------------------------------------------------------
    // 3. Sales UI: Lead Cockpit (LeadDetail) full lifecycle -> reload readback
    // -------------------------------------------------------------------------
    await salesOwner.page.goto(`app/#/leads/${createdLeadId}/show`);
    await expect(salesOwner.page.getByTestId("lead-care-cockpit-bar")).toBeVisible();
    await expect(salesOwner.page.getByTestId("lead-care-cockpit-bar")).toContainText("Le Hoang Nam");

    // 3a. Accept handoff in Work tab (New -> Accepted, ownership transfers to Sales owner)
    await salesOwner.page.getByRole("tab", { name: /Công việc/i }).click();
    await salesOwner.page.getByRole("button", { name: /Nhận bàn giao/i }).click();
    await salesOwner.page.locator("#reason").fill("Sales tiep nhan phu trach ho so Le Hoang Nam");
    await submitLeadCommandDialog(salesOwner.page);
    await expect(salesOwner.page.getByRole("button", { name: /Bắt đầu liên hệ/i })).toBeVisible();

    // 3b. Advance to Contacting and record Activity / Contact attempt
    await salesOwner.page.getByRole("button", { name: /Bắt đầu liên hệ/i }).click();
    await salesOwner.page.locator("#reason").fill("Bat dau goi tu van lan dau");
    await submitLeadCommandDialog(salesOwner.page);
    await expect(salesOwner.page.getByRole("button", { name: /Chuyển sang theo dõi/i })).toBeVisible();

    await salesOwner.page.getByRole("tab", { name: /^Ngữ cảnh$/i }).click();
    await salesOwner.page.getByRole("button", { name: /Ghi nhận liên hệ/i }).click();
    await salesOwner.page.locator("#channel").selectOption("phone");
    await salesOwner.page.locator("#claimedResult").selectOption("reached");
    await salesOwner.page.locator("#followUpImplication").fill("Gui de xuat chi tiet va hen goi chot lich");
    await salesOwner.page.locator("#reason").fill("Da goi dien trao doi 15 phut voi khach");
    await submitLeadCommandDialog(salesOwner.page);
    await expect(salesOwner.page.getByText("Da goi dien trao doi 15 phut voi khach")).toBeVisible();

    // 3c. Update qualification / commercial context note as Sales owner
    await salesOwner.page.getByRole("button", { name: /Bổ sung/i }).click();
    await salesOwner.page
      .locator("#text")
      .fill("Qualification: khach du ngan sach 25 trieu, chot tham gia trong thang nay.");
    await salesOwner.page.locator("#reason").fill("Cap nhat ket qua qualification sau cuoc goi");
    await submitLeadCommandDialog(salesOwner.page);
    await expect(
      salesOwner.page.getByText("Qualification: khach du ngan sach 25 trieu, chot tham gia trong thang nay."),
    ).toBeVisible();

    // 3d. Schedule Follow-up work item and complete it
    await salesOwner.page.getByRole("button", { name: /Tạo công việc/i }).click();
    await salesOwner.page.locator("#action").fill("Goi xac nhan ky hop dong voi Le Hoang Nam");
    await salesOwner.page.locator("#dueAt").fill("2027-06-15T10:30");
    await salesOwner.page.locator("#reason").fill("Len lich follow-up sau khi gui bao gia");
    await submitLeadCommandDialog(salesOwner.page);

    await salesOwner.page.getByRole("tab", { name: /Công việc/i }).click();
    const followUpCard = salesOwner.page
      .getByRole("tabpanel")
      .locator('[data-slot="card"]', { hasText: "Goi xac nhan ky hop dong voi Le Hoang Nam" })
      .first();
    await expect(followUpCard).toBeVisible();
    await followUpCard.getByRole("button", { name: /^Hoàn thành$/i }).click();
    await salesOwner.page
      .locator("#declaration")
      .fill("Da hoan thanh cuoc goi xac nhan va nhan dong y dang ky tu khach.");
    await salesOwner.page.locator('input[name="confirmed"]').check();
    await submitLeadCommandDialog(salesOwner.page);
    await expect(followUpCard).toContainText(/Đã hoàn thành|completed/i);

    // 3e. Advance to Follow-up and record Won outcome
    await salesOwner.page.getByRole("button", { name: /Chuyển sang theo dõi/i }).click();
    await salesOwner.page.locator("#reason").fill("Chuyen sang theo doi chot ket qua");
    await submitLeadCommandDialog(salesOwner.page);

    await salesOwner.page.getByRole("button", { name: /Ghi nhận kết quả/i }).click();
    await salesOwner.page.locator("#value").selectOption("Won");
    await salesOwner.page.locator("#reason").fill("Khach da xac nhan dang ky goi tu van 25 trieu");
    await submitLeadCommandDialog(salesOwner.page);

    // 3f. Durable reload readback on LeadDetail
    await salesOwner.page.reload();
    await expect(salesOwner.page.getByTestId("lead-care-cockpit-bar")).toBeVisible();
    await expect(
      salesOwner.page.getByText("Qualification: khach du ngan sach 25 trieu, chot tham gia trong thang nay."),
    ).toBeVisible();
    await expect(salesOwner.page.getByText("Da goi dien trao doi 15 phut voi khach")).toBeVisible();
    await expect(salesOwner.page.getByText("Khach da xac nhan dang ky goi tu van 25 trieu")).toBeVisible();
    await salesOwner.page.getByRole("tab", { name: /Công việc/i }).click();
    await expect(
      salesOwner.page
        .getByRole("tabpanel")
        .locator('[data-slot="card"]', { hasText: "Goi xac nhan ky hop dong voi Le Hoang Nam" })
        .first(),
    ).toContainText(/Đã hoàn thành|completed/i);

    // -------------------------------------------------------------------------
    // 4. Sales UI: Move Pipeline Stage via EducationPipelinePage + StageTransitionDialog -> reload
    // -------------------------------------------------------------------------
    await salesOwner.page.goto("app/#/pipeline");
    await expect(salesOwner.page.getByTestId("education-pipeline-page")).toBeVisible();
    await expect(salesOwner.page.getByTestId("education-kanban-board")).toBeVisible();
    const newStageCol = salesOwner.page.getByTestId("pipeline-stage-new_inquiry");
    const qualifiedStageCol = salesOwner.page.getByTestId("pipeline-stage-qualified");
    await expect(newStageCol).toContainText("Le Hoang Nam");

    await newStageCol.locator('[title="Chuyển tầng / Delay / Cancel"]').first().click();
    await expect(salesOwner.page.getByTestId("stage-transition-dialog")).toBeVisible();
    await salesOwner.page.locator("#stage-transition-target").selectOption("qualified");
    await salesOwner.page
      .locator("#stage-transition-reason")
      .fill("Sales chuyen tang Qualified sau khi khai thac nhu cau");
    await salesOwner.page.getByTestId("stage-transition-submit").click();
    await expect(salesOwner.page.getByTestId("stage-transition-dialog")).toBeHidden();
    await expect(qualifiedStageCol).toContainText("Le Hoang Nam");

    await salesOwner.page.reload();
    await expect(salesOwner.page.getByTestId("education-kanban-board")).toBeVisible();
    await expect(salesOwner.page.getByTestId("pipeline-stage-qualified")).toContainText("Le Hoang Nam");
    await expect(salesOwner.page.getByTestId("pipeline-stage-new_inquiry")).not.toContainText("Le Hoang Nam");

    // Verify Sales role can also create a Lead directly via LeadCreate UI (zero API fallback)
    await salesOwner.page.goto("app/#/leads/create");
    await expect(salesOwner.page.getByTestId("real-lead-intake-page")).toBeVisible();
    await salesOwner.page.locator("#intake-display-name").fill("Tran Quoc Bao");
    await salesOwner.page.locator("#intake-phone").fill("0944556677");
    await salesOwner.page.locator("#intake-utterance").fill("Sales tiep nhan truc tiep khach quan tam goi tieu chuan.");
    await salesOwner.page.getByTestId("intake-submit-btn").click();
    await expect(salesOwner.page.getByTestId("intake-success-card")).toBeVisible();
    await salesOwner.page.getByRole("link", { name: /Mở hồ sơ Lead/i }).click();
    await expect(salesOwner.page.getByRole("heading", { name: "Tran Quoc Bao" })).toBeVisible();
    await expect(salesOwner.page.getByTestId("lead-care-cockpit-bar")).toBeVisible();

    // -------------------------------------------------------------------------
    // 5. Manager UI: Repeat-Purchase Episodes via CustomerDirectoryPage -> prior records preserved
    // -------------------------------------------------------------------------
    await manager.page.goto("app/#/customers");
    await expect(manager.page.getByTestId("customer-directory-page")).toBeVisible();
    const repeatBtn = manager.page.getByTestId(`repeat-episode-btn-${customerId}`);
    await expect(repeatBtn).toBeVisible();

    // Episode 1 (repeat_purchase)
    await repeatBtn.click();
    await expect(manager.page.getByTestId("repeat-episode-dialog")).toBeVisible();
    await manager.page.locator("#repeat-episode-value").fill("18000000");
    await manager.page.locator("#repeat-episode-title").fill("Co hoi tai mua dot 1 — Pham Minh Thu");
    await manager.page.locator("#repeat-episode-reason").fill("Khach hang mua bo sung goi nang cao dot 1");
    await manager.page.locator("#repeat-episode-utterance").fill("Khach nhan Zalo dat them goi dot 1");
    await manager.page.getByTestId("repeat-episode-submit-btn").click();
    const statusBanner = manager.page.getByRole("status").filter({ hasText: /không tự động gộp hồ sơ/i });
    await expect(statusBanner).toBeVisible();
    const firstEpisodeLeadId = (await statusBanner.innerText()).match(/Lead\s+([0-9a-f-]{36})/i)?.[1] ?? "";
    expect(firstEpisodeLeadId).toMatch(/^[0-9a-f-]{36}$/i);

    // Episode 2 (renewal) — must create a brand-new Lead & Deal while preserving Episode 1
    await repeatBtn.click();
    await expect(manager.page.getByTestId("repeat-episode-dialog")).toBeVisible();
    await manager.page.locator("#repeat-episode-kind").selectOption("renewal");
    await manager.page.locator("#repeat-episode-value").fill("22000000");
    await manager.page.locator("#repeat-episode-title").fill("Co hoi gia han dot 2 — Pham Minh Thu");
    await manager.page.locator("#repeat-episode-reason").fill("Khach hang gia han chu ky tiep theo");
    await manager.page.getByTestId("repeat-episode-submit-btn").click();
    await expect(manager.page.getByTestId("repeat-episode-dialog")).toBeHidden();
    await expect(statusBanner).not.toContainText(firstEpisodeLeadId);
    const secondEpisodeLeadId = (await statusBanner.innerText()).match(/Lead\s+([0-9a-f-]{36})/i)?.[1] ?? "";
    expect(secondEpisodeLeadId).toMatch(/^[0-9a-f-]{36}$/i);
    expect(secondEpisodeLeadId).not.toBe(firstEpisodeLeadId);

    // Reload CustomerDirectoryPage -> verify BOTH linked Leads preserved (count = 2)
    await manager.page.reload();
    const reloadedCustomerCard = manager.page.getByTestId(`customer-card-${customerId}`);
    await expect(reloadedCustomerCard).toBeVisible();
    await expect(reloadedCustomerCard).toContainText("Lead đã liên kết (2)");

    // Confirm both repeat deals + initial deal coexist on Pipeline
    await manager.page.goto("app/#/pipeline");
    await expect(manager.page.getByTestId("education-kanban-board")).toContainText("Co hoi tai mua dot 1 — Pham Minh Thu");
    await expect(manager.page.getByTestId("education-kanban-board")).toContainText("Co hoi gia han dot 2 — Pham Minh Thu");
    await expect(manager.page.getByTestId("pipeline-stage-qualified")).toContainText("Le Hoang Nam");

    // -------------------------------------------------------------------------
    // 6. Manager UI: Commercial Funnel Reports render real numeric counts & CSV export works
    // -------------------------------------------------------------------------
    await manager.page.goto("app/#/reports");
    await expect(manager.page.getByTestId("commercial-funnel-reports-panel")).toBeVisible();
    await expect(manager.page.getByTestId("funnel-adr008-truth-banner")).toContainText(
      /Dự báo Pipeline.*≠.*Doanh thu xác thực/i,
    );

    const conversionCard = manager.page.getByTestId("report-funnel-conversion");
    const statusCard = manager.page.getByTestId("report-funnel-status");
    const occurrenceCard = manager.page.getByTestId("report-status-occurrence");
    const remainingCard = manager.page.getByTestId("report-remaining-status");

    await expect(conversionCard.locator("tbody tr").first()).toBeVisible();
    await expect(statusCard.locator("tbody tr").first()).toBeVisible();
    await expect(occurrenceCard.locator("tbody tr").first()).toBeVisible();
    await expect(remainingCard.locator("tbody tr").first()).toBeVisible();

    const openDealsKpi = manager.page
      .getByTestId("commercial-funnel-reports-panel")
      .locator("p", { hasText: /^Cơ hội đang mở/ })
      .first()
      .locator("..");
    const openDealsNum = Number((await openDealsKpi.locator("span").first().innerText()).trim());
    expect(openDealsNum).toBeGreaterThanOrEqual(3);

    const [csvDownload] = await Promise.all([
      manager.page.waitForEvent("download"),
      manager.page.getByTestId("funnel-export-csv-btn").click(),
    ]);
    expect(csvDownload.suggestedFilename()).toMatch(/^north-start-funnel-.*\.csv$/);
    await expect(
      manager.page.getByRole("status").filter({ hasText: /Đã xuất báo cáo phễu thương mại CSV/i }),
    ).toBeVisible();
    const csvPath = await csvDownload.path();
    expect(csvPath).toBeTruthy();
    const csvContent = await readFile(csvPath!, "utf8");
    expect(csvContent.trim().split(/\r?\n/).length).toBeGreaterThanOrEqual(2);

    // -------------------------------------------------------------------------
    // 7. RBAC & Cross-Workspace Isolation Negatives (pure UI verification)
    // -------------------------------------------------------------------------
    // 7a. Sales denied Manager/Admin CRM configuration in Settings
    await salesOwner.page.goto("app/#/settings");
    const salesAdvanced = salesOwner.page.locator("details summary", { hasText: /Quản trị kỹ thuật/i }).first();
    await salesAdvanced.waitFor({ state: "visible" });
    await salesAdvanced.click();
    await expect(salesOwner.page.getByTestId("logout-boundary-card")).toBeVisible();
    await expect(salesOwner.page.getByTestId("crm-workspace-config-panel")).toHaveCount(0);

    // 7b. Sales denied Reports
    await salesOwner.page.goto("app/#/reports");
    await expect(salesOwner.page.getByText("Cần quyền Manager hoặc Admin")).toBeVisible();
    await expect(salesOwner.page.getByTestId("commercial-funnel-reports-panel")).toHaveCount(0);

    // 7c. Sales gets scoped "Khách hàng của tôi" without identity governance or Manager's unowned customers
    await salesOwner.page.goto("app/#/customers");
    await expect(salesOwner.page.getByRole("heading", { name: "Khách hàng của tôi", exact: true })).toBeVisible();
    await expect(salesOwner.page.getByText("Quản trị định danh & Tổ chức")).toHaveCount(0);
    await expect(salesOwner.page.getByText("Pham Minh Thu")).toHaveCount(0);

    // 7d. Foreign-owner Sales (recipient in same workspace) denied access to Sales owner's Lead
    await otherSales.page.goto(`app/#/leads/${createdLeadId}/show`);
    await expect(otherSales.page).toHaveURL(/#\/access-denied/);
    await expect(otherSales.page.getByText("Bạn không có quyền truy cập")).toBeVisible();
    await expect(otherSales.page.getByText("Le Hoang Nam")).toHaveCount(0);

    // 7e. Cross-workspace user (foreign in qa-browser-b) cannot see qa-browser-a Leads or Deals
    await foreignUser.page.goto("app/#/leads");
    await expect(foreignUser.page.getByRole("heading", { name: "Khách tiềm năng" })).toBeVisible();
    await expect(foreignUser.page.getByText("Le Hoang Nam")).toHaveCount(0);
    await expect(foreignUser.page.getByText("Tran Quoc Bao")).toHaveCount(0);

    await foreignUser.page.goto("app/#/pipeline");
    await expect(foreignUser.page.getByTestId("education-kanban-board")).toBeVisible();
    await expect(foreignUser.page.getByTestId("education-kanban-board")).not.toContainText("Le Hoang Nam");
    await expect(foreignUser.page.getByTestId("education-kanban-board")).not.toContainText("Pham Minh Thu");

    await foreignUser.page.goto(`app/#/leads/${createdLeadId}/show`);
    await expect(foreignUser.page.getByTestId("lead-care-cockpit-bar")).toHaveCount(0);
    await expect(foreignUser.page.getByText("Le Hoang Nam")).toHaveCount(0);
  } finally {
    for (const ctx of sessions) {
      await ctx.close();
    }
  }
});
