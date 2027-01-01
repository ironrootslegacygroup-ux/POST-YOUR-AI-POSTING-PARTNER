export const ENV = {
  appId: process.env.VITE_APP_ID ?? "project-post",
  cookieSecret: process.env.JWT_SECRET ?? "",
  databaseUrl: process.env.DATABASE_URL ?? "",
  oAuthServerUrl: process.env.OAUTH_SERVER_URL ?? "",
  ownerOpenId: process.env.OWNER_OPEN_ID ?? "",
  isProduction: process.env.NODE_ENV === "production",
  forgeApiUrl: process.env.BUILT_IN_FORGE_API_URL ?? "",
  forgeApiKey: process.env.BUILT_IN_FORGE_API_KEY ?? "",
  // ── Emergent-native replacements for Manus platform services ──────────────
  // Internal AI sidecar (Python FastAPI on :8001) that wraps the Emergent LLM
  // universal key and exposes an OpenAI-compatible /v1/chat/completions endpoint.
  aiSidecarUrl: process.env.AI_SIDECAR_URL ?? "http://127.0.0.1:8001",
  // Own AI provider keys. When set, POST calls the provider directly (no sidecar).
  anthropicApiKey: process.env.ANTHROPIC_API_KEY ?? "",
  // Deprecated model IDs (claude-3-5-haiku-20241022 404s in production logs)
// are remapped, never sent: a stale Render AI_MODEL can't break edits.
  aiModel: /claude-3|20241022/.test(process.env.AI_MODEL || "") ? "claude-haiku-4-5" : (process.env.AI_MODEL || "claude-sonnet-5-5"),
  openaiApiKey: process.env.OPENAI_API_KEY ?? "",
  // Emergent-managed Google Auth backend used to exchange a session_id for user info.
  emergentAuthUrl: process.env.EMERGENT_AUTH_URL ?? "https://demobackend.emergentagent.com",
  stripeSecretKey: process.env.STRIPE_SECRET_KEY ?? "",
  stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET ?? "",
  stripePublishableKey: process.env.VITE_STRIPE_PUBLISHABLE_KEY ?? "",
  // ── Social Platform OAuth Credentials ────────────────────────────────────
  tiktokClientKey: process.env.TIKTOK_CLIENT_KEY ?? "",
  tiktokClientSecret: process.env.TIKTOK_CLIENT_SECRET ?? "",
  facebookAppId: process.env.META_APP_ID ?? process.env.FACEBOOK_APP_ID ?? "",
  facebookAppSecret: process.env.META_APP_SECRET ?? process.env.FACEBOOK_APP_SECRET ?? "",
  facebookConfigId: process.env.FACEBOOK_CONFIG_ID ?? "",
  instagramConfigId: process.env.INSTAGRAM_CONFIG_ID || process.env.FACEBOOK_CONFIG_ID || "",
  googleClientId: process.env.GOOGLE_CLIENT_ID ?? "",
  googleClientSecret: process.env.GOOGLE_CLIENT_SECRET ?? "",
  twitterClientId: process.env.TWITTER_CLIENT_ID ?? "",
  twitterClientSecret: process.env.TWITTER_CLIENT_SECRET ?? "",
  linkedinClientId: process.env.LINKEDIN_CLIENT_ID ?? "",
  linkedinClientSecret: process.env.LINKEDIN_CLIENT_SECRET ?? "",
  // ── Shopify OAuth App Credentials ────────────────────────────────────────
  shopifyApiKey: process.env.SHOPIFY_API_KEY ?? "",
  shopifyApiSecret: process.env.SHOPIFY_API_SECRET ?? "",
  // Public base URL used to build OAuth redirect URIs and public file URLs.
  appBaseUrl: process.env.APP_BASE_URL ?? "http://localhost:8080",
  // Durable media (Supabase Storage). Service role key is pasted by Joseph in
  // Render only; without it media is local-only and lost on restart.
  supabaseUrl: process.env.SUPABASE_URL ?? "https://gkyomnkgzokkeqkwykel.supabase.co",
  supabaseServiceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SECRET_KEY ?? "",
  supabaseMediaBucket: process.env.SUPABASE_MEDIA_BUCKET ?? "post-media",
  shopifyAppUrl: (process.env.SHOPIFY_APP_URL ?? "").trim().replace(/\/+$/, ""),
  // ── External AI Video Generation API (Fal.ai) ───────────────────────────
  videoApiKey: process.env.VIDEO_API_KEY ?? "",
  // ── Super Admin Whitelist ────────────────────────────────────────────────
  superAdminOpenIds: (() => {
    const fromEnv = (process.env.SUPER_ADMIN_OPENIDS ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const owner = process.env.OWNER_OPEN_ID ?? "";
    return Array.from(new Set([owner, ...fromEnv].filter(Boolean)));
  })(),
  superAdminEmails: (process.env.SUPER_ADMIN_EMAILS ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean),
};
