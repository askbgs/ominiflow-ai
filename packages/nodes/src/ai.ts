import { z } from "zod";
import { defineNode, NodeOperationError, type ExecutionContext, type Item, type ParamField, type WorkflowNodeDefinition } from "@ominiflow/node-sdk";
import { createProvider, extractJson, type AiProvider, type AiProviderId, type ChatMessage } from "@ominiflow/ai";
import { cfg, credentialField, clone, kvToObject, setPath } from "./util";

const main = [{ name: "main" }];
const CRED_FOR: Record<AiProviderId, string> = { openai: "openaiApi", anthropic: "anthropicApi", gemini: "geminiApi" };

async function providerFor(ctx: ExecutionContext, provider: AiProviderId): Promise<AiProvider> {
  let apiKey: string | undefined;
  let baseUrl: string | undefined;
  if (ctx.hasCredential("credential")) {
    const c = await ctx.getCredential<{ apiKey: string; baseUrl?: string; __type?: string }>("credential");
    if (c.__type && c.__type !== CRED_FOR[provider]) throw new NodeOperationError(`Credential type ${c.__type} does not match provider ${provider}`);
    apiKey = c.apiKey;
    baseUrl = c.baseUrl || undefined;
  }
  return createProvider({ provider, apiKey, baseUrl, fetchImpl: fetchVia(ctx.http) });
}

/** fetch() adapter over the SSRF-protected node HTTP client (custom base URLs can't reach internal hosts). */
export function fetchVia(http: ExecutionContext["http"]): typeof fetch {
  return (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const r = await http(url, {
      method: init.method ?? "GET",
      headers: Object.fromEntries(new Headers(init.headers ?? {}).entries()),
      body: typeof init.body === "string" ? init.body : undefined,
      timeoutMs: 180_000,
      maxResponseBytes: 60 * 1024 * 1024,
      // binary-safe: callers decode via arrayBuffer() or text()
      responseEncoding: "base64",
    });
    const bytes = Buffer.from(r.bodyText, "base64");
    return new Response(r.status === 204 || r.status === 304 ? null : bytes, { status: r.status || 500, headers: r.headers });
  }) as typeof fetch;
}

async function chat(ctx: ExecutionContext, provider: AiProviderId, messages: ChatMessage[], i: number, json = false) {
  const p = await providerFor(ctx, provider);
  const model = (ctx.param<string>("model", i) || undefined) as string | undefined;
  const res = await p.chat({
    model,
    messages,
    temperature: ctx.rawConfig.temperature === undefined ? undefined : Number(ctx.param("temperature", i)),
    maxTokens: ctx.rawConfig.maxTokens === undefined ? undefined : Number(ctx.param("maxTokens", i)),
    json,
    signal: ctx.signal,
  });
  ctx.reportAiUsage({ provider, model: res.model, inputTokens: res.usage.inputTokens, outputTokens: res.usage.outputTokens });
  return res;
}

const providerField: ParamField = {
  name: "provider",
  label: "AI provider",
  type: "select",
  default: "anthropic",
  options: [
    { label: "Anthropic Claude", value: "anthropic" },
    { label: "OpenAI", value: "openai" },
    { label: "Google Gemini", value: "gemini" },
  ],
};
/** Model picker: the editor loads the live model list for the provider + selected credential. */
const modelField = (o: Partial<ParamField> & { modelPurpose: "chat" | "embedding" | "image" }): ParamField => ({
  name: "model",
  label: "Model",
  type: "model",
  description: "Loaded from the provider using the selected credential (or the platform key). Empty = provider default.",
  expressions: false,
  ...o,
});
const commonFieldsFor = (o: Partial<ParamField>): ParamField[] => [
  modelField({ modelPurpose: "chat", ...o }),
  { name: "temperature", label: "Temperature", type: "number", default: 0.7 },
  { name: "maxTokens", label: "Max output tokens", type: "number", default: 1024 },
];
const credAll = credentialField(["openaiApi", "anthropicApi", "geminiApi"], false, "API credential (empty = platform key)");
const common = {
  provider: z.enum(["openai", "anthropic", "gemini"]).default("anthropic"),
  model: z.string().optional(),
  temperature: z.coerce.number().min(0).max(2).optional(),
  maxTokens: z.coerce.number().int().min(1).max(64_000).optional(),
  outputField: z.string().default("text"),
};
const outputField: ParamField = { name: "outputField", label: "Output field", type: "string", default: "text", expressions: false };

