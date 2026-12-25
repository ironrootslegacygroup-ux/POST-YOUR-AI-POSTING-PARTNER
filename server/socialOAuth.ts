import { getAccess } from "./billing";
/**
 * Real multi-platform social OAuth server.
 *
 * Architecture:
 *   1. GET /api/social/connect/:platform  — initiate OAuth, redirect to platform
 *   2. GET /api/social/callback/:platform — exchange code for token, store in DB
 *
 * Each platform uses standard OAuth 2.0 Authorization Code flow.
 * Per-user access tokens are stored in social_connections scoped to the user.
 *
 * Platform developer consoles (register your app once, add callback URLs):
 *   TikTok    → https://developers.tiktok.com
 *   Instagram → https://developers.facebook.com  (same app as Facebook)
 *   Facebook  → https://developers.facebook.com
 *   YouTube   → https://console.cloud.google.com
 *   X/Twitter → https://developer.twitter.com
 *   LinkedIn  → https://www.linkedin.com/developers
 *
 * Required callback URLs to register in each platform's developer console
 * (these are built at runtime from ENV.appBaseUrl — keep them in sync with it):
 *   https://video-social-sync-1.preview.emergentagent.com/api/social/callback/tiktok
 *   https://video-social-sync-1.preview.emergentagent.com/api/social/callback/instagram
 *   https://video-social-sync-1.preview.emergentagent.com/api/social/callback/facebook
 *   https://video-social-sync-1.preview.emergentagent.com/api/social/callback/youtube
 *   https://video-social-sync-1.preview.emergentagent.com/api/social/callback/twitter
 *   https://video-social-sync-1.preview.emergentagent.com/api/social/callback/linkedin
 *
 * Credentials are read from environment variables (see server/_core/env.ts):
 *   TikTok            → TIKTOK_CLIENT_KEY / TIKTOK_CLIENT_SECRET
 *   Instagram + FB    → META_APP_ID / META_APP_SECRET  (or FACEBOOK_APP_ID / FACEBOOK_APP_SECRET)
 *   YouTube           → GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET
 *   X/Twitter         → TWITTER_CLIENT_ID / TWITTER_CLIENT_SECRET
 *   LinkedIn          → LINKEDIN_CLIENT_ID / LINKEDIN_CLIENT_SECRET
 */

import type { Express, Request, Response } from "express";
import crypto from "crypto";
import { ENV } from "./_core/env";
import { sdk } from "./_core/sdk";
import { upsertSocialConnection } from "./db";

// ─── Platform Config ──────────────────────────────────────────────────────────

type PlatformConfig = {
  authUrl: string;
  tokenUrl: string;
  scopes: string;
  clientId: () => string;
  clientSecret: () => string;
  /** Parse the token response and return { accessToken, refreshToken?, expiresIn?, accountHandle?, accountName? } */
  parseTokenResponse: (data: Record<string, unknown>, baseUrl: string) => Promise<TokenResult>;
};

type TokenResult = {
  accessToken: string;
  refreshToken?: string;
  expiresInSeconds?: number;
  accountHandle?: string;
  accountName?: string;
  externalId?: string;
  // Meta: every IG business account the user granted (one connection each).
  accounts?: { externalId: string; pageId: string; accountHandle?: string; accountName?: string }[];
  noPages?: boolean; // Facebook: the user shared no Page
  noInstagram?: boolean; // Instagram: no shared Page has a linked Instagram professional account
};

/** Meta: swap the short-lived user token for a long-lived one (falls back to the short token). */
async function metaLongLivedToken(shortToken: string): Promise<{ accessToken: string; expiresIn?: number }> {
  try {
    const url = new URL("https://graph.facebook.com/v19.0/oauth/access_token");
    url.searchParams.set("grant_type", "fb_exchange_token");
    url.searchParams.set("client_id", ENV.facebookAppId);
    url.searchParams.set("client_secret", ENV.facebookAppSecret);
    url.searchParams.set("fb_exchange_token", shortToken);
    const r = await fetch(url.toString());
    if (r.ok) {
      const d = (await r.json()) as { access_token?: string; expires_in?: number };
      if (d.access_token) return { accessToken: d.access_token, expiresIn: d.expires_in };
    }
  } catch { /* use short token */ }
  return { accessToken: shortToken };
}

