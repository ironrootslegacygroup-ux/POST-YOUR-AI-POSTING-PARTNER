import { Bell, CheckCircle2, AlertTriangle } from "lucide-react";
import { useLocation } from "wouter";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { trpc } from "@/lib/trpc";

const FAIL = new Set(["processing_failed", "publish_failed", "upload_failed"]);

export function NotificationBell({ testId = "notification-bell" }: { testId?: string }) {
  const [, navigate] = useLocation();
  const utils = trpc.useUtils();
  const { data } = trpc.notifications.list.useQuery(undefined, { refetchInterval: 20_000 });
  const markAll = trpc.notifications.markAllRead.useMutation({ onSuccess: () => utils.notifications.list.invalidate() });
  const markOne = trpc.notifications.markRead.useMutation({ onSuccess: () => utils.notifications.list.invalidate() });
  const unread = data?.filter((n) => !n.read).length ?? 0;

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button className="relative rounded-lg p-1.5 hover:bg-muted transition-colors" aria-label="Notifications" data-testid={testId}>
          <Bell className="h-4 w-4" />
          {unread > 0 && <span className="absolute -right-0.5 -top-0.5 min-w-4 rounded-full bg-destructive px-1 text-[10px] font-bold leading-4 text-white" data-testid={`${testId}-count`}>{unread}</span>}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 p-0" data-testid={`${testId}-panel`}>
        <div className="flex items-center justify-between border-b border-border px-3 py-2">
          <p className="text-sm font-semibold">Notifications</p>
          {unread > 0 && <button className="text-xs text-primary hover:underline" onClick={() => markAll.mutate()} data-testid="notifications-mark-all">Mark all read</button>}
        </div>
        <div className="max-h-96 overflow-y-auto">
          {!data?.length && <p className="p-4 text-center text-xs text-muted-foreground" data-testid="notifications-empty">Nothing yet.</p>}
          {data?.map((n) => {
            const Icon = FAIL.has(n.kind) ? AlertTriangle : CheckCircle2;
            return (
              <button key={n.id} data-testid={`notification-${n.id}`}
                onClick={() => { if (!n.read) markOne.mutate({ id: n.id }); if (n.url) navigate(n.url); }}
                className={`flex w-full gap-2.5 border-b border-border/50 px-3 py-2.5 text-left transition-colors hover:bg-muted/50 ${n.read ? "opacity-60" : ""}`}>
                <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${FAIL.has(n.kind) ? "text-destructive" : "text-emerald-400"}`} />
                <div className="min-w-0">
                  <p className="text-xs font-semibold">{n.title}</p>
                  <p className="text-[11px] leading-snug text-muted-foreground">{n.body}</p>
                  <p className="mt-0.5 text-[10px] text-muted-foreground/70">{new Date(n.createdAt).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</p>
                </div>
              </button>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}
