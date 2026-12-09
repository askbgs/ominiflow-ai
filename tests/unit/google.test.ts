import { describe, expect, it, beforeEach } from "vitest";
import { createVerify, generateKeyPairSync } from "node:crypto";
import {
  buildRawMessage,
  columnLetter,
  createRegistry,
  driveId,
  eventTime,
  googleAccessToken,
  rowsToItems,
  serviceAccountAssertion,
  simplifyMessage,
  spreadsheetId,
} from "@ominiflow/nodes";
import { runWorkflow, validateWorkflow, type NodeRunRecord } from "@ominiflow/workflow-engine";
import type { HttpRequestOptions, HttpResponse } from "@ominiflow/node-sdk";

const registry = createRegistry();
const SHEET = "1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789";

interface Call {
  url: URL;
  method: string;
  headers: Record<string, string>;
  body?: string | Uint8Array;
}

/** Simulated Google APIs: routes by URL, records every call. */
function fakeGoogle(routes: (c: Call) => { status?: number; json?: unknown; text?: string; contentType?: string } | undefined) {
  const calls: Call[] = [];
  const http = async (url: string, o: HttpRequestOptions = {}): Promise<HttpResponse> => {
    const c: Call = { url: new URL(url), method: o.method ?? "GET", headers: o.headers ?? {}, body: o.body };
    calls.push(c);
    if (c.url.hostname === "oauth2.googleapis.com") return { status: 200, headers: { "content-type": "application/json" }, bodyText: JSON.stringify({ access_token: "ya29.test", expires_in: 3600 }), url };
    const r = routes(c) ?? { status: 404, json: { error: { message: "not routed" } } };
    const text = r.text ?? JSON.stringify(r.json ?? {});
    return { status: r.status ?? 200, headers: { "content-type": r.contentType ?? "application/json" }, bodyText: o.responseEncoding === "base64" ? Buffer.from(text).toString("base64") : text, url };
  };
  return { http, calls, api: () => calls.filter((c) => c.url.hostname !== "oauth2.googleapis.com") };
}

const cred = () => ({ __type: "googleOAuth2", refreshToken: `rt-${Math.random()}`, clientId: "cid", clientSecret: "csecret" });
const n = (id: string, type: string, config: Record<string, unknown> = {}) => ({ id, type, typeVersion: 1, name: id, position: { x: 0, y: 0 }, config, credentials: type.startsWith("google") ? { credential: "11111111-1111-1111-1111-111111111111" } : undefined });
const e = (s: string, t: string) => ({ source: s, target: t, sourceHandle: "out-0", targetHandle: "in-0" });

async function run(nodes: ReturnType<typeof n>[], edges: ReturnType<typeof e>[], g: ReturnType<typeof fakeGoogle>) {
  const seen: Record<string, NodeRunRecord> = {};
  const c = cred();
  const r = await runWorkflow({
    definition: { nodes, edges },
    registry,
    workflow: { id: "wf", name: "Google test", workspaceId: "ws" },
    execution: { id: "ex", isTest: true, mode: "manual" },
    services: { getCredential: async () => c, http: (u, o) => g.http(u, o) },
    hooks: { onNodeFinish: (rec) => void (seen[rec.nodeId] = rec) },
    sleep: async () => undefined,
  });
  if (r.status !== "success") throw new Error(r.error?.message);
  return seen;
}

const values = [
  ["Name", "Email", "Status"],
  ["Ada", "ada@example.com", "new"],
  ["Bob", "bob@example.com", "done"],
  ["", "", ""],
  ["Cara", "cara@example.com", "new"],
];

