import { getAccess } from "./billing";
/**
 * Shopify OAuth — multi-tenant flow
 *
 * Architecture:
 *  1. GET /api/shopify/connect?shop=mystore.myshopify.com
 *     - Validates the shop domain
 *     - Generates a CSRF nonce, stores it in a short-lived signed cookie
 *     - Redirects the user to Shopify's /admin/oauth/authorize
 *
 *  2. GET /api/shopify/callback?code=...&shop=...&state=...&hmac=...
 *     - Verifies the HMAC signature from Shopify (prevents CSRF/forgery)
 *     - Validates the state nonce against the cookie
 *     - POSTs to Shopify to exchange the code for a permanent access token
 *     - Stores the access token in shopify_connections (scoped to ctx.user.id)
 *     - Immediately triggers a full product catalog sync
 *     - Redirects back to /shoppable with a success flag
 *
 * The app-level credentials (SHOPIFY_API_KEY + SHOPIFY_API_SECRET) are
 * registered once in Shopify Partners. Per-user access tokens are stored
 * per-row in shopify_connections.accessToken.
 */

import crypto from "crypto";
import type { Express, Request, Response } from "express";
import { parse as parseCookieHeader } from "cookie";
import { sdk } from "./_core/sdk";
import { ENV } from "./_core/env";
import {
  upsertShopifyConnection,
  updateShopifyLastSynced,
  deactivateStaleProducts,
  upsertProduct,
} from "./db";

// Single source of truth: must share its host with the App URL registered in Shopify.
export function shopifyRedirectUri(): string {
  if (!ENV.shopifyAppUrl) throw new Error("SHOPIFY_APP_URL is not set");
  return `${ENV.shopifyAppUrl}/api/shopify/callback`;
}

const SHOPIFY_NONCE_COOKIE = "shopify_oauth_nonce";
const SHOPIFY_SHOP_COOKIE = "shopify_oauth_shop";
const NONCE_TTL_MS = 10 * 60 * 1000; // 10 minutes

/** Validate that a shop domain looks like *.myshopify.com */
function isValidShopDomain(shop: string): boolean {
  return /^[a-zA-Z0-9][a-zA-Z0-9\-]*\.myshopify\.com$/.test(shop);
}

/** Verify Shopify's HMAC signature on the callback query string. */
function verifyShopifyHmac(query: Record<string, string>, secret: string): boolean {
  const { hmac, ...rest } = query;
  if (!hmac) return false;
  const message = Object.keys(rest)
    .sort()
    .map((k) => `${k}=${rest[k]}`)
    .join("&");
  const digest = crypto.createHmac("sha256", secret).update(message).digest("hex");
  try {
    return crypto.timingSafeEqual(Buffer.from(digest, "hex"), Buffer.from(hmac, "hex"));
  } catch {
    return false;
  }
}

interface ShopifyProduct {
  id: number;
  title: string;
  body_html?: string;
  image?: { src?: string };
  variants?: Array<{ price?: string }>;
}

/** Fetch all products from a Shopify store using the Admin REST API (paginated). */
async function fetchShopifyProducts(
  shop: string,
  accessToken: string,
): Promise<ShopifyProduct[]> {
  const all: ShopifyProduct[] = [];
  let url: string | null =
    `https://${shop}/admin/api/2024-01/products.json?limit=250&fields=id,title,body_html,variants,image`;

  while (url) {
    const resp = await fetch(url, {
      headers: {
        "X-Shopify-Access-Token": accessToken,
        "Content-Type": "application/json",
      },
    }) as globalThis.Response;
    if (!resp.ok) {
      const text = await resp.text().catch(() => String(resp.status));
      throw new Error(`Shopify API error (${resp.status}): ${text}`);
    }
    const data = (await resp.json() as unknown) as { products: ShopifyProduct[] };
    all.push(...(data.products ?? []));
    const linkHeader: string = (resp.headers as globalThis.Headers).get("link") ?? "";
    const nextMatch: RegExpMatchArray | null = linkHeader.match(/<([^>]+)>;\s*rel="next"/);
    url = nextMatch ? nextMatch[1] : null;
  }
  return all;
}

