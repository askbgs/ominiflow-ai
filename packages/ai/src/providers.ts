export type AiProviderId = "openai" | "anthropic" | "gemini";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface ChatRequest {
  model?: string;
  messages: ChatMessage[];
  temperature?: number;
  maxTokens?: number;
  /** Ask the model for a JSON object response. */
  json?: boolean;
  signal?: AbortSignal;
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
}

export interface ChatResponse {
  text: string;
  model: string;
  provider: AiProviderId;
  usage: TokenUsage;
}

export interface EmbeddingResponse {
  vectors: number[][];
  model: string;
  usage: TokenUsage;
}

export interface ImageResponse {
  /** Raw image bytes as base64 + their MIME type. */
  images: { b64: string; mimeType: string; revisedPrompt?: string }[];
  model: string;
  text?: string;
}

export type ImageShape = "square" | "landscape" | "portrait";
export interface ImageOptions {
  model?: string;
  shape?: ImageShape;
  quality?: "auto" | "low" | "medium" | "high";
  signal?: AbortSignal;
}

export type ModelPurpose = "chat" | "embedding" | "image";
export interface ModelInfo {
  id: string;
  label: string;
}

export interface AiProvider {
  id: AiProviderId;
  defaultModel: string;
  chat(req: ChatRequest): Promise<ChatResponse>;
  embed(texts: string[], model?: string, signal?: AbortSignal): Promise<EmbeddingResponse>;
  generateImage(prompt: string, opts?: ImageOptions): Promise<ImageResponse>;
  /** Models available to this key for a purpose (newest first where the API says). */
  listModels(purpose: ModelPurpose, signal?: AbortSignal): Promise<ModelInfo[]>;
}

export class AiProviderError extends Error {
  constructor(message: string, public readonly status?: number, public readonly retryable = false) {
    super(message);
    this.name = "AiProviderError";
  }
}

type FetchLike = typeof fetch;

async function postJson(fetchImpl: FetchLike, url: string, headers: Record<string, string>, body: unknown, signal?: AbortSignal) {
  const res = await fetchImpl(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
    signal,
  });
  const text = await res.text();
  let data: any;
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text };
  }
  if (!res.ok) {
    const msg = data?.error?.message ?? data?.error ?? data?.raw ?? `HTTP ${res.status}`;
    throw new AiProviderError(`${typeof msg === "string" ? msg : JSON.stringify(msg)}`, res.status, res.status === 429 || res.status >= 500);
  }
  return data;
}

async function getJson(fetchImpl: FetchLike, url: string, headers: Record<string, string>, signal?: AbortSignal) {
  const res = await fetchImpl(url, { method: "GET", headers, signal });
  const text = await res.text();
  let data: any;
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text };
  }
  if (!res.ok) {
    const msg = data?.error?.message ?? data?.error ?? `HTTP ${res.status}`;
    throw new AiProviderError(typeof msg === "string" ? msg : JSON.stringify(msg), res.status, res.status === 429 || res.status >= 500);
  }
  return data;
}

export const DEFAULT_IMAGE_MODELS: Record<string, string> = { openai: "gpt-image-1", gemini: "imagen-4.0-generate-001" };

/** OpenAI image sizes differ per model family. */
export function openAiImageSize(model: string, shape: ImageShape = "square"): string {
  if (model.startsWith("dall-e-2")) return shape === "square" ? "1024x1024" : "1024x1024";
  if (model.startsWith("dall-e-3")) return { square: "1024x1024", landscape: "1792x1024", portrait: "1024x1792" }[shape];
  return { square: "1024x1024", landscape: "1536x1024", portrait: "1024x1536" }[shape];
}

/** Classify an OpenAI model id by purpose. */
export function openAiPurpose(id: string): ModelPurpose | null {
  if (/dall-e|gpt-image|image-gen/i.test(id)) return "image";
  if (/embedding/i.test(id)) return "embedding";
  if (/(audio|realtime|tts|transcribe|whisper|moderation|search|computer-use|instruct|babbage|davinci)/i.test(id)) return null;
  if (/^(gpt|o\d|chatgpt)/i.test(id)) return "chat";
  return null;
}

