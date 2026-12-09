import http from "node:http";
import { expect, test } from "@playwright/test";

/**
 * "Sign in with Google" round trip against a stand-in Google (no real account needed).
 * Run the web app with:
 *   GOOGLE_CLIENT_ID=test-client GOOGLE_CLIENT_SECRET=test-secret
 *   GOOGLE_OAUTH_AUTH_URL=http://127.0.0.1:4011/auth GOOGLE_OAUTH_TOKEN_URL=http://127.0.0.1:4011/token
 *   ALLOW_PRIVATE_NETWORK_REQUESTS=true
 * then: E2E_FAKE_GOOGLE=1 pnpm test:e2e
 */
test.skip(!process.env.E2E_FAKE_GOOGLE, "set E2E_FAKE_GOOGLE=1 and point the web app at the fake Google endpoints");

const ALL_SCOPES = "openid email https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/drive https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/calendar";
let server: http.Server;
const tokenRequests: URLSearchParams[] = [];
// unique per run: the server caches access tokens per refresh token, so a reused value would skip the refresh
const REFRESH = `1//fake-refresh-token-${Date.now()}`;

test.beforeAll(async () => {
  server = http.createServer((req, res) => {
    const url = new URL(req.url!, "http://127.0.0.1:4011");
    if (url.pathname === "/auth") {
      // instant "consent": send the browser back with a code
      const back = new URL(url.searchParams.get("redirect_uri")!);
      back.searchParams.set("code", "fake-auth-code");
      back.searchParams.set("state", url.searchParams.get("state")!);
      res.writeHead(302, { location: back.toString() }).end();
      return;
    }
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const form = new URLSearchParams(body);
      tokenRequests.push(form);
      const idToken = ["e30", Buffer.from(JSON.stringify({ email: "gowry@example.com" })).toString("base64url"), "sig"].join(".");
      res.setHeader("content-type", "application/json");
      // grant exactly what was requested in the consent step (Sheets + Gmail here)
      res.end(JSON.stringify({ access_token: "ya29.fake", refresh_token: REFRESH, id_token: idToken, scope: ALL_SCOPES.split(" ").filter((s) => !s.endsWith("/drive") && !s.endsWith("/calendar")).join(" "), expires_in: 3600 }));
    });
  });
  await new Promise<void>((r) => server.listen(4011, "127.0.0.1", r));
});
test.afterAll(() => new Promise<void>((r) => server.close(() => r())));

test("connect Google Sheets with Sign in with Google", async ({ page, context }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/register");
  await page.getByLabel("Full name").fill("Google Tester");
  await page.getByLabel("Work email").fill(`g-${Date.now()}@example.com`);
  await page.getByLabel("Password").fill("google-password-123");
  await page.getByLabel("Workspace name").fill("Google WS");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL(/dashboard/);

  await page.goto("/integrations");
  const card = page.locator("div.rounded-xl", { hasText: "Google Sheets" }).filter({ has: page.getByRole("button", { name: "Connect" }) }).first();
  await expect(card.getByText("Not connected")).toBeVisible();
  await card.getByRole("button", { name: "Connect" }).click();

  await expect(page.getByRole("checkbox", { name: "Google Sheets" })).toBeChecked(); // pre-ticked for this integration
  await page.getByRole("checkbox", { name: "Gmail" }).check();
  const [popup] = await Promise.all([context.waitForEvent("page"), page.getByRole("button", { name: "Sign in with Google" }).click()]);
  await expect(popup.getByText("Google account connected")).toBeVisible();
  await expect(page.getByText("Google connected as gowry@example.com")).toBeVisible();

  // the credential is saved (encrypted) with only masked values visible, and both services show as connected
  await expect(page.getByText(/googleOAuth2 · email: gowry@example.com/)).toBeVisible();
  await expect(page.locator("div.rounded-xl", { hasText: "Google Sheets" }).first().getByText(/Connected · 1/)).toBeVisible();
  await expect(page.locator("div.rounded-xl", { hasText: "Gmail" }).first().getByText(/Connected · 1/)).toBeVisible();
  await expect(page.locator("div.rounded-xl", { hasText: "Google Drive" }).first().getByText("Not connected")).toBeVisible();
  expect(await page.content()).not.toContain("fake-refresh-token");

  const exchange = tokenRequests.find((f) => f.get("grant_type") === "authorization_code")!;
  expect(exchange.get("code")).toBe("fake-auth-code");
  expect(exchange.get("redirect_uri")).toMatch(/\/api\/oauth\/google\/callback$/);

  // "Test" refreshes the token with the stored refresh token
  await page.getByRole("button", { name: "Test", exact: true }).click();
  await expect.poll(() => tokenRequests.some((f) => f.get("grant_type") === "refresh_token" && f.get("refresh_token") === REFRESH)).toBe(true);
  expect(errors).toEqual([]);
});