/** Sync a user's Shopify product catalog into our DB. */
export async function syncShopifyCatalog(
  userId: number,
  shop: string,
  accessToken: string,
): Promise<{ synced: number }> {
  const shopifyProducts = await fetchShopifyProducts(shop, accessToken);
  const activeIds: string[] = [];

  for (const p of shopifyProducts) {
    const shopifyProductId = String(p.id);
    const price = p.variants?.[0]?.price ?? undefined;
    activeIds.push(shopifyProductId);
    await upsertProduct({
      userId,
      shopifyProductId,
      title: p.title,
      description: p.body_html ?? undefined,
      price,
      imageUrl: p.image?.src ?? undefined,
      productUrl: `https://${shop}/products/${shopifyProductId}`,
      isActive: true,
    });
  }

  await deactivateStaleProducts(userId, activeIds);
  await updateShopifyLastSynced(userId);
  return { synced: shopifyProducts.length };
}

/**
 * Verify a stored access token is still valid by calling the Shopify shop endpoint.
 * Used by the admin config panel to show live token health.
 */
export async function verifyShopifyToken(
  shop: string,
  accessToken: string,
): Promise<{ valid: boolean; shopName?: string }> {
  try {
    const resp = await fetch(
      `https://${shop}/admin/api/2024-01/shop.json?fields=name`,
      { headers: { "X-Shopify-Access-Token": accessToken } },
    ) as globalThis.Response;
    if (!resp.ok) return { valid: false };
    const data = (await resp.json() as unknown) as { shop?: { name?: string } };
    return { valid: true, shopName: data.shop?.name };
  } catch {
    return { valid: false };
  }
}

/** Return whether the server has Shopify app credentials (API key + secret) configured. */
export function shopifyAppConfigured(): boolean {
  return Boolean(ENV.shopifyApiKey && ENV.shopifyApiSecret);
}

