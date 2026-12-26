import { createTRPCReact } from "@trpc/react-query";
import { createTRPCClient, httpBatchLink } from "@trpc/client";
import superjson from "superjson";
import type { AppRouter } from "../../../server/routers";

export const trpc = createTRPCReact<AppRouter>();

/**
 * Vanilla tRPC client for use outside React components (e.g. upload helpers).
 * Uses the same /api/trpc endpoint and superjson transformer as the React hooks client.
 */
export const trpcClient = createTRPCClient<AppRouter>({
  links: [
    httpBatchLink({
      url: `${import.meta.env.BASE_URL}api/trpc`,
      transformer: superjson,
      fetch(url, options) {
        return fetch(url, { ...options, credentials: "include" });
      },
    }),
  ],
});

export type RouterOutputs = import("@trpc/server").inferRouterOutputs<AppRouter>;