function withResult(it: Item, i: number, field: string, value: unknown): Item {
  const json = clone(it.json);
  setPath(json, field || "text", value);
  return { json, pairedItem: i };
}

function chatNode(type: string, name: string, provider: AiProviderId, icon: string, color: string): WorkflowNodeDefinition {
  return defineNode({
    type,
    version: 1,
    name,
    description: `Send a prompt to ${name.replace(" Chat", "")} and get a response`,
    category: "ai",
    icon,
    color,
    inputs: main,
    outputs: main,
    requiresFeature: "ai",
    credentialTypes: [CRED_FOR[provider]],
    fields: [
      credentialField([CRED_FOR[provider]], false, "API credential (empty = platform key)"),
      { name: "systemPrompt", label: "System prompt", type: "text" },
      { name: "prompt", label: "Prompt", type: "text", required: true, default: "{{ $json.text }}" },
      ...commonFieldsFor({ modelProvider: provider }),
      { name: "jsonOutput", label: "Parse response as JSON", type: "boolean", default: false },
      outputField,
    ],
    configSchema: cfg({ ...common, systemPrompt: z.string().optional(), prompt: z.string().min(1), jsonOutput: z.boolean().default(false) }),
    async execute(ctx) {
      const out: Item[] = [];
      for (let i = 0; i < ctx.items.length; i++) {
        const sys = ctx.param<string>("systemPrompt", i);
        const messages: ChatMessage[] = [...(sys ? [{ role: "system" as const, content: String(sys) }] : []), { role: "user", content: String(ctx.param("prompt", i)) }];
        const json = Boolean(ctx.rawConfig.jsonOutput);
        const res = await chat(ctx, provider, messages, i, json);
        out.push(withResult(ctx.items[i], i, String(ctx.rawConfig.outputField ?? "text"), json ? extractJson(res.text) : res.text));
      }
      return { outputs: [out] };
    },
  });
}

/** Generic AI task node (provider selectable). */
function taskNode(
  type: string,
  name: string,
  description: string,
  icon: string,
  extraFields: ParamField[],
  extraSchema: z.ZodRawShape,
  build: (ctx: ExecutionContext, i: number) => { system: string; user: string; json: boolean },
  post: (text: string, ctx: ExecutionContext, i: number) => unknown,
  defaultOut = "text",
): WorkflowNodeDefinition {
  return defineNode({
    type,
    version: 1,
    name,
    description,
    category: "ai",
    icon,
    color: "#a855f7",
    inputs: main,
    outputs: main,
    requiresFeature: "ai",
    credentialTypes: ["openaiApi", "anthropicApi", "geminiApi"],
    fields: [providerField, credAll, ...extraFields, ...commonFieldsFor({ providerField: "provider" }), { ...outputField, default: defaultOut }],
    configSchema: cfg({ ...common, outputField: z.string().default(defaultOut), ...extraSchema }),
    async execute(ctx) {
      const out: Item[] = [];
      const provider = (ctx.rawConfig.provider ?? "anthropic") as AiProviderId;
      for (let i = 0; i < ctx.items.length; i++) {
        const b = build(ctx, i);
        const res = await chat(ctx, provider, [{ role: "system", content: b.system }, { role: "user", content: b.user }], i, b.json);
        out.push(withResult(ctx.items[i], i, String(ctx.rawConfig.outputField ?? defaultOut), post(res.text, ctx, i)));
      }
      return { outputs: [out] };
    },
  });
}

const textField: ParamField = { name: "text", label: "Input text", type: "text", required: true, default: "{{ $json.text }}" };

export const summarize = taskNode(
  "ai.summarize",
  "Text Summarization",
  "Summarize text in a chosen style and length",
  "FileText",
  [textField, { name: "style", label: "Style", type: "select", default: "paragraph", options: ["paragraph", "bullets", "tldr", "headline"].map((v) => ({ label: v, value: v })) }, { name: "language", label: "Output language", type: "string", default: "English" }, { name: "maxWords", label: "Max words", type: "number", default: 120 }],
  { text: z.string().min(1), style: z.string().default("paragraph"), language: z.string().default("English"), maxWords: z.coerce.number().default(120) },
  (ctx, i) => ({
    system: `You summarize text. Style: ${ctx.param("style", i)}. Language: ${ctx.param("language", i)}. At most ${ctx.param("maxWords", i)} words. Output only the summary.`,
    user: String(ctx.param("text", i)),
    json: false,
  }),
  (t) => t.trim(),
  "summary",
);

