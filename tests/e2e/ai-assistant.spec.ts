import http from "node:http";
import { expect, test } from "@playwright/test";

/**
 * AI assistant regression test with a scripted OpenAI-compatible server (no real API key).
 * Run the web app with:  OPENAI_API_KEY=sk-test-123456 OPENAI_BASE_URL=http://127.0.0.1:4010/v1 AI_DEFAULT_PROVIDER=openai
 * then:                  E2E_FAKE_AI=1 pnpm test:e2e
 */
test.skip(!process.env.E2E_FAKE_AI, "set E2E_FAKE_AI=1 and point the web app at the fake provider");

const workflow = {
  name: "Daily Tamil News",
  nodes: [
    { id: "t", type: "trigger.schedule", typeVersion: 1, name: "Every day 8 AM", position: { x: 0, y: 0 }, config: { preset: "daily", hour: 8, minute: 0, timezone: "Asia/Colombo" } },
    { id: "h", type: "http.request", typeVersion: 1, name: "Fetch RSS", position: { x: 0, y: 0 }, config: { url: "https://example.com/rss", headers: { accept: "application/xml" } } },
    { id: "s", type: "ai.summarize", typeVersion: 1, name: "Summarize", position: { x: 0, y: 0 }, config: { provider: "anthropic", text: "{{ $json.body }}" } },
    { id: "i", type: "logic.if", typeVersion: 1, name: "Approved?", position: { x: 0, y: 0 }, config: { conditions: { combinator: "and", conditions: [{ left: "{{ $json.ok }}", operator: "isTrue" }] } } },
  ],
  edges: [{ source: "t", target: "h" }, { source: "h", target: "s" }, { source: "s", target: "i" }],
};

let server: http.Server;
test.beforeAll(async () => {
  server = http.createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({
        model: "fake",
        choices: [{ message: { content: JSON.stringify({ reply: "## Plan\n1. **Runs daily**\n- summarizes news", workflow }) } }],
        usage: { prompt_tokens: 10, completion_tokens: 5 },
      }));
    });
  });
  await new Promise<void>((r) => server.listen(4010, "127.0.0.1", r));
});
test.afterAll(() => new Promise<void>((r) => server.close(() => r())));

test("generate a workflow with the AI assistant and apply it", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/register");
  await page.getByLabel("Full name").fill("AI Tester");
  await page.getByLabel("Work email").fill(`ai-${Date.now()}@example.com`);
  await page.getByLabel("Password").fill("ai-password-123");
  await page.getByLabel("Workspace name").fill("AI WS");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL(/dashboard/);
  await page.getByRole("button", { name: "New workflow" }).first().click();
  await page.waitForURL(/workflows\/[0-9a-f-]{36}/);

  await page.getByRole("button", { name: "Ask AI" }).click();
  await page.getByPlaceholder(/Add an IF node/).fill("Every day at 8 AM summarize news");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Proposed workflow · 4 nodes")).toBeVisible();
  await expect(page.getByText("Runs daily", { exact: true })).toBeVisible(); // markdown rendered, no raw **
  // a second message must not crash the panel (regression: effect returning scrollIntoView's Promise)
  await page.getByPlaceholder(/Add an IF node/).fill("Explain it");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Proposed workflow · 4 nodes")).toHaveCount(2);

  await page.getByRole("button", { name: "Apply to canvas" }).first().click();
  await expect(page.locator(".react-flow__node")).toHaveCount(4);
  await expect(page.locator(".react-flow__edge")).toHaveCount(3);
  await expect(page.locator("header input").first()).toHaveValue("Daily Tamil News");
  for (const name of ["Fetch RSS", "Approved?", "Every day 8 AM"]) {
    await page.locator(".react-flow__node", { hasText: name }).click();
    await expect(page.getByRole("tab", { name: "Parameters" })).toBeVisible();
  }
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved", { exact: true }).first()).toBeVisible();
  expect(errors).toEqual([]);
});
