import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e/oidc",
  outputDir: "./artifacts/account-first",
  testMatch: ["account-first-integration.browser.spec.ts"],
  workers: 1,
  retries: 0,
  timeout: 120000,
  use: {
    ...devices["Desktop Chrome"],
    viewport: { width: 1360, height: 900 },
    trace: "retain-on-failure",
    actionTimeout: 10000,
    ...(process.env.PLAYWRIGHT_CHROME_PATH
      ? { launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROME_PATH } }
      : {}),
  },
});
