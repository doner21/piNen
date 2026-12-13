/**
 * Model Router Extension
 *
 * Exposes an LLM-callable `model_router` tool so an orchestrator/planner model
 * can switch Pi's active model before the next assistant turn.
 *
 * Config files, merged with project overriding global:
 *   ~/.pi/agent/model-router.json
 *   <cwd>/.pi/model-router.json
 *
 * Example config:
 * {
 *   "allowDirectSet": true,
 *   "routes": {
 *     "planner": { "provider": "openai-codex", "model": "gpt-6.3-astra", "thinkingLevel": "high" },
 *     "executor": { "provider": "openai-codex", "model": "gpt-6.2-sol", "thinkingLevel": "high" }
 *   }
 * }
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { types as utilTypes } from "node:util";
import { StringEnum } from "@earendil-works/pi-ai";
import { getAgentDir, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { DEFAULTS, PUBLIC_IDS } = require("./lib/model-routes.cjs");
const { retiredModel, installModelPolicy } = require("./lib/model-policy.cjs");

type ThinkingLevel = "off" | "minimal" | "low" | "medium" | "high" | "xhigh";

type ModelRoute = {
  provider: string;
  model: string;
  thinkingLevel?: ThinkingLevel;
  tools?: string[];
  description?: string;
};

type RouterConfig = {
  allowDirectSet?: boolean;
  routes?: Record<string, ModelRoute>;
};

export const DEFAULT_CONFIG: RouterConfig = {
  allowDirectSet: true,
  routes: {
    planner: {
      provider: "openai-codex",
      model: DEFAULTS.planner,
      thinkingLevel: "high",
      description: "Deep planning and architecture reasoning",
    },
    executor: {
      provider: "openai-codex",
      model: DEFAULTS.coder,
      thinkingLevel: "high",
      description: "Implementation and code-editing execution",
    },
    reviewer: { provider: "openai-codex", model: DEFAULTS.reviewer, thinkingLevel: "high", description: "Independent review" },
    "legacy-planner": { provider: "openai-codex", model: "gpt-6-astra", thinkingLevel: "high", description: "Explicit legacy planning; never automatic fallback" },
    "legacy-executor": { provider: "openai-codex", model: "gpt-6.1-sol", thinkingLevel: "high", description: "Explicit legacy writing; never automatic fallback" },
    "legacy-reviewer": { provider: "openai-codex", model: "gpt-6-astra", thinkingLevel: "high", description: "Explicit legacy review; never automatic fallback" },
  },
};

function readJson(path: string): RouterConfig {
  if (!existsSync(path)) return {};
  try {
    return JSON.parse(readFileSync(path, "utf8")) as RouterConfig;
  } catch (error) {
    console.error(`[model-router] Failed to read ${path}:`, error);
    return {};
  }
}

function mergeConfig(base: RouterConfig, override: RouterConfig): RouterConfig {
  return {
    ...base,
    ...override,
    routes: {
      ...(base.routes ?? {}),
      ...(override.routes ?? {}),
    },
  };
}

function loadConfig(cwd: string): RouterConfig {
  const globalConfig = readJson(join(getAgentDir(), "model-router.json"));
  const projectConfig = readJson(join(cwd, ".pi", "model-router.json"));
  const config = mergeConfig(mergeConfig(DEFAULT_CONFIG, globalConfig), projectConfig);
  config.routes = Object.fromEntries(Object.entries(config.routes ?? {}).filter(([, route]) => !retiredModel(route.provider, route.model)));
  return config;
}

function modelLabel(route: Pick<ModelRoute, "provider" | "model">): string {
  return `${route.provider}/${route.model}`;
}

function currentLabel(ctx: ExtensionContext): string {
  return ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : "none";
}

function parseProviderModel(value: string): Pick<ModelRoute, "provider" | "model"> | undefined {
  const slash = value.indexOf("/");
  if (slash <= 0 || slash === value.length - 1) return undefined;
  return { provider: value.slice(0, slash), model: value.slice(slash + 1) };
}

async function applyRoute(pi: ExtensionAPI, ctx: ExtensionContext, route: ModelRoute) {
  if (retiredModel(route.provider, route.model)) throw new Error("This model route has been retired in piNen.");
  const target = ctx.modelRegistry.find(route.provider, route.model);
  if (!target) {
    throw new Error(`Model not found: ${modelLabel(route)}`);
  }

  const previous = currentLabel(ctx);
  const ok = await pi.setModel(target);
  if (!ok) {
    throw new Error(`No API key available for ${modelLabel(route)}`);
  }

  if (route.thinkingLevel) {
    pi.setThinkingLevel(route.thinkingLevel);
  }

  if (route.tools?.length) {
    const knownTools = new Set(pi.getAllTools().map((tool) => tool.name));
    const validTools = route.tools.filter((tool) => knownTools.has(tool));
    if (validTools.length) pi.setActiveTools(validTools);
  }

  return {
    previous,
    next: modelLabel(route),
    thinkingLevel: pi.getThinkingLevel(),
    tools: pi.getActiveTools(),
  };
}

// Data-only handoff of the four named public definitions. Never resolves auth,
// refreshes availability, reads configuration, switches models, or writes files.
export function capturePublicModelDefinitions(find: (provider: string, id: string) => unknown) {
  type Check = (value: unknown) => unknown;
  let location = "lookup";
  const refuse = (reason = "invalid"): never => { throw new Error(`PUBLIC_MODEL_EXPORT_REFUSED:${location}:${reason}`); };
  const plain = (value: unknown, array = false): object => {
    if (!value || typeof value !== "object") return refuse("missing-or-non-object");
    if (utilTypes.isProxy(value)) return refuse("proxy");
    const prototype = Object.getPrototypeOf(value);
    if (array ? prototype !== Array.prototype : prototype !== Object.prototype && prototype !== null) return refuse("prototype");
    return value;
  };
  const record = (value: unknown, spec: Record<string, Check>, required: readonly string[] = Object.keys(spec)) => {
    const object = plain(value);
    const keys = Reflect.ownKeys(object);
    if (keys.length > 64) return refuse("unexpected-field");
    const unknown = keys.find(key => typeof key !== "string" || !Object.hasOwn(spec, key));
    if (unknown !== undefined) {
      // Inspect only the public Model's own field NAMES, never their descriptors
      // or values. Restrict diagnostics to short ordinary schema identifiers.
      if (typeof unknown === "string" && /^(?:apiKey|auth|authorization|credentials|accessToken|refreshToken)$/i.test(unknown)) return refuse("credential-field-present");
      const publicIdentifier = typeof unknown === "string" && /^[a-z][a-zA-Z0-9_]{0,47}$/.test(unknown) &&
        !/(?:auth|token|secret|password|credential|private|key)/i.test(unknown);
      return refuse(publicIdentifier ? `unexpected-field:${unknown}` : "unexpected-field");
    }
    const result: Record<string, unknown> = Object.create(null);
    const parent = location;
    for (const key of keys as string[]) {
      location = `${parent}.${key}`; // key is already in the fixed public schema.
      try {
        const descriptor = Object.getOwnPropertyDescriptor(object, key)!;
        // Never invoke getters or disclose unknown keys, values or objects.
        if (!Object.hasOwn(descriptor, "value") || !descriptor.enumerable) return refuse("accessor-or-hidden");
        if (descriptor.value !== undefined) result[key] = spec[key](descriptor.value);
      } finally { location = parent; }
    }
    const missing = required.find(key => !Object.hasOwn(result, key));
    if (missing) { location = `${parent}.${missing}`; return refuse("missing"); }
    return result;
  };
  const list = (check: Check, max: number, min = 1): Check => value => {
    const array = plain(value, true) as unknown[];
    const length = Object.getOwnPropertyDescriptor(array, "length")?.value;
    if (!Number.isSafeInteger(length) || length < min || length > max) return refuse("array-length");
    const keys = Reflect.ownKeys(array);
    if (keys.length !== length + 1) return refuse();
    const result: unknown[] = [];
    const parent = location;
    for (let i = 0; i < length; i++) {
      location = `${parent}[${i}]`;
      try {
        const descriptor = Object.getOwnPropertyDescriptor(array, String(i));
        if (!descriptor || !Object.hasOwn(descriptor, "value") || !descriptor.enumerable) return refuse("array-element");
        result.push(check(descriptor.value));
      } finally { location = parent; }
    }
    return result;
  };
  const choice = (...values: unknown[]): Check => value => values.includes(value) ? value : refuse();
  const integer: Check = value => typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : refuse();
  const nonnegativeInteger: Check = value => typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : refuse();
  const number: Check = value => typeof value === "number" && Number.isFinite(value) ? value : refuse();
  const price: Check = value => typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : refuse();
  const boolean = choice(true, false);
  const optional = (spec: Record<string, Check>): Check => value => record(value, spec, []);
  const levels = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];
  const level = choice(null, "none", ...levels);
  const rates = { input: price, output: price, cacheRead: price, cacheWrite: price };
  const resize = optional({ maxWidth: integer, maxHeight: integer, maxBytes: integer,
    jpegQuality: value => typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 100 ? value : refuse() });
  const compat = optional({ supportsDeveloperRole: boolean, supportsMidConvoSystemMessages: boolean,
    sessionAffinityFormat: choice("openai", "openai-nosession", "openrouter"), supportsLongCacheRetention: boolean,
    supportsStrictMode: boolean, supportsOpenAIGrammarTools: boolean, supportsAdditionalTools: boolean,
    supportsToolSearch: boolean, supportsExplicitPromptCacheMode: boolean, supportsMaxOutputTokens: boolean });
  const publicName: Check = value => typeof value === "string" && value.length > 0 && value.length <= 160 &&
    !/[\x00-\x1f\x7f]|(?:bearer\s|sk-|api[_-]?key|access[_-]?token|refresh[_-]?token|password|secret|\$\{|^!)/i.test(value) ? value : refuse();
  const ids: readonly string[] = PUBLIC_IDS;
  const models = ids.map(id => {
    location = id;
    let value: unknown;
    try { value = find("openai-codex", id); }
    catch { throw new Error("PUBLIC_MODEL_EXPORT_UNAVAILABLE"); }
    const model = record(value, {
      provider: choice("openai-codex"), id: choice(id), name: publicName,
      // Extension model annotations survive applyExtension's definition spread.
      // Preserve the observed type marker; do not invent it or drop it for import.
      type: value => typeof value === "string" && /^[a-zA-Z][a-zA-Z0-9_.-]{0,63}$/.test(value) &&
        !/(?:auth|token|secret|password|credential|private|key|bearer|sk-)/i.test(value) ? value : refuse(),
      api: choice("openai-codex-responses"),
      baseUrl: choice("https://chatgpt.com/backend-api", "https://chatgpt.com/backend-api/"),
      reasoning: choice(true), input: list(choice("text", "image"), 2),
      contextWindow: integer, maxTokens: integer,
      cost: value => record(value, { ...rates, tiers: list(value => record(value, { ...rates, inputTokensAbove: integer }), 32, 0) }, Object.keys(rates)),
      thinkingLevelMap: optional(Object.fromEntries(levels.map(key => [key, level]))),
      inputLimits: optional({ maxRequestBytes: integer, images: optional({ resize, maxPerMessage: integer, maxPerRequest: integer }) }),
      promptCache: optional({ short: nonnegativeInteger, long: nonnegativeInteger }),
      samplingParams: optional({ temperature: number, top_p: number, top_k: number, min_p: number,
        repetition_penalty: number, frequency_penalty: number, presence_penalty: number, seed: number }),
      compat,
      // Some public Model objects own headers:undefined. Any defined value is
      // refused at this slot, without inspecting/copying the header object.
      headers: () => refuse(),
    }, ["provider", "id", "name", "api", "baseUrl", "reasoning", "input", "contextWindow", "maxTokens", "cost"]);
    const input = model.input as string[];
    if (!input.includes("text") || new Set(input).size !== input.length) return refuse("input-capabilities");
    // Missing mapping uses the documented provider default, not an invented map.
    // The fresh SDK must still assert its actual named model/HIGH before prompt.
    const thinking = model.thinkingLevelMap as Record<string, unknown> | undefined;
    if (thinking && Object.hasOwn(thinking, "high") && thinking.high !== "high") return refuse();
    return model;
  });
  const result = { schema: "pi.public-models.v1", models };
  if (Buffer.byteLength(JSON.stringify(result), "utf8") > 65536) return refuse();
  return result;
}

export default function modelRouterExtension(pi: ExtensionAPI) {
  let config: RouterConfig = DEFAULT_CONFIG;
  let activeRoute: string | undefined;

  function routeSummary(): string {
    const routes = config.routes ?? {};
    const entries = Object.entries(routes);
    if (!entries.length) return "No routes configured.";
    return entries
      .map(([name, route]) => {
        const parts = [`${name}: ${modelLabel(route)}`];
        if (route.thinkingLevel) parts.push(`thinking=${route.thinkingLevel}`);
        if (route.tools?.length) parts.push(`tools=${route.tools.join(",")}`);
        if (route.description) parts.push(`- ${route.description}`);
        return parts.join(" ");
      })
      .join("\n");
  }

  async function availableModelSummary(ctx: ExtensionContext, query?: string): Promise<{ text: string; models: Array<{ provider: string; id: string; name?: string }> }> {
    const available = await ctx.modelRegistry.getAvailable();
    const needle = query?.trim().toLowerCase();
    const filtered = available.filter((model) => {
      if (!needle) return true;
      return `${model.provider}/${model.id} ${model.name ?? ""}`.toLowerCase().includes(needle);
    });

    const shown = filtered.slice(0, 80).map((model) => {
      const label = `${model.provider}/${model.id}`;
      return model.name && model.name !== model.id ? `${label} — ${model.name}` : label;
    });

    const suffix = filtered.length > shown.length ? `\n...and ${filtered.length - shown.length} more. Use query to narrow results.` : "";
    return {
      text: shown.length ? shown.join("\n") + suffix : `No available models matched ${JSON.stringify(query ?? "")}.`,
      models: filtered.map((model) => ({ provider: model.provider, id: model.id, name: model.name })),
    };
  }

  function updateStatus(ctx: ExtensionContext) {
    const route = activeRoute ? ` route:${activeRoute}` : "";
    ctx.ui.setStatus("model-router", `🤖 ${currentLabel(ctx)}${route}`);
  }

  pi.on("session_start", async (_event, ctx) => {
    installModelPolicy(ctx.modelRegistry);
    config = loadConfig(ctx.cwd);
    updateStatus(ctx);
  });

  pi.on("model_select", async (_event, ctx) => {
    updateStatus(ctx);
  });

  pi.registerCommand("route-model", {
    description: "Switch model route: /route-model [route|provider/model]",
    getArgumentCompletions: (prefix) => {
      const normalizedPrefix = prefix ?? "";
      return Object.entries(config.routes ?? {})
        .filter(([name]) => name.startsWith(normalizedPrefix))
        .map(([name, route]) => ({
          value: name,
          label: `${name.padEnd(14)} ${modelLabel(route)}${route.description ? ` — ${route.description}` : ""}`,
        }));
    },
    handler: async (args, ctx) => {
      config = loadConfig(ctx.cwd);
      const arg = args.trim();

      if (!arg) {
        ctx.ui.notify(`Current: ${currentLabel(ctx)}\n\nRoutes:\n${routeSummary()}`, "info");
        return;
      }

      const route = (config.routes ?? {})[arg] ?? parseProviderModel(arg);

      if (!route) {
        ctx.ui.notify(`Unknown route or model: ${arg}\n\nRoutes:\n${routeSummary()}`, "error");
        return;
      }

      try {
        const result = await applyRoute(pi, ctx, route);
        activeRoute = (config.routes ?? {})[arg] ? arg : undefined;
        updateStatus(ctx);
        ctx.ui.notify(`Model routed: ${result.previous} → ${result.next} (thinking: ${result.thinkingLevel})`, "info");
      } catch (error) {
        ctx.ui.notify(error instanceof Error ? error.message : String(error), "error");
      }
    },
  });

  pi.registerTool({
    name: "model_router",
    label: "Model Router",
    description:
      "Switch Pi's active model, list models/routes, inspect the current model, or export only the four named public in-memory model definitions without switching or resolving credentials.",
    promptSnippet: "Route Pi to another model or role before the next assistant turn",
    promptGuidelines: [
      "Use model_router when a planning/orchestration phase should hand off to a different model for execution or verification.",
      "After model_router switches models, the current tool result is returned to the newly selected model on the next assistant turn; the already-running response cannot be retroactively changed.",
    ],
    parameters: Type.Object({
      action: StringEnum(["current", "list", "models", "route", "set", "export_public_models"] as const, {
        description: "current = active model, list = routes, models = available names, route/set = switch, export_public_models = read-only exact four-model defaults plus legacy public definition handoff; no config/auth/network/files/model change",
      }),
      route: Type.Optional(Type.String({ description: "Named route from model-router.json, e.g. planner, executor, verifier" })),
      provider: Type.Optional(Type.String({ description: "Provider for direct set, e.g. deepseek, openai-codex, anthropic" })),
      model: Type.Optional(Type.String({ description: "Model id for direct set, e.g. deepseek-v4-pro. Use the exact ID from the available-model list." })),
      query: Type.Optional(Type.String({ description: "Optional search text for action=models, e.g. claude, deepseek, gpt-6" })),
      thinkingLevel: Type.Optional(StringEnum(["off", "minimal", "low", "medium", "high", "xhigh"] as const, {
        description: "Optional thinking level override for this switch",
      })),
      reason: Type.Optional(Type.String({ description: "Short reason for the handoff, included in logs/tool result" })),
    }),
    async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
      if (params.action === "export_public_models") {
        const result = capturePublicModelDefinitions((provider, id) => ctx.modelRegistry.find(provider, id));
        return {
          content: [{ type: "text", text: JSON.stringify(result) }],
          details: result,
        };
      }
      config = loadConfig(ctx.cwd);

      if (params.action === "current") {
        return {
          content: [{ type: "text", text: `Current model: ${currentLabel(ctx)}\nThinking: ${pi.getThinkingLevel()}\nActive route: ${activeRoute ?? "(none)"}` }],
          details: { model: ctx.model, thinkingLevel: pi.getThinkingLevel(), activeRoute },
        };
      }

      if (params.action === "list") {
        return {
          content: [{ type: "text", text: `Configured model routes:\n${routeSummary()}\n\nDirect set allowed: ${config.allowDirectSet !== false}` }],
          details: { routes: config.routes ?? {}, allowDirectSet: config.allowDirectSet !== false },
        };
      }

      if (params.action === "models") {
        const summary = await availableModelSummary(ctx, params.query);
        return {
          content: [{ type: "text", text: `Available models${params.query ? ` matching ${JSON.stringify(params.query)}` : ""}:\n${summary.text}` }],
          details: { models: summary.models, query: params.query },
        };
      }

      let route: ModelRoute | undefined;
      let routeName: string | undefined;

      if (params.action === "route") {
        routeName = params.route;
        if (!routeName) throw new Error("model_router action=route requires route");
        route = (config.routes ?? {})[routeName];
        if (!route) throw new Error(`Unknown route: ${routeName}. Available: ${Object.keys(config.routes ?? {}).join(", ") || "(none)"}`);
      }

      if (params.action === "set") {
        if (config.allowDirectSet === false) {
          throw new Error("Direct model setting is disabled by model-router.json; use a named route instead.");
        }
        if (!params.provider || !params.model) throw new Error("model_router action=set requires provider and model");
        route = {
          provider: params.provider,
          model: params.model,
          thinkingLevel: params.thinkingLevel as ThinkingLevel | undefined,
        };
      }

      if (!route) throw new Error(`Unsupported action: ${params.action}`);
      if (params.thinkingLevel) route = { ...route, thinkingLevel: params.thinkingLevel as ThinkingLevel };

      const result = await applyRoute(pi, ctx, route);
      activeRoute = routeName;
      updateStatus(ctx);

      const reason = params.reason ? `\nReason: ${params.reason}` : "";
      return {
        content: [
          {
            type: "text",
            text: `Model routed: ${result.previous} → ${result.next}\nThinking: ${result.thinkingLevel}\nActive route: ${activeRoute ?? "(direct)"}${reason}\n\nThis takes effect on the next assistant turn.`,
          },
        ],
        details: { ...result, activeRoute, reason: params.reason },
      };
    },
  });
}
