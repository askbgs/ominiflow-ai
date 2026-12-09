import { describe, expect, it } from "vitest";
import { createRegistry, sniffMime, parseDataUri, decodeBase64 } from "@ominiflow/nodes";
import { runWorkflow, type NodeRunRecord } from "@ominiflow/workflow-engine";
import type { HttpRequestOptions, HttpResponse } from "@ominiflow/node-sdk";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEklEQVR4nGP4z8CAFWEXHbQSACj/P8Fu7N9hAAAAAElFTkSuQmCC", "base64");
const FILE_ID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";

function services() {
  const saved: { name: string; mimeType: string; data: Uint8Array }[] = [];
  const calls: string[] = [];
  return {
    saved,
    calls,
    s: {
      getCredential: async () => ({}),
      http: async (url: string, o: HttpRequestOptions = {}): Promise<HttpResponse> => {
        calls.push(url);
        if (url.includes("missing")) return { status: 404, headers: {}, bodyText: "", url };
        const body = url.endsWith(".png") ? PNG : Buffer.from('{"hello":"world"}');
        const headers: Record<string, string> = url.endsWith(".png") ? { "content-type": "image/png" } : { "content-type": "application/json", "content-disposition": 'attachment; filename="data.json"' };
        return { status: 200, headers, bodyText: o.responseEncoding === "base64" ? body.toString("base64") : body.toString(), url };
      },
      saveFile: async (_n: string, data: Uint8Array, o: { name: string; mimeType: string }) => {
        saved.push({ ...o, data });
        return { id: FILE_ID, url: `https://app.test/api/files/${FILE_ID}?sig=s`, name: o.name, mimeType: o.mimeType, size: data.byteLength };
      },
      readFile: async (idOrUrl: string) => {
        if (!idOrUrl.includes(FILE_ID)) throw new Error("not found");
        return { id: FILE_ID, name: "pic.png", mimeType: "image/png", size: PNG.byteLength, data: new Uint8Array(PNG) };
      },
    },
  };
}

async function convert(type: string, config: Record<string, unknown>, input: Record<string, unknown> = {}) {
  const svc = services();
  const seen: Record<string, NodeRunRecord> = {};
  const r = await runWorkflow({
    definition: {
      nodes: [
        { id: "t", type: "trigger.manual", typeVersion: 1, name: "t", position: { x: 0, y: 0 }, config: { sampleData: input } },
        { id: "c", type, typeVersion: 1, name: "c", position: { x: 0, y: 0 }, config },
      ],
      edges: [{ source: "t", target: "c", sourceHandle: "out-0", targetHandle: "in-0" }],
    },
    registry: createRegistry(),
    workflow: { id: "wf", name: "w", workspaceId: "ws" },
    execution: { id: "ex", isTest: true, mode: "manual" },
    services: svc.s,
    hooks: { onNodeFinish: (rec) => void (seen[rec.nodeId] = rec) },
    sleep: async () => undefined,
  });
  return { r, json: seen.c?.outputs?.[0]?.[0]?.json as any, error: seen.c?.error?.message, svc };
}

