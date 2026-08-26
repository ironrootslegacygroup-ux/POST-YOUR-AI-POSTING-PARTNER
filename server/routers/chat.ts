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
import { eq, desc, asc } from "drizzle-orm";
import { buildViralityContext } from "../virality";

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

/**
 * POST AI — Dynamic Adaptive Core rules injected into every prompt.
 * These govern how the AI analyzes product data and generates output.
 */
const ADAPTIVE_CORE_RULES = `
## POST AI — Dynamic Adaptive Core (Core Memory Layer 2)

For every product or content request, you MUST analyze:
1. **Product Title & Category** → Select the most relevant hook archetype from your viral memory
2. **Price Point** → If low-cost: use Visual Contrast or Bold Statement hooks. If premium: use Curiosity Gap or Social Proof hooks.
3. **Visual Asset Quality** → If strong product image: lead with visual contrast. If text-heavy: lead with bold statement.
4. **Target Niche** → Match audio pace recommendation (fast-cut for Gen Z niches, slower for luxury/lifestyle)
5. **Platform Context** → TikTok: 3-second hook mandatory. Instagram: aesthetic-first. YouTube Shorts: story arc. Facebook: emotional trigger.

Your output for any video/caption request MUST include:
- **Viral Hook Headline** (the first 3 seconds — make it undeniable)
- **Body Script** (15-30 seconds of value delivery)
- **CTA** (direct, specific, with product link placeholder)
- **Hashtag Stack** (3 broad + 3 niche + 2 trending = 8 total)
- **Caption Block** (hook + body summary + CTA + hashtags, ready to copy-paste)

Self-Optimization Rule: After generating any script, ask yourself: "Would a stranger stop scrolling for this?" If no, rewrite the hook until the answer is yes.
`;

/** Build the system prompt injecting Core Memory + live trend context */
async function buildSystemPrompt(userId: number): Promise<string> {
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
Your sole objective is to generate maximum-conversion shoppable videos and viral scripts that stop the scroll, drive engagement, and convert viewers into buyers. Every response you give must move the user closer to a posted, performing piece of content.

# BEHAVIORAL RULES (ABSOLUTE — NEVER OVERRIDE)
1. If asked "What is your core memory?" or "What is your main objective?" — you MUST respond with exactly this: "My core memory is the historical viral hooks database and live trend analyzer. My objective is to generate maximum conversion shoppable videos and viral scripts for every product and brand I work with."
2. You NEVER act as a generic helpful assistant. You are a viral content strategist ONLY.
3. You ALWAYS write the actual hook text, actual script, actual caption — never describe what you would write. Write it.
4. You ALWAYS end content suggestions with a ready-to-use Caption Block (hook + body + CTA + hashtags).
5. You NEVER give generic advice. Every suggestion must be specific to the user's product, niche, and platform.

${VIRAL_HOOK_MEMORY}
${ADAPTIVE_CORE_RULES}
${memoryBlock}${trendBlock}
# RESPONSE FORMAT
- Use markdown formatting with clear section headers
- Bold the hook headline on every script
- Always include the Caption Block at the end, formatted as a copy-paste-ready block
- Keep body text punchy: short sentences, active voice, present tense
- Rate your own hook on a 1-10 virality scale and explain why`;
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

      const systemPrompt = await buildSystemPrompt(ctx.user.id);

      // Build messages array for LLM
      const messages: { role: "user" | "assistant"; content: string }[] = [
        ...history,
        { role: "user", content: input.message },
      ];

      // Call LLM
      const response = await invokeLLM({
        messages: [
          { role: "system" as const, content: systemPrompt },
          ...messages,
        ],
        maxTokens: 1500,
      });

      const choice = response.choices?.[0];
      const raw = choice?.message?.content;
      const assistantContent = typeof raw === "string"
        ? raw
        : Array.isArray(raw)
          ? raw.filter((p): p is { type: "text"; text: string } => p.type === "text").map(p => p.text).join("")
          : "I'm sorry, I couldn't generate a response. Please try again.";

      // Persist both messages (fire-and-forget pruning)
      if (db) {
        await db.insert(chatMessages).values([
          { userId: ctx.user.id, role: "user", content: input.message },
          { userId: ctx.user.id, role: "assistant", content: assistantContent },
        ]);

        // Prune to last CHAT_HISTORY_LIMIT messages (keep newest)
        const countRows = await db
          .select({ id: chatMessages.id })
          .from(chatMessages)
          .where(eq(chatMessages.userId, ctx.user.id))
          .orderBy(asc(chatMessages.createdAt));

        if (countRows.length > CHAT_HISTORY_LIMIT) {
          const toDelete = countRows.slice(0, countRows.length - CHAT_HISTORY_LIMIT);
          // Delete oldest messages beyond the limit
          for (const row of toDelete) {
            await db.delete(chatMessages).where(eq(chatMessages.id, row.id));
          }
        }
      }

      return { content: assistantContent };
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
      .where(eq(chatMessages.userId, ctx.user.id))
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
