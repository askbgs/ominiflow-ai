import type { ZodTypeAny } from "zod";

/** A single unit of data flowing between nodes (n8n-style item model). */
export interface Item {
  json: Record<string, unknown>;
  /** Index of the input item this item was derived from (for lineage). */
  pairedItem?: number;
}

export type NodeCategory =
  | "trigger"
  | "logic"
  | "data"
  | "api"
  | "database"
  | "ai"
  | "apps"
  | "files"
  | "utility";

export interface PortDefinition {
  name: string;
  label?: string;
}

/** Declarative description of one configuration field — drives the UI form and docs. */
export interface ParamField {
  name: string;
  label: string;
  type:
    | "string"
    | "text"
    | "number"
    | "boolean"
    | "select"
    | "json"
    | "code"
    | "keyValue"
    | "conditions"
    | "fields"
    | "cron"
    | "timezone"
    | "credential"
    | "model"
    | "list";
  description?: string;
  placeholder?: string;
  default?: unknown;
  required?: boolean;
  options?: { label: string; value: string }[];
  /** Show only when another field has one of the given values. */
  showIf?: Record<string, unknown[]>;
  /** Whether {{ expressions }} are allowed (default true for string-like fields). */
  expressions?: boolean;
  credentialTypes?: string[];
  /** type "model": what the model is for, and where the provider comes from. */
  modelPurpose?: "chat" | "embedding" | "image";
  /** Fixed provider for the model list (e.g. Claude Chat). */
  modelProvider?: string;
  /** Name of the field that holds the provider (e.g. "provider"). */
  providerField?: string;
}

export interface ValidationIssue {
  path: string;
  message: string;
}

export interface ValidationResult {
  ok: boolean;
  issues: ValidationIssue[];
}

export interface NodeLogger {
  info(message: string, data?: unknown): void;
  warn(message: string, data?: unknown): void;
  error(message: string, data?: unknown): void;
}

export interface AiUsage {
  provider: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
}

export interface HttpRequestOptions {
  method?: string;
  headers?: Record<string, string>;
  /** String or raw bytes (e.g. multipart file uploads). */
  body?: string | Uint8Array;
  timeoutMs?: number;
  maxRedirects?: number;
  maxResponseBytes?: number;
  /** "base64" returns binary response bodies safely (file downloads). Default "utf8". */
  responseEncoding?: "utf8" | "base64";
}

export interface HttpResponse {
  status: number;
  headers: Record<string, string>;
  bodyText: string;
  url: string;
}

/** Everything a node may touch while executing. No raw DB / process access. */
export interface ExecutionContext {
  workflow: { id: string; name: string; workspaceId: string };
  execution: { id: string; isTest: boolean; mode: string };
  node: { id: string; name: string; type: string };
  /** Input items per input port (index = port). */
  inputs: Item[][];
  /** Shortcut for inputs[0]. */
  items: Item[];
  /** Resolve a configuration parameter, evaluating {{ expressions }} against items[itemIndex]. */
  param<T = unknown>(name: string, itemIndex?: number): T;
  /** Raw (unevaluated) configuration. */
  rawConfig: Record<string, unknown>;
  /** Evaluate an arbitrary expression string against an item. */
  evaluate(expression: string, itemIndex?: number): unknown;
  /** Decrypted credential data for a credential slot configured on this node. */
  getCredential<T = Record<string, unknown>>(slot?: string): Promise<T>;
  /** Whether a credential is attached to the given slot. */
  hasCredential(slot?: string): boolean;
  /** SSRF-protected HTTP client. */
  http(url: string, options?: HttpRequestOptions): Promise<HttpResponse>;
  /**
   * Store binary output (generated images, downloads) and get a signed, shareable URL.
   * Prefer this over putting large base64 strings in item JSON.
   */
  saveFile(data: Uint8Array, options: { name: string; mimeType: string }): Promise<StoredFileRef>;
  /** Read a file stored by this workspace (id or signed file URL). */
  readFile(idOrUrl: string): Promise<{ id: string; name: string; mimeType: string; size: number; data: Uint8Array }>;
  /** Record AI token usage for billing/quotas. */
  reportAiUsage(usage: AiUsage): void;
  /** Mutable per-workflow persistent state (e.g. polling cursors). */
  staticData: Record<string, unknown>;
  /** The trigger payload of this execution. */
  trigger: Record<string, unknown> | null;
  log: NodeLogger;
  signal: AbortSignal;
  /** Read-only: has this node been resumed after a wait? */
  resumed: boolean;
}