export function registerShopifyOAuthRoutes(app: Express) {
  /**
   * Step 1 — Initiate OAuth
   * GET /api/shopify/connect?shop=mystore.myshopify.com
   */
  app.get("/api/shopify/connect", async (req: Request, res: Response) => {
    let user: Awaited<ReturnType<typeof sdk.authenticateRequest>>;
    try {
      user = await sdk.authenticateRequest(req);
    } catch {
      return res.status(401).json({ error: "Authentication required" });
    }
    if (!(await getAccess(user)).features.ecommerce) return res.status(403).json({ error: "upgrade_required" });

    const shop = (req.query.shop as string ?? "").trim().toLowerCase();
    if (!shop || !isValidShopDomain(shop)) {
      return res.status(400).json({
        error: "Invalid shop domain. Use the format: yourstore.myshopify.com",
      });
    }

    if (!ENV.shopifyApiKey) {
      return res.status(503).json({
        error: "Shopify integration is not configured on this server. Add SHOPIFY_API_KEY and SHOPIFY_API_SECRET in Settings → Secrets.",
      });
    }

    const nonce = crypto.randomBytes(16).toString("hex");
    const redirectUri = shopifyRedirectUri();
    const scopes = "read_products";

    const authUrl =
      `https://${shop}/admin/oauth/authorize` +
      `?client_id=${ENV.shopifyApiKey}` +
      `&scope=${scopes}` +
      `&redirect_uri=${encodeURIComponent(redirectUri)}` +
      `&state=${nonce}`;

    const cookieOpts = {
      httpOnly: true,
      secure: ENV.isProduction,
      sameSite: "lax" as const,
      maxAge: NONCE_TTL_MS,
      path: "/",
    };
    res.cookie(SHOPIFY_NONCE_COOKIE, nonce, cookieOpts);
    res.cookie(SHOPIFY_SHOP_COOKIE, shop, cookieOpts);

    console.log(`[Shopify OAuth] Initiating for user ${user.id}, shop: ${shop}, redirect_uri: ${redirectUri}`);
    return res.redirect(authUrl);
  });

  /**
   * Step 2 — OAuth Callback
   * GET /api/shopify/callback?code=...&shop=...&state=...&hmac=...
   */
  app.get("/api/shopify/callback", async (req: Request, res: Response) => {
    let user: Awaited<ReturnType<typeof sdk.authenticateRequest>>;
    try {
      user = await sdk.authenticateRequest(req);
    } catch {
      return res.redirect("/shoppable?error=auth_required");
    }

    const { code, shop, state } = req.query as Record<string, string>;

    // 1. Validate HMAC — ensures the request genuinely came from Shopify
    if (!ENV.shopifyApiSecret || !verifyShopifyHmac(req.query as Record<string, string>, ENV.shopifyApiSecret)) {
      console.warn("[Shopify OAuth] HMAC verification failed");
      return res.redirect("/shoppable?error=invalid_signature");
    }

    // 2. Validate state nonce — prevents CSRF
    const cookies = parseCookieHeader(req.headers.cookie ?? "");
    const savedNonce = cookies[SHOPIFY_NONCE_COOKIE];
    const savedShop = cookies[SHOPIFY_SHOP_COOKIE];
    if (!savedNonce || savedNonce !== state) {
      console.warn("[Shopify OAuth] Nonce mismatch");
      return res.redirect("/shoppable?error=invalid_state");
    }
    // The store the user typed (e.g. its display name) can differ from the permanent *.myshopify.com
    // address Shopify returns. `shop` is covered by Shopify's HMAC (verified above), so use it.
    if (savedShop && savedShop !== shop) {
      console.log(`[Shopify OAuth] Store entered as ${savedShop}; Shopify returned its permanent address ${shop}, using that`);
    }

    res.clearCookie(SHOPIFY_NONCE_COOKIE, { path: "/" });
    res.clearCookie(SHOPIFY_SHOP_COOKIE, { path: "/" });

    if (!isValidShopDomain(shop)) {
      return res.redirect("/shoppable?error=invalid_shop");
    }

    // 3. Exchange the authorization code for a permanent access token
    let accessToken: string;
    try {
      const tokenResp = await fetch(`https://${shop}/admin/oauth/access_token`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_id: ENV.shopifyApiKey,
          client_secret: ENV.shopifyApiSecret,
          code,
        }),
      });
      if (!tokenResp.ok) {
        const text = await tokenResp.text().catch(() => tokenResp.statusText);
        throw new Error(`Token exchange failed (${tokenResp.status}): ${text}`);
      }
      const tokenData = (await tokenResp.json()) as { access_token?: string };
      if (!tokenData.access_token) throw new Error("No access_token in Shopify response");
      accessToken = tokenData.access_token;
    } catch (err) {
      console.error("[Shopify OAuth] Token exchange error:", err);
      return res.redirect("/shoppable?error=token_exchange_failed");
    }

    // 4. Persist the connection (scoped to this user only)
    try {
      await upsertShopifyConnection({
        userId: user.id,
        shopDomain: shop,
        accessToken,
        isActive: true,
      });
    } catch (err) {
      console.error("[Shopify OAuth] DB upsert error:", err);
      return res.redirect("/shoppable?error=db_error");
    }

    // 5. Immediately sync the live product catalog (non-fatal if it fails)
    try {
      const { synced } = await syncShopifyCatalog(user.id, shop, accessToken);
      console.log(`[Shopify OAuth] Synced ${synced} products for user ${user.id}`);
    } catch (err) {
      console.warn("[Shopify OAuth] Initial catalog sync failed (non-fatal):", err);
    }

    return res.redirect("/shoppable?connected=1");
  });

  /**
   * GET /api/shopify/status — returns server-level config status (no auth required for UI health check)
   */
  app.get("/api/shopify/status", (_req: Request, res: Response) => {
    res.json({
      configured: shopifyAppConfigured(),
      appUrl: ENV.shopifyAppUrl,
      redirectUri: shopifyRedirectUri(),
      scopes: "read_products",
    });
  });
}
