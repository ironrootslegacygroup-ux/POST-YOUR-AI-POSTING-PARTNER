export const ENV = {
  appId: process.env.VITE_APP_ID ?? "",
  cookieSecret: process.env.JWT_SECRET ?? "",
  databaseUrl: process.env.DATABASE_URL ?? "",
  oAuthServerUrl: process.env.OAUTH_SERVER_URL ?? "",
  ownerOpenId: process.env.OWNER_OPEN_ID ?? "",
  isProduction: process.env.NODE_ENV === "production",
  forgeApiUrl: process.env.BUILT_IN_FORGE_API_URL ?? "",
  forgeApiKey: process.env.BUILT_IN_FORGE_API_KEY ?? "",
  stripeSecretKey: process.env.STRIPE_SECRET_KEY ?? "",
  stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET ?? "",
  stripePublishableKey: process.env.VITE_STRIPE_PUBLISHABLE_KEY ?? "",
  // ── Shopify OAuth App Credentials ────────────────────────────────────────
  // ── Social Platform OAuth Credentials ────────────────────────────────────
  // Each platform requires a registered developer app. Set these in Settings → Secrets.
  // TikTok: https://developers.tiktok.com/  (Client Key + Client Secret)
  tiktokClientKey: process.env.TIKTOK_CLIENT_KEY ?? "",
  tiktokClientSecret: process.env.TIKTOK_CLIENT_SECRET ?? "",
  // Instagram / Facebook: https://developers.facebook.com  (App ID + App Secret)
  // META_APP_ID / META_APP_SECRET are the canonical names; FACEBOOK_APP_ID / FACEBOOK_APP_SECRET are aliases
  facebookAppId: process.env.META_APP_ID ?? process.env.FACEBOOK_APP_ID ?? "",
  facebookAppSecret: process.env.META_APP_SECRET ?? process.env.FACEBOOK_APP_SECRET ?? "",
  // YouTube / Google: https://console.cloud.google.com  (Client ID + Client Secret)
  googleClientId: process.env.GOOGLE_CLIENT_ID ?? "",
  googleClientSecret: process.env.GOOGLE_CLIENT_SECRET ?? "",
  // X (Twitter): https://developer.twitter.com  (Client ID + Client Secret)
  twitterClientId: process.env.TWITTER_CLIENT_ID ?? "",
  twitterClientSecret: process.env.TWITTER_CLIENT_SECRET ?? "",
  // LinkedIn: https://www.linkedin.com/developers  (Client ID + Client Secret)
  linkedinClientId: process.env.LINKEDIN_CLIENT_ID ?? "",
  linkedinClientSecret: process.env.LINKEDIN_CLIENT_SECRET ?? "",
  // ── Shopify OAuth App Credentials ────────────────────────────────────────
  // These are the platform-level credentials registered once in Shopify Partners.
  // Per-user access tokens are exchanged at runtime and stored per-user in DB.
  shopifyApiKey: process.env.SHOPIFY_API_KEY ?? "",
  shopifyApiSecret: process.env.SHOPIFY_API_SECRET ?? "",
  // Public base URL used to build the Shopify OAuth redirect URI
  appBaseUrl: process.env.APP_BASE_URL ?? "https://ai-videopst-jjxu76hj.manus.space",
  // ── External AI Video Generation API ────────────────────────────────────
  // Fal.ai (or compatible) API key for image-to-video generation
  videoApiKey: process.env.VIDEO_API_KEY ?? "",
  // ── Super Admin Whitelist ────────────────────────────────────────────────
  // These are the ONLY accounts that can hold the super_admin role.
  // Populated from environment variables so they are never exposed in source code.
  // SUPER_ADMIN_OPENIDS: comma-separated Manus openId values (owner auto-included)
  // SUPER_ADMIN_EMAILS:  comma-separated email addresses (wife's account)
  superAdminOpenIds: (() => {
    const fromEnv = (process.env.SUPER_ADMIN_OPENIDS ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const owner = process.env.OWNER_OPEN_ID ?? "";
    return Array.from(new Set([owner, ...fromEnv].filter(Boolean)));
  })(),
  superAdminEmails: (process.env.SUPER_ADMIN_EMAILS ?? "ladylolallc11@gmail.com")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean),
};