export interface StoredFileRef {
  id: string;
  url: string;
  name: string;
  mimeType: string;
  size: number;
}

export interface WaitInstruction {
  /** Resume at this time (persistent wait). For external waits this is the timeout. */
  until: Date | null;
  /** Wait for an external resume call (e.g. approval link) instead of a timer. */
  external?: boolean;
}

export interface WebhookResponseInstruction {
  status: number;
  headers?: Record<string, string>;
  body: unknown;
}

export interface NodeOutput {
  /** Output items per output port. */
  outputs: Item[][];
  wait?: WaitInstruction;
  webhookResponse?: WebhookResponseInstruction;
}

export interface WorkflowNodeDefinition {
  type: string;
  version: number;
  name: string;
  description: string;
  category: NodeCategory;
  icon: string;
  color?: string;
  /** Trigger nodes start executions and have no inputs. */
  trigger?: TriggerKind;
  inputs: PortDefinition[];
  outputs: PortDefinition[];
  /** Output ports computed from config (e.g. Switch). */
  dynamicOutputs?: (config: Record<string, unknown>) => PortDefinition[];
  fields: ParamField[];
  configSchema: ZodTypeAny;
  credentialTypes?: string[];
  /** Plan feature flag required to use this node (e.g. "ai"). */
  requiresFeature?: string;
  /** Node waits for all connected inputs before running (Merge). */
  waitForAllInputs?: boolean;
  docs?: string;
  /** Extra search terms for the node picker (e.g. "url to base64"). */
  keywords?: string[];
  validate?(config: Record<string, unknown>): ValidationResult;
  execute(ctx: ExecutionContext): Promise<NodeOutput>;
  /**
   * Polling triggers only: called by the scheduler. Return new items to start an
   * execution, or an empty array / null when there is nothing new.
   */
  poll?(ctx: PollContext): Promise<Item[] | null>;
}

export interface PollContext {
  config: Record<string, unknown>;
  getCredential<T = Record<string, unknown>>(slot?: string): Promise<T>;
  staticData: Record<string, unknown>;
  log: NodeLogger;
  signal: AbortSignal;
  /** SSRF-protected HTTP client (same as ExecutionContext.http). */
  http(url: string, options?: HttpRequestOptions): Promise<HttpResponse>;
}

export type TriggerKind = "manual" | "webhook" | "schedule" | "form" | "polling" | "email";

export function defineNode<T extends WorkflowNodeDefinition>(def: T): T {
  return def;
}

/** Credential type definition — used by the vault UI and validation. */
export interface CredentialTypeDefinition {
  type: string;
  name: string;
  description: string;
  fields: {
    name: string;
    label: string;
    secret?: boolean;
    required?: boolean;
    type?: "string" | "number" | "select" | "text";
    options?: string[];
    default?: string;
  }[];
  schema: ZodTypeAny;
  /** Optional live connection test. */
  test?(data: Record<string, unknown>): Promise<{ ok: boolean; message: string }>;
}

export class NodeOperationError extends Error {
  constructor(
    message: string,
    public readonly details?: unknown,
    public readonly retryable = false,
  ) {
    super(message);
    this.name = "NodeOperationError";
  }
}

export const toItems = (rows: unknown[]): Item[] =>
  rows.map((r, i) => ({
    json: r !== null && typeof r === "object" && !Array.isArray(r) ? (r as Record<string, unknown>) : { value: r },
    pairedItem: i,
  }));