export const DEFAULT_MODELS: Record<AiProviderId, string> = {
  openai: process.env.OPENAI_MODEL || "gpt-4o-mini",
  anthropic: process.env.ANTHROPIC_MODEL || "claude-sonnet-4-5",
  gemini: process.env.GEMINI_MODEL || "gemini-2.5-flash",
};

function openai(apiKey: string, fetchImpl: FetchLike, baseUrl = "https://api.openai.com/v1"): AiProvider {
  const h = { authorization: `Bearer ${apiKey}` };
  return {
    id: "openai",
    defaultModel: DEFAULT_MODELS.openai,
    async chat(req) {
      const model = req.model || DEFAULT_MODELS.openai;
      const data = await postJson(
        fetchImpl,
        `${baseUrl}/chat/completions`,
        h,
        {
          model,
          messages: req.messages,
          temperature: req.temperature,
          max_tokens: req.maxTokens,
          ...(req.json ? { response_format: { type: "json_object" } } : {}),
        },
        req.signal,
      );
      return {
        text: data.choices?.[0]?.message?.content ?? "",
        model: data.model ?? model,
        provider: "openai",
        usage: { inputTokens: data.usage?.prompt_tokens ?? 0, outputTokens: data.usage?.completion_tokens ?? 0 },
      };
    },
    async embed(texts, model = "text-embedding-3-small", signal) {
      const data = await postJson(fetchImpl, `${baseUrl}/embeddings`, h, { model, input: texts }, signal);
      return {
        vectors: data.data.map((d: any) => d.embedding),
        model,
        usage: { inputTokens: data.usage?.prompt_tokens ?? 0, outputTokens: 0 },
      };
    },
    async generateImage(prompt, opts = {}) {
      const model = opts.model || DEFAULT_IMAGE_MODELS.openai;
      const isDalle = model.startsWith("dall-e");
      const body: Record<string, unknown> = { model, prompt, n: 1, size: openAiImageSize(model, opts.shape) };
      // gpt-image-* always returns base64 and rejects response_format; DALL·E needs it to skip expiring URLs
      if (isDalle) body.response_format = "b64_json";
      if (opts.quality && opts.quality !== "auto") {
        if (model.startsWith("dall-e-3")) body.quality = opts.quality === "high" ? "hd" : "standard";
        else if (!isDalle) body.quality = opts.quality;
      }
      const data = await postJson(fetchImpl, `${baseUrl}/images/generations`, h, body, opts.signal);
      const images = await Promise.all(
        (data.data ?? []).map(async (d: any) => {
          if (d.b64_json) return { b64: d.b64_json as string, mimeType: "image/png", revisedPrompt: d.revised_prompt };
          // some OpenAI-compatible gateways only return URLs
          const r = await fetchImpl(d.url, { signal: opts.signal });
          if (!r.ok) throw new AiProviderError(`Could not download the generated image (HTTP ${r.status})`);
          return { b64: Buffer.from(await r.arrayBuffer()).toString("base64"), mimeType: r.headers.get("content-type") || "image/png", revisedPrompt: d.revised_prompt };
        }),
      );
      if (!images.length) throw new AiProviderError("The model returned no image");
      return { model, images };
    },
    async listModels(purpose, signal) {
      const data = await getJson(fetchImpl, `${baseUrl}/models`, h, signal);
      const all: { id: string; created?: number }[] = data.data ?? [];
      const matched = all.filter((m) => openAiPurpose(m.id) === purpose);
      // OpenAI-compatible gateways (OpenRouter, local) use other naming: fall back to everything
      const list = matched.length || baseUrl.includes("api.openai.com") ? matched : all;
      return list.sort((a, b) => (b.created ?? 0) - (a.created ?? 0)).map((m) => ({ id: m.id, label: m.id }));
    },
  };
}

