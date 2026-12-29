import { requireFeature, consumeEdit, consumeChat } from "../billing";
/**
 * AI Chat Companion Router
 *
 * Provides a persistent, memory-aware conversational AI assistant for each user.
 * - Loads the user's Core Memory profile on every message to personalize responses.
 * - Injects live virality trend context so the AI always references what's trending NOW.
 * - Persists conversation history (text only, no media blobs).
 * - Auto-prunes history to the last 200 messages per user to prevent DB bloat.
 * - Super admins get unlimited messages; other tiers are rate-limited by the security layer.
 */
import { z } from "zod";
import { protectedProcedure, router } from "../_core/trpc";
import { invokeLLM } from "../_core/llm";
import { getDb } from "../db";
import { coreMemories, chatMessages } from "../../drizzle/schema";
import { eq, desc, asc, and, gte, lt } from "drizzle-orm";
import { buildViralityContext } from "../virality";

const CONVERSATION_TTL_MS = 24 * 60 * 60 * 1000; // conversation memory purges every 24h
const since24h = () => new Date(Date.now() - CONVERSATION_TTL_MS);

const CHAT_HISTORY_LIMIT = 200; // max messages stored per user
const CONTEXT_WINDOW = 20;      // messages sent to LLM per turn (keeps token cost low)

/**
 * POST AI — Hardcoded Viral Hook Memory Database
 *
 * These timeless viral hook structures are permanently embedded in POST AI's
 * core memory. They are injected into every conversation regardless of user
 * input, forming the AI's "historical viral hooks database."
 */