export const classify = taskNode(
  "ai.classify",
  "Text Classification",
  "Classify text into one of your categories",
  "Tags",
  [textField, { name: "categories", label: "Categories (comma-separated)", type: "string", required: true, placeholder: "billing, technical, sales, other" }, { name: "instructions", label: "Extra instructions", type: "text" }],
  { text: z.string().min(1), categories: z.string().min(1), instructions: z.string().optional() },
  (ctx, i) => ({
    system: `Classify the text into exactly one of these categories: ${ctx.param("categories", i)}. ${ctx.param("instructions", i) ?? ""}\nReturn JSON: {"category": "<one category>", "confidence": <0-1>, "reason": "<short>"}`,
    user: String(ctx.param("text", i)),
    json: true,
  }),
  (t, ctx, i) => {
    const r = extractJson<{ category: string; confidence?: number; reason?: string }>(t);
    const cats = String(ctx.param("categories", i)).split(",").map((s) => s.trim().toLowerCase());
    if (!cats.includes(String(r.category).toLowerCase())) r.category = cats[cats.length - 1] ?? r.category;
    return r;
  },
  "classification",
);

export const extract = taskNode(
  "ai.extract",
  "Information Extraction",
  "Extract named fields from unstructured text",
  "ScanText",
  [textField, { name: "fields", label: "Fields to extract", type: "keyValue", description: "key = field name, value = description" }],
  { text: z.string().min(1), fields: z.unknown() },
  (ctx, i) => ({
    system: `Extract these fields from the text and return a JSON object with exactly these keys (use null if absent):\n${Object.entries(kvToObject(ctx.param("fields", i))).map(([k, d]) => `- ${k}: ${d}`).join("\n")}`,
    user: String(ctx.param("text", i)),
    json: true,
  }),
  (t) => extractJson(t),
  "extracted",
);

export const structuredOutput = taskNode(
  "ai.structured",
  "Structured Output Generator",
  "Generate JSON that follows a schema you provide",
  "Braces",
  [{ name: "instructions", label: "Instructions", type: "text", required: true }, { name: "schema", label: "JSON schema / example shape", type: "json", required: true, expressions: false }, { name: "input", label: "Input data", type: "text", default: "{{ $json }}" }],
  { instructions: z.string().min(1), schema: z.unknown(), input: z.unknown().optional() },
  (ctx, i) => {
    const schema = ctx.rawConfig.schema;
    return {
      system: `${ctx.param("instructions", i)}\nReturn ONLY a JSON object matching this schema/shape:\n${typeof schema === "string" ? schema : JSON.stringify(schema)}`,
      user: (() => { const v = ctx.param("input", i); return typeof v === "string" ? v : JSON.stringify(v); })(),
      json: true,
    };
  },
  (t) => extractJson(t),
  "data",
);

export const embeddings = defineNode({
  type: "ai.embeddings",
  version: 1,
  name: "Embedding Generator",
  description: "Create vector embeddings for text (OpenAI or Gemini)",
  category: "ai",
  icon: "Binary",
  color: "#a855f7",
  inputs: main,
  outputs: main,
  requiresFeature: "ai",
  credentialTypes: ["openaiApi", "geminiApi"],
  fields: [
    { ...providerField, default: "openai", options: [{ label: "OpenAI", value: "openai" }, { label: "Google Gemini", value: "gemini" }] },
    credentialField(["openaiApi", "geminiApi"], false, "API credential (empty = platform key)"),
    textField,
    modelField({ modelPurpose: "embedding", providerField: "provider" }),
    { ...outputField, default: "embedding" },
  ],
  configSchema: cfg({ provider: z.enum(["openai", "gemini"]).default("openai"), text: z.string().min(1), model: z.string().optional(), outputField: z.string().default("embedding") }),
  async execute(ctx) {
    const provider = (ctx.rawConfig.provider ?? "openai") as AiProviderId;
    const p = await providerFor(ctx, provider);
    const texts = ctx.items.map((_, i) => String(ctx.param("text", i)));
    const res = await p.embed(texts, (ctx.rawConfig.model as string) || undefined, ctx.signal);
    ctx.reportAiUsage({ provider, model: res.model, inputTokens: res.usage.inputTokens, outputTokens: 0 });
    return { outputs: [ctx.items.map((it, i) => withResult(it, i, String(ctx.rawConfig.outputField ?? "embedding"), res.vectors[i]))] };
  },
});

const IMAGE_EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif" };

