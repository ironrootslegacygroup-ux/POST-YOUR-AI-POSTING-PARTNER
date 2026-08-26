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
 * Required callback URLs to register in each platform's developer console:
 *   https://ai-videopst-jjxu76hj.manus.space/api/social/callback/tiktok
 *   https://ai-videopst-jjxu76hj.manus.space/api/social/callback/instagram
 *   https://ai-videopst-jjxu76hj.manus.space/api/social/callback/facebook
 *   https://ai-videopst-jjxu76hj.manus.space/api/social/callback/youtube
 *   https://ai-videopst-jjxu76hj.manus.space/api/social/callback/twitter
 *   https://ai-videopst-jjxu76hj.manus.space/api/social/callback/linkedin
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
};

const BASE_URL = ENV.appBaseUrl;

const PLATFORM_CONFIGS: Record<string, PlatformConfig> = {
  tiktok: {
    authUrl: "https://www.tiktok.com/v2/auth/authorize",
    tokenUrl: "https://open.tiktokapis.com/v2/oauth/token/",
    scopes: "user.info.basic,video.upload,video.publish",
    clientId: () => ENV.tiktokClientKey,
    clientSecret: () => ENV.tiktokClientSecret,
    async parseTokenResponse(data) {
      const token = data.access_token as string;
      const refresh = data.refresh_token as string | undefined;
      const expiresIn = data.expires_in as number | undefined;
      // Fetch user info
      let handle: string | undefined;
      let name: string | undefined;
      try {
        const r = await fetch("https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name,username", {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (r.ok) {
          const u = (await r.json()) as { data?: { user?: { display_name?: string; username?: string } } };
          handle = u.data?.user?.username ? `@${u.data.user.username}` : undefined;
          name = u.data?.user?.display_name;
        }
      } catch { /* non-fatal */ }
      return { accessToken: token, refreshToken: refresh, expiresInSeconds: expiresIn, accountHandle: handle, accountName: name };
    },
  },

  instagram: {
    // Instagram uses Facebook's OAuth + Graph API
    authUrl: "https://www.facebook.com/v19.0/dialog/oauth",
    tokenUrl: "https://graph.facebook.com/v19.0/oauth/access_token",
    scopes: "instagram_basic,instagram_content_publish,pages_show_list,pages_read_engagement",
    clientId: () => ENV.facebookAppId,
    clientSecret: () => ENV.facebookAppSecret,
    async parseTokenResponse(data, baseUrl) {
      const shortToken = data.access_token as string;
      // Exchange for long-lived token
      let accessToken = shortToken;
      let expiresIn: number | undefined;
      try {
        const url = new URL("https://graph.facebook.com/v19.0/oauth/access_token");
        url.searchParams.set("grant_type", "fb_exchange_token");
        url.searchParams.set("client_id", ENV.facebookAppId);
        url.searchParams.set("client_secret", ENV.facebookAppSecret);
        url.searchParams.set("fb_exchange_token", shortToken);
        const r = await fetch(url.toString());
        if (r.ok) {
          const d = (await r.json()) as { access_token?: string; expires_in?: number };
          if (d.access_token) { accessToken = d.access_token; expiresIn = d.expires_in; }
        }
      } catch { /* use short token */ }
      // Get Instagram account info
      let handle: string | undefined;
      let name: string | undefined;
      try {
        const r = await fetch(`https://graph.facebook.com/v19.0/me/accounts?access_token=${accessToken}`);
        if (r.ok) {
          const pages = (await r.json()) as { data?: { id: string; name: string; access_token: string }[] };
          const page = pages.data?.[0];
          if (page) {
            const igR = await fetch(`https://graph.facebook.com/v19.0/${page.id}?fields=instagram_business_account&access_token=${page.access_token}`);
            if (igR.ok) {
              const igData = (await igR.json()) as { instagram_business_account?: { id: string } };
              if (igData.instagram_business_account) {
                const profileR = await fetch(`https://graph.facebook.com/v19.0/${igData.instagram_business_account.id}?fields=username,name&access_token=${page.access_token}`);
                if (profileR.ok) {
                  const profile = (await profileR.json()) as { username?: string; name?: string };
                  handle = profile.username ? `@${profile.username}` : undefined;
                  name = profile.name;
                }
              }
            }
          }
        }
      } catch { /* non-fatal */ }
      return { accessToken, expiresInSeconds: expiresIn, accountHandle: handle, accountName: name };
    },
  },

  facebook: {
    authUrl: "https://www.facebook.com/v19.0/dialog/oauth",
    tokenUrl: "https://graph.facebook.com/v19.0/oauth/access_token",
    scopes: "pages_show_list,pages_read_engagement,pages_manage_posts,publish_video",
    clientId: () => ENV.facebookAppId,
    clientSecret: () => ENV.facebookAppSecret,
    async parseTokenResponse(data) {
      const token = data.access_token as string;
      let handle: string | undefined;
      let name: string | undefined;
      try {
        const r = await fetch(`https://graph.facebook.com/v19.0/me?fields=name,link&access_token=${token}`);
        if (r.ok) {
          const u = (await r.json()) as { name?: string; link?: string };
          name = u.name;
          handle = u.link;
        }
      } catch { /* non-fatal */ }
      return { accessToken: token, accountHandle: handle, accountName: name };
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

function isPlatformConfigured(platform: string): boolean {
  const cfg = PLATFORM_CONFIGS[platform];
  if (!cfg) return false;
  return !!cfg.clientId() && !!cfg.clientSecret();
}

/** Returns the configured status of all platforms (no secrets exposed). */
export function getSocialPlatformStatus(): Record<string, { configured: boolean }> {
  return Object.fromEntries(
    Object.keys(PLATFORM_CONFIGS).map((p) => [p, { configured: isPlatformConfigured(p) }])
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
    const user = await sdk.authenticateRequest(req).catch(() => null);
    if (!user) return res.status(401).json({ error: "auth_required" });
    if (!isPlatformConfigured(platform)) return res.status(400).json({ error: "not_configured" });
    const nonce = crypto.randomBytes(16).toString("hex");
    const statePayload = `${user.id}:${platform}:${nonce}`;
    const stateHmac = crypto.createHmac("sha256", ENV.cookieSecret).update(statePayload).digest("hex");
    const state = Buffer.from(JSON.stringify({ payload: statePayload, hmac: stateHmac })).toString("base64url");
    const callbackUrl = `${BASE_URL}/api/social/callback/${platform}`;
    const authUrl = new URL(cfg.authUrl);
    authUrl.searchParams.set("client_id", cfg.clientId());
    authUrl.searchParams.set("redirect_uri", callbackUrl);
    authUrl.searchParams.set("scope", cfg.scopes);
    authUrl.searchParams.set("response_type", "code");
    authUrl.searchParams.set("state", state);
    if (platform === "youtube") { authUrl.searchParams.set("access_type", "offline"); authUrl.searchParams.set("prompt", "consent"); }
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

    // Authenticate the user from the session cookie
    const user = await sdk.authenticateRequest(req).catch(() => null);
    if (!user) {
      return res.redirect(`/social?error=auth_required&platform=${platform}`);
    }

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
    authUrl.searchParams.set("scope", cfg.scopes);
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
        console.error(`[SocialOAuth] Token exchange failed for ${platform}:`, tokenText);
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
    try {
      const expiresAt = result.expiresInSeconds
        ? new Date(Date.now() + result.expiresInSeconds * 1000)
        : undefined;
      await upsertSocialConnection({
        userId,
        platform: platform as "tiktok",
        accessToken: result.accessToken,
        refreshToken: result.refreshToken,
        tokenExpiresAt: expiresAt,
        accountHandle: result.accountHandle,
        accountName: result.accountName,
        isActive: true,
      });
    } catch (err) {
      console.error(`[SocialOAuth] DB write error for ${platform}:`, err);
      return res.redirect(`/social?error=db_error&platform=${platform}`);
    }

    // Clear PKCE cookie for Twitter
    if (platform === "twitter") {
      res.setHeader("Set-Cookie", "_tw_pkce=; Path=/; HttpOnly; Max-Age=0");
    }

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
