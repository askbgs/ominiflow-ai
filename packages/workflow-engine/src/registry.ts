import type { CredentialTypeDefinition, PortDefinition, WorkflowNodeDefinition } from "@ominiflow/node-sdk";

/**
 * Central node registry. The engine only knows nodes through this registry,
 * so new integrations are added by registering modules — no engine changes.
 */
export class NodeRegistry {
  private nodes = new Map<string, Map<number, WorkflowNodeDefinition>>();
  private credentialTypes = new Map<string, CredentialTypeDefinition>();

  register(def: WorkflowNodeDefinition): this {
    if (!/^[a-z][a-z0-9]*(\.[a-zA-Z0-9]+)*$/.test(def.type)) throw new Error(`Invalid node type id: ${def.type}`);
    const versions = this.nodes.get(def.type) ?? new Map();
    if (versions.has(def.version)) throw new Error(`Node ${def.type}@${def.version} already registered`);
    versions.set(def.version, def);
    this.nodes.set(def.type, versions);
    return this;
  }

  registerCredentialType(def: CredentialTypeDefinition): this {
    this.credentialTypes.set(def.type, def);
    return this;
  }

  get(type: string, version?: number): WorkflowNodeDefinition | undefined {
    const versions = this.nodes.get(type);
    if (!versions) return undefined;
    if (version !== undefined && versions.has(version)) return versions.get(version);
    if (version !== undefined) return undefined;
    return versions.get(Math.max(...versions.keys()));
  }

  has(type: string, version?: number) {
    return this.get(type, version) !== undefined;
  }

  latestVersion(type: string): number | undefined {
    const v = this.nodes.get(type);
    return v ? Math.max(...v.keys()) : undefined;
  }

  list(): WorkflowNodeDefinition[] {
    return [...this.nodes.values()].map((v) => v.get(Math.max(...v.keys()))!);
  }

  getCredentialType(type: string) {
    return this.credentialTypes.get(type);
  }

  listCredentialTypes(): CredentialTypeDefinition[] {
    return [...this.credentialTypes.values()];
  }

  outputsFor(def: WorkflowNodeDefinition, config: Record<string, unknown>): PortDefinition[] {
    return def.dynamicOutputs ? def.dynamicOutputs(config) : def.outputs;
  }

  /** Serializable catalog for the editor UI and the AI generator (no functions). */
  catalog() {
    return this.list().map((d) => ({
      type: d.type,
      version: d.version,
      name: d.name,
      description: d.description,
      category: d.category,
      icon: d.icon,
      color: d.color,
      trigger: d.trigger ?? null,
      inputs: d.inputs,
      outputs: d.outputs,
      hasDynamicOutputs: Boolean(d.dynamicOutputs),
      fields: d.fields,
      credentialTypes: d.credentialTypes ?? [],
      requiresFeature: d.requiresFeature ?? null,
      docs: d.docs ?? null,
      keywords: d.keywords ?? [],
    }));
  }

  credentialCatalog() {
    return this.listCredentialTypes().map((c) => ({
      type: c.type,
      name: c.name,
      description: c.description,
      fields: c.fields,
      testable: Boolean(c.test),
    }));
  }
}

export type NodeCatalogEntry = ReturnType<NodeRegistry["catalog"]>[number];
export type CredentialCatalogEntry = ReturnType<NodeRegistry["credentialCatalog"]>[number];