export const imageGen = defineNode({
  type: "ai.image",
  version: 1,
  name: "AI Image Generation",
  description: "Generate an image from a prompt with OpenAI (GPT Image, DALL·E) or Google (Imagen, Gemini)",
  category: "ai",
  icon: "ImagePlus",
  color: "#a855f7",
  inputs: main,
  outputs: main,
  requiresFeature: "ai",
  credentialTypes: ["openaiApi", "geminiApi"],
  fields: [
    { name: "provider", label: "AI provider", type: "select", default: "openai", options: [{ label: "OpenAI (GPT Image / DALL·E)", value: "openai" }, { label: "Google (Imagen / Gemini image)", value: "gemini" }] },
    credentialField(["openaiApi", "geminiApi"], false, "API credential (empty = platform key)"),
    modelField({ modelPurpose: "image", providerField: "provider", description: "Image models available to the selected credential. Empty = gpt-image-1 (OpenAI) or Imagen (Google)." }),
    { name: "prompt", label: "Prompt", type: "text", required: true, default: "{{ $json.prompt }}" },
    { name: "shape", label: "Shape", type: "select", default: "square", options: [{ label: "Square (1:1)", value: "square" }, { label: "Landscape", value: "landscape" }, { label: "Portrait", value: "portrait" }] },
    { name: "quality", label: "Quality (OpenAI)", type: "select", default: "auto", options: ["auto", "low", "medium", "high"].map((v) => ({ label: v, value: v })), showIf: { provider: ["openai"] } },
    { name: "fileName", label: "File name", type: "string", default: "image-{{ $itemIndex + 1 }}" },
    { name: "includeBase64", label: "Also include base64 data in the output", type: "boolean", default: false, description: "Only if a later node needs the raw bytes — large images make executions heavy." },
    { ...outputField, default: "image" },
  ],
  configSchema: cfg({
    provider: z.enum(["openai", "gemini"]).default("openai"),
    model: z.string().optional(),
    prompt: z.string().min(1),
    shape: z.enum(["square", "landscape", "portrait"]).default("square"),
    quality: z.enum(["auto", "low", "medium", "high"]).default("auto"),
    fileName: z.string().optional(),
    includeBase64: z.boolean().default(false),
    outputField: z.string().default("image"),
  }),
  docs: "Output: { url, fileId, mimeType, size, model, provider }. The URL is a signed public link, so you can send it to Telegram, WhatsApp, email or a Google Drive upload node.",
  async execute(ctx) {
    const provider = (ctx.rawConfig.provider ?? "openai") as AiProviderId;
    if (provider !== "openai" && provider !== "gemini") throw new NodeOperationError("Image generation supports OpenAI and Google providers");
    const p = await providerFor(ctx, provider);
    const out: Item[] = [];
    for (let i = 0; i < ctx.items.length; i++) {
      const prompt = String(ctx.param("prompt", i) ?? "").trim();
      if (!prompt) throw new NodeOperationError(`Item ${i}: the prompt is empty`);
      const r = await p.generateImage(prompt, {
        model: (ctx.param<string>("model", i) || undefined) as string | undefined,
        shape: ctx.rawConfig.shape as "square" | "landscape" | "portrait",
        quality: ctx.rawConfig.quality as "auto" | "low" | "medium" | "high",
        signal: ctx.signal,
      });
      const img = r.images[0];
      const bytes = Buffer.from(img.b64, "base64");
      const base = String(ctx.param("fileName", i) || `image-${i + 1}`).replace(/[^\w.-]+/g, "-").slice(0, 80);
      const ext = IMAGE_EXT[img.mimeType] ?? "png";
      const file = await ctx.saveFile(bytes, { name: base.endsWith(`.${ext}`) ? base : `${base}.${ext}`, mimeType: img.mimeType });
      ctx.reportAiUsage({ provider, model: r.model, inputTokens: 0, outputTokens: 0 });
      out.push(
        withResult(ctx.items[i], i, String(ctx.rawConfig.outputField ?? "image"), {
          url: file.url,
          fileId: file.id,
          fileName: file.name,
          mimeType: img.mimeType,
          size: file.size,
          provider,
          model: r.model,
          ...(img.revisedPrompt ? { revisedPrompt: img.revisedPrompt } : {}),
          ...(r.text ? { text: r.text } : {}),
          ...(ctx.rawConfig.includeBase64 ? { base64: img.b64 } : {}),
        }),
      );
    }
    return { outputs: [out] };
  },
});

const toolSchema = z.object({ name: z.string().regex(/^[a-z_][a-z0-9_]*$/i), description: z.string(), method: z.enum(["GET", "POST"]).default("GET"), url: z.string().url() });

