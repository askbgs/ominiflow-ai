import type { Edge, Node } from "@xyflow/react";

export interface ParamField {
  name: string;
  label: string;
  type: string;
  description?: string;
  placeholder?: string;
  default?: unknown;
  required?: boolean;
  options?: { label: string; value: string }[];
  showIf?: Record<string, unknown[]>;
  expressions?: boolean;
  credentialTypes?: string[];
  modelPurpose?: "chat" | "embedding" | "image";
  modelProvider?: string;
  providerField?: string;
}

export interface CatalogNode {
  type: string;
  version: number;
  name: string;
  description: string;
  category: string;
  icon: string;
  color?: string;
  trigger: string | null;
  inputs: { name: string; label?: string }[];
  outputs: { name: string; label?: string }[];
  hasDynamicOutputs: boolean;
  keywords?: string[];
  fields: ParamField[];
  credentialTypes: string[];
  requiresFeature: string | null;
  docs: string | null;
}

export interface NodeSettings {
  retryOnFail?: boolean;
  maxTries?: number;
  retryBackoffMs?: number;
  timeoutMs?: number;
  continueOnFail?: boolean;
  notes?: string;
}

export interface FlowNodeData extends Record<string, unknown> {
  type: string;
  typeVersion: number;
  name: string;
  config: Record<string, unknown>;
  credentials?: Record<string, string>;
  disabled?: boolean;
  settings?: NodeSettings;
  groupId?: string;
}

export interface CommentData extends Record<string, unknown> {
  text: string;
  color?: string;
}

export type FlowNode = Node<FlowNodeData, "omni">;
export type CommentNode = Node<CommentData, "comment">;
export type AnyNode = FlowNode | CommentNode;
export type FlowEdge = Edge;

export type RunStatus = "pending" | "running" | "success" | "failed" | "skipped" | "waiting";

export interface NodeRunInfo {
  status: RunStatus;
  itemCount?: number;
  durationMs?: number;
  error?: string;
}

export interface Issue {
  severity: "error" | "warning";
  nodeId?: string;
  code: string;
  message: string;
}

export interface WorkflowDefinition {
  name?: string;
  nodes: { id: string; type: string; typeVersion: number; name: string; position: { x: number; y: number }; config: Record<string, unknown>; credentials?: Record<string, string>; disabled?: boolean; settings?: NodeSettings; groupId?: string }[];
  edges: { id?: string; source: string; sourceHandle?: string; target: string; targetHandle?: string }[];
  settings?: Record<string, unknown>;
  comments?: { id: string; text: string; position: { x: number; y: number }; color?: string }[];
  groups?: { id: string; label: string; color?: string }[];
}
