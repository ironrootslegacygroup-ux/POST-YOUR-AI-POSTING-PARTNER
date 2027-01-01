import { requireFeature, consumeEdit, consumeChat } from "../billing";
/**
 * AI Chat Companion Router
 *
 * Provides a persistent, memory-aware conversational AI assistant for each user.
 * - Loads the user's Core Memory profile on every message to personalize responses.
 * - Dedicated Post agent: identity + layered memory (protected core,
 *   personal layer, session). No trend block, no hardcoded hook claims.
 * - Persists conversation history (text only, no media blobs).
 * - Auto-prunes history to the last 200 messages per user to prevent DB bloat.
 * - Super admins get unlimited messages; other tiers are rate-limited by the security layer.
 */
import { z } from "zod";
import { protectedProcedure, router } from "../_core/trpc";
import { invokeLLM } from "../_core/llm";
import { getDb } from "../db";
import { chatMessages } from "../../drizzle/schema";
import { eq, desc, asc, and, gte, lt } from "drizzle-orm";
import { CHAT_MODEL } from "../agent/identity";
import { buildAgentPrompt } from "../agent/memory";

const CONVERSATION_TTL_MS = 24 * 60 * 60 * 1000; // conversation memory purges every 24h
const since24h = () => new Date(Date.now() - CONVERSATION_TTL_MS);

const CHAT_HISTORY_LIMIT = 200; // max messages stored per user
const CONTEXT_WINDOW = 20;      // messages sent to LLM per turn (keeps token cost low)


// ── Intent recognition ────────────────────────────────────────────────────────
export type Intent = "coach" | "copy" | "clarify";
const COPY_VERB = /\b(write|make|create|generate|draft|come up with|give me)\b/i;
const COPY_NOUN = /\b(caption|hook|script|post|video|reel|tiktok|short|hashtags?|cta|copy|bio|description|promo|ad)\b/i;
const QUESTION_START = /^(how|why|what|when|where|which|who|should|is|are|does|do|did|can|could|would|will)\b/i;
const IMPERATIVE_COPY = /^(please\s+|can you\s+|could you\s+)?(write|make|create|generate|draft|give me|come up with)\b/i;

/** Deterministic first pass; null = let the classifier decide. */
export function quickIntent(msg: string): Intent | null {
  const m = msg.trim();
  if (IMPERATIVE_COPY.test(m)) return "copy";
  if (COPY_VERB.test(m) && COPY_NOUN.test(m) && !QUESTION_START.test(m)) return "copy";
  if (QUESTION_START.test(m) && /\?\s*$/.test(m) && !COPY_VERB.test(m)) return "coach";
  return null;
}

const looksLikeClarify = (t?: string) => !!t && t.length < 220 && /\?\s*$/.test(t.trim());

export async function classifyIntent(msg: string, history: { role: string; content: string }[]): Promise<{ intent: Intent; question?: string }> {
  const prevAssistant = [...history].reverse().find((h) => h.role === "assistant")?.content;
  const justClarified = looksLikeClarify(prevAssistant);
  const quick = quickIntent(msg);
  if (quick) return { intent: quick };
  // 1–3 bare words with no ask ("brisket", "tiktok ideas") are vague unless they answer our question.
  if (!justClarified && msg.trim().split(/\s+/).length <= 3 && !/\?/.test(msg) && !/\b(advice|tips?|help me|strategy)\b/i.test(msg)) {
    return { intent: "clarify", question: `Want me to write a post about ${msg.trim().replace(/[.!]+$/, "")}, or give you advice on it?` };
  }
  try {
    const res = await invokeLLM({ model: CHAT_MODEL,
      messages: [
        { role: "system", content: `Classify what a social-media creator wants from their content coach. Output ONLY JSON.
- "copy": they want a piece of content produced (a caption, hook, script, post) — uses words like write/make/create/generate, OR describes a specific piece of content they want (e.g. "a reel about our new brisket special").
- "coach": a question or request for strategy, performance, analytics, advice, ideas on what to do, feedback, or how/why something works.
- "clarify": genuinely vague or ambiguous (e.g. "help", "brisket", "tiktok", "ideas?") where you can't tell if they want copy or advice.
If unsure between copy and coach, choose "clarify". ${justClarified ? "The coach JUST asked a clarifying question and this message is the answer — resolve it to copy or coach, NEVER clarify again." : ""}
For "clarify", write ONE short question (max 18 words) that tells copy vs advice apart, specific to their words.` },
        ...history.slice(-4).map((h) => ({ role: h.role as "user" | "assistant", content: h.content.slice(0, 600) })),
        { role: "user", content: msg },
      ],
      maxTokens: 80,
      response_format: { type: "json_schema", json_schema: { name: "intent", strict: true, schema: { type: "object", additionalProperties: false, required: ["intent", "question"], properties: { intent: { type: "string", enum: ["coach", "copy", "clarify"] }, question: { type: "string" } } } } },
    });
    const raw = res.choices?.[0]?.message?.content;
    const out = JSON.parse(typeof raw === "string" ? raw : "{}") as { intent?: Intent; question?: string };
    let intent: Intent = out.intent === "copy" || out.intent === "coach" || out.intent === "clarify" ? out.intent : "clarify";
    if (intent === "clarify" && justClarified) intent = COPY_NOUN.test(msg) || COPY_VERB.test(msg) ? "copy" : "coach";
    return { intent, question: out.question };
  } catch {
    return { intent: justClarified ? "coach" : "clarify" };
  }
}

