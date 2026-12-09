/** Integration directory shown on the Integrations page. Each entry maps to real nodes + credential types. */
const GOOGLE = ["googleOAuth2", "googleServiceAccount"];

export const INTEGRATIONS: {
  key: string; name: string; description: string; icon: string; color: string;
  credentialTypes: string[]; nodeTypes: string[]; googleServices?: string[];
}[] = [
  { key: "google-sheets", name: "Google Sheets", description: "Read, look up, append, update and delete rows; trigger on new rows.", icon: "Sheet", color: "#0f9d58", credentialTypes: GOOGLE, nodeTypes: ["google.sheets", "google.sheetsTrigger"], googleServices: ["sheets"] },
  { key: "google-drive", name: "Google Drive", description: "Search, upload, download, share and organise files; trigger on new files.", icon: "HardDrive", color: "#4285f4", credentialTypes: GOOGLE, nodeTypes: ["google.drive", "google.driveTrigger"], googleServices: ["drive"] },
  { key: "gmail", name: "Gmail", description: "Send emails, search and read messages; trigger on new email.", icon: "Mail", color: "#ea4335", credentialTypes: GOOGLE, nodeTypes: ["google.gmail", "google.gmailTrigger"], googleServices: ["gmail"] },
  { key: "google-calendar", name: "Google Calendar", description: "Create, list, update and delete events, with Google Meet links.", icon: "CalendarDays", color: "#1a73e8", credentialTypes: GOOGLE, nodeTypes: ["google.calendar"], googleServices: ["calendar"] },
  { key: "http", name: "HTTP / REST APIs", description: "Call any REST or GraphQL API with API key, bearer, basic, OAuth2 or custom auth.", icon: "Globe", color: "#0ea5e9", credentialTypes: ["apiKey", "bearerToken", "basicAuth", "oauth2", "customAuth"], nodeTypes: ["http.request", "http.rest", "http.graphql"] },
  { key: "postgres", name: "PostgreSQL", description: "Select, insert, update, delete and run parameterized SQL.", icon: "Database", color: "#336791", credentialTypes: ["databaseConnection"], nodeTypes: ["db.postgres", "trigger.dbPolling"] },
  { key: "mysql", name: "MySQL", description: "Query MySQL / MariaDB databases securely.", icon: "Database", color: "#00758f", credentialTypes: ["databaseConnection"], nodeTypes: ["db.mysql"] },
  { key: "oracle", name: "Oracle Database", description: "Query Oracle 12c+ (thin mode — no Instant Client required).", icon: "Database", color: "#c74634", credentialTypes: ["databaseConnection"], nodeTypes: ["db.oracle"] },
  { key: "openai", name: "OpenAI", description: "GPT chat, embeddings and image generation.", icon: "Sparkles", color: "#10a37f", credentialTypes: ["openaiApi"], nodeTypes: ["ai.openaiChat", "ai.embeddings", "ai.image"] },
  { key: "anthropic", name: "Anthropic Claude", description: "Claude chat, agents, summarization, classification, extraction.", icon: "Sparkle", color: "#d97757", credentialTypes: ["anthropicApi"], nodeTypes: ["ai.claudeChat", "ai.agent", "ai.summarize", "ai.classify", "ai.extract"] },
  { key: "gemini", name: "Google Gemini", description: "Gemini chat and embeddings.", icon: "Gem", color: "#4285f4", credentialTypes: ["geminiApi"], nodeTypes: ["ai.geminiChat", "ai.embeddings"] },
  { key: "telegram", name: "Telegram", description: "Send messages through the Bot API via HTTP Request.", icon: "Send", color: "#229ed9", credentialTypes: ["telegramBot"], nodeTypes: ["http.request"] },
  { key: "webhook", name: "Webhooks", description: "Receive events from any service with secret or HMAC verification.", icon: "Webhook", color: "#6366f1", credentialTypes: [], nodeTypes: ["trigger.webhook", "http.webhookResponse"] },
  { key: "email", name: "Inbound email", description: "Mailgun, SendGrid Inbound Parse or Postmark inbound webhooks.", icon: "Mail", color: "#ec4899", credentialTypes: [], nodeTypes: ["trigger.email"] },
];