export const aiAgent = defineNode({
  type: "ai.agent",
  version: 1,
  name: "AI Agent",
  description: "Goal-driven agent that can call the HTTP tools you define, then answers",
  category: "ai",
  icon: "Bot",
  color: "#a855f7",
  inputs: main,
  outputs: main,
  requiresFeature: "ai",
  credentialTypes: ["openaiApi", "anthropicApi", "geminiApi"],
  fields: [
    providerField,
    credAll,
    { name: "systemPrompt", label: "Agent instructions", type: "text", default: "You are a helpful assistant." },
    { name: "prompt", label: "Task / user message", type: "text", required: true, default: "{{ $json.text }}" },
    { name: "tools", label: "HTTP tools", type: "list", description: "Each: name, description, method (GET|POST), url. GET tools receive input as query params; POST as JSON body." },
    { name: "maxIterations", label: "Max tool calls", type: "number", default: 5 },
    ...commonFieldsFor({ providerField: "provider" }),
    { ...outputField, default: "answer" },
  ],
  configSchema: cfg({ ...common, systemPrompt: z.string().optional(), prompt: z.string().min(1), tools: z.array(toolSchema).default([]), maxIterations: z.coerce.number().int().min(1).max(20).default(5), outputField: z.string().default("answer") }),
  async execute(ctx) {
    const provider = (ctx.rawConfig.provider ?? "anthropic") as AiProviderId;
    const tools = (ctx.rawConfig.tools as z.infer<typeof toolSchema>[]) ?? [];
    const max = Number(ctx.rawConfig.maxIterations ?? 5);
    const out: Item[] = [];
    for (let i = 0; i < ctx.items.length; i++) {
      const system = `${ctx.param("systemPrompt", i) ?? ""}

You can use tools. Respond ONLY with JSON:
- To call a tool: {"action":"tool","tool":"<name>","input":{...}}
- To finish: {"action":"final","answer":"<your answer>"}
Tools:
${tools.map((t) => `- ${t.name} (${t.method}): ${t.description}`).join("\n") || "(none — answer directly)"}`;
      const messages: ChatMessage[] = [{ role: "system", content: system }, { role: "user", content: String(ctx.param("prompt", i)) }];
      const steps: unknown[] = [];
      let answer: string | null = null;
      for (let step = 0; step <= max && answer === null; step++) {
        const res = await chat(ctx, provider, messages, i, true);
        let action: { action: string; tool?: string; input?: Record<string, unknown>; answer?: string };
        try {
          action = extractJson(res.text);
        } catch {
          answer = res.text;
          break;
        }
        messages.push({ role: "assistant", content: res.text });
        if (action.action === "final" || step === max) {
          answer = String(action.answer ?? res.text);
          break;
        }
        const tool = tools.find((t) => t.name === action.tool);
        let observation: string;
        if (!tool) observation = `Unknown tool ${action.tool}`;
        else {
          try {
            const url = new URL(tool.url);
            if (tool.method === "GET") for (const [k, v] of Object.entries(action.input ?? {})) url.searchParams.set(k, String(v));
            const r = await ctx.http(url.toString(), {
              method: tool.method,
              headers: tool.method === "POST" ? { "content-type": "application/json" } : {},
              body: tool.method === "POST" ? JSON.stringify(action.input ?? {}) : undefined,
              timeoutMs: 20_000,
            });
            observation = `HTTP ${r.status}: ${r.bodyText.slice(0, 4000)}`;
          } catch (e) {
            observation = `Tool error: ${(e as Error).message}`;
          }
        }
        steps.push({ tool: action.tool, input: action.input, observation: observation.slice(0, 500) });
        messages.push({ role: "user", content: `Observation from ${action.tool}: ${observation}` });
      }
      const json = clone(ctx.items[i].json);
      setPath(json, String(ctx.rawConfig.outputField ?? "answer"), answer);
      json.agentSteps = steps;
      out.push({ json, pairedItem: i });
    }
    return { outputs: [out] };
  },
});

export const aiNodes = [
  chatNode("ai.openaiChat", "OpenAI Chat", "openai", "Sparkles", "#10a37f"),
  chatNode("ai.claudeChat", "Claude Chat", "anthropic", "Sparkle", "#d97757"),
  chatNode("ai.geminiChat", "Gemini Chat", "gemini", "Gem", "#4285f4"),
  aiAgent,
  summarize,
  classify,
  extract,
  structuredOutput,
  embeddings,
  imageGen,
];