/** Exactly one short question, nothing else. */
export function oneQuestion(q: string | undefined, msg: string): string {
  const first = (q ?? "").split("?")[0].trim();
  if (first.length >= 6) return `${first.replace(/^[^A-Za-z]+/, "")}?`;
  return `Do you want me to write the content for "${msg.trim().slice(0, 40)}", or advice on how to approach it?`;
}


const COPY_LEAK = /(\*\*\s*(caption|hook|script|hashtags)\b[^*]*\*\*\s*:?)|caption block|((?:^|\s)#[A-Za-z]\w+(?:\s+#[A-Za-z]\w+){2,})/i;

/** Dedicated Post agent prompt: identity + layered memory (core/personal/session). */
async function buildSystemPrompt(userId: number, intent: Exclude<Intent, "clarify">, message: string): Promise<string> {
  return buildAgentPrompt(userId, intent, { categoryHint: message });
}

export const chatRouter = router({
  /**
   * Send a message to the AI companion and get a response.
   * Persists both the user message and the AI response to chat_messages.
   */
  sendMessage: protectedProcedure
    .input(z.object({
      message: z.string().min(1).max(4000),
    }))
    .mutation(async ({ ctx, input }) => {
      await consumeChat(ctx.user);
      const db = await getDb();

      // Load recent conversation history for context window
      let history: { role: "user" | "assistant"; content: string }[] = [];
      if (db) {
        const rows = await db
          .select({ role: chatMessages.role, content: chatMessages.content })
          .from(chatMessages)
          .where(eq(chatMessages.userId, ctx.user.id))
          .orderBy(desc(chatMessages.createdAt))
          .limit(CONTEXT_WINDOW);
        history = rows.reverse(); // oldest first for LLM context
      }

      // 1) Work out what the user actually wants BEFORE responding.
      const { intent, question } = await classifyIntent(input.message, history);
      let assistantContent: string;
      if (intent === "clarify") {
        assistantContent = oneQuestion(question, input.message);
      } else {
        // 2) Respond in that mode only.
        const systemPrompt = await buildSystemPrompt(ctx.user.id, intent, input.message);
        const ask = async (extra = "") => {
          const response = await invokeLLM({ model: CHAT_MODEL,
            messages: [{ role: "system" as const, content: systemPrompt + extra }, ...history, { role: "user", content: input.message }],
            maxTokens: intent === "copy" ? 1200 : 450,
          });
          const raw = response.choices?.[0]?.message?.content;
          return typeof raw === "string"
            ? raw
            : Array.isArray(raw)
              ? raw.filter((p): p is { type: "text"; text: string } => p.type === "text").map(p => p.text).join("")
              : "I'm sorry, I couldn't generate a response. Please try again.";
        };
        assistantContent = await ask();
        // Guard: a coaching answer must never contain drafted copy.
        if (intent === "coach" && COPY_LEAK.test(assistantContent)) {
          assistantContent = await ask("\n\nREMINDER: The user asked a QUESTION. Reply with advice only — absolutely no caption, hook, script or hashtags.");
        }
      }

      // Persist both messages, then purge conversation memory older than 24h.
      if (db) {
        await db.insert(chatMessages).values([
          { userId: ctx.user.id, role: "user", content: input.message },
          { userId: ctx.user.id, role: "assistant", content: assistantContent },
        ]);

        // Conversation memory is ephemeral — drop anything older than 24h.
        await db.delete(chatMessages).where(
          and(eq(chatMessages.userId, ctx.user.id), lt(chatMessages.createdAt, since24h())),
        );
      }

      return { content: assistantContent, intent };
    }),

  /**
   * Load the full conversation history for the current user.
   * Returns the last 100 messages (newest last) for display.
   */
  getHistory: protectedProcedure.query(async ({ ctx }) => {
    const db = await getDb();
    if (!db) return { messages: [] };
    const rows = await db
      .select()
      .from(chatMessages)
      .where(and(eq(chatMessages.userId, ctx.user.id), gte(chatMessages.createdAt, since24h())))
      .orderBy(asc(chatMessages.createdAt))
      .limit(100);
    return { messages: rows };
  }),

  /**
   * Clear the user's conversation history.
   */
  clearHistory: protectedProcedure.mutation(async ({ ctx }) => {
    const db = await getDb();
    if (!db) return { success: false };
    await db.delete(chatMessages).where(eq(chatMessages.userId, ctx.user.id));
    return { success: true };
  }),
});
