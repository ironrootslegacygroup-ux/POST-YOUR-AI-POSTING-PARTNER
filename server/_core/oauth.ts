import { COOKIE_NAME, ONE_YEAR_MS } from "@shared/const";
import type { Express, Request, Response } from "express";
import * as db from "../db";
import { ENV } from "./env";
import { sdk } from "./sdk";

// REMINDER: DO NOT HARDCODE THE URL, OR ADD ANY FALLBACKS OR REDIRECT URLS, THIS BREAKS THE AUTH
// Emergent-managed Google Auth. The frontend redirects to
// https://auth.emergentagent.com/?redirect=<origin>/dashboard and lands back
// with #session_id=... . The client posts that session_id here; we exchange it
// server-side for the user profile, create the user, and set our own JWT cookie.

const SESSION_DATA_PATH = "/auth/v1/env/oauth/session-data";

type EmergentSession = {
  id: string;
  email: string;
  name: string;
  picture?: string;
  session_token: string;
};

function sessionCookieOptions() {
  return {
    httpOnly: true,
    secure: true,
    sameSite: "none" as const,
    path: "/",
    maxAge: ONE_YEAR_MS,
  };
}

export function registerOAuthRoutes(app: Express) {
  // Exchange an Emergent session_id for user info + set our session cookie.
  app.post("/api/auth/session", async (req: Request, res: Response) => {
    const sessionId =
      (req.headers["x-session-id"] as string) ||
      (req.body && (req.body.session_id as string)) ||
      "";
    if (!sessionId) {
      return res.status(400).json({ error: "Missing session_id" });
    }

    let profile: EmergentSession;
    try {
      const resp = await fetch(`${ENV.emergentAuthUrl}${SESSION_DATA_PATH}`, {
        headers: { "X-Session-ID": sessionId },
      });
      if (!resp.ok) {
        const text = await resp.text().catch(() => resp.statusText);
        console.error("[Auth] session-data failed:", resp.status, text);
        return res.status(401).json({ error: "Invalid session" });
      }
      profile = (await resp.json()) as EmergentSession;
    } catch (err) {
      console.error("[Auth] session-data error:", err);
      return res.status(502).json({ error: "Auth backend unavailable" });
    }

    if (!profile.id) return res.status(400).json({ error: "Malformed profile" });

    try {
      await db.upsertUser({
        openId: profile.id,
        name: profile.name || null,
        email: profile.email ?? null,
        loginMethod: "google",
        lastSignedIn: new Date(),
      });
    } catch (err) {
      console.error("[Auth] upsertUser failed:", err);
      return res.status(500).json({ error: "Failed to persist user" });
    }

    const token = await sdk.createSessionToken(profile.id, { name: profile.name || "" });
    res.cookie(COOKIE_NAME, token, sessionCookieOptions());

    const user = await db.getUserByOpenId(profile.id);
    return res.json({ user });
  });

  // Return the currently authenticated user (or 401).
  app.get("/api/auth/me", async (req: Request, res: Response) => {
    try {
      const user = await sdk.authenticateRequest(req);
      return res.json({ user });
    } catch {
      return res.status(401).json({ error: "Not authenticated" });
    }
  });

  app.post("/api/auth/logout", (_req: Request, res: Response) => {
    res.clearCookie(COOKIE_NAME, { path: "/", secure: true, sameSite: "none" });
    return res.json({ success: true });
  });
}