describe("Google auth", () => {
  it("signs a valid RS256 service-account assertion", () => {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const json = JSON.stringify({ client_email: "bot@proj.iam.gserviceaccount.com", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) });
    const { assertion, tokenUrl } = serviceAccountAssertion(json, ["https://www.googleapis.com/auth/drive"], "user@corp.com", 1_700_000_000);
    const [h, c, sig] = assertion.split(".");
    const v = createVerify("RSA-SHA256");
    v.update(`${h}.${c}`);
    expect(v.verify(publicKey, Buffer.from(sig, "base64url"))).toBe(true);
    const claims = JSON.parse(Buffer.from(c, "base64url").toString());
    expect(claims).toMatchObject({ iss: "bot@proj.iam.gserviceaccount.com", sub: "user@corp.com", scope: "https://www.googleapis.com/auth/drive", aud: tokenUrl, exp: 1_700_003_600 });
    expect(() => serviceAccountAssertion("{}", [])).toThrow(/client_email/);
  });

  it("refreshes OAuth tokens once and caches them; explains revoked grants", async () => {
    const g = fakeGoogle(() => undefined);
    const c = cred();
    expect(await googleAccessToken(c, g.http, [])).toBe("ya29.test");
    expect(await googleAccessToken(c, g.http, [])).toBe("ya29.test");
    expect(g.calls).toHaveLength(1);
    expect(String(g.calls[0].body)).toContain("grant_type=refresh_token");
    expect(String(g.calls[0].body)).toContain("client_secret=csecret");
    const revoked = async (url: string) => ({ status: 400, headers: {}, bodyText: JSON.stringify({ error: "invalid_grant", error_description: "Token has been expired or revoked." }), url });
    await expect(googleAccessToken(cred(), revoked, [])).rejects.toThrow(/reconnect the credential/);
  });
});

describe("Google Sheets", () => {
  let g: ReturnType<typeof fakeGoogle>;
  beforeEach(() => {
    g = fakeGoogle((c) => {
      if (c.url.pathname.endsWith(":append")) return { json: { updates: { updatedRange: "Leads!A6:C7" } } };
      if (c.url.pathname.endsWith(":batchUpdate")) return { json: {} };
      if (c.method === "PUT") return { json: { updatedRows: 1 } };
      if (c.url.pathname.includes("/values/")) return { json: { values } };
      if (c.url.searchParams.get("fields") === "sheets.properties") return { json: { sheets: [{ properties: { sheetId: 42, title: "Leads" } }] } };
      return undefined;
    });
  });

  it("parses URLs, columns and rows", () => {
    expect(spreadsheetId(`https://docs.google.com/spreadsheets/d/${SHEET}/edit#gid=0`)).toBe(SHEET);
    expect(() => spreadsheetId("nope")).toThrow();
    expect([0, 25, 26, 701, 702].map(columnLetter)).toEqual(["A", "Z", "AA", "ZZ", "AAA"]);
    expect(rowsToItems(values).map((i) => i.json)).toEqual([
      { row_number: 2, Name: "Ada", Email: "ada@example.com", Status: "new" },
      { row_number: 3, Name: "Bob", Email: "bob@example.com", Status: "done" },
      { row_number: 5, Name: "Cara", Email: "cara@example.com", Status: "new" },
    ]);
  });

  it("reads rows and looks rows up, with bearer auth and quoted sheet names", async () => {
    const seen = await run([n("t", "trigger.manual"), n("read", "google.sheets", { operation: "lookup", spreadsheet: SHEET, sheet: "My Leads", lookupColumn: "Status", lookupValue: "new" })], [e("t", "read")], g);
    expect(seen.read.outputs[0].map((i) => i.json.Name)).toEqual(["Ada", "Cara"]);
    const call = g.api()[0];
    expect(decodeURIComponent(call.url.pathname)).toContain(`/spreadsheets/${SHEET}/values/'My Leads'`);
    expect(call.headers.authorization).toBe("Bearer ya29.test");
  });

  it("appends items mapped by header name and reports row numbers", async () => {
    const seen = await run(
      [n("t", "trigger.manual", { sampleData: [{ Name: "Dan", Email: "dan@x.com", extra: "ignored" }, { Email: "eve@x.com", Name: "Eve", Status: "vip" }] }), n("app", "google.sheets", { operation: "append", spreadsheet: SHEET, sheet: "Leads" })],
      [e("t", "app")],
      g,
    );
    const append = g.api().find((c) => c.url.pathname.endsWith(":append"))!;
    expect(append.url.searchParams.get("valueInputOption")).toBe("USER_ENTERED");
    expect(JSON.parse(String(append.body)).values).toEqual([["Dan", "dan@x.com", ""], ["Eve", "eve@x.com", "vip"]]);
    expect(seen.app.outputs[0].map((i) => i.json.row_number)).toEqual([6, 7]);
  });

  it("updates a matched row, keeping cells that aren't changed", async () => {
    await run(
      [n("t", "trigger.manual"), n("up", "google.sheets", { operation: "update", spreadsheet: SHEET, sheet: "Leads", lookupColumn: "Email", lookupValue: "bob@example.com", columns: [{ key: "Status", value: "paid" }] })],
      [e("t", "up")],
      g,
    );
    const put = g.api().find((c) => c.method === "PUT")!;
    expect(decodeURIComponent(put.url.pathname)).toContain("Leads!A3:C3");
    expect(JSON.parse(String(put.body)).values).toEqual([["Bob", "bob@example.com", "paid"]]);
  });

  it("deletes matched rows bottom-up using the numeric sheet id", async () => {
    await run([n("t", "trigger.manual"), n("del", "google.sheets", { operation: "delete", spreadsheet: SHEET, sheet: "Leads", lookupColumn: "Status", lookupValue: "new" })], [e("t", "del")], g);
    const batch = JSON.parse(String(g.api().find((c) => c.url.pathname.endsWith(":batchUpdate"))!.body));
    expect(batch.requests.map((r: any) => [r.deleteDimension.range.sheetId, r.deleteDimension.range.startIndex])).toEqual([[42, 4], [42, 1]]);
  });

  it("new-row trigger only emits rows added after the first check", async () => {
    const def = registry.get("google.sheetsTrigger")!;
    const staticData: Record<string, unknown> = {};
    const ctx = { config: { spreadsheet: SHEET, sheet: "Leads" }, staticData, getCredential: async () => cred() as any, http: g.http, log: { info() {}, warn() {}, error() {} }, signal: new AbortController().signal };
    expect(await def.poll!(ctx)).toBeNull();
    expect(staticData.lastRow).toBe(5);
    values.push(["Finn", "finn@x.com", "new"]);
    const fresh = await def.poll!(ctx);
    expect(fresh?.map((i) => i.json.Name)).toEqual(["Finn"]);
    values.pop();
  });
});

