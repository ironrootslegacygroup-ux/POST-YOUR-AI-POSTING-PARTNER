import { ENV } from "./env";
import type { InvokeParams, InvokeResult, Message, MessageContent } from "./llm";

type Part = { type: "text"; text: string } | { type: "image"; source: { type: "base64"; media_type: string; data: string } | { type: "url"; url: string } };
const UNSUPPORTED = new Set(["minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "minLength", "maxLength", "maxItems", "multipleOf", "pattern", "format"]);

/** Anthropic structured output rejects some JSON-schema keywords — strip them (app code still validates). */
function cleanSchema(s: unknown): unknown {
  if (Array.isArray(s)) return s.map(cleanSchema);
  if (!s || typeof s !== "object") return s;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(s)) {
    if (UNSUPPORTED.has(k) || (k === "minItems" && typeof v === "number" && v > 1)) continue;
    out[k] = cleanSchema(v);
  }
  if (out.type === "object" && out.additionalProperties === undefined) out.additionalProperties = false;
  return out;
}

function toParts(content: MessageContent | MessageContent[]): Part[] {
  return (Array.isArray(content) ? content : [content]).flatMap((p): Part[] => {
    if (typeof p === "string") return [{ type: "text", text: p }];
    if (p.type === "text") return [p];
    if (p.type === "image_url") {
      const m = p.image_url.url.match(/^data:(image\/[a-z]+);base64,(.+)$/);
      return [m ? { type: "image", source: { type: "base64", media_type: m[1], data: m[2] } } : { type: "image", source: { type: "url", url: p.image_url.url } }];
    }
    return [];
  });
}

/** Direct call to Anthropic with the owner's own key. Returns the OpenAI-shaped result the app already uses. */
export async function invokeAnthropic(params: InvokeParams): Promise<InvokeResult> {
  const r = await callOnce(params);
  // Budgets were tuned for a terser model; a reply cut off mid-JSON gets one retry with more room.
  if (r.choices[0].finish_reason === "max_tokens") {
    const more = Math.min(8000, Math.round((params.max_tokens ?? params.maxTokens ?? 2048) * 2.5));
    return callOnce({ ...params, max_tokens: more, maxTokens: more });
  }
  return r;
}

async function callOnce(params: InvokeParams): Promise<InvokeResult> {
  const system = params.messages.filter((m) => m.role === "system").map((m) => toParts(m.content).map((p) => (p.type === "text" ? p.text : "")).join("\n")).join("\n\n");
  const messages = params.messages.filter((m: Message) => m.role === "user" || m.role === "assistant").map((m) => ({ role: m.role, content: toParts(m.content) }));
  const fmt = params.response_format ?? params.responseFormat;
  const schema = fmt?.type === "json_schema" ? fmt.json_schema.schema : (params.outputSchema ?? params.output_schema)?.schema;
  const body: Record<string, unknown> = {
    model: params.model && params.model.startsWith("claude") && !/claude-3|20241022/.test(params.model) ? params.model : (/claude-3|20241022/.test(params.model ?? "") ? "claude-haiku-4-5" : ENV.aiModel),
    max_tokens: params.max_tokens ?? params.maxTokens ?? 2048,
    messages,
    ...(system ? { system } : {}),
    ...(schema ? { output_config: { format: { type: "json_schema", schema: cleanSchema(schema) } } } : {}),
  };
  let res: Response | null = null;
  // One retry only for overload/rate-limit; anything else surfaces immediately.
  for (let attempt = 0; attempt < 2; attempt++) {
    res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": ENV.anthropicApiKey, "anthropic-version": "2023-06-01" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(60_000),
    });
    if (res.ok || ![429, 529, 503].includes(res.status)) break;
    await new Promise((r) => setTimeout(r, 3000));
  }
  if (!res!.ok) throw new Error(`LLM invoke failed: ${res!.status} – ${(await res!.text()).slice(0, 400)}`);
  const data = (await res!.json()) as { id: string; model: string; content: { type: string; text?: string }[]; stop_reason: string; usage?: { input_tokens: number; output_tokens: number } };
  const text = data.content.filter((b) => b.type === "text").map((b) => b.text ?? "").join("");
  if (data.usage) recordUsage(data.usage.input_tokens, data.usage.output_tokens);
  return {
    id: data.id, created: Math.floor(Date.now() / 1000), model: data.model,
    choices: [{ index: 0, message: { role: "assistant", content: text }, finish_reason: data.stop_reason }],
    usage: data.usage ? { prompt_tokens: data.usage.input_tokens, completion_tokens: data.usage.output_tokens, total_tokens: data.usage.input_tokens + data.usage.output_tokens } : undefined,
  };
}

// Running token totals (per process) so the cost of an edit can be measured.
export const usageTotals = { input: 0, output: 0, calls: 0 };
function recordUsage(i: number, o: number) { usageTotals.input += i; usageTotals.output += o; usageTotals.calls++; }
