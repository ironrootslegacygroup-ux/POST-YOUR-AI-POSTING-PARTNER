import { trpc } from "@/lib/trpc";
import { UNAUTHED_ERR_MSG } from '@shared/const';
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { httpBatchLink, TRPCClientError } from "@trpc/client";
import { createRoot } from "react-dom/client";
import superjson from "superjson";
import App from "./App";
import { startLogin } from "./const";
import "./index.css";
import { toast } from "sonner";

const queryClient = new QueryClient();

// Paywall: any server UPGRADE_REQUIRED error opens the one-tap upgrade screen (never a raw toast).
const UPGRADE = "UPGRADE_REQUIRED:";
const rawToastError = toast.error;
toast.error = ((msg: unknown, opts?: unknown) => {
  if (typeof msg === "string" && msg.includes(UPGRADE)) return "";
  return rawToastError(msg as string, opts as Parameters<typeof rawToastError>[1]);
}) as typeof toast.error;
const showUpgradeIfGated = (error: unknown) => {
  if (!(error instanceof TRPCClientError) || !error.message.startsWith(UPGRADE)) return;
  window.dispatchEvent(new CustomEvent("post:upgrade", { detail: error.message }));
};

const redirectToLoginIfUnauthorized = (error: unknown) => {
  if (!(error instanceof TRPCClientError)) return;
  if (typeof window === "undefined") return;
  if (error.message !== UNAUTHED_ERR_MSG) return;
  startLogin();
};

queryClient.getQueryCache().subscribe(event => {
  if (event.type === "updated" && event.action.type === "error") {
    redirectToLoginIfUnauthorized(event.query.state.error);
    showUpgradeIfGated(event.query.state.error);
    console.error("[API Query Error]", event.query.state.error);
  }
});

queryClient.getMutationCache().subscribe(event => {
  if (event.type === "updated" && event.action.type === "error") {
    redirectToLoginIfUnauthorized(event.mutation.state.error);
    showUpgradeIfGated(event.mutation.state.error);
    queryClient.invalidateQueries({ queryKey: [["subscription", "getMyTier"]] });
    console.error("[API Mutation Error]", event.mutation.state.error);
  }
});

const trpcClient = trpc.createClient({
  links: [
    httpBatchLink({
      url: `${import.meta.env.BASE_URL}api/trpc`,
      transformer: superjson,
      headers() {
        return {};
      },
      fetch(input, init) {
        return globalThis.fetch(input, { ...(init ?? {}), credentials: "include" });
      },
    }),
  ],
});

const root = createRoot(document.getElementById("root")!);

// ── Emergent Google Auth callback ───────────────────────────────────────────
// After Google login the user lands at <origin>/dashboard#session_id=...
// Exchange it for a session cookie, then continue into the app.
function handleAuthCallback(sessionId: string) {
  root.render(
    <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", background: "#0a0a0a", color: "#fff", fontFamily: "sans-serif" }}>
      <div style={{ textAlign: "center" }}>
        <div style={{ fontSize: 20, fontWeight: 600 }}>Signing you in…</div>
        <div style={{ marginTop: 8, opacity: 0.6 }}>Setting up your studio</div>
      </div>
    </div>
  );
  fetch(`${import.meta.env.BASE_URL}api/auth/session`, {
    method: "POST",
    headers: { "X-Session-ID": sessionId, "Content-Type": "application/json" },
    credentials: "include",
  })
    .then((r) => {
      if (!r.ok) throw new Error("session exchange failed");
      // Clear the hash and land on the dashboard.
      window.location.replace("/dashboard");
    })
    .catch(() => window.location.replace("/"));
}

const hash = window.location.hash || "";
if (hash.includes("session_id=")) {
  const sid = new URLSearchParams(hash.replace(/^#/, "")).get("session_id");
  if (sid) {
    handleAuthCallback(sid);
  } else {
    renderApp();
  }
} else {
  renderApp();
}

function renderApp() {
  root.render(
    <trpc.Provider client={trpcClient} queryClient={queryClient}>
      <QueryClientProvider client={queryClient}>
        <App />
      </QueryClientProvider>
    </trpc.Provider>
  );
}

// Register the push service worker (no-op if unsupported).
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
    // Finish any unfinished uploads whenever POST is opened or brought back.
    import("./lib/uploadManager").then(({ resumeUploads }) => {
      resumeUploads();
      document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") resumeUploads(); });
    });
  });
}
