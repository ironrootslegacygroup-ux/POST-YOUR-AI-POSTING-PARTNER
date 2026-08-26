/**
 * Post — Backend Security Layer
 *
 * This module provides:
 *  1. isSuperAdmin()      — server-side whitelist check (never trusts client input)
 *  2. assertOwnership()   — RLS helper ensuring every DB query is scoped to the caller
 *  3. stripPrivilegedFields() — scrubs role/tier overrides from any user-supplied input
 *  4. ThreatDetector      — rate-limits generation endpoints and auto-blocks escalation attempts
 *  5. logSecurityEvent()  — writes every blocked/flagged event to security_audit_logs
 *  6. isBlocked()         — checks blocked_entities before processing any request
 *
 * IMPORTANT: All checks run exclusively on the server. No security decision is
 * delegated to the frontend or derived from user-supplied request body fields.
 */
import { TRPCError } from "@trpc/server";
import type { Request } from "express";
import { ENV } from "./env";
import { getDb } from "../db";
import {
  securityAuditLogs,
  blockedEntities,
  type InsertSecurityAuditLog,
} from "../../drizzle/schema";
import { and, eq, or, isNull, gt } from "drizzle-orm";
import type { User } from "../../drizzle/schema";

// ─── 1. Super Admin Whitelist ─────────────────────────────────────────────────

/**
 * Returns true ONLY if the authenticated user is on the server-side whitelist.
 * The whitelist is sourced from ENV (env vars), never from the request body or
 * any client-supplied value. This function is the single source of truth for
 * super_admin status — it does NOT trust the `role` field stored in the DB
 * alone; it cross-checks the openId and email against the hardcoded whitelist.
 */
export function isSuperAdmin(user: User): boolean {
  if (!user) return false;
  // Check by openId (primary identifier)
  if (user.openId && ENV.superAdminOpenIds.includes(user.openId)) return true;
  // Check by email (for accounts identified by email, e.g. wife's account)
  if (user.email && ENV.superAdminEmails.includes(user.email.toLowerCase())) return true;
  // NOTE: We do NOT fall back to DB role alone.
  // The DB role field can only be set to super_admin by the upsertUser whitelist
  // logic, but we enforce the whitelist here as the authoritative source of truth
  // to prevent any DB-level tampering from granting super_admin access.
  return false;
}

/**
 * Returns true if the user has elevated privileges (admin OR super_admin).
 * Use this for admin-panel access checks.
 */
export function isAdminOrSuperAdmin(user: User): boolean {
  return user.role === "admin" || user.role === "super_admin" || isSuperAdmin(user);
}

// ─── 2. Row Level Security (RLS) Helper ──────────────────────────────────────

/**
 * Asserts that a resource belongs to the requesting user.
 * Call this before returning or mutating any user-owned record.
 *
 * @param resourceOwnerId  The userId stored on the DB record
 * @param requestingUserId The ctx.user.id from the authenticated session
 * @param allowSuperAdmin  If true, super_admins bypass the ownership check
 */
export function assertOwnership(
  resourceOwnerId: number,
  requestingUserId: number,
  requestingUser: User,
  allowSuperAdmin = true
): void {
  if (allowSuperAdmin && isSuperAdmin(requestingUser)) return; // super_admin sees all
  if (resourceOwnerId !== requestingUserId) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Access denied: resource does not belong to your account (RLS-001)",
    });
  }
}

// ─── 3. Strip Privileged Fields from User Input ───────────────────────────────

/**
 * Removes any role, tier, or permission fields from a user-supplied object.
 * Call this at the top of any mutation that accepts user input to prevent
 * privilege escalation via crafted request bodies.
 */
export function stripPrivilegedFields<T extends Record<string, unknown>>(input: T): Omit<T, "role" | "tier" | "openId" | "id"> {
  const sanitized = { ...input };
  const forbidden = ["role", "tier", "openId", "id", "isCron", "taskUid", "isAdmin", "isSuperAdmin"] as const;
  for (const field of forbidden) {
    delete (sanitized as Record<string, unknown>)[field];
  }
  return sanitized as Omit<T, "role" | "tier" | "openId" | "id">;
}

// ─── 4. Threat Detector (in-memory rate limiter + escalation detector) ────────

interface RateBucket {
  count: number;
  windowStart: number;
  strikes: number; // escalation attempts
}

const RATE_WINDOWS: Record<string, RateBucket> = {};
/** Exported for test teardown only — do not use in application code */
export const _RATE_WINDOWS_FOR_TEST = RATE_WINDOWS;
const RATE_LIMIT_GENERATION = 20;   // max AI generation calls per window (non-super_admin)
const RATE_WINDOW_MS = 60_000;      // 1-minute window
const ESCALATION_STRIKE_LIMIT = 3;  // auto-block after 3 escalation attempts

function getClientKey(req: Request, userId?: number): string {
  const ip = (req.headers["x-forwarded-for"] as string)?.split(",")[0]?.trim()
    ?? req.socket?.remoteAddress
    ?? "unknown";
  return userId ? `uid:${userId}` : `ip:${ip}`;
}

