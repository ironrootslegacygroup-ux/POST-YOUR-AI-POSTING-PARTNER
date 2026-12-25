import { useAuth } from "@/_core/hooks/useAuth";
import { startLogin } from "@/const";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useLocation, Link } from "wouter";
import { trpc } from "@/lib/trpc";
import {
  LayoutDashboard,
  Upload,
  ClipboardList,
  Globe,
  Calendar,
  BarChart3,
  ShoppingBag,
  Settings,
  Zap,
  LogOut,
  ChevronRight,
  Shield,
  Menu,
  X,
  CreditCard,
  MessageSquare,
  Radio,
} from "lucide-react";
import { Images, HardDrive, Sparkles, Brain, Camera, Radar } from "lucide-react";
import WelcomeOnboarding from "./WelcomeOnboarding";
import { useEffect, useState } from "react";
import { UpgradePrompt, parseUpgradeError, type UpgradeInfo } from "./UpgradePrompt";
import { PostEmblem } from "@/components/PostLogo";
import { NotificationBell } from "./NotificationBell";
import { UploadAlerts } from "./UploadAlerts";

const NAV_ITEMS = [
  { path: "/dashboard", icon: LayoutDashboard, label: "Dashboard", tier: "free" },
  { path: "/create", icon: Sparkles, label: "Generate Viral Clip", tier: "free" },
  { path: "/coach", icon: Brain, label: "POST Coach", tier: "free" },
  { path: "/capture", icon: Camera, label: "Capture", tier: "free" },
  { path: "/review", icon: ClipboardList, label: "Review Queue", tier: "free" },
  { path: "/social", icon: Globe, label: "Social Connections", tier: "starter" },
  { path: "/scheduling", icon: Calendar, label: "Scheduling", tier: "starter" },
  { path: "/analytics", icon: BarChart3, label: "Analytics", tier: "starter" },
  { path: "/shoppable", icon: ShoppingBag, label: "Shoppable Video", tier: "pro" },
];

const TIER_ORDER = { free: 0, starter: 1, pro: 2 };

// Route → gated feature (mirrors server/billing.ts FEATURE_TIER).
const ROUTE_FEATURE: Record<string, string> = {
  "/create": "edit", "/upload": "edit", "/imagestitch": "edit", "/coach": "coach", "/capture": "capture",
  "/chat": "chat", "/social": "social", "/scheduling": "schedule", "/analytics": "analytics", "/shoppable": "ecommerce",
};
const FEATURE_PLAN: Record<string, string> = { social: "starter", schedule: "starter", analytics: "starter", ecommerce: "pro" };

