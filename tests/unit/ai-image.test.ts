import { describe, expect, it } from "vitest";
import { createProvider, openAiImageSize, openAiPurpose } from "@ominiflow/ai";
import { createRegistry } from "@ominiflow/nodes";
import { runWorkflow, type NodeRunRecord } from "@ominiflow/workflow-engine";
import type { HttpRequestOptions, HttpResponse } from "@ominiflow/node-sdk";

// 1x1 transparent PNG
const PNG_B64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

const jsonFetch = (route: (url: string, body: any) => unknown) => {
  const calls: { url: string; body: any; headers: any }[] = [];
  const fetchImpl = (async (url: string, init: RequestInit = {}) => {
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url, body, headers: init.headers });
    return new Response(JSON.stringify(route(url, body)), { status: 200, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  return { calls, fetchImpl };
};

describe("image model helpers", () => {
  it("picks sizes per model family and shape", () => {
    expect(openAiImageSize("dall-e-3", "landscape")).toBe("1792x1024");
    expect(openAiImageSize("dall-e-3", "portrait")).toBe("1024x1792");
    expect(openAiImageSize("gpt-image-1", "landscape")).toBe("1536x1024");
    expect(openAiImageSize("gpt-image-1", "square")).toBe("1024x1024");
  });
  it("classifies OpenAI model ids", () => {
    expect(openAiPurpose("gpt-image-1")).toBe("image");
    expect(openAiPurpose("dall-e-3")).toBe("image");
    expect(openAiPurpose("text-embedding-3-small")).toBe("embedding");
    expect(openAiPurpose("gpt-4o-mini")).toBe("chat");
    expect(openAiPurpose("whisper-1")).toBeNull();
  });
});

describe("listModels", () => {
  it("OpenAI: filters /v1/models by purpose", async () => {
    const { fetchImpl } = jsonFetch(() => ({ data: [{ id: "gpt-4o-mini" }, { id: "gpt-image-1" }, { id: "dall-e-3" }, { id: "text-embedding-3-small" }, { id: "whisper-1" }] }));
    const p = createProvider({ provider: "openai", apiKey: "sk-test-123456", fetchImpl });
    expect((await p.listModels("image")).map((m) => m.id).sort()).toEqual(["dall-e-3", "gpt-image-1"]);
    expect((await p.listModels("chat")).map((m) => m.id)).toEqual(["gpt-4o-mini"]);
    expect((await p.listModels("embedding")).map((m) => m.id)).toEqual(["text-embedding-3-small"]);
  });
  it("Gemini: uses supportedGenerationMethods", async () => {
    const { fetchImpl } = jsonFetch(() => ({
      models: [
        { name: "models/gemini-2.5-flash", displayName: "Gemini 2.5 Flash", supportedGenerationMethods: ["generateContent"] },
        { name: "models/text-embedding-004", supportedGenerationMethods: ["embedContent"] },
        { name: "models/imagen-4.0-generate-001", supportedGenerationMethods: ["predict"] },
        { name: "models/gemini-2.5-flash-image", supportedGenerationMethods: ["generateContent"] },
      ],
    }));
    const p = createProvider({ provider: "gemini", apiKey: "g-test-123456", fetchImpl });
    const image = (await p.listModels("image")).map((m) => m.id);
    expect(image).toContain("imagen-4.0-generate-001");
    expect(image).toContain("gemini-2.5-flash-image");
    expect((await p.listModels("embedding")).map((m) => m.id)).toEqual(["text-embedding-004"]);
    expect((await p.listModels("chat")).map((m) => m.id)).toContain("gemini-2.5-flash");
  });
});

describe("generateImage", () => {
  it("OpenAI gpt-image: sends size/quality, returns bytes", async () => {
    const { calls, fetchImpl } = jsonFetch(() => ({ data: [{ b64_json: PNG_B64 }] }));
    const p = createProvider({ provider: "openai", apiKey: "sk-test-123456", fetchImpl });
    const r = await p.generateImage("a red fox", { model: "gpt-image-1", shape: "landscape", quality: "high" });
    expect(r.images[0].b64).toBe(PNG_B64);
    expect(r.images[0].mimeType).toBe("image/png");
    expect(calls[0].body).toMatchObject({ model: "gpt-image-1", size: "1536x1024", quality: "high", prompt: "a red fox" });
    expect(calls[0].body.response_format).toBeUndefined(); // gpt-image rejects response_format
  });
  it("OpenAI DALL·E 3: asks for b64_json", async () => {
    const { calls, fetchImpl } = jsonFetch(() => ({ data: [{ b64_json: PNG_B64, revised_prompt: "a fox, red" }] }));
    const p = createProvider({ provider: "openai", apiKey: "sk-test-123456", fetchImpl });
    const r = await p.generateImage("a red fox", { model: "dall-e-3", shape: "portrait" });
    expect(calls[0].body).toMatchObject({ response_format: "b64_json", size: "1024x1792" });
    expect(r.images[0].revisedPrompt).toBe("a fox, red");
  });
  it("Gemini Imagen: :predict with aspect ratio", async () => {
    const { calls, fetchImpl } = jsonFetch(() => ({ predictions: [{ bytesBase64Encoded: PNG_B64, mimeType: "image/png" }] }));
    const p = createProvider({ provider: "gemini", apiKey: "g-test-123456", fetchImpl });
    const r = await p.generateImage("a red fox", { model: "imagen-4.0-generate-001", shape: "landscape" });
    expect(calls[0].url).toContain("imagen-4.0-generate-001:predict");
    expect(calls[0].body.parameters.aspectRatio).toBe("16:9");
    expect(r.images[0].b64).toBe(PNG_B64);
  });
  it("Gemini image model: generateContent with IMAGE modality", async () => {
    const { calls, fetchImpl } = jsonFetch(() => ({ candidates: [{ content: { parts: [{ text: "Here you go" }, { inlineData: { mimeType: "image/png", data: PNG_B64 } }] } }] }));
    const p = createProvider({ provider: "gemini", apiKey: "g-test-123456", fetchImpl });
    const r = await p.generateImage("a red fox", { model: "gemini-2.5-flash-image" });
    expect(calls[0].url).toContain(":generateContent");
    expect(calls[0].body.generationConfig.responseModalities).toContain("IMAGE");
    expect(r.images[0].b64).toBe(PNG_B64);
    expect(r.text).toBe("Here you go");
  });
  it("Anthropic has no image generation", async () => {
    const { fetchImpl } = jsonFetch(() => ({}));
    const p = createProvider({ provider: "anthropic", apiKey: "a-test-123456", fetchImpl });
    await expect(p.generateImage("x", {})).rejects.toThrow(/image/i);
  });
});

describe("AI Image node", () => {
  it("saves the generated image as a file and outputs a URL (not base64)", async () => {
    const registry = createRegistry();
    const saved: { name: string; mimeType: string; size: number }[] = [];
    const http = async (url: string, o: HttpRequestOptions = {}): Promise<HttpResponse> => {
      const body = JSON.stringify({ data: [{ b64_json: PNG_B64 }] });
      expect(url).toBe("https://api.openai.com/v1/images/generations");
      expect(JSON.parse(String(o.body)).model).toBe("dall-e-3");
      return { status: 200, headers: { "content-type": "application/json" }, bodyText: o.responseEncoding === "base64" ? Buffer.from(body).toString("base64") : body, url };
    };
    const seen: Record<string, NodeRunRecord> = {};
    const r = await runWorkflow({
      definition: {
        nodes: [
          { id: "t", type: "trigger.manual", typeVersion: 1, name: "t", position: { x: 0, y: 0 }, config: {} },
          { id: "img", type: "ai.image", typeVersion: 1, name: "img", position: { x: 0, y: 0 }, config: { provider: "openai", model: "dall-e-3", prompt: "a fox", fileName: "fox" }, credentials: { credential: "11111111-1111-1111-1111-111111111111" } },
        ],
        edges: [{ source: "t", target: "img", sourceHandle: "out-0", targetHandle: "in-0" }],
      },
      registry,
      workflow: { id: "wf", name: "img", workspaceId: "ws" },
      execution: { id: "ex", isTest: true, mode: "manual" },
      services: {
        getCredential: async () => ({ __type: "openaiApi", apiKey: "sk-test-123456" }),
        http,
        saveFile: async (_nodeId, data, o) => {
          saved.push({ name: o.name, mimeType: o.mimeType, size: data.byteLength });
          return { id: "f1", url: "https://app.example/api/files/f1?sig=abc", name: o.name, mimeType: o.mimeType, size: data.byteLength };
        },
      },
      hooks: { onNodeFinish: (rec) => void (seen[rec.nodeId] = rec) },
      sleep: async () => undefined,
    });
    expect(r.status).toBe("success");
    expect(saved).toEqual([{ name: "fox.png", mimeType: "image/png", size: Buffer.from(PNG_B64, "base64").byteLength }]);
    const out = (seen.img.outputs[0][0].json as any).image;
    expect(out).toMatchObject({ url: "https://app.example/api/files/f1?sig=abc", fileId: "f1", mimeType: "image/png", model: "dall-e-3", provider: "openai" });
    expect(out.base64).toBeUndefined();
  });
});