export function getClientIp(req: Request): string {
  return (req.headers["x-forwarded-for"] as string)?.split(",")[0]?.trim()
    ?? req.socket?.remoteAddress
    ?? "unknown";
}

/**
 * Checks and increments the rate counter for AI generation endpoints.
 * Throws TOO_MANY_REQUESTS if the limit is exceeded.
 * Super admins are exempt from rate limiting.
 */
export function checkGenerationRateLimit(req: Request, user: User): void {
  if (isSuperAdmin(user)) return; // super_admin: unlimited, no rate limit

  const key = getClientKey(req, user.id);
  const now = Date.now();
  const bucket = RATE_WINDOWS[key];

  if (!bucket || now - bucket.windowStart > RATE_WINDOW_MS) {
    RATE_WINDOWS[key] = { count: 1, windowStart: now, strikes: bucket?.strikes ?? 0 };
    return;
  }

  bucket.count++;
  if (bucket.count > RATE_LIMIT_GENERATION) {
    throw new TRPCError({
      code: "TOO_MANY_REQUESTS",
      message: `Rate limit exceeded: max ${RATE_LIMIT_GENERATION} generation requests per minute. Upgrade to a higher tier for increased limits.`,
    });
  }
}

/**
 * Records an escalation strike for the given client.
 * After ESCALATION_STRIKE_LIMIT strikes, the account/IP is auto-blocked.
 * Returns true if the entity was auto-blocked.
 */
export async function recordEscalationStrike(
  req: Request,
  user: User | null,
  eventType: InsertSecurityAuditLog["eventType"],
  endpoint: string,
  payload?: Record<string, unknown>
): Promise<boolean> {
  const ip = getClientIp(req);
  const key = getClientKey(req, user?.id);

  // Log the event
  await logSecurityEvent({
    userId: user?.id ?? null,
    openId: user?.openId ?? null,
    ipAddress: ip,
    userAgent: req.headers["user-agent"] ?? null,
    eventType,
    endpoint,
    payload: payload ?? {},
    blocked: true,
  });

  // Increment strikes
  const now = Date.now();
  if (!RATE_WINDOWS[key]) {
    RATE_WINDOWS[key] = { count: 0, windowStart: now, strikes: 0 };
  }
  RATE_WINDOWS[key]!.strikes++;

  if (RATE_WINDOWS[key]!.strikes >= ESCALATION_STRIKE_LIMIT) {
    // Auto-block for 24 hours
    await autoBlock(ip, user?.id ?? null, user?.openId ?? null,
      `Auto-blocked after ${ESCALATION_STRIKE_LIMIT} privilege escalation attempts on ${endpoint}`);
    return true;
  }
  return false;
}

// ─── 5. Security Audit Logger ─────────────────────────────────────────────────

interface SecurityEventInput {
  userId?: number | null;
  openId?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  eventType: InsertSecurityAuditLog["eventType"];
  endpoint?: string | null;
  payload?: Record<string, unknown>;
  blocked?: boolean;
}

export async function logSecurityEvent(event: SecurityEventInput): Promise<void> {
  try {
    const db = await getDb();
    if (!db) return;
    await db.insert(securityAuditLogs).values({
      userId: event.userId ?? null,
      openId: event.openId ?? null,
      ipAddress: event.ipAddress ?? null,
      userAgent: event.userAgent ?? null,
      eventType: event.eventType,
      endpoint: event.endpoint ?? null,
      payload: event.payload ?? {},
      blocked: event.blocked ?? true,
    });
  } catch (err) {
    // Never let audit logging crash the request
    console.error("[Security] Failed to log security event:", err);
  }
}

// ─── 6. Auto-Block & Block Check ─────────────────────────────────────────────

async function autoBlock(
  ip: string,
  userId: number | null,
  openId: string | null,
  reason: string
): Promise<void> {
  try {
    const db = await getDb();
    if (!db) return;
    const blockedUntil = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24h
    await db.insert(blockedEntities).values({
      ipAddress: ip,
      userId: userId ?? undefined,
      openId: openId ?? undefined,
      reason,
      blockedUntil,
    });
    console.warn(`[Security] AUTO-BLOCKED: ip=${ip} userId=${userId} reason="${reason}"`);
  } catch (err) {
    console.error("[Security] Failed to auto-block entity:", err);
  }
}

/**
 * Returns true if the given IP or userId is currently blocked.
 * Call this at the start of sensitive endpoints.
 */
export async function isBlocked(req: Request, userId?: number): Promise<boolean> {
  try {
    const db = await getDb();
    if (!db) return false;
    const ip = getClientIp(req);
    const now = new Date();
    const conditions = [
      eq(blockedEntities.ipAddress, ip),
      ...(userId ? [eq(blockedEntities.userId, userId)] : []),
    ];
    const rows = await db
      .select({ id: blockedEntities.id, blockedUntil: blockedEntities.blockedUntil })
      .from(blockedEntities)
      .where(or(...conditions))
      .limit(1);
    if (rows.length === 0) return false;
    const row = rows[0]!;
    // Permanent block (null blockedUntil) or still within block window
    return row.blockedUntil === null || row.blockedUntil > now;
  } catch {
    return false; // fail open to avoid blocking legitimate users on DB errors
  }
}