function tierLabel(tier: string) {
  if (tier === "pro") return "Pro";
  if (tier === "starter") return "Starter";
  return null;
}

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const { user, isAuthenticated, loading, logout } = useAuth();
  const { data: engineAccess } = trpc.viralityEngine.access.useQuery(undefined, { enabled: isAuthenticated, staleTime: 5 * 60_000 });
  const [location] = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const { data: subData } = trpc.subscription.getMyTier.useQuery(undefined, { enabled: isAuthenticated });
  const { data: brandStatus } = trpc.brand.status.useQuery(undefined, { enabled: isAuthenticated });
  const [onboardDismissed, setOnboardDismissed] = useState(false);
  const showOnboarding = isAuthenticated && !!brandStatus && !brandStatus.hasBrand && !onboardDismissed;

  const userTier = subData?.tier ?? "free";
  const userTierOrder = TIER_ORDER[userTier] ?? 0;
  const [upgradeMsg, setUpgradeMsg] = useState<string | null>(null);
  useEffect(() => {
    const on = (e: Event) => setUpgradeMsg((e as CustomEvent<string>).detail);
    window.addEventListener("post:upgrade", on);
    return () => window.removeEventListener("post:upgrade", on);
  }, []);
  const routeFeature = ROUTE_FEATURE["/" + (location.split("/")[1] ?? "")];
  const routeLocked = !!subData && !!routeFeature && !subData.features[routeFeature as keyof typeof subData.features];
  const routeInfo: UpgradeInfo | null = routeLocked
    ? { feature: routeFeature, tier: FEATURE_PLAN[routeFeature] ?? "starter", reason: FEATURE_PLAN[routeFeature] ? "tier" : "limit" }
    : null;
  const overlayInfo = parseUpgradeError(upgradeMsg ?? undefined);

  if (loading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="w-8 h-8 border-2 border-primary border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="text-center">
          <div className="flex flex-col items-center gap-1 mb-6">
            <div className="flex items-center gap-3">
              <PostEmblem size={40} />
              <span className="font-heading font-bold text-2xl text-foreground tracking-tight">POST</span>
            </div>
            <span className="text-muted-foreground text-xs font-medium tracking-wide">Your AI Posting Partner</span>
          </div>
          <h2 className="font-heading text-xl font-bold mb-2">Sign in to continue</h2>
          <p className="text-muted-foreground text-sm mb-6">Access your Post dashboard</p>
          <Button onClick={() => startLogin()} className="glow-violet">Sign In</Button>
        </div>
      </div>
    );
  }

  const initials = user?.name?.split(" ").map((n) => n[0]).join("").slice(0, 2).toUpperCase() ?? "U";

  const Sidebar = () => (
    <aside className="flex flex-col h-full bg-sidebar border-r border-sidebar-border w-64">
      {/* Logo */}
      <div className="flex flex-col px-5 py-4 border-b border-sidebar-border gap-0.5">
        <div className="flex items-center gap-2.5">
          <PostEmblem size={32} />
          <span className="font-heading font-bold text-lg text-sidebar-foreground tracking-tight">POST</span>
          <div className="ml-auto"><NotificationBell testId="sidebar-notification-bell" /></div>
        </div>
        <span className="text-[10px] text-muted-foreground/70 font-medium tracking-wide pl-0.5">Your AI Posting Partner</span>
      </div>

      {/* Tier badge */}
      <div className="px-4 py-3 border-b border-sidebar-border">
        <div className="flex items-center justify-between">
          <span className="text-xs text-muted-foreground">Current Plan</span>
          <Badge
            className={`text-xs px-2 py-0.5 ${
              userTier === "pro"
                ? "bg-chart-3/20 text-chart-3 border-chart-3/30"
                : userTier === "starter"
                ? "bg-primary/20 text-primary border-primary/30"
                : "bg-muted text-muted-foreground border-border"
            }`}
            data-testid="plan-badge"
          >
            {subData?.isSuperAdmin ? "Owner" : userTier === "pro" ? "Pro" : userTier === "starter" ? "Starter" : "Free"}
          </Badge>
        </div>
        {subData?.editLimit != null && (
          <>
            <p data-testid="free-edits-counter" className="text-xs text-muted-foreground mt-1.5">
              {Math.min(subData.editsUsed, subData.editLimit)} of {subData.editLimit} edits used this month
            </p>
            {userTier !== "pro" && <Link href="/pricing" data-testid="sidebar-upgrade-link" className="text-xs text-primary hover:underline mt-1 block">
              Upgrade for more edits →
            </Link>}
          </>
        )}
      </div>

      {/* Nav */}
      <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
        {NAV_ITEMS.map((item) => {
          const itemTierOrder = TIER_ORDER[item.tier as keyof typeof TIER_ORDER] ?? 0;
          const comingSoon = (item as { comingSoon?: boolean }).comingSoon === true;
          const locked = itemTierOrder > userTierOrder || (!!subData?.limitReached && !!ROUTE_FEATURE[item.path]);
          const active = location === item.path || location.startsWith(item.path + "/");
          return (
            <Link key={item.path} href={comingSoon ? "#" : item.path} data-testid={`nav-${item.path.slice(1)}`}>
              <div
                onClick={(e) => { if (comingSoon) e.preventDefault(); }}
                className={`flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition-all cursor-pointer ${
                  comingSoon
                    ? "text-muted-foreground/50 cursor-not-allowed"
                    : active
                    ? "bg-primary/15 text-primary font-medium"
                    : locked
                    ? "text-muted-foreground/40 hover:text-muted-foreground/60"
                    : "text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
                }`}
              >
                <item.icon className="w-4 h-4 shrink-0" />
                <span className="flex-1">{item.label}</span>
                {comingSoon && (
                  <Badge className="text-[10px] px-1.5 py-0 bg-muted/50 text-muted-foreground border-border">Coming Soon</Badge>
                )}
                {!comingSoon && locked && (
                  <Badge className="text-[10px] px-1.5 py-0 bg-muted/50 text-muted-foreground border-border">
                    {tierLabel(item.tier) ?? "Upgrade"}
                  </Badge>
                )}
                {active && !locked && !comingSoon && <ChevronRight className="w-3.5 h-3.5 opacity-50" />}
              </div>
            </Link>
          );
        })}

        {user?.role === "admin" && (
          <Link href="/admin">
            <div className={`flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition-all cursor-pointer ${
              location === "/admin" ? "bg-primary/15 text-primary font-medium" : "text-muted-foreground hover:bg-sidebar-accent"
            }`}>
              <Shield className="w-4 h-4 shrink-0" />
              <span>Admin Panel</span>
            </div>
          </Link>
        )}
        {engineAccess?.allowed && (
          <Link href="/engine">
            <div className={`flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition-all cursor-pointer ${
              location === "/engine" ? "bg-primary/15 text-primary font-medium" : "text-muted-foreground hover:bg-sidebar-accent"
            }`} data-testid="nav-engine">
              <Radar className="w-4 h-4 shrink-0" />
              <span>Virality Engine</span>
            </div>
          </Link>
        )}
        {/* Billing shortcut — quick access to /settings#billing */}
        <Link href="/settings#billing">
          <div className={`flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition-all cursor-pointer ${
            location === "/settings" ? "bg-primary/15 text-primary font-medium" : "text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
          }`}>
            <CreditCard className="w-4 h-4 shrink-0" />
            <span>Manage Subscription</span>
          </div>
        </Link>
      </nav>

      {/* User */}
      <div className="px-3 py-4 border-t border-sidebar-border">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button className="flex items-center gap-3 w-full px-2 py-2 rounded-lg hover:bg-sidebar-accent transition-colors text-left">
              <Avatar className="w-8 h-8 shrink-0">
                <AvatarFallback className="bg-primary/20 text-primary text-xs font-bold">{initials}</AvatarFallback>
              </Avatar>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-sidebar-foreground truncate">{user?.name ?? "User"}</p>
                <p className="text-xs text-muted-foreground truncate">{user?.email ?? ""}</p>
              </div>
            </button>
          </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              <DropdownMenuItem asChild>
                <Link href="/pricing">Upgrade Plan</Link>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem asChild>
                <Link href="/settings">
                  <Settings className="w-4 h-4 mr-2" />
                  Account Settings
                </Link>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => logout()} className="text-destructive">
                <LogOut className="w-4 h-4 mr-2" />
                Sign Out
              </DropdownMenuItem>
            </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </aside>
  );

  return (
    <div className="flex h-screen bg-background overflow-hidden">
      <UploadAlerts />
      {showOnboarding && <WelcomeOnboarding onDone={() => setOnboardDismissed(true)} />}
      {overlayInfo && <UpgradePrompt info={overlayInfo} overlay onClose={() => setUpgradeMsg(null)} />}
      {/* Desktop sidebar */}
      <div className="hidden md:flex flex-col w-64 shrink-0">
        <Sidebar />
      </div>

      {/* Mobile sidebar overlay */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-50 md:hidden">
          <div className="absolute inset-0 bg-black/60" onClick={() => setSidebarOpen(false)} />
          <div className="absolute left-0 top-0 bottom-0 w-64 flex flex-col">
            <Sidebar />
          </div>
        </div>
      )}

      {/* Main content */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {/* Mobile header */}
        <div className="md:hidden flex items-center gap-3 px-4 py-3 border-b border-border bg-background">
          <button onClick={() => setSidebarOpen(true)} className="p-1.5 rounded-lg hover:bg-muted">
            <Menu className="w-5 h-5" />
          </button>
          <div className="flex items-center gap-2">
            <PostEmblem size={32} />
            <span className="font-heading font-bold text-sm tracking-tight">POST</span>
          </div>
          <div className="ml-auto"><NotificationBell testId="mobile-notification-bell" /></div>
        </div>
        <main className="flex-1 overflow-y-auto">
          {routeInfo ? <UpgradePrompt info={routeInfo} /> : children}
        </main>
      </div>
    </div>
  );
}
