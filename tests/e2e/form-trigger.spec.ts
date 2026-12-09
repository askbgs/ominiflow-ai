import { expect, test } from "@playwright/test";

/** n8n-style form testing: Test form → submit → editor stops listening and shows the output. */
test("test form submission runs the workflow and stops listening", async ({ page, context, baseURL }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/register");
  await page.getByLabel("Full name").fill("Form Tester");
  await page.getByLabel("Work email").fill(`form-${Date.now()}@example.com`);
  await page.getByLabel("Password").fill("form-password-123");
  await page.getByLabel("Workspace name").fill("Form WS");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL(/dashboard/);

  const me = await (await page.request.get("/api/me")).json();
  const ws = me.currentWorkspace.id;
  const definition = {
    nodes: [
      { id: "f", type: "trigger.form", typeVersion: 1, name: "Contact form", position: { x: 0, y: 0 }, config: { title: "Contact us", formFields: [{ label: "Name", name: "name", type: "text", required: true }, { label: "Email", name: "email", type: "email", required: true }], successMessage: "Thanks, we got it!" } },
      { id: "s", type: "data.set", typeVersion: 1, name: "Greeting", position: { x: 300, y: 0 }, config: { fields: [{ name: "greeting", value: "Hi {{ $json.name }}", type: "string" }] } },
    ],
    edges: [{ source: "f", target: "s", sourceHandle: "out-0", targetHandle: "in-0" }],
  };
  const created = await page.request.post(`/api/w/${ws}/workflows`, { data: { name: "Form flow", definition }, headers: { origin: baseURL! } });
  expect(created.ok()).toBeTruthy();
  const { workflow } = await created.json();

  await page.goto(`/workflows/${workflow.id}`);
  await page.locator(".react-flow__node", { hasText: "Contact form" }).click();
  const [formPage] = await Promise.all([context.waitForEvent("page"), page.getByRole("button", { name: "Test form" }).click()]);
  await expect(page.locator("header").getByText("Listening")).toBeVisible();
  await expect(page.getByText("Waiting for a form submission…")).toBeVisible();

  await formPage.waitForURL(/\/form\/test-/);
  await formPage.getByLabel("Name *").fill("Gowry");
  await formPage.getByLabel("Email *").fill("gowry@example.com");
  await formPage.getByRole("button", { name: "Submit" }).click();
  await expect(formPage.getByText("Thanks, we got it!")).toBeVisible();

  // back in the editor: listening stopped, trigger output shown, workflow ran
  await expect(page.locator("header").getByText("Listening")).toHaveCount(0);
  await expect(page.getByRole("tab", { name: /Output/ })).toHaveAttribute("data-state", "active");
  await expect(page.getByText("gowry@example.com").first()).toBeVisible();
  await page.getByRole("tab", { name: "Parameters" }).click();
  await expect(page.getByRole("button", { name: "Test form" })).toBeVisible(); // ready to listen again
  await expect(page.locator("header").getByText("Success")).toBeVisible();
  await page.locator(".react-flow__node", { hasText: "Greeting" }).click();
  await page.getByRole("tab", { name: /Output/ }).click();
  await expect(page.getByText("Hi Gowry").first()).toBeVisible();

  // the test form no longer accepts submissions until you listen again
  const again = await formPage.request.post(formPage.url().replace("/form/", "/api/forms/"), { data: { name: "x", email: "x@example.com" } });
  expect(again.status()).toBe(404);
  expect(errors).toEqual([]);
});
