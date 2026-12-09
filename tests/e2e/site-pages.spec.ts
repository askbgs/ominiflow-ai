import { expect, test } from "@playwright/test";

test("home page runs the demo workflow and links to the public pages", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "Build the workflow. Watch it run." })).toBeVisible();
  // the demo executes: the trigger succeeds and the log fills in
  await expect(page.getByTestId("demo-node-form")).toHaveAttribute("data-state", "success", { timeout: 5000 });
  await expect(page.getByLabel("Run log")).toContainText("Form Submission");
  await page.getByRole("tab", { name: "Daily AI poster" }).click();
  await expect(page.getByTestId("demo-node-img")).toBeVisible();
  // node library comes from the registry
  await expect(page.locator("#nodes")).toContainText("URL to Base64");
  for (const [link, heading] of [["About", "Automation for teams without a developer on call"], ["Contact", "Talk to us"]] as const) {
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: link }).click();
    await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
  }
  await page.getByRole("contentinfo").getByRole("link", { name: "Privacy policy" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Privacy policy" })).toBeVisible();
  await expect(page.getByText(/Limited Use requirements/)).toBeVisible();
  expect(errors).toEqual([]);
});

test("reduced motion shows the finished run without animating", async ({ browser }) => {
  const ctx = await browser.newContext({ reducedMotion: "reduce" });
  const page = await ctx.newPage();
  await page.goto("/");
  await expect(page.getByTestId("demo-node-wa")).toHaveAttribute("data-state", "success");
  await expect(page.getByTestId("demo-node-sheet")).toHaveAttribute("data-state", "skipped");
  await ctx.close();
});

test("contact form validates, then sends", async ({ page }) => {
  await page.goto("/contact");
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page.getByText("Enter your name.")).toBeVisible();
  await expect(page.getByText(/valid email address/)).toBeVisible();
  await page.getByLabel("Name").fill("Gowry");
  await page.getByLabel("Email").fill("gowry@example.com");
  await page.getByLabel("What is it about?").selectOption("partnership");
  await page.getByLabel("Message").fill("I'd like to resell OminiFlow to my automation clients.");
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page.getByRole("heading", { name: "Message sent" })).toBeVisible();
});