function anthropic(apiKey: string, fetchImpl: FetchLike): AiProvider {
  return {
    id: "anthropic",
    defaultModel: DEFAULT_MODELS.anthropic,
    async chat(req) {
      const model = req.model || DEFAULT_MODELS.anthropic;
      const system = req.messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
      let messages = req.messages.filter((m) => m.role !== "system").map((m) => ({ role: m.role, content: m.content }));
      if (req.json) {
        // JSON mode is enforced via instruction + assistant prefill
        messages = [...messages, { role: "assistant", content: "{" }];
      }
      const data = await postJson(
        fetchImpl,
        "https://api.anthropic.com/v1/messages",
        { "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
        {
          model,
          system: req.json ? `${system}\n\nRespond with a single JSON object only.` : system || undefined,
          messages,
          max_tokens: req.maxTokens ?? 4096,
          temperature: req.temperature,
        },
        req.signal,
      );
      const text = (data.content ?? []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("");
      return {
        text: req.json ? `{${text}` : text,
        model: data.model ?? model,
        provider: "anthropic",
        usage: { inputTokens: data.usage?.input_tokens ?? 0, outputTokens: data.usage?.output_tokens ?? 0 },
      };
    },
    async embed() {
      throw new AiProviderError("Anthropic does not provide an embeddings API — choose OpenAI or Gemini for embeddings");
    },
    async generateImage() {
      throw new AiProviderError("Anthropic does not provide image generation — choose OpenAI or Gemini for images");
    },
    async listModels(purpose, signal) {
      if (purpose !== "chat") return [];
      const data = await getJson(fetchImpl, "https://api.anthropic.com/v1/models?limit=100", { "x-api-key": apiKey, "anthropic-version": "2023-06-01" }, signal);
      return (data.data ?? []).map((m: any) => ({ id: m.id, label: m.display_name ? `${m.display_name} (${m.id})` : m.id }));
    },
  };
}

function gemini(apiKey: string, fetchImpl: FetchLike): AiProvider {
  const base = "https://generativelanguage.googleapis.com/v1beta";
  const h = { "x-goog-api-key": apiKey };
  return {
    id: "gemini",
    defaultModel: DEFAULT_MODELS.gemini,
    async chat(req) {
      const model = req.model || DEFAULT_MODELS.gemini;
      const system = req.messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
      const contents = req.messages
        .filter((m) => m.role !== "system")
        .map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] }));
      const data = await postJson(
        fetchImpl,
        `${base}/models/${encodeURIComponent(model)}:generateContent`,
        h,
        {
          contents,
          ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
          generationConfig: {
            temperature: req.temperature,
            maxOutputTokens: req.maxTokens,
            ...(req.json ? { responseMimeType: "application/json" } : {}),
          },
        },
        req.signal,
      );
      const text = (data.candidates?.[0]?.content?.parts ?? []).map((p: any) => p.text ?? "").join("");
      return {
        text,
        model,
        provider: "gemini",
        usage: { inputTokens: data.usageMetadata?.promptTokenCount ?? 0, outputTokens: data.usageMetadata?.candidatesTokenCount ?? 0 },
      };
    },
    async embed(texts, model = "text-embedding-004", signal) {
      const data = await postJson(
        fetchImpl,
        `${base}/models/${model}:batchEmbedContents`,
        h,
        { requests: texts.map((t) => ({ model: `models/${model}`, content: { parts: [{ text: t }] } })) },
        signal,
      );
      return { vectors: data.embeddings.map((e: any) => e.values), model, usage: { inputTokens: 0, outputTokens: 0 } };
    },
    async generateImage(prompt, opts = {}) {
      const model = opts.model || DEFAULT_IMAGE_MODELS.gemini;
      const aspectRatio = { square: "1:1", landscape: "16:9", portrait: "9:16" }[opts.shape ?? "square"];
      if (model.startsWith("imagen")) {
        const data = await postJson(fetchImpl, `${base}/models/${encodeURIComponent(model)}:predict`, h, { instances: [{ prompt }], parameters: { sampleCount: 1, aspectRatio } }, opts.signal);
        const images = (data.predictions ?? []).filter((p: any) => p.bytesBase64Encoded).map((p: any) => ({ b64: p.bytesBase64Encoded, mimeType: p.mimeType || "image/png" }));
        if (!images.length) throw new AiProviderError("Imagen returned no image (the prompt may have been blocked by safety filters)");
        return { model, images };
      }
      // Gemini native image models (e.g. gemini-2.5-flash-image)
      const data = await postJson(
        fetchImpl,
        `${base}/models/${encodeURIComponent(model)}:generateContent`,
        h,
        { contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig: { responseModalities: ["TEXT", "IMAGE"], imageConfig: { aspectRatio } } },
        opts.signal,
      );
      const parts = data.candidates?.[0]?.content?.parts ?? [];
      const images = parts.filter((p: any) => p.inlineData?.data).map((p: any) => ({ b64: p.inlineData.data, mimeType: p.inlineData.mimeType || "image/png" }));
      const text = parts.map((p: any) => p.text ?? "").join("").trim();
      if (!images.length) throw new AiProviderError(text ? `The model replied without an image: ${text.slice(0, 200)}` : "The model returned no image — choose an image model (Imagen or a Gemini *-image model)");
      return { model, images, text };
    },
    async listModels(purpose, signal) {
      const data = await getJson(fetchImpl, `${base}/models?pageSize=1000`, h, signal);
      const list: { name: string; displayName?: string; supportedGenerationMethods?: string[] }[] = data.models ?? [];
      return list
        .filter((m) => {
          const methods = m.supportedGenerationMethods ?? [];
          const id = m.name.replace(/^models\//, "");
          if (purpose === "embedding") return methods.includes("embedContent");
          if (purpose === "image") return /imagen/.test(id) || (/image/.test(id) && methods.includes("generateContent"));
          return methods.includes("generateContent") && !/(image|imagen|embedding|aqa|tts|veo)/.test(id);
        })
        .map((m) => {
          const id = m.name.replace(/^models\//, "");
          return { id, label: m.displayName ? `${m.displayName} (${id})` : id };
        });
    },
  };
}

