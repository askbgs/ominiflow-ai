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

// 8x8 red PNG
const PNG_B64 = "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEklEQVR4nGP4z8CAFWEXHbQSACj/P8Fu7N9hAAAAAElFTkSuQmCC";

let server: http.Server;
test.beforeAll(async () => {
  server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      res.setHeader("content-type", "application/json");
      if (req.url?.endsWith("/models")) {
        res.end(JSON.stringify({ data: ["gpt-4o-mini", "gpt-image-1", "dall-e-3", "text-embedding-3-small", "whisper-1"].map((id) => ({ id, object: "model" })) }));
        return;
      }
      if (req.url?.endsWith("/images/generations")) {
        const big = body.includes("BIG"); // ~1.8 MB of base64, like a real 1024px PNG
        res.end(JSON.stringify({ created: 1, data: [{ b64_json: big ? Buffer.alloc(1_400_000, 7).toString("base64") : PNG_B64 }] }));
        return;
      }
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

test("image node: models load from the credential and the image is returned as a viewable file", async ({ page, baseURL }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/register");
  await page.getByLabel("Full name").fill("Image Tester");
  await page.getByLabel("Work email").fill(`img-${Date.now()}@example.com`);
  await page.getByLabel("Password").fill("img-password-123");
  await page.getByLabel("Workspace name").fill("Image WS");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL(/dashboard/);
  const ws = (await (await page.request.get("/api/me")).json()).currentWorkspace.id;
  const headers = { origin: baseURL! };
  const cred = await page.request.post(`/api/w/${ws}/credentials`, { headers, data: { name: "My OpenAI", type: "openaiApi", data: { apiKey: "sk-user-key-123456", baseUrl: "http://127.0.0.1:4010/v1" } } });
  expect(cred.ok()).toBeTruthy();
  const definition = {
    nodes: [
      { id: "t", type: "trigger.manual", typeVersion: 1, name: "Start", position: { x: 0, y: 0 }, config: {} },
      { id: "img", type: "ai.image", typeVersion: 1, name: "Make picture", position: { x: 320, y: 0 }, config: { provider: "openai", prompt: "a red square" } },
    ],
    edges: [{ source: "t", target: "img", sourceHandle: "out-0", targetHandle: "in-0" }],
  };
  const { workflow } = await (await page.request.post(`/api/w/${ws}/workflows`, { headers, data: { name: "Image flow", definition } })).json();
  await page.goto(`/workflows/${workflow.id}`);
  await page.locator(".react-flow__node", { hasText: "Make picture" }).click();

  // choosing the credential loads that key's image models — no typing
  await page.getByRole("combobox").filter({ has: page.locator("option", { hasText: "My OpenAI" }) }).selectOption({ label: "My OpenAI (openaiApi)" });
  const model = page.getByTestId("model-field").locator("select");
  await expect(model.locator(`option[value="gpt-image-1"]`)).toHaveCount(1);
  await expect(model.locator(`option[value="dall-e-3"]`)).toHaveCount(1);
  await expect(model.locator(`option[value="gpt-4o-mini"]`)).toHaveCount(0); // chat models filtered out
  await expect(page.getByText("from the selected credential")).toBeVisible();
  await model.selectOption("gpt-image-1");

  await page.getByRole("button", { name: "Test workflow" }).click();
  await expect(page.locator("header").getByText("Success")).toBeVisible({ timeout: 30_000 });
  await page.locator(".react-flow__node", { hasText: "Make picture" }).click();
  await page.getByRole("tab", { name: /Output/ }).click();
  const img = page.getByTestId("image-preview").locator("img").first();
  await expect(img).toBeVisible();
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth)).toBe(8);
  const src = await img.getAttribute("src");
  expect(src).toMatch(/\/api\/files\/[0-9a-f-]{36}\?sig=/);
  const file = await page.request.get(src!);
  expect(file.headers()["content-type"]).toBe("image/png");
  const bad = await page.request.get(src!.replace(/sig=.*/, "sig=forged"));
  expect(bad.status()).toBe(404);
  expect(errors).toEqual([]);
});

test("large image output (with base64) still exposes nested fields like image.url to the next node", async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/register");
  await page.getByLabel("Full name").fill("Big Tester");
  await page.getByLabel("Work email").fill(`big-${Date.now()}@example.com`);
  await page.getByLabel("Password").fill("big-password-123");
  await page.getByLabel("Workspace name").fill("Big WS");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL(/dashboard/);
  const ws = (await (await page.request.get("/api/me")).json()).currentWorkspace.id;
  const definition = {
    nodes: [
      { id: "t", type: "trigger.manual", typeVersion: 1, name: "Start", position: { x: 0, y: 0 }, config: {} },
      { id: "img", type: "ai.image", typeVersion: 1, name: "Make picture", position: { x: 300, y: 0 }, config: { provider: "openai", prompt: "BIG poster", includeBase64: true } },
      { id: "s", type: "data.set", typeVersion: 1, name: "Send", position: { x: 600, y: 0 }, config: { fields: [] } },
    ],
    edges: [{ source: "t", target: "img", sourceHandle: "out-0", targetHandle: "in-0" }, { source: "img", target: "s", sourceHandle: "out-0", targetHandle: "in-0" }],
  };
  const { workflow } = await (await page.request.post(`/api/w/${ws}/workflows`, { headers: { origin: baseURL! }, data: { name: "Big image", definition } })).json();
  await page.goto(`/workflows/${workflow.id}`);
  await page.locator(".react-flow__node", { hasText: "Send" }).click();
  const mapper = page.getByTestId("input-mapper").first();
  await mapper.getByRole("button", { name: "Execute previous nodes" }).click();
  const url = mapper.locator(`[data-testid="schema-field"][data-expr='$json.image.url']`);
  await expect(url).toBeVisible({ timeout: 30_000 });
  await expect(url).toContainText("/api/files/");
  await expect(mapper.locator(`[data-testid="schema-field"][data-expr='$json.image.base64']`)).toContainText("not stored");
  await expect(mapper.locator(`[data-testid="schema-field"][data-expr='$json.bytes']`)).toHaveCount(0);
});
