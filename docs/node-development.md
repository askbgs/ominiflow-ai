# Node development

A node is a module that exports a `WorkflowNodeDefinition` (`packages/node-sdk`). The engine discovers nodes **only** through the registry, so adding an integration never touches engine code.

```ts
import { z } from "zod";
import { defineNode, NodeOperationError } from "@ominiflow/node-sdk";

export const slackPost = defineNode({
  type: "slack.postMessage",          // unique id: lowercase segments
  version: 1,                         // bump for breaking config changes; old versions keep working
  name: "Slack: Post message",
  description: "Post a message to a channel",
  category: "api",
  icon: "MessageSquare",              // any lucide-react icon name
  color: "#4a154b",
  inputs: [{ name: "main" }],
  outputs: [{ name: "main" }],
  credentialTypes: ["bearerToken"],
  fields: [                           // drives the editor form, AI catalog and docs
    { name: "credential", label: "Slack token", type: "credential", credentialTypes: ["bearerToken"], required: true },
    { name: "channel", label: "Channel", type: "string", required: true },
    { name: "text", label: "Message", type: "text", required: true, default: "{{ $json.text }}" },
  ],
  configSchema: z.object({ channel: z.string().min(1), text: z.string().min(1) }).passthrough(),
  async execute(ctx) {
    const { token } = await ctx.getCredential<{ token: string }>("credential");
    const out = [];
    for (let i = 0; i < ctx.items.length; i++) {
      const res = await ctx.http("https://slack.com/api/chat.postMessage", {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ channel: ctx.param("channel", i), text: ctx.param("text", i) }),
      });
      const data = JSON.parse(res.bodyText);
      if (!data.ok) throw new NodeOperationError(`Slack error: ${data.error}`);
      out.push({ json: data, pairedItem: i });
    }
    return { outputs: [out] };
  },
});
```

Register it in `packages/nodes/src/index.ts` (`builtinNodes`). That's all — the editor library, config form, validation, AI generator and engine pick it up.

## Rules

- Use `ctx.param(name, itemIndex)` — it evaluates expressions against that item.
- Use `ctx.http()` for network access: SSRF protection, timeouts and size limits are applied for you.
- Never log or return secrets; `ctx.getCredential()` values are scrubbed from errors and history automatically.
- Throw `NodeOperationError(message, details, retryable)` for user-facing failures.
- Return `{ outputs: Item[][] }` — one array per output port. Optional: `wait`, `webhookResponse`.
- Triggers set `trigger: "manual" | "webhook" | "schedule" | "form" | "polling" | "email"` and have no inputs. Polling triggers implement `poll(ctx)`.
- Plan-gated nodes set `requiresFeature` (e.g. `"ai"`).

## Built-in library (57 nodes)

Triggers: Manual, Webhook, Schedule, Form Submission, Email Received (inbound webhook), Database Polling · Logic: IF, Switch, Merge, Filter, Loop Over Items, Split in Batches, Wait, Delay, Stop and Error, No Operation · Data: Set, Edit Fields, JSON Transform, Data Mapping, Remove Fields, Aggregate, Parse JSON, XML Parser, CSV Parser, Date & Time · API: HTTP Request, REST API, GraphQL Request, Webhook Response · Database: PostgreSQL, MySQL, Oracle, SQL Query, Select/Insert/Update/Delete Records · AI: OpenAI Chat, Claude Chat, Gemini Chat, AI Agent (HTTP tools), Summarization, Classification, Information Extraction, Structured Output, Embeddings, Image Generation · Files & conversion: Convert Data (any of URL, file, base64, data URI, text, JSON, byte array, hex → file, base64, data URI, byte array, hex, text, JSON, info), Download File, URL to Base64, URL to Bytes, Base64 to File, File to Base64, Text to File · Apps: Google Sheets (+ New Row trigger), Google Drive (+ New File trigger), Gmail (+ New Email trigger), Google Calendar.

Google nodes share `packages/nodes/src/google/auth.ts` (`googleApi()` handles tokens, scopes and readable errors) — a good template for other OAuth APIs.

## Files produced by nodes (`ctx.saveFile`)

Nodes that produce binary data (e.g. **AI Image Generation**) call `ctx.saveFile(bytes, { name, mimeType })` instead of putting base64 into the item JSON. The bytes are stored in the `StoredFile` table (max 25 MB, deleted together with the execution) and the node outputs a small reference:

```json
{ "url": "https://<APP_URL>/api/files/<id>?sig=<hmac>", "fileId": "<id>", "mimeType": "image/png", "size": 123456, "model": "gpt-image-1", "provider": "openai" }
```

The URL is signed with `AUTH_SECRET`, so it can be passed to Telegram, WhatsApp, email or a Drive upload without a login; forged signatures return 404. Images are previewed in the editor's Output tab and on the execution page. Set `APP_URL` to the public URL so the links work outside the app.

## Model fields (`type: "model"`)

AI nodes use `{ type: "model", modelPurpose: "chat" | "embedding" | "image", providerField: "provider" }`. The editor calls `POST /api/w/:ws/ai/models` with the node's provider and selected credential; the server lists the models that key can use (OpenAI `/v1/models`, Anthropic `/v1/models`, Gemini `models` by supported method), caches them for 10 minutes, and the field shows a dropdown with a "type a model ID" escape hatch.

## Mapping fields between nodes (editor)

- **Input column**: when a node with inputs is open, the editor shows every upstream node's output as a schema (type, key, sample value). Nodes that haven't run offer **Execute previous nodes** (runs the workflow up to the parent).
- **Drag** a field onto any parameter to drop `{{ $json.path }}` at the pointer, or **click** it to insert at the cursor of the last parameter you edited. The direct parent maps as `$json…`; other ancestors as `$node["Name"].json…`. Keys with spaces use bracket paths (`$json["first name"]`), arrays map their first element (`$json.lines[0].sku`).
- **Autocomplete** inside `{{ }}`: type `$json.` (or `$node["`) to get the real keys from the last run; ↑/↓ and Enter/Tab to accept.
- **JSON parameters** (JSON Transform, HTTP body, Webhook Response, DB columns…) can mix JSON and expressions. Outside quotes a value is inserted as JSON (`{"total": {{ $json.total }}}` → `{"total": 42}`; strings are quoted, objects/arrays kept); inside quotes it is inserted as escaped text (`"Hi {{ $json.name }}"`). The preview shows the resulting JSON, and broken JSON is reported with line/column.

## Files & conversion nodes

All conversion nodes decode the input to raw bytes and encode the target, so any pair works. Content type comes from the server's `content-type`, the file's first bytes (PNG, JPEG, GIF, WebP, PDF, ZIP, MP3, MP4, SVG…) or the file name; it can be overridden. Files produced by earlier nodes (e.g. `{{ $json.image }}` or its signed URL) are read straight from storage rather than downloaded again. Limits: 25 MB per file, byte arrays 1 MB (they are ~4× bigger as JSON), inline base64/hex/text 20 MB. Non-file results also get `<field>Info` `{ mimeType, size, fileName }`; optional `<field>Hash` `{ sha256, md5 }`. Nodes declare `keywords` so the node picker finds them by intent ("url to base64").
