import type { WorkflowDefinition } from "@ominiflow/workflow-engine";

export interface TemplateSeed {
  slug: string;
  name: string;
  description: string;
  category: string;
  definition: WorkflowDefinition;
}

const n = (id: string, type: string, name: string, x: number, y: number, config: Record<string, unknown> = {}) => ({
  id,
  type,
  typeVersion: 1,
  name,
  position: { x, y },
  config,
});
const e = (source: string, target: string, sourceHandle = "out-0", targetHandle = "in-0") => ({ id: `${source}-${sourceHandle}-${target}`, source, target, sourceHandle, targetHandle });

export const TEMPLATES: TemplateSeed[] = [
  {
    slug: "form-to-google-sheets",
    name: "Form submissions → Google Sheets",
    description: "Hosted lead form that appends every submission to a Google Sheet and emails a confirmation through Gmail.",
    category: "Business automation",
    definition: {
      nodes: [
        n("f", "trigger.form", "Lead form", 80, 200, { title: "Get in touch", formFields: [{ label: "Name", name: "name", type: "text", required: true }, { label: "Email", name: "email", type: "email", required: true }, { label: "Message", name: "message", type: "textarea", required: false }], successMessage: "Thanks! We'll reply soon." }),
        n("s", "google.sheets", "Add to sheet", 360, 200, { operation: "append", spreadsheet: "PASTE_YOUR_SHEET_URL", sheet: "Leads", headerRow: 1, createHeaders: true }),
        n("g", "google.gmail", "Confirm by email", 640, 200, { operation: "send", to: "{{ $json.email }}", subject: "We received your message", bodyType: "text", body: "Hi {{ $json.name }},\n\nThanks for contacting us — we'll get back to you shortly." }),
      ],
      edges: [e("f", "s"), e("s", "g")],
    },
  },
  {
    slug: "gmail-ai-to-sheets",
    name: "Summarize new emails into Google Sheets",
    description: "When an email arrives in Gmail, summarize it with AI and log sender, subject and summary to a Google Sheet.",
    category: "Email automation",
    definition: {
      nodes: [
        n("t", "google.gmailTrigger", "New email", 80, 200, { query: "in:inbox -category:promotions", intervalMinutes: 2 }),
        n("a", "ai.summarize", "Summarize", 360, 200, { provider: "anthropic", text: "{{ $json.subject }}\n\n{{ $json.text }}", style: "tldr", maxWords: 50, outputField: "summary" }),
        n("s", "google.sheets", "Log email", 640, 200, { operation: "append", spreadsheet: "PASTE_YOUR_SHEET_URL", sheet: "Inbox log", columns: [{ key: "Date", value: "{{ $json.date }}" }, { key: "From", value: "{{ $json.from }}" }, { key: "Subject", value: "{{ $json.subject }}" }, { key: "Summary", value: "{{ $json.summary }}" }] }),
      ],
      edges: [e("t", "a"), e("a", "s")],
    },
  },
  {
    slug: "ai-daily-news-digest",
    name: "Daily AI news digest",
    description: "Every morning, fetch an RSS feed, summarize the top stories with Claude and post the digest to Telegram.",
    category: "AI automation",
    definition: {
      nodes: [
        n("t", "trigger.schedule", "Every day 8 AM", 80, 200, { preset: "daily", hour: 8, minute: 0, timezone: "Asia/Colombo" }),
        n("rss", "http.request", "Fetch RSS", 360, 200, { method: "GET", url: "https://feeds.bbci.co.uk/news/technology/rss.xml", responseFormat: "text" }),
        n("xml", "data.xml", "Parse feed", 640, 200, { field: "body", target: "feed" }),
        n("loop", "logic.loop", "Each article", 920, 200, { field: "feed.rss.channel.item", maxItems: 5 }),
        n("sum", "ai.summarize", "Summarize", 1200, 200, { provider: "anthropic", text: "{{ $json.title }} — {{ $json.description }}", style: "tldr", maxWords: 40, outputField: "summary" }),
        n("agg", "data.aggregate", "Build digest", 1480, 200, { operation: "concat", field: "summary", separator: "\n\n• ", outputField: "digest" }),
        n("tg", "http.request", "Send to Telegram", 1760, 200, {
          method: "POST",
          url: "https://api.telegram.org/bot{{ $vars.TELEGRAM_BOT_TOKEN }}/sendMessage",
          bodyType: "json",
          body: { chat_id: "{{ $vars.TELEGRAM_CHAT_ID }}", text: "📰 Today's tech news\n\n• {{ $json.digest }}" },
        }),
      ],
      edges: [e("t", "rss"), e("rss", "xml"), e("xml", "loop"), e("loop", "sum"), e("sum", "agg"), e("agg", "tg")],
      settings: { variables: { TELEGRAM_BOT_TOKEN: "", TELEGRAM_CHAT_ID: "" } },
    },
  },
  {
    slug: "support-ticket-triage",
    name: "Support ticket triage",
    description: "Receive tickets by webhook, classify them with AI and route urgent ones to a separate endpoint.",
    category: "Customer support automation",
    definition: {
      nodes: [
        n("wh", "trigger.webhook", "New ticket", 80, 200, { method: "POST", responseMode: "onReceived" }),
        n("cls", "ai.classify", "Classify", 360, 200, { provider: "anthropic", text: "{{ $json.body.subject }}\n{{ $json.body.message }}", categories: "urgent, billing, technical, other" }),
        n("if", "logic.if", "Urgent?", 640, 200, { conditions: { combinator: "and", conditions: [{ left: "{{ $json.classification.category }}", operator: "equals", right: "urgent" }] } }),
        n("page", "http.request", "Page on-call", 920, 100, { method: "POST", url: "https://example.com/oncall", bodyType: "json", body: { ticket: "{{ $json.body }}" } }),
        n("queue", "data.set", "Queue normally", 920, 300, { fields: [{ name: "queue", value: "{{ $json.classification.category }}", type: "string" }] }),
      ],
      edges: [e("wh", "cls"), e("cls", "if"), e("if", "page", "out-0"), e("if", "queue", "out-1")],
    },
  },
  {
    slug: "lead-capture-form",
    name: "Lead capture form → database",
    description: "Hosted form that stores each lead in PostgreSQL and enriches it with a formatted timestamp.",
    category: "Business automation",
    definition: {
      nodes: [
        n("f", "trigger.form", "Lead form", 80, 200, {
          title: "Talk to sales",
          formFields: [
            { label: "Name", name: "name", type: "text", required: true },
            { label: "Email", name: "email", type: "email", required: true },
            { label: "Company", name: "company", type: "text", required: false },
          ],
          successMessage: "Thanks — we'll be in touch within one business day.",
        }),
        n("d", "data.dateTime", "Timestamp", 360, 200, { value: "{{ $now }}", format: "yyyy-MM-dd HH:mm", timezone: "Asia/Colombo", outputField: "receivedAt" }),
        n("db", "db.insert", "Save lead", 640, 200, { table: "leads", columns: { name: "{{ $json.name }}", email: "{{ $json.email }}", company: "{{ $json.company }}", received_at: "{{ $json.receivedAt }}" } }),
      ],
      edges: [e("f", "d"), e("d", "db")],
    },
  },
  {
    slug: "social-post-generator",
    name: "AI social media post generator",
    description: "Turn a topic sent by webhook into a ready-to-post Facebook/LinkedIn caption with hashtags.",
    category: "Social media automation",
    definition: {
      nodes: [
        n("wh", "trigger.webhook", "Topic in", 80, 200, { method: "POST", responseMode: "lastNode" }),
        n("ai", "ai.structured", "Write post", 360, 200, {
          provider: "anthropic",
          instructions: "Write an engaging social media post about the topic for a small business audience.",
          schema: { caption: "string", hashtags: ["string"] },
          input: "{{ $json.body.topic }}",
          outputField: "post",
        }),
      ],
      edges: [e("wh", "ai")],
    },
  },
  {
    slug: "weekly-sales-report",
    name: "Weekly sales report",
    description: "Every Monday, aggregate last week's orders from PostgreSQL and email a summary through your email API.",
    category: "Database automation",
    definition: {
      nodes: [
        n("t", "trigger.schedule", "Mondays 9 AM", 80, 200, { preset: "weekly", weekday: 1, hour: 9, minute: 0, timezone: "Asia/Colombo" }),
        n("q", "db.sql", "Last week's orders", 360, 200, { query: "SELECT region, SUM(total) AS revenue, COUNT(*) AS orders FROM orders WHERE created_at > now() - interval '7 days' GROUP BY region", runOnce: true }),
        n("agg", "data.aggregate", "Collect", 640, 200, { operation: "list", outputField: "rows" }),
        n("mail", "http.request", "Send email", 920, 200, { method: "POST", url: "https://api.example-mail.com/send", bodyType: "json", body: { subject: "Weekly sales", rows: "{{ $json.rows }}" } }),
      ],
      edges: [e("t", "q"), e("q", "agg"), e("agg", "mail")],
    },
  },
  {
    slug: "inbound-email-summarizer",
    name: "Inbound email summarizer",
    description: "Summarize incoming emails (via your provider's inbound webhook) and extract action items.",
    category: "Email automation",
    definition: {
      nodes: [
        n("m", "trigger.email", "Email received", 80, 200, { provider: "generic" }),
        n("x", "ai.extract", "Extract", 360, 200, { provider: "anthropic", text: "{{ $json.subject }}\n\n{{ $json.text }}", fields: [{ key: "summary", value: "two-sentence summary" }, { key: "actionItems", value: "list of action items" }, { key: "sender", value: "sender name" }], outputField: "insights" }),
      ],
      edges: [e("m", "x")],
    },
  },
  {
    slug: "marketing-lead-scoring",
    name: "Lead scoring & routing",
    description: "Score incoming leads, route hot leads to sales and others to a nurture list.",
    category: "Marketing automation",
    definition: {
      nodes: [
        n("wh", "trigger.webhook", "Lead in", 80, 200, { method: "POST" }),
        n("set", "data.set", "Score", 360, 200, { fields: [{ name: "score", value: "{{ ($json.body.company ? 40 : 0) + ($json.body.budget > 1000 ? 60 : 10) }}", type: "number" }] }),
        n("sw", "logic.switch", "Route", 640, 200, { rules: [{ left: "{{ $json.score }}", operator: "gte", right: 80, label: "Hot" }, { left: "{{ $json.score }}", operator: "gte", right: 40, label: "Warm" }] }),
        n("hot", "http.request", "Notify sales", 920, 80, { method: "POST", url: "https://example.com/sales", bodyType: "json", body: "{{ $json }}" }),
        n("warm", "logic.noop", "Warm list", 920, 200),
        n("cold", "logic.noop", "Nurture", 920, 320),
      ],
      edges: [e("wh", "set"), e("set", "sw"), e("sw", "hot", "out-0"), e("sw", "warm", "out-1"), e("sw", "cold", "out-2")],
    },
  },
  {
    slug: "github-release-notifier",
    name: "GitHub release watcher",
    description: "Check a GitHub repository for its latest release every hour and post new ones to a webhook.",
    category: "Developer automation",
    definition: {
      nodes: [
        n("t", "trigger.schedule", "Hourly", 80, 200, { preset: "hourly", minute: 5, timezone: "Asia/Colombo" }),
        n("gh", "http.request", "Latest release", 360, 200, { method: "GET", url: "https://api.github.com/repos/n8n-io/n8n/releases/latest", headers: [{ key: "accept", value: "application/vnd.github+json" }] }),
        n("f", "data.mapping", "Pick fields", 640, 200, { mappings: [{ from: "tag_name", to: "version" }, { from: "html_url", to: "url" }, { from: "published_at", to: "publishedAt" }] }),
        n("hook", "http.request", "Notify", 920, 200, { method: "POST", url: "https://example.com/hooks/releases", bodyType: "json", body: "{{ $json }}" }),
      ],
      edges: [e("t", "gh"), e("gh", "f"), e("f", "hook")],
    },
  },
  {
    slug: "approval-workflow",
    name: "Manager approval with resume link",
    description: "Pause an execution until a manager approves via a resume URL, then continue.",
    category: "Business automation",
    definition: {
      nodes: [
        n("wh", "trigger.webhook", "Request", 80, 200, { method: "POST" }),
        n("w", "logic.wait", "Wait for approval", 360, 200, { mode: "webhook", timeoutHours: 72 }),
        n("if", "logic.if", "Approved?", 640, 200, { conditions: { combinator: "and", conditions: [{ left: "{{ $json.approved }}", operator: "isTrue" }] } }),
        n("ok", "data.set", "Approved", 920, 120, { fields: [{ name: "status", value: "approved" }] }),
        n("no", "data.set", "Rejected", 920, 300, { fields: [{ name: "status", value: "rejected" }] }),
      ],
      edges: [e("wh", "w"), e("w", "if"), e("if", "ok", "out-0"), e("if", "no", "out-1")],
    },
  },
];
