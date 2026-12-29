import "dotenv/config";
import express from "express";
import { createServer } from "http";
import net from "net";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { registerOAuthRoutes } from "./oauth";
import { registerStorageProxy } from "./storageProxy";
import { registerShopifyOAuthRoutes } from "../shopify";
import { registerSocialOAuthRoutes } from "../socialOAuth";
import { appRouter } from "../routers";
import { registerUploadProxy } from "../uploadProxy";
import { registerChunkUpload } from "../chunkUpload";
import { registerFrameRoutes } from "../frames";
import { registerLiveRoutes, resumeLiveOnBoot, setLiveCompiler } from "../live";
import { startLiveEdit } from "../routers/editor";
import { createContext } from "./context";
import { serveStatic, setupVite } from "./vite";
import { sdk } from "./sdk";
import { getScheduledPostByTaskUid, getVideoDraft, updateScheduledPost, updateVideoDraft } from "../db";
import { notifyOwner } from "./notification";
import { isBlocked, recordEscalationStrike, logSecurityEvent, getClientIp } from "./security";
import { ENV } from "./env";
import { getStripe } from "../stripe";
import { getDb } from "../db";
import { users } from "../../drizzle/schema";
import { eq } from "drizzle-orm";

function isPortAvailable(port: number): Promise<boolean> {
  return new Promise(resolve => {
    const server = net.createServer();
    server.listen(port, () => {
      server.close(() => resolve(true));
    });
    server.on("error", () => resolve(false));
  });
}

async function findAvailablePort(startPort: number = 3000): Promise<number> {
  for (let port = startPort; port < startPort + 20; port++) {
    if (await isPortAvailable(port)) {
      return port;
    }
  }
  throw new Error(`No available port found starting from ${startPort}`);
}

// Recursively collect all keys from a JSON object (up to 3 levels deep)
// Used for detecting privileged field injection in nested tRPC payloads
function collectKeys(obj: unknown, depth = 0): string[] {
  if (depth > 3 || !obj || typeof obj !== "object") return [];
  return [
    ...Object.keys(obj as Record<string, unknown>),
    ...Object.values(obj as Record<string, unknown>).flatMap((v) => collectKeys(v, depth + 1)),
  ];
}

