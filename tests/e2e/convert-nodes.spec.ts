import { expect, test } from "@playwright/test";

/** Data conversion nodes: discoverable by search, and file ⇄ URL ⇄ base64 ⇄ text round trip on the real worker. */
test("convert nodes: search and a file → URL → base64 → text round trip", async ({ page, baseURL }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/register");
  await page.getByLabel("Full name").fill("Convert Tester");
  await page.getByLabel("Work email").fill(`conv-${Date.now()}@example.com`);
  await page.getByLabel("Password").fill("conv-password-123");
  await page.getByLabel("Workspace name").fill("Convert WS");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL(/dashboard/);
  const ws = (await (await page.request.get("/api/me")).json()).currentWorkspace.id;
  const definition = {
    nodes: [
      { id: "t", type: "trigger.manual", typeVersion: 1, name: "Start", position: { x: 0, y: 0 }, config: { sampleData: { csv: "name,city\nGowry,Trincomalee" } } },
      { id: "f", type: "file.textToFile", typeVersion: 1, name: "Make CSV", position: { x: 260, y: 0 }, config: { value: "{{ $json.csv }}", fileName: "people.csv" } },
      { id: "d", type: "file.urlToBase64", typeVersion: 1, name: "To Base64", position: { x: 520, y: 0 }, config: { value: "{{ $json.file.url }}", hash: true } },
      { id: "c", type: "file.convert", typeVersion: 1, name: "Back to text", position: { x: 780, y: 0 }, config: { source: "base64", target: "text", value: "{{ $json.base64 }}", outputField: "text" } },
    ],
    edges: [
      { source: "t", target: "f", sourceHandle: "out-0", targetHandle: "in-0" },
      { source: "f", target: "d", sourceHandle: "out-0", targetHandle: "in-0" },
      { source: "d", target: "c", sourceHandle: "out-0", targetHandle: "in-0" },
    ],
  };
  const { workflow } = await (await page.request.post(`/api/w/${ws}/workflows`, { headers: { origin: baseURL! }, data: { name: "Convert", definition } })).json();
  await page.goto(`/workflows/${workflow.id}`);

  // the library finds them by what they do
  const search = page.getByPlaceholder("Search nodes…");
  await search.fill("url to base64");
  await expect(page.getByText("URL to Base64").first()).toBeVisible();
  await search.fill("url to byte");
  await expect(page.getByText("URL to Bytes").first()).toBeVisible();
  await expect(page.getByText("Files & conversion")).toHaveCount(0); // grouped results while searching
  await search.fill("");
  await expect(page.getByText("Files & conversion")).toBeVisible();

  await page.getByRole("button", { name: "Test workflow" }).click();
  await expect(page.locator("header").getByText("Success")).toBeVisible({ timeout: 30_000 });

  // the CSV file is a real downloadable file
  const exe = await (await page.request.get(`/api/w/${ws}/executions?workflowId=${workflow.id}`)).json();
  const id = (exe.executions ?? exe.items ?? [])[0]?.id;
  const detail = await (await page.request.get(`/api/w/${ws}/executions/${id}`)).json();
  const node = (nid: string) => detail.execution.nodes.find((n: any) => n.nodeId === nid).output[0][0];
  const file = node("f").file;
  expect(file).toMatchObject({ fileName: "people.csv", mimeType: "text/csv" });
  const dl = await page.request.get(file.url);
  expect(await dl.text()).toBe("name,city\nGowry,Trincomalee");
  expect(node("d").base64).toBe(Buffer.from("name,city\nGowry,Trincomalee").toString("base64"));
  expect(node("d").base64Info).toMatchObject({ mimeType: "text/csv", fileName: "people.csv" });
  expect(node("d").base64Hash.sha256).toMatch(/^[0-9a-f]{64}$/);
  expect(node("c").text).toBe("name,city\nGowry,Trincomalee");

  // next node sees the nested result fields in the Input column
  await page.locator(".react-flow__node", { hasText: "Back to text" }).click();
  await expect(page.getByTestId("input-mapper").first().locator(`[data-expr='$json.base64Info.mimeType']`)).toContainText("text/csv");
  expect(errors).toEqual([]);
});
