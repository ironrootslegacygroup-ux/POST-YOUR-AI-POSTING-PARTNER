import { consumeChat } from "../billing";
/**
 * POST Coach — the brainstorm companion.
 *
 * Three memory layers power every suggestion:
 *  1. Brand memory  (coreMemories) — permanent, per user.
 *  2. Protected core (7 craft rules + approved source=core) via agent memory.
 *  3. Conversation memory (chatMessages) — today's brainstorm, purged after 24h.
 */
import { z } from "zod";
import { protectedProcedure, router } from "../_core/trpc";
import { invokeLLM } from "../_core/llm";
import { getDb } from "../db";
import { coreMemories, viralityCoreRules, socialConnections } from "../../drizzle/schema";
import { eq } from "drizzle-orm";
import { loadIntel } from "../brandIntel";
import { loadCoreRules } from "../coreEnforce";
import { CHAT_MODEL } from "../agent/identity";
import { buildAgentPrompt } from "../agent/memory";

async function loadContext(userId: number) {
  const db = await getDb();
  if (!db) return { brand: null as null | Record<string, unknown>, core: [] as { rule: string; category: string | null }[] };
  const m = await db.select().from(coreMemories).where(eq(coreMemories.userId, userId)).limit(1);
  const core = await loadCoreRules(); // kept craft + allowed core only; evolved/trend quarantined
  return { brand: m[0] ?? null, core };
}

function llmText(res: { choices?: Array<{ message?: { content?: unknown } }> }): string {
  const c = res.choices?.[0]?.message?.content;
  if (typeof c === "string") return c;
  if (Array.isArray(c)) return c.map((p) => (typeof p === "string" ? p : (p as { text?: string }).text ?? "")).join("");
  return "";
}

export const coachRouter = router({
  getMemory: protectedProcedure.query(async ({ ctx }) => {
    const { brand, core } = await loadContext(ctx.user.id);
    return { brand, core };
  }),

  // Suggest 3 niche-specific "things to film", driven by brand intelligence
  // (businesses + historical best + today's viral benchmark). Content for
  // different businesses is NEVER mixed. Gated: needs brand memory first.
  suggestAngles: protectedProcedure
    .input(z.object({ niche: z.string().max(200).optional() }).optional())
    .mutation(async ({ ctx }) => {
      const intel = await loadIntel(ctx.user.id);
      const hasBrand = !!intel && intel.businesses.length > 0;
      if (!hasBrand) {
        const db = await getDb();
        const socials = db ? await db.select().from(socialConnections).where(eq(socialConnections.userId, ctx.user.id)) : [];
        const connected = socials.filter((s) => s.isActive !== false).length;
        return { needsOnboarding: true, connectedSocials: connected, angles: [] as { title: string; hook: string; format: string; why: string; business: string }[] };
      }

      await consumeChat(ctx.user); // coach counts against the chat cap, on Haiku below
      const businesses = intel!.businesses;
      const ctxLines = businesses.map((b) => {
        const hb = intel!.historicalBest.find((h) => h.business === b.name);
        return `BUSINESS "${b.name}" (${b.type}, niche: ${b.niche}, voice: ${b.voice}, audience: ${b.audience}, sells: ${b.sells})
  historically works: ${(hb?.themes ?? []).join(", ") || "n/a"}; best hooks: ${(hb?.bestHooks ?? []).join(" | ") || "n/a"}`;
      }).join("\n");

      const agentPrompt = await buildAgentPrompt(ctx.user.id, "coach");
      const res = await invokeLLM({ model: CHAT_MODEL,
        messages: [
          { role: "system", content: agentPrompt + "\n\nTASK: Suggest exactly 3 specific, film-able video ideas. Each idea is for ONE of the creator's businesses — NEVER mix businesses (a food-truck idea must stay food-truck; a product idea must stay product). Base every idea on this creator's measured history and personal layer above. Never invent trends or results. Never generic. Output ONLY JSON." },
          { role: "user", content: `Creator's businesses and intelligence:\n${ctxLines}\n\nGive 3 ideas. If there are multiple businesses, spread ideas across them and label each with its business.` },
        ],
        maxTokens: 1000,
        response_format: {
          type: "json_schema",
          json_schema: {
            name: "angles", strict: true,
            schema: {
              type: "object",
              properties: {
                angles: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: { title: { type: "string" }, hook: { type: "string" }, format: { type: "string" }, why: { type: "string" }, business: { type: "string" } },
                    required: ["title", "hook", "format", "why", "business"], additionalProperties: false,
                  },
                },
              },
              required: ["angles"], additionalProperties: false,
            },
          },
        },
      });
      try {
        const parsed = JSON.parse(llmText(res)) as { angles: { title: string; hook: string; format: string; why: string; business: string }[] };
        return { needsOnboarding: false, connectedSocials: intel!.handles.length, angles: parsed.angles ?? [] };
      } catch {
        return { needsOnboarding: false, connectedSocials: 0, angles: [] };
      }
    }),

  // Turn a chosen angle into exact filming instructions.
  generateInstructions: protectedProcedure
    .input(z.object({ angleTitle: z.string().max(300), hook: z.string().max(300).optional(), format: z.string().max(200).optional() }))
    .mutation(async ({ ctx, input }) => {
      await consumeChat(ctx.user); // coach counts against the chat cap, on Haiku below
      const { brand } = await loadContext(ctx.user.id);
      const agentPrompt = await buildAgentPrompt(ctx.user.id, "coach", { categoryHint: input.angleTitle });
      const res = await invokeLLM({ model: CHAT_MODEL,
        messages: [
          { role: "system", content: agentPrompt + "\n\nTASK: Output ONLY JSON with precise, camera-ready filming instructions." },
          { role: "user", content: `Angle: "${input.angleTitle}" (hook: ${input.hook || ""}; format: ${input.format || ""}); niche ${(brand?.niche as string) || "general"}.
Give exactly 3 filming instructions. For each: shotType, cameraAngle, durationSeconds, whatToCapture. Also give one ready caption and one scroll-stopping hookLine.` },
        ],
        maxTokens: 900,
        response_format: {
          type: "json_schema",
          json_schema: {
            name: "instructions", strict: true,
            schema: {
              type: "object",
              properties: {
                shots: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: { shotType: { type: "string" }, cameraAngle: { type: "string" }, durationSeconds: { type: "number" }, whatToCapture: { type: "string" } },
                    required: ["shotType", "cameraAngle", "durationSeconds", "whatToCapture"], additionalProperties: false,
                  },
                },
                caption: { type: "string" }, hookLine: { type: "string" },
              },
              required: ["shots", "caption", "hookLine"], additionalProperties: false,
            },
          },
        },
      });
      try {
        return JSON.parse(llmText(res)) as { shots: { shotType: string; cameraAngle: string; durationSeconds: number; whatToCapture: string }[]; caption: string; hookLine: string };
      } catch {
        return { shots: [], caption: "", hookLine: "" };
      }
    }),
});
