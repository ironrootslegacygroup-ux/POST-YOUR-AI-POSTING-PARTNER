import { requireFeature } from "./../billing";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import {
  addProductTag,
  getDraftProductTags,
  getShopifyConnection,
  getUserProducts,
  removeProductTag,
  upsertProduct,
  upsertShopifyConnection,
} from "../db";
import { protectedProcedure, router } from "../_core/trpc";
import { isSuperAdmin } from "../_core/security";
import { syncShopifyCatalog, shopifyRedirectUri } from "../shopify";
import { ENV } from "../_core/env";
import { COMING_SOON_PLATFORMS, getSocialPlatformStatus } from "../socialOAuth";
import { verifyShopifyToken, shopifyAppConfigured } from "../shopify";
import { invokeLLM } from "../_core/llm";
import { getBrandProfile } from "../db";
import { buildMatrixOptimizedPrompt, selectOptimalHookArchetype, recordGenerationResult } from "../viralityCoreMatrix";

export const shoppableRouter = router({
  getShopifyConnection: protectedProcedure.query(async ({ ctx }) => {
    await requireFeature(ctx.user, "ecommerce");
    return getShopifyConnection(ctx.user.id);
  }),

  connectShopify: protectedProcedure
    .input(
      z.object({
        shopDomain: z.string().max(512),
        accessToken: z.string().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await requireFeature(ctx.user, "ecommerce");
      await upsertShopifyConnection({
        userId: ctx.user.id,
        shopDomain: input.shopDomain,
        accessToken: input.accessToken,
        isActive: true,
      });
      return { success: true };
    }),

  syncProducts: protectedProcedure
    .input(
      z.object({
        // Optional: pass explicit products to sync (used for testing/manual override).
        // If omitted, re-fetches live from the connected Shopify store.
        products: z.array(
          z.object({
            shopifyProductId: z.string(),
            title: z.string(),
            description: z.string().optional(),
            price: z.string().optional(),
            imageUrl: z.string().optional(),
            productUrl: z.string().optional(),
          })
        ).optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await requireFeature(ctx.user, "ecommerce");

      // If explicit products provided (e.g. test/manual), upsert them directly
      if (input.products && input.products.length > 0) {
        for (const product of input.products) {
          await upsertProduct({ ...product, userId: ctx.user.id, isActive: true });
        }
        return { success: true, count: input.products.length };
      }

      // Otherwise, re-fetch live from Shopify
      const conn = await getShopifyConnection(ctx.user.id);
      if (!conn || !conn.accessToken) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "No Shopify store connected. Connect your store first.",
        });
      }
      const { synced } = await syncShopifyCatalog(ctx.user.id, conn.shopDomain, conn.accessToken);
      return { success: true, count: synced };
    }),

  listProducts: protectedProcedure.query(async ({ ctx }) => {
    await requireFeature(ctx.user, "ecommerce");
    return getUserProducts(ctx.user.id);
  }),

  /**
   * Returns the server-level Shopify app configuration status plus a live
   * token health check for the current user's stored connection.
   * Visible only to super_admin so the owner can diagnose issues without
   * leaving the app.
   */
  getShopifyConfigStatus: protectedProcedure.query(async ({ ctx }) => {
    if (!isSuperAdmin(ctx.user)) {
      throw new TRPCError({ code: "FORBIDDEN", message: "Super admin only" });
    }
    const appConfigured = shopifyAppConfigured();
    const conn = await getShopifyConnection(ctx.user.id);
    let tokenValid: boolean | null = null;
    let shopName: string | undefined;
    if (conn?.accessToken) {
      const check = await verifyShopifyToken(conn.shopDomain, conn.accessToken);
      tokenValid = check.valid;
      shopName = check.shopName;
    }
    return {
      appConfigured,
      appUrl: ENV.shopifyAppUrl,
      redirectUri: shopifyRedirectUri(),
      clientIdHint: ENV.shopifyApiKey ? `${ENV.shopifyApiKey.slice(0, 6)}…${ENV.shopifyApiKey.slice(-4)}` : "",
      socialCallbacks: Object.keys(getSocialPlatformStatus())
        .filter((p) => !COMING_SOON_PLATFORMS.has(p))
        .map((p) => ({ platform: p, url: `${ENV.appBaseUrl}/api/social/callback/${p}` })),
      scopes: "read_products",
      connection: conn
        ? {
            shopDomain: conn.shopDomain,
            isActive: conn.isActive,
            lastSyncedAt: conn.lastSyncedAt,
            tokenValid,
            shopName,
          }
        : null,
    };
  }),

  getDraftTags: protectedProcedure
    .input(z.object({ draftId: z.number() }))
    .query(async ({ ctx, input }) => {
      await requireFeature(ctx.user, "ecommerce");
      return getDraftProductTags(input.draftId, ctx.user.id);
    }),

  tagProduct: protectedProcedure
    .input(
      z.object({
        draftId: z.number(),
        productId: z.number(),
        displayPosition: z.object({ x: z.number(), y: z.number(), timestamp: z.number() }).optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await requireFeature(ctx.user, "ecommerce");
      await addProductTag({
        draftId: input.draftId,
        productId: input.productId,
        userId: ctx.user.id,
        displayPosition: input.displayPosition,
      });
      return { success: true };
    }),

  untagProduct: protectedProcedure
    .input(z.object({ tagId: z.number() }))
    .mutation(async ({ ctx, input }) => {
      await requireFeature(ctx.user, "ecommerce");
      await removeProductTag(input.tagId, ctx.user.id);
      return { success: true };
    }),

  /**
   * Generate a viral caption block for a specific product using POST AI.
   * Returns hookHeadline, bodyText, callToAction, productLink, hashtags, and
   * a pre-assembled captionBlock ready for one-tap copy.
   */
  generateShoppableCaption: protectedProcedure
    .input(
      z.object({
        productTitle: z.string().max(512),
        productDescription: z.string().max(2000).optional(),
        productPrice: z.string().optional(),
        productUrl: z.string().optional(),
        niche: z.string().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await requireFeature(ctx.user, "ecommerce");

      // ── Dynamic Brand Profile injection ──────────────────────────────────
      const brandProfile = await getBrandProfile(ctx.user.id);
      const brandContext = brandProfile
        ? `\nBrand Profile:\n- Niche: ${brandProfile.niche ?? "General"}\n- Brand Voice: ${brandProfile.brandVoice ?? "Authentic"}\n- Target Audience: ${brandProfile.targetAudience ?? "General"}\n- Content Goals: ${brandProfile.contentGoals ?? "Drive engagement"}\n- Style: ${brandProfile.styleKeywords ?? ""}`
        : "";

      // ── Virality Core Matrix injection ────────────────────────────────────
      const matrixPrompt = buildMatrixOptimizedPrompt("tiktok", brandProfile?.niche ?? input.niche ?? "general");
      const selectedArchetype = selectOptimalHookArchetype("tiktok", brandProfile?.niche ?? input.niche ?? "general");

      const systemPrompt = `You are POST AI — the world's most advanced viral content engine and algorithmic posting strategist. Your sole objective is to generate maximum-conversion shoppable video captions and viral scripts. You ALWAYS write the actual hook text, actual caption, actual hashtags — never describe what you would write. Every output must be copy-paste ready.`;

      const userPrompt = `Generate a complete viral caption block for this Shopify product:

Product: "${input.productTitle}"
${input.productDescription ? `Description: ${input.productDescription}` : ""}
${input.productPrice ? `Price: $${input.productPrice}` : ""}
${input.niche ? `Niche: ${input.niche}` : ""}
${input.productUrl ? `Product Link: ${input.productUrl}` : ""}
${brandContext}

${matrixPrompt}

Apply your viral hook memory. Choose the most powerful hook archetype for this product (curiosity gap, visual contrast, bold statement, psychological pattern-interrupt, or FOMO/social proof). Generate a complete, copy-paste-ready caption block optimized for TikTok, Instagram Reels, and Facebook.`;

      const response = await invokeLLM({
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
        response_format: {
          type: "json_schema",
          json_schema: {
            name: "viral_caption_block",
            strict: true,
            schema: {
              type: "object",
              properties: {
                hookHeadline: { type: "string", description: "Viral hook headline — the first 3 seconds of the video (max 100 chars)" },
                bodyText: { type: "string", description: "Engaging body text (2-3 sentences, value delivery)" },
                callToAction: { type: "string", description: "Short direct CTA only. NEVER include a URL, link, domain, www, or http/https in callToAction." },
                hashtags: { type: "string", description: "8 hashtags: 3 broad + 3 niche + 2 trending, space-separated" },
                hookArchetype: { type: "string", description: "Which hook archetype was used and why" },
                viralityScore: { type: "number", description: "Self-rated virality score 1-10" },
              },
              required: ["hookHeadline", "bodyText", "callToAction", "hashtags", "hookArchetype", "viralityScore"],
              additionalProperties: false,
            },
          },
        },
        maxTokens: 800,
      });

      const content = response.choices[0]?.message?.content;
      if (!content) {
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "POST AI caption generation failed" });
      }

      const parsed = JSON.parse(content as string) as {
        hookHeadline: string;
        bodyText: string;
        callToAction: string;
        hashtags: string;
        hookArchetype: string;
        viralityScore: number;
      };

      const productLink = input.productUrl ?? "";
      const strippedCta = String(parsed.callToAction || "Shop now")
        .replace(/https?:\/\/\S+/gi, " ")
        .replace(/\bwww\.\S+/gi, " ")
        .replace(/\(?\s*link in bio\s*\)?/gi, " ")
        .replace(/\s+/g, " ")
        .replace(/\s+([,.!?])/g, "$1")
        .trim()
        .replace(/[-\u2013\u2014:;,]+$/, "")
        .trim();
      const shortCta = (strippedCta || "Shop now").slice(0, 120).trim();
      const ctaWithLink = shortCta + " (link in bio)";

      const captionBlock = `${parsed.hookHeadline}\n\n${parsed.bodyText}\n\n${ctaWithLink}\n\n${parsed.hashtags}`;

      // ── Self-evolution feedback ──────────────────────────────────────────
      recordGenerationResult(selectedArchetype.name, parsed.viralityScore, "tiktok");

      return {
        hookHeadline: parsed.hookHeadline,
        bodyText: parsed.bodyText,
        callToAction: ctaWithLink,
        hashtags: parsed.hashtags,
        hookArchetype: parsed.hookArchetype,
        viralityScore: parsed.viralityScore,
        captionBlock,
      };
    }),
});