describe("detection helpers", () => {
  it("sniffs common types", () => {
    expect(sniffMime(PNG)).toBe("image/png");
    expect(sniffMime(Buffer.from("%PDF-1.7"))).toBe("application/pdf");
    expect(sniffMime(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(sniffMime(Buffer.from("<svg xmlns='x'/>"))).toBe("image/svg+xml");
    expect(sniffMime(Buffer.from("hello"))).toBeNull();
  });
  it("parses data URIs and tolerant base64", () => {
    expect(parseDataUri("data:text/plain;base64,aGk=")).toMatchObject({ mimeType: "text/plain" });
    expect(parseDataUri("data:,hi%20there").data.toString()).toBe("hi there");
    expect(decodeBase64("aG k=\n").toString()).toBe("hi");
    expect(decodeBase64("data:image/png;base64,aGk=").toString()).toBe("hi");
    expect(() => decodeBase64("not*base64")).toThrow(/not valid base64/);
  });
});

describe("conversion nodes", () => {
  it("URL to Base64", async () => {
    const { json } = await convert("file.urlToBase64", { value: "{{ $json.url }}" }, { url: "https://cdn.test/a.png" });
    expect(json.base64).toBe(PNG.toString("base64"));
    expect(json.base64Info).toEqual({ mimeType: "image/png", size: PNG.byteLength, fileName: "a.png" });
    expect(json.url).toBe("https://cdn.test/a.png"); // input kept
  });
  it("URL to Bytes", async () => {
    const { json } = await convert("file.urlToBytes", { value: "https://cdn.test/a.png" });
    expect(json.bytes.slice(0, 4)).toEqual([0x89, 0x50, 0x4e, 0x47]);
    expect(json.bytes).toHaveLength(PNG.byteLength);
  });
  it("Download File keeps the server's file name and type", async () => {
    const { json, svc } = await convert("file.download", { value: "https://api.test/export" });
    expect(json.file).toMatchObject({ fileId: FILE_ID, fileName: "data.json", mimeType: "application/json", size: 17 });
    expect(svc.saved[0].name).toBe("data.json");
  });
  it("Base64 to File detects the type and adds an extension", async () => {
    const { json, svc } = await convert("file.base64ToFile", { value: "{{ $json.b64 }}", fileName: "poster" }, { b64: PNG.toString("base64") });
    expect(json.file.mimeType).toBe("image/png");
    expect(svc.saved[0].name).toBe("poster.png");
  });
  it("File to Base64 reads a stored file object without downloading it", async () => {
    const { json, svc } = await convert("file.fileToBase64", { value: "{{ $json.image }}" }, { image: { url: `https://app.test/api/files/${FILE_ID}?sig=s`, fileId: FILE_ID } });
    expect(json.base64).toBe(PNG.toString("base64"));
    expect(svc.calls).toEqual([]);
  });
  it("Convert Data: text ⇄ base64 ⇄ hex, JSON, data URI, info, hashes", async () => {
    expect((await convert("file.convert", { source: "text", target: "base64", value: "Vanakkam 🙏" })).json.data).toBe(Buffer.from("Vanakkam 🙏").toString("base64"));
    expect((await convert("file.convert", { source: "base64", target: "text", value: Buffer.from("hello").toString("base64") })).json.data).toBe("hello");
    expect((await convert("file.convert", { source: "text", target: "hex", value: "AB" })).json.data).toBe("4142");
    expect((await convert("file.convert", { source: "hex", target: "text", value: "0x41 42" })).json.data).toBe("AB");
    expect((await convert("file.convert", { source: "bytes", target: "text", value: "[72,105]" })).json.data).toBe("Hi");
    expect((await convert("file.convert", { source: "base64", target: "json", value: Buffer.from('{"a":1}').toString("base64") })).json.data).toEqual({ a: 1 });
    expect((await convert("file.convert", { source: "json", target: "text", value: "{{ $json.o }}" }, { o: { a: 1 } })).json.data).toBe('{\n  "a": 1\n}');
    expect((await convert("file.convert", { source: "url", target: "dataUri", value: "https://cdn.test/a.png" })).json.data).toBe(`data:image/png;base64,${PNG.toString("base64")}`);
    expect((await convert("file.convert", { source: "dataUri", target: "info", value: "data:text/csv;base64,YSxi" })).json.data).toEqual({ mimeType: "text/csv", size: 3, extension: "csv" });
    const h = await convert("file.convert", { source: "text", target: "base64", value: "abc", hash: true, outputField: "out", keepInput: false });
    expect(h.json.outHash.sha256).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(Object.keys(h.json).sort()).toEqual(["out", "outHash", "outInfo"]);
  });
  it("Text to File uses the name's extension for the type", async () => {
    const { json } = await convert("file.textToFile", { value: "a,b\n1,2", fileName: "report.csv" });
    expect(json.file).toMatchObject({ fileName: "report.csv", mimeType: "text/csv" });
  });
  it("explains bad input", async () => {
    expect((await convert("file.urlToBase64", { value: "https://cdn.test/missing.png" })).error).toMatch(/HTTP 404/);
    expect((await convert("file.urlToBase64", { value: "ftp://x" })).error).toMatch(/Not an http/);
    expect((await convert("file.convert", { source: "base64", target: "text", value: "@@@" })).error).toMatch(/not valid base64/);
    expect((await convert("file.urlToBase64", { value: "{{ $json.nothing }}" })).error).toMatch(/empty/);
  });
});
