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
import { updateUserTier } from "../db";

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
      if (event.type === "checkout.session.completed") {
        const session = event.data.object as import("stripe").default.Checkout.Session;
        const userId = session.metadata?.user_id ? parseInt(session.metadata.user_id) : null;
        const targetTier = session.metadata?.target_tier as "pro" | "top_tier" | undefined;
        const stripeCustomerId = typeof session.customer === "string" ? session.customer : null;
        const subscriptionId = typeof session.subscription === "string" ? session.subscription : null;
        if (userId && targetTier) {
          const db = await getDb();
          if (db) {
            await updateUserTier(userId, targetTier);
            if (stripeCustomerId || subscriptionId) {
              await db.update(users)
                .set({
                  ...(stripeCustomerId ? { stripeCustomerId } : {}),
                  ...(subscriptionId ? { stripeSubscriptionId: subscriptionId } : {}),
                })
                .where(eq(users.id, userId));
            }
          }
          console.log(`[Stripe Webhook] Upgraded user ${userId} to ${targetTier}`);
        }
      } else if (event.type === "customer.subscription.updated") {
        // Handle plan changes (upgrade/downgrade) and renewal status changes
        const sub = event.data.object as import("stripe").default.Subscription;
        const db = await getDb();
        if (db) {
          const rows = await db.select().from(users).where(eq(users.stripeSubscriptionId, sub.id)).limit(1);
          if (rows[0]) {
            const { tierFromPriceId } = await import("../products");
            const priceId = sub.items.data[0]?.price?.id ?? "";
            const newTier = tierFromPriceId(priceId);
            if (newTier && sub.status === "active") {
              await updateUserTier(rows[0].id, newTier);
              console.log(`[Stripe Webhook] Updated user ${rows[0].id} to tier ${newTier} via subscription.updated`);
            } else if (sub.status === "past_due" || sub.status === "unpaid") {
              console.warn(`[Stripe Webhook] Subscription ${sub.id} is ${sub.status} — keeping current tier`);
            }
          }
        }
      } else if (event.type === "customer.subscription.deleted") {
        const sub = event.data.object as import("stripe").default.Subscription;
        const db = await getDb();
        if (db) {
          const rows = await db.select().from(users).where(eq(users.stripeSubscriptionId, sub.id)).limit(1);
          if (rows[0]) {
            await updateUserTier(rows[0].id, "starter");
            await db.update(users).set({ stripeSubscriptionId: null }).where(eq(users.id, rows[0].id));
            console.log(`[Stripe Webhook] Downgraded user ${rows[0].id} to starter (subscription cancelled)`);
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

      const allKeys = collectKeys(body);
      const found = suspicious.filter((k) => allKeys.includes(k));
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
      await notifyOwner({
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

  // tRPC API
  app.use(
    "/api/trpc",
    createExpressMiddleware({
      router: appRouter,
      createContext,
    })
  );

  if (process.env.NODE_ENV === "development") {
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