export interface ProviderConfig {
  provider: AiProviderId;
  apiKey?: string;
  baseUrl?: string;
  fetchImpl?: FetchLike;
}

const ENV_KEYS: Record<AiProviderId, string> = {
  openai: "OPENAI_API_KEY",
  anthropic: "ANTHROPIC_API_KEY",
  gemini: "GEMINI_API_KEY",
};

/** Create a provider. Falls back to the platform key from the environment. */
export function createProvider(cfg: ProviderConfig): AiProvider {
  const apiKey = cfg.apiKey || process.env[ENV_KEYS[cfg.provider]];
  if (!apiKey) {
    throw new AiProviderError(`No API key configured for ${cfg.provider}. Add a credential or set ${ENV_KEYS[cfg.provider]}.`);
  }
  const f = cfg.fetchImpl ?? fetch;
  switch (cfg.provider) {
    case "openai":
      return openai(apiKey, f, cfg.baseUrl || process.env.OPENAI_BASE_URL || undefined);
    case "anthropic":
      return anthropic(apiKey, f);
    case "gemini":
      return gemini(apiKey, f);
    default:
      throw new AiProviderError(`Unknown AI provider ${cfg.provider as string}`);
  }
}

export function availableProviders(): AiProviderId[] {
  return (Object.keys(ENV_KEYS) as AiProviderId[]).filter((p) => Boolean(process.env[ENV_KEYS[p]]));
}

export function defaultProviderId(): AiProviderId | null {
  const pref = process.env.AI_DEFAULT_PROVIDER as AiProviderId | undefined;
  const avail = availableProviders();
  if (pref && avail.includes(pref)) return pref;
  return avail[0] ?? null;
}

/** Extract the first JSON object from model output (tolerates code fences). */
export function extractJson<T = unknown>(text: string): T {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = fenced ? fenced[1] : text;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start === -1 || end === -1) throw new AiProviderError("Model did not return JSON");
  return JSON.parse(candidate.slice(start, end + 1)) as T;
}