describe("Google Drive", () => {
  it("uploads with a multipart body and downloads binary files as base64", async () => {
    const g = fakeGoogle((c) => {
      if (c.url.hostname === "www.googleapis.com" && c.url.pathname.startsWith("/upload/")) return { json: { id: "f1", name: "report.txt" } };
      if (c.url.searchParams.get("alt") === "media") return { text: "\x89PNG-bytes", contentType: "image/png" };
      if (c.url.pathname === "/drive/v3/files/IMG_FILE_123456789") return { json: { id: "IMG_FILE_123456789", name: "logo.png", mimeType: "image/png" } };
      return undefined;
    });
    const seen = await run(
      [
        n("t", "trigger.manual", { sampleData: { fileName: "report.txt", content: "நன்றி — thanks" } }),
        n("up", "google.drive", { operation: "upload", folderId: "https://drive.google.com/drive/folders/FOLDER12345", contentType: "text/plain" }),
        n("dl", "google.drive", { operation: "download", fileId: "IMG_FILE_123456789" }),
      ],
      [e("t", "up"), e("t", "dl")],
      g,
    );
    const up = g.api().find((c) => c.url.pathname.startsWith("/upload/"))!;
    expect(up.url.searchParams.get("uploadType")).toBe("multipart");
    expect(up.headers["content-type"]).toMatch(/^multipart\/related; boundary=/);
    const body = Buffer.from(up.body as Uint8Array).toString("utf8");
    expect(body).toContain('"parents":["FOLDER12345"]');
    expect(body).toContain("நன்றி — thanks");
    expect(seen.dl.outputs[0][0].json).toMatchObject({ fileName: "logo.png", mimeType: "image/png", encoding: "base64" });
    expect(Buffer.from(String(seen.dl.outputs[0][0].json.data), "base64").toString()).toBe("\x89PNG-bytes");
    expect(driveId("https://docs.google.com/document/d/DOC_ID_123/edit")).toBe("DOC_ID_123");
  });
});

