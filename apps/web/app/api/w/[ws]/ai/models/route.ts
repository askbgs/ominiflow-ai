import { createHash } from "node:crypto";
import { z } from "zod";
import { prisma } from "@ominiflow/database";
import { AppError, loadCredentialData } from "@ominiflow/core";
import { AiProviderError, createProvider, DEFAULT_IMAGE_MODELS, DEFAULT_MODELS, type AiProviderId } from "@ominiflow/ai";
import { fetchVia } from "@ominiflow/nodes";
import { redis } from "@ominiflow/queue";
import { safeFetch } from "@ominiflow/shared";
import { workspaceRoute } from "@/lib/server/api";

const CRED_FOR: Record<AiProviderId, string> = { openai: "openaiApi", anthropic: "anthropicApi", gemini: "geminiApi" };
const DEFAULT_EMBED: Record<string, string> = { openai: "text-embedding-3-small", gemini: "text-embedding-004" };
const http = (url: string, o: any = {}) => safeFetch(url, { ...o, timeoutMs: 15_000 });

/** Live model list for a provider, using the selected credential or the platform key. */
export const POST = workspaceRoute({ role: "EDITOR", limit: { key: "ai-models", limit: 60, windowSec: 60 } }, async ({ workspace, body }) => {
  const input = await body(z.object({ provider: z.enum(["openai", "anthropic", "gemini"]), purpose: z.enum(["chat", "embedding", "image"]).default("chat"), credentialId: z.string().uuid().optional(), refresh: z.boolean().optional() }));
  let apiKey: string | undefined;
  let baseUrl: string | undefined;
  let version = "platform";
  if (input.credentialId) {
    const meta = await prisma.credential.findFirst({ where: { id: input.credentialId, workspaceId: workspace.id, deletedAt: null }, select: { type: true, updatedAt: true } });
    if (!meta) throw new AppError("Credential not found", 404, "not_found");
    if (meta.type !== CRED_FOR[input.provider]) throw new AppError(`That credential is for a different provider (${meta.type})`, 400, "wrong_credential");
    const data = await loadCredentialData(workspace.id, input.credentialId);
    apiKey = String(data.apiKey ?? "");
    baseUrl = (data.baseUrl as string) || undefined;
    version = `${input.credentialId}:${meta.updatedAt.getTime()}`;
  }
  const defaultModel = input.purpose === "image" ? DEFAULT_IMAGE_MODELS[input.provider] : input.purpose === "embedding" ? DEFAULT_EMBED[input.provider] : DEFAULT_MODELS[input.provider];
  const cacheKey = `omini:models:${createHash("sha256").update(`${workspace.id}|${input.provider}|${input.purpose}|${version}`).digest("hex")}`;
  if (!input.refresh) {
    const hit = await redis().get(cacheKey);
    if (hit) return { ...JSON.parse(hit), cached: true };
  }
  try {
    const provider = createProvider({ provider: input.provider, apiKey, baseUrl, fetchImpl: fetchVia(http as any) });
    const models = await provider.listModels(input.purpose);
    const result = { models, defaultModel: defaultModel ?? null, source: input.credentialId ? "credential" : "platform" };
    await redis().set(cacheKey, JSON.stringify(result), "EX", 600);
    return result;
  } catch (e) {
    if (e instanceof AiProviderError) {
      const msg = e.status === 401 || e.status === 403 ? "The API key was rejected by the provider" : e.message;
      throw new AppError(msg, 400, "provider_error");
    }
    throw e;
  }
});
