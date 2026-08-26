import { NOT_ADMIN_ERR_MSG, UNAUTHED_ERR_MSG } from '@shared/const';
import { initTRPC, TRPCError } from "@trpc/server";
import superjson from "superjson";
import type { TrpcContext } from "./context";
import { isSuperAdmin, isAdminOrSuperAdmin, isBlocked, recordEscalationStrike, getClientIp } from "./security";

const t = initTRPC.context<TrpcContext>().create({
  transformer: superjson,
});
export const router = t.router;
export const publicProcedure = t.procedure;

const requireUser = t.middleware(async opts => {
  const { ctx, next } = opts;
  if (!ctx.user) {
    throw new TRPCError({ code: "UNAUTHORIZED", message: UNAUTHED_ERR_MSG });
  }
  // Block check: reject requests from blocked IPs/accounts
  const blocked = await isBlocked(ctx.req, ctx.user.id);
  if (blocked) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Your account or IP has been blocked due to suspicious activity. Contact support.",
    });
  }
  return next({
    ctx: {
      ...ctx,
      user: ctx.user,
    },
  });
});

export const protectedProcedure = t.procedure.use(requireUser);

/**
 * superAdminProcedure — only accounts on the server-side whitelist may call these.
 * The whitelist is checked via isSuperAdmin() which cross-references ENV vars,
 * never the request body or any client-supplied value.
 */
export const superAdminProcedure = t.procedure.use(
  t.middleware(async opts => {
    const { ctx, next } = opts;
    if (!ctx.user) {
      throw new TRPCError({ code: "UNAUTHORIZED", message: UNAUTHED_ERR_MSG });
    }
    if (!isSuperAdmin(ctx.user)) {
      // Log the escalation attempt
      await recordEscalationStrike(
        ctx.req,
        ctx.user,
        "unauthorized_admin_call",
        "superAdminProcedure",
        { userId: ctx.user.id, role: ctx.user.role }
      );
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "Super admin access required (SA-001). This attempt has been logged.",
      });
    }
    return next({ ctx: { ...ctx, user: ctx.user } });
  })
);

/**
 * adminProcedure — accepts both admin and super_admin roles.
 * Any non-admin attempt is logged as a privilege escalation.
 */
export const adminProcedure = t.procedure.use(
  t.middleware(async opts => {
    const { ctx, next } = opts;
    if (!ctx.user) {
      throw new TRPCError({ code: "UNAUTHORIZED", message: UNAUTHED_ERR_MSG });
    }
    if (!isAdminOrSuperAdmin(ctx.user)) {
      // Log the privilege escalation attempt
      await recordEscalationStrike(
        ctx.req,
        ctx.user,
        "privilege_escalation_attempt",
        "adminProcedure",
        { userId: ctx.user.id, role: ctx.user.role }
      );
      throw new TRPCError({ code: "FORBIDDEN", message: NOT_ADMIN_ERR_MSG + " (PA-001). This attempt has been logged." });
    }
    return next({
      ctx: {
        ...ctx,
        user: ctx.user,
      },
    });
  }),
);