describe("Gmail", () => {
  it("builds RFC 2822 messages with UTF-8 subjects and no header injection", () => {
    const raw = buildRawMessage({ to: "a@x.com\r\nBcc: evil@x.com", subject: "வணக்கம் Hello", text: "Body" });
    const msg = Buffer.from(raw, "base64url").toString("utf8");
    expect(msg).toContain("To: a@x.com Bcc: evil@x.com"); // newline stripped: stays inside To
    expect(msg).not.toMatch(/\r\nBcc:/);
    expect(msg).toContain(`Subject: =?UTF-8?B?${Buffer.from("வணக்கம் Hello").toString("base64")}?=`);
  });

  it("sends via the API and simplifies fetched messages", async () => {
    const g = fakeGoogle((c) => (c.url.pathname.endsWith("/messages/send") ? { json: { id: "m1", threadId: "t1", labelIds: ["SENT"] } } : undefined));
    const seen = await run([n("t", "trigger.manual", { sampleData: { email: "ada@x.com" } }), n("send", "google.gmail", { operation: "send", to: "{{ $json.email }}", subject: "Hi", body: "Hello Ada" })], [e("t", "send")], g);
    expect(seen.send.outputs[0][0].json).toMatchObject({ sent: true, id: "m1" });
    const sent = Buffer.from(JSON.parse(String(g.api()[0].body)).raw, "base64url").toString();
    expect(sent).toContain("To: ada@x.com");
    const simple = simplifyMessage({
      id: "1", threadId: "t", labelIds: ["UNREAD", "INBOX"], internalDate: "1765000000000",
      payload: { headers: [{ name: "From", value: "Bob <bob@x.com>" }, { name: "Subject", value: "Invoice" }], mimeType: "multipart/alternative", parts: [{ mimeType: "text/plain", body: { data: Buffer.from("plain body").toString("base64url") } }, { mimeType: "application/pdf", filename: "inv.pdf", body: {} }] },
    });
    expect(simple).toMatchObject({ from: "Bob <bob@x.com>", subject: "Invoice", text: "plain body", unread: true, attachments: ["inv.pdf"] });
  });
});

describe("Google Calendar", () => {
  it("creates events in the chosen timezone with attendees and Meet", async () => {
    const g = fakeGoogle((c) => (c.method === "POST" ? { json: { id: "ev1", htmlLink: "https://calendar.google.com/x" } } : undefined));
    await run(
      [n("t", "trigger.manual"), n("cal", "google.calendar", { operation: "create", summary: "Demo", start: "2026-12-10T09:00", end: "2026-12-10T09:30", timezone: "Asia/Colombo", attendees: "a@x.com, b@x.com", meet: true })],
      [e("t", "cal")],
      g,
    );
    const call = g.api()[0];
    expect(call.url.pathname).toBe("/calendar/v3/calendars/primary/events");
    expect(call.url.searchParams.get("conferenceDataVersion")).toBe("1");
    expect(JSON.parse(String(call.body))).toMatchObject({ summary: "Demo", start: { dateTime: "2026-12-10T09:00:00", timeZone: "Asia/Colombo" }, attendees: [{ email: "a@x.com" }, { email: "b@x.com" }] });
    expect(eventTime("2026-12-25", "UTC")).toEqual({ date: "2026-12-25" });
  });

  it("turns missing-scope errors into a reconnect hint", async () => {
    const g = fakeGoogle(() => ({ status: 403, json: { error: { message: "Request had insufficient authentication scopes." } } }));
    await expect(run([n("t", "trigger.manual"), n("cal", "google.calendar", { operation: "list" })], [e("t", "cal")], g)).rejects.toThrow(/reconnect the Google credential with Google Calendar enabled/);
  });
});

describe("Google node registration", () => {
  it("registers all Google nodes and requires a credential to publish", () => {
    for (const t of ["google.sheets", "google.sheetsTrigger", "google.drive", "google.driveTrigger", "google.gmail", "google.gmailTrigger", "google.calendar"]) expect(registry.has(t), t).toBe(true);
    const v = validateWorkflow({ nodes: [{ ...n("t", "trigger.manual") }, { ...n("s", "google.sheets", { operation: "read", spreadsheet: SHEET }), credentials: undefined }], edges: [e("t", "s")] }, registry, { mode: "publish" });
    expect(v.missingCredentials.map((m) => m.credentialTypes)).toEqual([["googleOAuth2", "googleServiceAccount"]]);
  });
});