async function startServer() {
  const app = express();
  const server = createServer(app);

  // ── Stripe Webhook (MUST be before express.json) ────────────────────────────
  // Stripe requires the raw body for signature verification.
  app.post("/api/stripe/webhook", express.raw({ type: "application/json" }), async (req, res) => {
    const sig = req.headers["stripe-signature"] as string;
    if (!sig) {
      return res.status(400).json({ error: "Missing stripe-signature header" });
    }
    let event: ReturnType<typeof import("stripe").default.prototype.webhooks.constructEvent>;
    try {
      const stripe = getStripe();
      event = stripe.webhooks.constructEvent(req.body, sig, ENV.stripeWebhookSecret);
    } catch (err) {
      console.error("[Stripe Webhook] Signature verification failed:", err);
      return res.status(400).json({ error: "Webhook signature verification failed" });
    }
    // Test event passthrough (required for Stripe webhook verification flow)
    if (event.id.startsWith("evt_test_")) {
      console.log("[Stripe Webhook] Test event detected, returning verification response");
      return res.json({ verified: true });
    }
    try {
      const { syncSubscription, creditPackFromSession } = await import("../billing");
      if (event.type === "checkout.session.completed") {
        const session = event.data.object as import("stripe").default.Checkout.Session;
        const userId = session.metadata?.user_id ? parseInt(session.metadata.user_id) : null;
        const subscriptionId = typeof session.subscription === "string" ? session.subscription : null;
        if (userId && subscriptionId) {
          await syncSubscription(userId, subscriptionId);
          console.log(`[Stripe Webhook] Synced subscription for user ${userId}`);
        }
        if (session.metadata?.pack_id) {
          const credited = await creditPackFromSession(session);
          console.log(`[Stripe Webhook] Pack ${session.metadata.pack_id} for user ${userId}: ${credited ? "credited" : "already credited/invalid"}`);
        }
      } else if (event.type.startsWith("customer.subscription.")) {
        // created / updated / deleted / paused / resumed — always re-read the truth from Stripe
        const sub = event.data.object as import("stripe").default.Subscription;
        const db = await getDb();
        if (db) {
          const rows = await db.select().from(users).where(eq(users.stripeSubscriptionId, sub.id)).limit(1);
          if (rows[0]) {
            await syncSubscription(rows[0].id, sub.id);
            console.log(`[Stripe Webhook] ${event.type} → re-synced user ${rows[0].id}`);
          }
        }
      }
    } catch (err) {
      console.error("[Stripe Webhook] Error processing event:", err);
      return res.status(500).json({ error: "Webhook processing failed" });
    }
    return res.json({ received: true });
  });

  app.use(express.json({ limit: "50mb" }));
  app.use(express.urlencoded({ limit: "50mb", extended: true }));

  // ── Global Security Middleware ──────────────────────────────────────────────
  // 1. Detect and block requests that try to inject privileged fields into JSON bodies
  //    Checks both top-level and nested tRPC input payloads (e.g. body.0.json.input)
  app.use("/api/trpc", async (req, res, next) => {
    const body = req.body;
    if (body && typeof body === "object") {
      const suspicious = ["role", "isSuperAdmin", "isAdmin", "tier", "isCron", "taskUid"];

      // Some endpoints legitimately accept a `tier` enum as input (e.g. Stripe
      // checkout). Exempt those specific procedures from the `tier` field check
      // while keeping privilege-escalation protection everywhere else.
      const TIER_INPUT_ALLOWED = ["stripe.createCheckoutSession"];
      const procedures = (req.path || "").replace(/^\//, "").split(",");
      const tierAllowed = procedures.some((p) => TIER_INPUT_ALLOWED.includes(p));
      const activeSuspicious = tierAllowed
        ? suspicious.filter((k) => k !== "tier")
        : suspicious;

      const allKeys = collectKeys(body);
      const found = activeSuspicious.filter((k) => allKeys.includes(k));
      if (found.length > 0) {
        const ip = getClientIp(req);
        // Attempt to get user from session for logging (best-effort)
        let userId: number | undefined;
        try {
          const u = await sdk.authenticateRequest(req);
          userId = u?.id;
        } catch {}
        await logSecurityEvent({
          userId,
          ipAddress: ip,
          userAgent: req.headers["user-agent"],
          eventType: "suspicious_payload",
          endpoint: req.url,
          payload: { found, body: JSON.stringify(body).slice(0, 500) },
          blocked: true,
        });
        return res.status(400).json({
          error: "Request contains disallowed fields",
          code: "SUSPICIOUS_PAYLOAD",
        });
      }
    }
    return next();
  });

  // 2. Detect repeated unauthenticated calls to protected patterns
  app.use("/api/trpc", async (req, res, next) => {
    const ip = getClientIp(req);
    const blocked = await isBlocked(req);
    if (blocked) {
      // Audit log every blocked request
      await logSecurityEvent({
        ipAddress: ip,
        userAgent: req.headers["user-agent"] as string | undefined,
        eventType: "blocked_request",
        endpoint: req.url,
        payload: {},
        blocked: true,
      });
      return res.status(403).json({
        error: "Your IP has been blocked due to suspicious activity. Contact support.",
        code: "IP_BLOCKED",
      });
    }
    return next();
  });

  registerStorageProxy(app);
  registerOAuthRoutes(app);
  registerShopifyOAuthRoutes(app);
  registerSocialOAuthRoutes(app);

  registerUploadProxy(app);
  registerChunkUpload(app);
  registerFrameRoutes(app);
  registerLiveRoutes(app);
  setLiveCompiler(startLiveEdit);
  setTimeout(() => { void resumeLiveOnBoot().catch((e) => console.error("[live] resume failed", e)); }, 5000);

  // Scheduled Post Handler — must be before tRPC middleware
  app.post("/api/scheduled/post-video", async (req, res) => {
    try {
      const user = await sdk.authenticateRequest(req);
      if (!user.isCron || !user.taskUid) {
        return res.status(403).json({ error: "cron-only endpoint" });
      }
      const scheduledPost = await getScheduledPostByTaskUid(user.taskUid);
      if (!scheduledPost) {
        return res.json({ ok: true, skipped: "orphan" });
      }
      if (scheduledPost.status !== "pending") {
        return res.json({ ok: true, skipped: "already-processed" });
      }
      await updateScheduledPost(scheduledPost.id, { status: "processing" });
      const draft = await getVideoDraft(scheduledPost.draftId, scheduledPost.userId);
      if (!draft) {
        await updateScheduledPost(scheduledPost.id, { status: "failed", errorMessage: "Draft not found" });
        return res.json({ ok: false, error: "Draft not found" });
      }
      // In production: call platform APIs here using stored OAuth tokens (zero-storage push)
      const platformPostId = `sim_${Date.now()}_${scheduledPost.platform}`;
      await updateScheduledPost(scheduledPost.id, {
        status: "posted",
        postedAt: new Date(),
        platformPostId,
      });
      await updateVideoDraft(scheduledPost.draftId, scheduledPost.userId, { status: "posted" });
      void notifyOwner({
        title: "Scheduled Post Published",
        content: `Draft "${draft.title}" was automatically posted to ${scheduledPost.platform}.`,
      });
      return res.json({ ok: true, platformPostId });
    } catch (error) {
      const err = error as Error;
      console.error("[Scheduled] post-video error:", err);
      return res.status(500).json({
        error: err.message,
        stack: err.stack,
        context: { url: req.url },
        timestamp: new Date().toISOString(),
      });
    }
  });

  // ── Platform cron endpoints (see /app/.emergent/crons.yml) ─────────────────────
  // Cron endpoints must ack 2xx immediately; enqueue/background the actual work.
  const cronAuthOk = (req: import("express").Request): boolean => {
    const secret = process.env.WEBHOOK_CRON_SECRET || "";
    const header = req.headers.authorization || "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : "";
    if (!secret || !token || token.length !== secret.length) return false;
    let diff = 0;
    for (let i = 0; i < secret.length; i++) diff |= secret.charCodeAt(i) ^ token.charCodeAt(i);
    return diff === 0;
  };

  // Daily: purge POST Coach conversation memory older than 24h.
  app.post("/api/cron/purge-conversations", async (req, res) => {
    // Cron endpoints must ack 2xx immediately; enqueue/background the actual work.
    if (!cronAuthOk(req)) return res.status(401).json({ error: "unauthorized" });
    res.json({ ok: true });
    import("../viralityScan").then((m) => m.purgeExpiredConversations()).catch((e) => console.warn("[Cron] purge failed:", e));
  });

  // Weekly: self-evolving virality scan -> new reviewable proposals.
  app.post("/api/cron/virality-scan", async (req, res) => {
    // Cron endpoints must ack 2xx immediately; enqueue/background the actual work.
    if (!cronAuthOk(req)) return res.status(401).json({ error: "unauthorized" });
    res.json({ ok: true });
    import("../viralityScan").then((m) => m.ensureViralityFresh("cron", true)).catch((e) => console.warn("[Cron] scan failed:", e));
  });

  // Daily: refresh the 24h viral-benchmark layer of brand memory for all users.
  app.post("/api/cron/refresh-benchmarks", async (req, res) => {
    // Cron endpoints must ack 2xx immediately; enqueue/background the actual work.
    if (!cronAuthOk(req)) return res.status(401).json({ error: "unauthorized" });
    res.json({ ok: true });
    import("../brandIntel").then((m) => m.refreshAllStaleBenchmarks()).catch((e) => console.warn("[Cron] benchmark refresh failed:", e));
  });


  // Daily: refresh Facebook/Instagram/TikTok performance metrics for all users.
  app.post("/api/cron/refresh-performance", async (req, res) => {
    if (!cronAuthOk(req)) return res.status(401).json({ error: "unauthorized" });
    res.json({ ok: true });
    import("../performance").then((m) => m.refreshPerformanceAllUsers()).then((r) => console.log("[Cron] refresh-performance", r.users, r.results)).catch((e) => console.warn("[Cron] refresh-performance failed:", e));
  });
  // Weekly: real metrics -> rule correlation -> Virality Core rewrite.
  app.post("/api/cron/metrics-weekly", async (req, res) => {
    // Cron endpoints must ack 2xx immediately; enqueue/background the actual work.
    if (!cronAuthOk(req)) return res.status(401).json({ error: "unauthorized" });
    res.json({ ok: true });
    import("../weeklyMetrics").then((m) => m.runWeeklyMetricsScan()).catch((e) => console.warn("[Cron] weekly metrics failed:", e));
  });

  // Every 10 min: publish scheduled posts that are due (2/day overflow queue).
  app.post("/api/cron/post-due", async (req, res) => {
    // Cron endpoints must ack 2xx immediately; enqueue/background the actual work.
    if (!cronAuthOk(req)) return res.status(401).json({ error: "unauthorized" });
    res.json({ ok: true });
    import("../autopublish").then((m) => m.publishDueScheduled()).catch((e) => console.warn("[Cron] post-due failed:", e));
    // Same tick keeps temporary media in check (self-throttled to hourly).
    import("../storageSweep").then((m) => m.sweepStorage()).catch((e) => console.warn("[Cron] storage sweep failed:", e));
  });

  // Restart edits that a server restart interrupted (they'd otherwise sit in "generating" forever).
  // Resume edits cut off by a restart; the database may still be starting, so keep trying for ~5 min.
  const resume = (left: number) => import("../routers/editor").then((m) => m.resumeInterruptedEdits())
    .then((n) => n && console.log(`[editor] resumed ${n} interrupted edit(s)`))
    .catch(() => { if (left > 0) setTimeout(() => resume(left - 1), 15_000); });
  setTimeout(() => resume(20), 8_000);

  // Clear temp media left from before a restart.
  setTimeout(() => { import("../storageSweep").then((m) => m.sweepStorage(true)).catch(() => {}); }, 60_000);

  // Seed the Virality Engine: first scan runs automatically once the server is up (no-op if fresh).
  setTimeout(() => { import("../viralityScan").then((m) => m.ensureViralityFresh("boot")).catch(() => {}); }, 30_000);

  // tRPC API
  app.use(
    "/api/trpc",
    createExpressMiddleware({
      router: appRouter,
      createContext,
    })
  );

  if (process.env.NODE_ENV === "development") {
    app.use("/api", (_req, res) => res.status(404).json({ error: "Not found" }));
  await setupVite(app, server);
  } else {
    serveStatic(app);
  }

  const preferredPort = parseInt(process.env.PORT || "3000");
  const port = await findAvailablePort(preferredPort);
  if (port !== preferredPort) {
    console.log(`Port ${preferredPort} is busy, using port ${port} instead`);
  }
  server.listen(port, () => {
    console.log(`Server running on http://localhost:${port}/`);
  });
}

startServer().catch(console.error);
