import { expect, test } from "@playwright/test";

/** n8n-style mapping: previous node fields as a schema, click/drag/autocomplete into parameters, JSON templates. */
test("map input fields into a JSON template and run it", async ({ page, baseURL }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/register");
  await page.getByLabel("Full name").fill("Map Tester");
  await page.getByLabel("Work email").fill(`map-${Date.now()}@example.com`);
  await page.getByLabel("Password").fill("map-password-123");
  await page.getByLabel("Workspace name").fill("Map WS");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL(/dashboard/);
  const ws = (await (await page.request.get("/api/me")).json()).currentWorkspace.id;
  const definition = {
    nodes: [
      { id: "t", type: "trigger.manual", typeVersion: 1, name: "Start", position: { x: 0, y: 0 }, config: { sampleData: { customer: { name: "Ada", "first name": "Ada L", tags: ["vip", "b2b"] }, total: 42, lines: [{ sku: "A1", qty: 2 }] } } },
      { id: "j", type: "data.jsonTransform", typeVersion: 1, name: "Shape", position: { x: 320, y: 0 }, config: { template: "" } },
    ],
    edges: [{ source: "t", target: "j", sourceHandle: "out-0", targetHandle: "in-0" }],
  };
  const { workflow } = await (await page.request.post(`/api/w/${ws}/workflows`, { headers: { origin: baseURL! }, data: { name: "Mapping", definition } })).json();
  await page.goto(`/workflows/${workflow.id}`);
  await page.locator(".react-flow__node", { hasText: "Shape" }).click();

  // INPUT column: nothing yet → execute previous nodes → fields appear with types and sample values
  const mapper = page.getByTestId("input-mapper").first();
  await expect(mapper).toBeVisible();
  await mapper.getByRole("button", { name: "Execute previous nodes" }).click();
  const field = (expr: string) => mapper.locator(`[data-testid="schema-field"][data-expr='${expr}']`);
  await expect(field("$json.total")).toBeVisible({ timeout: 20_000 });
  await expect(field("$json.total")).toContainText("42");
  await expect(field("$json.customer.name")).toContainText("Ada");
  await expect(field('$json.customer["first name"]')).toBeVisible(); // keys with spaces get bracket paths
  await expect(field("$json.lines[0].sku")).toContainText("A1");
  if (process.env.SHOT) await page.screenshot({ path: "/tmp/mapper.png" });

  const box = page.locator("textarea[data-expression-input]").first();
  // drag a field onto the parameter
  await box.fill("");
  await field("$json.customer.name").dragTo(box);
  await expect(box).toHaveValue("{{ $json.customer.name }}");
  await expect(page.getByTestId("expr-preview")).toContainText("Ada");

  // click-to-insert at the cursor
  await box.click();
  await box.fill('{"who": ');
  await field("$json.customer.name").click();
  await box.press("End");
  await box.pressSequentially(', "total": {{ $json.to');
  // autocomplete offers the matching key
  const sugs = page.getByTestId("expr-suggestions");
  await expect(sugs.getByRole("option", { name: /total/ })).toBeVisible();
  await box.press("Enter");
  await box.pressSequentially(' }}, "msg": "Hi {{ $json.customer.name }}"}');
  await expect(box).toHaveValue('{"who": {{ $json.customer.name }}, "total": {{ $json.total }}, "msg": "Hi {{ $json.customer.name }}"}');

  // live preview is real JSON (strings quoted)
  await expect(page.getByTestId("expr-preview")).toContainText('"who": "Ada"');
  await expect(page.getByTestId("expr-preview")).toContainText('"total": 42');
  if (process.env.SHOT) await page.screenshot({ path: "/tmp/mapper2.png" });

  // broken JSON shows a clear message once you leave the field, not while typing
  await box.fill('{"who": {{ $json.customer.name }},}');
  await page.locator("#node-name-input").click();
  await expect(page.getByTestId("expr-preview")).toContainText("Invalid JSON");
  await box.fill('{"who": {{ $json.customer.name }}, "total": {{ $json.total }}, "tags": {{ $json.customer.tags }}}');

  await page.getByRole("button", { name: "Test workflow" }).click();
  await expect(page.locator("header").getByText("Success")).toBeVisible({ timeout: 30_000 });
  await page.locator(".react-flow__node", { hasText: "Shape" }).click();
  await page.getByRole("tab", { name: /Output/ }).click();
  await page.getByRole("button", { name: "json", exact: true }).click();
  await expect(page.locator("pre").filter({ hasText: '"who": "Ada"' })).toBeVisible();
  await expect(page.locator("pre").filter({ hasText: '"vip"' })).toBeVisible();
  expect(errors).toEqual([]);
});
