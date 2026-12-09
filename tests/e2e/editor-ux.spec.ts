import { expect, test, type Page } from "@playwright/test";

async function register(page: Page) {
  await page.goto("/register");
  await page.getByLabel("Full name").fill("UX Tester");
  await page.getByLabel("Work email").fill(`ux-${Date.now()}@example.com`);
  await page.getByLabel("Password").fill("ux-password-123");
  await page.getByLabel("Workspace name").fill("UX WS");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL(/dashboard/);
}

test("dark theme is the default and the user can switch it", async ({ page }) => {
  await page.goto("/login");
  await expect(page.locator("html")).toHaveClass(/dark/);
  await register(page);
  await expect(page.locator("html")).toHaveClass(/dark/);
  await page.goto("/settings?tab=profile");
  await page.getByRole("radio", { name: "Light" }).click();
  await expect(page.locator("html")).not.toHaveClass(/dark/);
  await page.reload();
  await expect(page.locator("html")).not.toHaveClass(/dark/); // persisted, no flash back
  await page.getByRole("radio", { name: "Dark" }).click();
  await expect(page.locator("html")).toHaveClass(/dark/);
});

test("right-click menus and stopping the webhook listener", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await register(page);
  await page.getByRole("button", { name: "New workflow" }).first().click();
  await page.waitForURL(/workflows\/[0-9a-f-]{36}/);
  await page.getByRole("button", { name: "Add manual trigger" }).click();
  await page.getByRole("button", { name: "Close panel" }).click();

  const node = (name: string) => page.locator(".react-flow__node", { hasText: name }).first();
  const menuItem = (label: string | RegExp) => page.getByRole("menuitem", { name: label });

  // node menu → Add node after → picker
  await node("Manual Trigger").click({ button: "right" });
  await expect(menuItem("Open settings")).toBeVisible();
  await menuItem("Add node after…").click();
  await page.getByPlaceholder("Search nodes…").last().fill("IF");
  await page.keyboard.press("Enter");
  await expect(page.locator(".react-flow__edge")).toHaveCount(1);
  await page.getByRole("button", { name: "Close panel" }).click();

  // multi-output node offers one entry per output port
  await node("IF").click({ button: "right" });
  await menuItem('Add node to "false"…').click();
  await page.getByPlaceholder("Search nodes…").last().fill("No Operation");
  await page.keyboard.press("Enter");
  await expect(page.locator(".react-flow__edge")).toHaveCount(2);
  await page.getByRole("button", { name: "Close panel" }).click();

  // disable / enable
  await node("No Operation").click({ button: "right" });
  await menuItem("Disable node").click();
  await node("No Operation").click({ button: "right" });
  await expect(menuItem("Enable node")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menuItem("Enable node")).toHaveCount(0);

  // edge menu → insert a node into the connection
  await page.locator(".react-flow__controls-fitview").click();
  await page.locator(".react-flow__edge-interaction").first().click({ button: "right", force: true });
  await menuItem("Insert node here…").click();
  await page.getByPlaceholder("Search nodes…").last().fill("Set");
  await page.keyboard.press("Enter");
  await expect(page.locator(".react-flow__node")).toHaveCount(4);
  await expect(page.locator(".react-flow__edge")).toHaveCount(3);
  await page.getByRole("button", { name: "Close panel" }).click();

  // undo the insert restores the original connection
  await page.locator(".react-flow__pane").click();
  await page.keyboard.press("Control+z");
  await expect(page.locator(".react-flow__node")).toHaveCount(3);
  await expect(page.locator(".react-flow__edge")).toHaveCount(2);

  // pane menu → add a webhook trigger at the cursor
  await page.locator(".react-flow__pane").click({ button: "right", position: { x: 120, y: 120 } });
  await menuItem("Add node here…").click();
  await page.getByPlaceholder("Search nodes…").last().fill("Webhook");
  await page.keyboard.press("Enter");
  await expect(page.locator(".react-flow__node")).toHaveCount(4);

  // F2 renames via the panel name field
  await node("Webhook").click();
  await page.locator(".react-flow__pane").focus().catch(() => undefined);
  await node("Webhook").click();
  await page.keyboard.press("F2");
  await expect(page.locator("#node-name-input")).toBeFocused();
  await page.locator("#node-name-input").fill("Orders hook");

  // listen for a test event, then stop it from the panel
  await page.getByRole("button", { name: "Listen for test event" }).click();
  await expect(page.getByRole("button", { name: "Stop listening" })).toBeVisible();
  await expect(page.locator("header").getByText("Listening")).toBeVisible();
  await page.getByRole("button", { name: "Stop listening" }).click();
  await expect(page.getByRole("button", { name: "Listen for test event" })).toBeVisible();
  await expect(page.locator("header").getByText("Listening")).toHaveCount(0);

  // the test URL is no longer accepting events
  const url = await page.locator("code", { hasText: "/api/webhooks/test/" }).first().textContent();
  const res = await page.request.post(url!, { data: { a: 1 } });
  expect(res.status()).toBe(404);
  expect(errors).toEqual([]);
});
