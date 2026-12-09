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
  images: { url?: string; b64?: string }[];
  model: string;
}

export interface AiProvider {
  id: AiProviderId;
  defaultModel: string;
  chat(req: ChatRequest): Promise<ChatResponse>;
  embed(texts: string[], model?: string, signal?: AbortSignal): Promise<EmbeddingResponse>;
  generateImage(prompt: string, opts?: { model?: string; size?: string; signal?: AbortSignal }): Promise<ImageResponse>;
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
      const model = opts.model || "gpt-image-1";
      const data = await postJson(fetchImpl, `${baseUrl}/images/generations`, h, { model, prompt, size: opts.size || "1024x1024", n: 1 }, opts.signal);
      return { model, images: (data.data ?? []).map((d: any) => ({ url: d.url, b64: d.b64_json })) };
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
      throw new AiProviderError("Anthropic does not provide image generation — choose OpenAI for images");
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
    async generateImage() {
      throw new AiProviderError("Image generation via Gemini is not supported yet — choose OpenAI for images");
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
