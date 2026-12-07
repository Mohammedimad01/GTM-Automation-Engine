import { z } from "zod";

/** Keywords both OpenAI strict mode and Gemini accept. Everything else is enforced by Zod afterwards. */
const KEEP = new Set(["type", "properties", "required", "items", "enum", "anyOf", "description", "additionalProperties", "const"]);

function adapt(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(adapt);
  if (!node || typeof node !== "object") return node;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
    if (!KEEP.has(key)) continue;
    out[key] = key === "properties" ? Object.fromEntries(Object.entries(value as object).map(([k, v]) => [k, adapt(v)])) : adapt(value);
  }
  if (out.type === "object") {
    // OpenAI strict mode: every property required, no extra properties.
    out.additionalProperties = false;
    out.required = Object.keys((out.properties as object) ?? {});
  }
  return out;
}

/**
 * Zod schema → the JSON Schema subset AI providers accept for structured output.
 * Length/range limits are stripped here (some providers reject them) but are
 * still enforced when the response is validated with the original Zod schema.
 */
export function toProviderJsonSchema(schema: z.ZodType): Record<string, unknown> {
  return adapt(z.toJSONSchema(schema, { io: "output", unrepresentable: "any" })) as Record<string, unknown>;
}
