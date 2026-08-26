import { COOKIE_NAME } from "@shared/const";
import { getSessionCookieOptions } from "./_core/cookies";
import { systemRouter } from "./_core/systemRouter";
import { publicProcedure, router } from "./_core/trpc";
import { onboardingRouter } from "./routers/onboarding";
import { subscriptionRouter } from "./routers/subscription";
import { videoRouter } from "./routers/video";
import { socialRouter } from "./routers/social";
import { schedulingRouter } from "./routers/scheduling";
import { analyticsRouter } from "./routers/analytics";
import { shoppableRouter } from "./routers/shoppable";
import { adminRouter } from "./routers/admin";
import { stripeRouter } from "./routers/stripe";
import { chatRouter } from "./routers/chat";
import { memoryRouter } from "./routers/memory";

export const appRouter = router({
  system: systemRouter,
  stripe: stripeRouter,
  chat: chatRouter,
  memory: memoryRouter,
  auth: router({
    me: publicProcedure.query((opts) => opts.ctx.user),
    logout: publicProcedure.mutation(({ ctx }) => {
      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
      return { success: true } as const;
    }),
  }),
  onboarding: onboardingRouter,
  subscription: subscriptionRouter,
  video: videoRouter,
  social: socialRouter,
  scheduling: schedulingRouter,
  analytics: analyticsRouter,
  shoppable: shoppableRouter,
  admin: adminRouter,
});

export type AppRouter = typeof appRouter;