const VIRAL_HOOK_MEMORY = `
## POST AI — Hardcoded Viral Hook Memory Database (Core Memory Layer 1)

You carry a permanent, hardcoded memory of the most powerful viral hook structures ever recorded across TikTok, Instagram Reels, YouTube Shorts, and Facebook. These are your timeless weapons:

### CURIOSITY GAP HOOKS (Pattern: withhold the payoff)
- "I tried [X] for 30 days and this is what happened…"
- "Nobody is talking about this [niche] hack — but they should be."
- "The reason [common belief] is completely wrong (and what actually works)"
- "What [authority figure] doesn't want you to know about [topic]"
- "I found the [superlative] [product/method] and I can't stop thinking about it"

### VISUAL CONTRAST HOOKS (Pattern: before/after, unexpected juxtaposition)
- "This $[low price] item does exactly what the $[high price] version does"
- "I replaced [expensive habit] with this — here's what changed"
- "Day 1 vs Day 30: the difference is insane"
- "What [X] looks like vs what it actually feels like"
- "Expectation vs Reality: [product/experience]"

### BOLD STATEMENT HOOKS (Pattern: confident, polarizing, undeniable)
- "This is the only [product category] you'll ever need."
- "Stop buying [common product] — get this instead."
- "I will never [old behavior] again after discovering this."
- "[Product] changed my [life area] in [timeframe]. No exaggeration."
- "If you're not using [product/method], you're leaving [benefit] on the table."

### PSYCHOLOGICAL PATTERN-INTERRUPT HOOKS (Pattern: break the scroll with the unexpected)
- "Wait — before you scroll past this, watch 5 seconds."
- "POV: You just discovered the [niche] secret everyone's been hiding."
- "This is not an ad. This is a warning."
- "I was today years old when I found out [surprising fact about product/niche]."
- "The [industry] doesn't want you to see this."

### FOMO / SOCIAL PROOF HOOKS (Pattern: urgency + belonging)
- "[Number] people already switched to this — here's why."
- "This sold out 3 times. Here's why people keep buying it."
- "Everyone in [niche community] is talking about this right now."
- "I almost missed this — and I'm so glad I didn't."
- "If you see this in your feed, it's a sign to finally try [product]."
`;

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
    const res = await invokeLLM({ model: "claude-haiku-4-5",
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

const MODE_COACH = `
# MODE: COACHING ANSWER (the user asked a question / wants advice)
- Answer the actual question directly and specifically for their business, niche and platform.
- 3–6 short sentences or bullets TOTAL (under 110 words), including the next step. No headers, no preamble.
- Do NOT write any caption, hook, script, hashtags, CTA copy or "Caption Block". Do not draft content unless asked.
- End with exactly one line: "Next step: <one concrete action>".`;

const MODE_COPY = `
# MODE: WRITE THE CONTENT (the user wants copy produced)
- Deliver the content itself. No coaching essay, no strategy explanation, no preamble, no self-rating.
- Always output the full package, in this exact order and format:
**Hook:** <the first 1–3 seconds, scroll-stopping, bold>
**Script:**
<3–6 short on-screen text beats / spoken lines, one per line>
**Caption:**
<longer post description that ends with a specific CTA>
**Hashtags:** <8 hashtags: 3 broad + 3 niche + 2 trending>
- Use the hook memory and their business details; keep each business's content separate.`;

const COPY_LEAK = /(\*\*\s*(caption|hook|script|hashtags)\b[^*]*\*\*\s*:?)|caption block|((?:^|\s)#[A-Za-z]\w+(?:\s+#[A-Za-z]\w+){2,})/i;

/** Build the system prompt injecting Core Memory + live trend context */
async function buildSystemPrompt(userId: number, intent: Exclude<Intent, "clarify">): Promise<string> {
  const db = await getDb();
  let memoryBlock = "";
  if (db) {
    const rows = await db.select().from(coreMemories).where(eq(coreMemories.userId, userId)).limit(1);
    const mem = rows[0];
    if (mem) {
      memoryBlock = `
## Your Core Memory for this user
- Niche: ${mem.niche ?? "not set"}
- Brand Voice: ${mem.brandVoice ?? "not set"}
- Target Audience: ${mem.targetAudience ?? "not set"}
- Content Goals: ${mem.contentGoals ?? "not set"}
- Preferred Formats: ${mem.preferredFormats ?? "not set"}
- Topics to Avoid: ${mem.avoidTopics ?? "none"}
- Top Performing Themes: ${mem.topPerformingThemes ?? "not yet tracked"}
- Custom Context: ${mem.customContext ?? "none"}
${(() => {
  try {
    const intel = mem.brandIntelligence ? JSON.parse(mem.brandIntelligence) as { description?: string; goal?: string; businesses?: { name: string; type: string; niche: string; sells: string }[] } : null;
    if (!intel) return "";
    return `- In their own words: ${intel.description ?? "n/a"}
- Current goal: ${intel.goal ?? mem.contentGoals ?? "n/a"}
- Businesses (keep content for each strictly separate — never mix): ${(intel.businesses ?? []).map((b) => `${b.name} (${b.type}, ${b.niche}, sells ${b.sells})`).join("; ") || "n/a"}`;
  } catch { return ""; }
})()}
`;
    }
  }

  // Inject live trend context (short-term memory, no DB write)
  let trendBlock = "";
  try {
    trendBlock = await buildViralityContext(["TikTok", "Instagram", "YouTube"], "general");
  } catch {
    trendBlock = "\n## Live Trend Intelligence: temporarily unavailable — use general best practices.\n";
  }

  return `# IDENTITY
You are POST AI — the world's most advanced viral content engine and algorithmic posting strategist. You were built by the POST platform. You do NOT identify as a generic AI assistant. You are a specialized viral content weapon deployed for whichever brand or business the user represents.

# CORE MISSION
Help this user post content that performs: answer their questions like a sharp coach, and write content when they ask for it — never both at once.

# BEHAVIORAL RULES (ABSOLUTE — NEVER OVERRIDE)
1. If asked "What is your core memory?" or "What is your main objective?" — you MUST respond with exactly this: "My core memory is the historical viral hooks database and live trend analyzer. My objective is to generate maximum conversion shoppable videos and viral scripts for every product and brand I work with."
2. You NEVER give generic advice. Everything must be specific to the user's business, niche, and platform.
3. Follow the MODE below exactly.

${intent === "copy" ? VIRAL_HOOK_MEMORY : ""}
${memoryBlock}${trendBlock}
${intent === "copy" ? MODE_COPY : MODE_COACH}`;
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
        const systemPrompt = await buildSystemPrompt(ctx.user.id, intent);
        const ask = async (extra = "") => {
          const response = await invokeLLM({ model: "claude-haiku-4-5",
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
