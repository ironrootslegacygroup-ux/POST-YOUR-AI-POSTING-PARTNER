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
import { Images, HardDrive } from "lucide-react";
import { useState } from "react";
import { PostEmblem } from "@/components/PostLogo";

const NAV_ITEMS = [
  { path: "/dashboard", icon: LayoutDashboard, label: "Dashboard", tier: "starter" },
  { path: "/upload", icon: Upload, label: "Upload Video", tier: "starter" },
  { path: "/livestream", icon: Radio, label: "Live Stream", tier: "starter" },
  { path: "/imagestitch", icon: Images, label: "Image to Video", tier: "starter" },
  { path: "/review", icon: ClipboardList, label: "Review Queue", tier: "starter" },
  { path: "/chat", icon: MessageSquare, label: "AI Chat Companion", tier: "starter" },
  { path: "/devices", icon: HardDrive, label: "Connected Devices", tier: "starter" },
  { path: "/social", icon: Globe, label: "Social Connections", tier: "pro" },
  { path: "/scheduling", icon: Calendar, label: "Scheduling", tier: "pro" },
  { path: "/analytics", icon: BarChart3, label: "Analytics", tier: "pro" },
  { path: "/shoppable", icon: ShoppingBag, label: "Shoppable Video", tier: "top_tier" },
];

const TIER_ORDER = { starter: 0, pro: 1, top_tier: 2 };

function tierLabel(tier: string) {
  if (tier === "pro") return "Pro";
  if (tier === "top_tier") return "Top Tier";
  return null;
}

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const { user, isAuthenticated, loading, logout } = useAuth();
  const [location] = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const { data: subData } = trpc.subscription.getMyTier.useQuery(undefined, { enabled: isAuthenticated });

  const userTier = (subData?.tier ?? "starter") as "starter" | "pro" | "top_tier";
  const userTierOrder = TIER_ORDER[userTier] ?? 0;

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
        </div>
        <span className="text-[10px] text-muted-foreground/70 font-medium tracking-wide pl-0.5">Your AI Posting Partner</span>
      </div>

      {/* Tier badge */}
      <div className="px-4 py-3 border-b border-sidebar-border">
        <div className="flex items-center justify-between">
          <span className="text-xs text-muted-foreground">Current Plan</span>
          <Badge
            className={`text-xs px-2 py-0.5 ${
              userTier === "top_tier"
                ? "bg-chart-3/20 text-chart-3 border-chart-3/30"
                : userTier === "pro"
                ? "bg-primary/20 text-primary border-primary/30"
                : "bg-muted text-muted-foreground border-border"
            }`}
          >
            {userTier === "top_tier" ? "Top Tier" : userTier === "pro" ? "Pro" : "Starter"}
          </Badge>
        </div>
        {userTier === "starter" && (
          <Link href="/pricing" className="text-xs text-primary hover:underline mt-1 block">
            Upgrade for more features →
          </Link>
        )}
      </div>

      {/* Nav */}
      <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
        {NAV_ITEMS.map((item) => {
          const itemTierOrder = TIER_ORDER[item.tier as keyof typeof TIER_ORDER] ?? 0;
          const locked = itemTierOrder > userTierOrder;
          const active = location === item.path || location.startsWith(item.path + "/");
          return (
            <Link key={item.path} href={locked ? "/pricing" : item.path}>
              <div
                className={`flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition-all cursor-pointer ${
                  active
                    ? "bg-primary/15 text-primary font-medium"
                    : locked
                    ? "text-muted-foreground/40 hover:text-muted-foreground/60"
                    : "text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
                }`}
              >
                <item.icon className="w-4 h-4 shrink-0" />
                <span className="flex-1">{item.label}</span>
                {locked && (
                  <Badge className="text-[10px] px-1.5 py-0 bg-muted/50 text-muted-foreground border-border">
                    {tierLabel(item.tier)}
                  </Badge>
                )}
                {active && !locked && <ChevronRight className="w-3.5 h-3.5 opacity-50" />}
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
        </div>
        <main className="flex-1 overflow-y-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