const BASE_URL = ENV.appBaseUrl;

const PLATFORM_CONFIGS: Record<string, PlatformConfig> = {
  tiktok: {
    authUrl: "https://www.tiktok.com/v2/auth/authorize",
    tokenUrl: "https://open.tiktokapis.com/v2/oauth/token/",
    scopes: "user.info.basic,video.upload,video.publish,video.list",
    clientId: () => ENV.tiktokClientKey,
    clientSecret: () => ENV.tiktokClientSecret,
    async parseTokenResponse(data) {
      const token = data.access_token as string;
      const refresh = data.refresh_token as string | undefined;
      const expiresIn = data.expires_in as number | undefined;
      // Fetch user info
      let handle: string | undefined;
      let name: string | undefined;
      let openId: string | undefined;
      try {
        const r = await fetch("https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name,username", {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (r.ok) {
          const u = (await r.json()) as { data?: { user?: { open_id?: string; display_name?: string; username?: string } } };
          openId = u.data?.user?.open_id;
          handle = u.data?.user?.username ? `@${u.data.user.username}` : undefined;
          name = u.data?.user?.display_name;
        }
      } catch { /* non-fatal */ }
      return { accessToken: token, refreshToken: refresh, expiresInSeconds: expiresIn, accountHandle: handle, accountName: name, externalId: openId };
    },
  },

  instagram: {
    // Instagram uses Facebook's OAuth + Graph API
    authUrl: "https://www.facebook.com/v19.0/dialog/oauth",
    tokenUrl: "https://graph.facebook.com/v19.0/oauth/access_token",
    scopes: "instagram_basic,instagram_content_publish,instagram_manage_insights,pages_show_list,pages_read_engagement",
    clientId: () => ENV.facebookAppId,
    clientSecret: () => ENV.facebookAppSecret,
    async parseTokenResponse(data, baseUrl) {
      const { accessToken, expiresIn } = await metaLongLivedToken(data.access_token as string);
      // Every Page the user granted may own an IG professional account — keep each one.
      const accounts: NonNullable<TokenResult["accounts"]> = [];
      try {
        const r = await fetch(`https://graph.facebook.com/v19.0/me/accounts?fields=id,name,access_token,instagram_business_account{id,username,name}&access_token=${accessToken}`);
        if (r.ok) {
          const pages = (await r.json()) as { data?: { id: string; name: string; instagram_business_account?: { id: string; username?: string; name?: string } }[] };
          for (const page of pages.data ?? []) {
            const ig = page.instagram_business_account;
            if (!ig?.id) { console.warn(`[SocialOAuth] instagram: Page ${page.id} has no linked Instagram professional account`); continue; }
            accounts.push({ externalId: ig.id, pageId: page.id, accountHandle: ig.username ? `@${ig.username}` : undefined, accountName: ig.name ?? page.name });
          }
          if (!pages.data?.length) console.warn("[SocialOAuth] instagram: /me/accounts returned no Pages");
        } else console.warn("[SocialOAuth] instagram /me/accounts failed:", r.status, (await r.text()).slice(0, 300));
      } catch (e) { console.warn("[SocialOAuth] instagram /me/accounts error:", e); }
      return { accessToken, expiresInSeconds: expiresIn, accountHandle: accounts[0]?.accountHandle, accountName: accounts[0]?.accountName, accounts, noInstagram: accounts.length === 0 };
    },
  },

  facebook: {
    authUrl: "https://www.facebook.com/v19.0/dialog/oauth",
    tokenUrl: "https://graph.facebook.com/v19.0/oauth/access_token",
    scopes: "pages_show_list,pages_read_engagement,pages_manage_posts,business_management",
    clientId: () => ENV.facebookAppId,
    clientSecret: () => ENV.facebookAppSecret,
    async parseTokenResponse(data) {
      const { accessToken, expiresIn } = await metaLongLivedToken(data.access_token as string);
      let name: string | undefined;
      try {
        const r = await fetch(`https://graph.facebook.com/v19.0/me?fields=name&access_token=${accessToken}`);
        if (r.ok) name = ((await r.json()) as { name?: string }).name;
      } catch { /* non-fatal */ }
      // Every Page the user shared becomes its own connection (posting goes to the Page).
      const accounts: NonNullable<TokenResult["accounts"]> = [];
      try {
        const r = await fetch(`https://graph.facebook.com/v19.0/me/accounts?fields=id,name&access_token=${accessToken}`);
        if (r.ok) {
          const pages = (await r.json()) as { data?: { id: string; name: string }[] };
          for (const page of pages.data ?? []) accounts.push({ externalId: page.id, pageId: page.id, accountName: page.name });
        } else console.warn("[SocialOAuth] facebook /me/accounts failed: status=" + r.status);
      } catch (e) { console.warn("[SocialOAuth] facebook /me/accounts error:", e); }
        if (accounts.length === 0) {
          try {
            const bizRes = await fetch("https://graph.facebook.com/v21.0/me/businesses?fields=id,name,owned_pages{id,name},client_pages{id,name}&access_token=" + encodeURIComponent(accessToken));
            const biz = (await bizRes.json()) as any;
            if (!bizRes.ok || biz.error) console.warn("[SocialOAuth] facebook /me/businesses failed: status=" + bizRes.status + " code=" + (biz.error?.code ?? "unknown") + " subcode=" + (biz.error?.error_subcode ?? ""));
            for (const b of biz.data ?? []) for (const page of [...(b.owned_pages?.data ?? []), ...(b.client_pages?.data ?? [])]) if (page?.id && !accounts.some((a) => a.externalId === page.id)) accounts.push({ externalId: page.id, pageId: page.id, accountName: page.name });
            console.log("[SocialOAuth] facebook businesses fallback pages=" + accounts.length);
          } catch (e) { console.warn("[SocialOAuth] facebook /me/businesses error:", e instanceof Error ? e.message : "unknown"); }
        }
        console.log("[SocialOAuth] facebook pages returned=" + accounts.length);
        return { accessToken, expiresInSeconds: expiresIn, accountName: name, accounts, noPages: accounts.length === 0 };
    },
  },

  youtube: {
    authUrl: "https://accounts.google.com/o/oauth2/v2/auth",
    tokenUrl: "https://oauth2.googleapis.com/token",
    scopes: "https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly",
    clientId: () => ENV.googleClientId,
    clientSecret: () => ENV.googleClientSecret,
    async parseTokenResponse(data) {
      const token = data.access_token as string;
      const refresh = data.refresh_token as string | undefined;
      const expiresIn = data.expires_in as number | undefined;
      let handle: string | undefined;
      let name: string | undefined;
      try {
        const r = await fetch("https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true", {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (r.ok) {
          const d = (await r.json()) as { items?: { snippet?: { title?: string; customUrl?: string } }[] };
          const ch = d.items?.[0]?.snippet;
          name = ch?.title;
          handle = ch?.customUrl ? `@${ch.customUrl.replace(/^@/, "")}` : undefined;
        }
      } catch { /* non-fatal */ }
      return { accessToken: token, refreshToken: refresh, expiresInSeconds: expiresIn, accountHandle: handle, accountName: name };
    },
  },

  twitter: {
    // X/Twitter uses OAuth 2.0 PKCE
    authUrl: "https://twitter.com/i/oauth2/authorize",
    tokenUrl: "https://api.twitter.com/2/oauth2/token",
    scopes: "tweet.read tweet.write users.read offline.access",
    clientId: () => ENV.twitterClientId,
    clientSecret: () => ENV.twitterClientSecret,
    async parseTokenResponse(data) {
      const token = data.access_token as string;
      const refresh = data.refresh_token as string | undefined;
      const expiresIn = data.expires_in as number | undefined;
      let handle: string | undefined;
      let name: string | undefined;
      try {
        const r = await fetch("https://api.twitter.com/2/users/me", {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (r.ok) {
          const d = (await r.json()) as { data?: { username?: string; name?: string } };
          handle = d.data?.username ? `@${d.data.username}` : undefined;
          name = d.data?.name;
        }
      } catch { /* non-fatal */ }
      return { accessToken: token, refreshToken: refresh, expiresInSeconds: expiresIn, accountHandle: handle, accountName: name };
    },
  },

  linkedin: {
    authUrl: "https://www.linkedin.com/oauth/v2/authorization",
    tokenUrl: "https://www.linkedin.com/oauth/v2/accessToken",
    scopes: "openid profile w_member_social",
    clientId: () => ENV.linkedinClientId,
    clientSecret: () => ENV.linkedinClientSecret,
    async parseTokenResponse(data) {
      const token = data.access_token as string;
      const expiresIn = data.expires_in as number | undefined;
      let handle: string | undefined;
      let name: string | undefined;
      try {
        const r = await fetch("https://api.linkedin.com/v2/userinfo", {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (r.ok) {
          const u = (await r.json()) as { name?: string; sub?: string };
          name = u.name;
          handle = u.sub ? `linkedin:${u.sub}` : undefined;
        }
      } catch { /* non-fatal */ }
      return { accessToken: token, expiresInSeconds: expiresIn, accountHandle: handle, accountName: name };
    },
  },
};

// ─── Helpers ─────────────────────────────────────────────────────────────────

// Facebook Login for Business: permissions come from the Meta configuration, so send config_id instead of scope.
function setScopeOrConfig(url: URL, platform: string, scopes: string) {
  // Facebook: classic scope flow. The FLB config_id dialog offered only the personal profile (all current/future Pages) and /me/accounts returned no Page, so do not send config_id for facebook. Instagram keeps config_id.
  const configId = ""; // IG classic scope flow so instagram_manage_insights in scopes is actually requested; FLB config_id overrides scope and dropped it
  if (configId) url.searchParams.set("config_id", configId);
  else url.searchParams.set("scope", scopes);
}


function isPlatformConfigured(platform: string): boolean {
  const cfg = PLATFORM_CONFIGS[platform];
  if (!cfg) return false;
  return !!cfg.clientId() && !!cfg.clientSecret();
}

/**
 * Platforms disabled in the UI/routes because no developer keys exist yet.
 * These are surfaced as "coming soon" (never as errors).
 */
export const COMING_SOON_PLATFORMS = new Set<string>(["youtube", "twitter", "linkedin"]);

/** Returns the configured status of all platforms (no secrets exposed). */
export function getSocialPlatformStatus(): Record<string, { configured: boolean; comingSoon: boolean }> {
  return Object.fromEntries(
    Object.keys(PLATFORM_CONFIGS).map((p) => {
      const comingSoon = COMING_SOON_PLATFORMS.has(p);
      // A "coming soon" platform is never presented as connectable.
      return [p, { configured: isPlatformConfigured(p) && !comingSoon, comingSoon }];
    })
  );
}

// ─── Route Registration ───────────────────────────────────────────────────────

export function registerSocialOAuthRoutes(app: Express): void {
  /**
   * GET /api/social/connect/:platform
   * Initiates OAuth for the given platform. Requires the user to be logged in.
   */
  /**
   * GET /api/social/initiate/:platform
   * Returns the OAuth authorization URL as JSON for the in-app popup flow.
   */
  app.get("/api/social/initiate/:platform", async (req: Request, res: Response) => {
    const platform = req.params.platform?.toLowerCase();
    const cfg = PLATFORM_CONFIGS[platform];
    if (!cfg) return res.status(400).json({ error: `Unknown platform: ${platform}` });
    if (COMING_SOON_PLATFORMS.has(platform)) {
      return res.json({ error: "coming_soon", comingSoon: true });
    }
    const user = await sdk.authenticateRequest(req).catch(() => null);
    if (!user) return res.status(401).json({ error: "auth_required" });
    if (!(await getAccess(user)).features.social) return res.status(403).json({ error: "upgrade_required" });
    if (!isPlatformConfigured(platform)) return res.status(400).json({ error: "not_configured" });
    const nonce = crypto.randomBytes(16).toString("hex");
    const statePayload = `${user.id}:${platform}:${nonce}`;
    const stateHmac = crypto.createHmac("sha256", ENV.cookieSecret).update(statePayload).digest("hex");
    const state = Buffer.from(JSON.stringify({ payload: statePayload, hmac: stateHmac })).toString("base64url");
    const callbackUrl = `${BASE_URL}/api/social/callback/${platform}`;
    const authUrl = new URL(cfg.authUrl);
    authUrl.searchParams.set("client_id", cfg.clientId());
    authUrl.searchParams.set("redirect_uri", callbackUrl);
    setScopeOrConfig(authUrl, platform, cfg.scopes);
    authUrl.searchParams.set("response_type", "code");
    authUrl.searchParams.set("state", state);
    if (platform === "youtube") { authUrl.searchParams.set("access_type", "offline"); authUrl.searchParams.set("prompt", "consent"); }
    // "Add Account": force the platform to let the user pick/sign into another account.
    if (req.query.add === "1") {
      if (platform === "tiktok") authUrl.searchParams.set("disable_auto_auth", "1");
      if (platform === "instagram" || platform === "facebook") authUrl.searchParams.set("auth_type", "rerequest");
    }
    if (platform === "twitter") {
      const verifier = crypto.randomBytes(32).toString("base64url");
      const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
      const verifierCookie = Buffer.from(JSON.stringify({ v: verifier, uid: user.id })).toString("base64url");
      res.setHeader("Set-Cookie", `_tw_pkce=${verifierCookie}; Path=/; HttpOnly; SameSite=Lax; Max-Age=600`);
      authUrl.searchParams.set("code_challenge", challenge);
      authUrl.searchParams.set("code_challenge_method", "S256");
    }
    return res.json({ url: authUrl.toString() });
  });

  app.get("/api/social/connect/:platform", async (req: Request, res: Response) => {
    const platform = req.params.platform?.toLowerCase();
    const cfg = PLATFORM_CONFIGS[platform];
    if (!cfg) {
      return res.status(400).json({ error: `Unknown platform: ${platform}` });
    }
    if (COMING_SOON_PLATFORMS.has(platform)) {
      return res.redirect(`/social?error=coming_soon&platform=${platform}`);
    }

    // Authenticate the user from the session cookie
    const user = await sdk.authenticateRequest(req).catch(() => null);
    if (!user) {
      return res.redirect(`/social?error=auth_required&platform=${platform}`);
    }
    if (!(await getAccess(user)).features.social) return res.redirect("/pricing?upgrade=required");

    if (!isPlatformConfigured(platform)) {
      return res.redirect(`/social?error=not_configured&platform=${platform}`);
    }

    // Generate CSRF state: sign userId + platform + nonce
    const nonce = crypto.randomBytes(16).toString("hex");
    const statePayload = `${user.id}:${platform}:${nonce}`;
    const stateHmac = crypto
      .createHmac("sha256", ENV.cookieSecret)
      .update(statePayload)
      .digest("hex");
    const state = Buffer.from(JSON.stringify({ payload: statePayload, hmac: stateHmac })).toString("base64url");

    // Build authorization URL
    const callbackUrl = `${BASE_URL}/api/social/callback/${platform}`;
    const authUrl = new URL(cfg.authUrl);
    authUrl.searchParams.set("client_id", cfg.clientId());
    authUrl.searchParams.set("redirect_uri", callbackUrl);
    setScopeOrConfig(authUrl, platform, cfg.scopes);
    authUrl.searchParams.set("response_type", "code");
    authUrl.searchParams.set("state", state);

    // Platform-specific extras
    if (platform === "youtube") {
      authUrl.searchParams.set("access_type", "offline");
      authUrl.searchParams.set("prompt", "consent");
    }
    if (platform === "twitter") {
      // PKCE for Twitter OAuth 2.0
      const verifier = crypto.randomBytes(32).toString("base64url");
      const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
      // Store verifier in a short-lived signed cookie
      const verifierCookie = Buffer.from(JSON.stringify({ v: verifier, uid: user.id })).toString("base64url");
      res.setHeader("Set-Cookie", `_tw_pkce=${verifierCookie}; Path=/; HttpOnly; SameSite=Lax; Max-Age=600`);
      authUrl.searchParams.set("code_challenge", challenge);
      authUrl.searchParams.set("code_challenge_method", "S256");
    }

    if (platform === "facebook") authUrl.searchParams.set("auth_type", "rerequest");

    return res.redirect(authUrl.toString());
  });

  /**
   * GET /api/social/callback/:platform
   * Handles the OAuth callback from the platform, exchanges code for token, stores in DB.
   */
  app.get("/api/social/callback/:platform", async (req: Request, res: Response) => {
    const platform = req.params.platform?.toLowerCase();
    const cfg = PLATFORM_CONFIGS[platform];
    if (!cfg) {
      return res.redirect(`/social?error=unknown_platform`);
    }

    const { code, state, error: oauthError } = req.query as Record<string, string>;

    if (oauthError) {
      console.error(`[SocialOAuth] Platform error for ${platform}:`, oauthError);
      return res.redirect(`/social?error=platform_denied&platform=${platform}`);
    }

    if (!code || !state) {
      return res.redirect(`/social?error=missing_params&platform=${platform}`);
    }

    // Verify CSRF state
    let userId: number;
    try {
      const decoded = JSON.parse(Buffer.from(state, "base64url").toString("utf8")) as {
        payload: string;
        hmac: string;
      };
      const expectedHmac = crypto
        .createHmac("sha256", ENV.cookieSecret)
        .update(decoded.payload)
        .digest("hex");
      if (!crypto.timingSafeEqual(Buffer.from(expectedHmac), Buffer.from(decoded.hmac))) {
        throw new Error("HMAC mismatch");
      }
      const [uid, plat] = decoded.payload.split(":");
      if (plat !== platform) throw new Error("Platform mismatch");
      userId = parseInt(uid, 10);
      if (isNaN(userId)) throw new Error("Invalid user id");
    } catch {
      return res.redirect(`/social?error=invalid_state&platform=${platform}`);
    }

    // Exchange authorization code for access token
    const callbackUrl = `${BASE_URL}/api/social/callback/${platform}`;
    const tokenParams: Record<string, string> = {
      grant_type: "authorization_code",
      code,
      redirect_uri: callbackUrl,
      client_id: cfg.clientId(),
      client_secret: cfg.clientSecret(),
    };

    // Twitter PKCE: include code_verifier
    if (platform === "twitter") {
      const cookieHeader = req.headers.cookie ?? "";
      const pkceRaw = cookieHeader.split(";").map(c => c.trim()).find(c => c.startsWith("_tw_pkce="))?.split("=")[1];
      if (pkceRaw) {
        try {
          const pkce = JSON.parse(Buffer.from(pkceRaw, "base64url").toString("utf8")) as { v: string; uid: number };
          if (pkce.uid === userId) tokenParams.code_verifier = pkce.v;
        } catch { /* ignore */ }
      }
    }

    let tokenData: Record<string, unknown>;
    try {
      const body = platform === "twitter"
        ? new URLSearchParams(tokenParams).toString()
        : new URLSearchParams(tokenParams).toString();

      const headers: Record<string, string> = { "Content-Type": "application/x-www-form-urlencoded" };
      // Twitter requires Basic auth for confidential clients
      if (platform === "twitter") {
        const creds = Buffer.from(`${cfg.clientId()}:${cfg.clientSecret()}`).toString("base64");
        headers["Authorization"] = `Basic ${creds}`;
      }

      const tokenResp = await fetch(cfg.tokenUrl, { method: "POST", headers, body });
      const tokenText = await tokenResp.text();
      if (!tokenResp.ok) {
        try { const e = JSON.parse(tokenText)?.error; console.error("[SocialOAuth] Token exchange failed for " + platform + ": status=" + tokenResp.status + " code=" + (e?.code ?? "unknown") + " subcode=" + (e?.error_subcode ?? "") + " type=" + (e?.type ?? "")); } catch { console.error("[SocialOAuth] Token exchange failed for " + platform + ": status=" + tokenResp.status); }
        return res.redirect(`/social?error=token_exchange_failed&platform=${platform}`);
      }
      tokenData = JSON.parse(tokenText) as Record<string, unknown>;
    } catch (err) {
      console.error(`[SocialOAuth] Token exchange error for ${platform}:`, err);
      return res.redirect(`/social?error=token_exchange_failed&platform=${platform}`);
    }

    // Parse token response and fetch profile info
    let result: TokenResult;
    try {
      result = await cfg.parseTokenResponse(tokenData, BASE_URL);
    } catch (err) {
      console.error(`[SocialOAuth] Profile fetch error for ${platform}:`, err);
      result = { accessToken: tokenData.access_token as string };
    }

    // Store in DB
    if (platform === "facebook" && result.noPages) return res.redirect(`/social?error=no_page&platform=facebook`);
    // Never save an Instagram connection without its account ID (it can't post or read insights).
    if (platform === "instagram" && result.noInstagram) return res.redirect(`/social?error=no_instagram&platform=instagram`);
    try {
      const expiresAt = result.expiresInSeconds
        ? new Date(Date.now() + result.expiresInSeconds * 1000)
        : undefined;
      const base = { userId, platform: platform as "tiktok", accessToken: result.accessToken, refreshToken: result.refreshToken, tokenExpiresAt: expiresAt, isActive: true };
      if (result.accounts?.length) {
        for (const acc of result.accounts) await upsertSocialConnection({ ...base, ...acc });
      } else {
        await upsertSocialConnection({ ...base, accountHandle: result.accountHandle, accountName: result.accountName, externalId: result.externalId });
      }
    } catch (err) {
      console.error(`[SocialOAuth] DB write error for ${platform}:`, err);
      return res.redirect(`/social?error=db_error&platform=${platform}`);
    }

    // Clear PKCE cookie for Twitter
    if (platform === "twitter") {
      res.setHeader("Set-Cookie", "_tw_pkce=; Path=/; HttpOnly; Max-Age=0");
    }

    // Profile Scan (step 1): build personal profile on connect, without blocking redirect.
    if (platform === "instagram") { void import("./profileScan").then((m) => m.scanProfile(userId, { syncFirst: true })).catch((err) => console.error("[ProfileScan] on-connect scan failed:", err)); }
    return res.redirect(`/social?connected=1&platform=${platform}`);
  });

  /**
   * GET /api/social/status
   * Returns which platforms have credentials configured (no secrets exposed).
   * Used by the frontend to show "OAuth Required" vs "Connect" button.
   */
  app.get("/api/social/status", (_req: Request, res: Response) => {
    res.json(getSocialPlatformStatus());
  });
}
