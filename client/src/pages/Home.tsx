import { startLogin } from "@/const";
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useLocation } from "wouter";
import {
  Video,
  Zap,
  Shield,
  TrendingUp,
  ShoppingBag,
  Clock,
  CheckCircle2,
  ArrowRight,
  Play,
  Sparkles,
  Globe,
  BarChart3,
} from "lucide-react";

const FEATURES = [
  {
    icon: Video,
    title: "Universal Video Ingestion",
    desc: "Upload raw footage from any device — GoPro, drone, smartphone, smart glasses, or studio hardware. Hardware-agnostic ingestion pipeline.",
  },
  {
    icon: Sparkles,
    title: "AI Script & Caption Engine",
    desc: "LLM-powered viral content generation. Analyzes your brand profile to produce hook lines, scripts, captions, and hashtags optimized for each platform.",
  },
  {
    icon: Shield,
    title: "Human-in-the-Loop Review",
    desc: "Every draft goes through your approval queue. Approve, edit, or reject with AI-powered regeneration. No video posts without your explicit sign-off.",
  },
  {
    icon: Globe,
    title: "Multi-Platform Publishing",
    desc: "One-click deployment to TikTok, Instagram, YouTube, Facebook, X, and LinkedIn. Zero-storage pipeline — assets are pushed directly, never stored long-term.",
  },
  {
    icon: Clock,
    title: "Smart Scheduling",
    desc: "Schedule approved videos for optimal posting times. Cron-powered queue fires platform API calls automatically at the exact scheduled moment.",
  },
  {
    icon: BarChart3,
    title: "Performance Analytics",
    desc: "Track views, engagement, clicks, and reach per post across all connected platforms. Pipeline status dashboard shows your content at every stage.",
  },
  {
    icon: ShoppingBag,
    title: "Shoppable Video Engine",
    desc: "Top Tier: sync your Shopify catalog, tag products in videos, and overlay live buy cards. Turn every video into a direct commerce touchpoint.",
  },
  {
    icon: TrendingUp,
    title: "AI Thumbnail Generation",
    desc: "Automatically generate custom, eye-catching thumbnails for every approved video using AI image generation based on your brand and video title.",
  },
];

const TIERS = [ { name: "Free", price: "$0", period: "/month", description: "Free tier activates 90 days after official launch (not testing).", features: ["5 edits/month"], locked: ["No auto-posting", "No scheduling", "No analytics", "No shoppable video"], cta: "Coming soon", highlight: false, disabled: true, },
  {
    name: "Creator",
    price: "$79",
    period: "/month",
    description: "For professional creators who need full automation and posting.",
    features: [
      "50 AI-generated drafts/month",
      "Video upload & ingestion", "AI script & caption generation",
      "Social platform connections (3)",
      "Automated multi-platform posting",
      "Video scheduling with cron",
      "Performance analytics",
    ],
    locked: ["Shoppable video", "Shopify sync", "Product tagging"],
    cta: "Start Creator Trial", disabled: false,
    highlight: true,
  },
  {
    name: "Business",
    price: "$179",
    period: "/month",
    description: "For brands and agencies running content-to-commerce pipelines.",
    features: [
      "Unlimited AI-generated drafts",
      "Everything in Creator",
      "All 6 social platforms",
      "Shoppable video engine",
      "Shopify catalog sync",
      "Product tagging & buy overlays",
    ],
    locked: [],
    cta: "Start Business Trial", disabled: false,
    highlight: false,
  },
];

const PLATFORMS = [
  { name: "TikTok", color: "oklch(0.60 0.22 290)" },
  { name: "Instagram", color: "oklch(0.60 0.20 340)" },
  { name: "YouTube", color: "oklch(0.55 0.22 25)" },
  { name: "Facebook", color: "oklch(0.55 0.18 250)" },
  { name: "X / Twitter", color: "oklch(0.70 0.005 270)" },
  { name: "LinkedIn", color: "oklch(0.55 0.18 250)" },
];

export default function Home() {
  const { isAuthenticated } = useAuth();
  const [, navigate] = useLocation();
  const { data: liveStats } = trpc.analytics.publicStats.useQuery();

  const handleGetStarted = () => {
    if (isAuthenticated) {
      navigate("/dashboard");
    } else {
      startLogin();
    }
  };

  return (
    <div className="min-h-screen bg-background text-foreground">
      {/* Nav */}
      <nav className="fixed top-0 left-0 right-0 z-50 border-b border-border/50 bg-background/80 backdrop-blur-xl">
        <div className="container flex items-center justify-between h-16">
          <div className="flex flex-col gap-0">
            <div className="flex items-center gap-2.5">
              <img src="/icons/post-192.png" alt="Post" className="w-8 h-8 object-contain" />
              <span className="font-heading font-bold text-xl text-foreground tracking-tight">POST</span>
            </div>
            <span className="text-[10px] text-muted-foreground/70 font-medium tracking-wide pl-0.5 leading-none">Your AI Posting Partner</span>
          </div>
          <div className="hidden md:flex items-center gap-8 text-sm text-muted-foreground">
            <a href="#features" className="hover:text-foreground transition-colors">Features</a>
            <a href="#pricing" className="hover:text-foreground transition-colors">Pricing</a>
            <a href="#platforms" className="hover:text-foreground transition-colors">Platforms</a>
          </div>
          <div className="flex items-center gap-3">
            {isAuthenticated ? (
              <Button onClick={() => navigate("/dashboard")} size="sm" className="glow-violet">
                Go to Dashboard <ArrowRight className="w-3.5 h-3.5 ml-1" />
              </Button>
            ) : (
              <>
                <Button variant="ghost" size="sm" onClick={() => startLogin()}>Sign In</Button>
                <Button size="sm" onClick={() => startLogin()} className="glow-violet">
                  Get Started
                </Button>
              </>
            )}
          </div>
        </div>
      </nav>

      {/* Hero */}
      <section className="relative pt-32 pb-24 mesh-bg overflow-hidden">
        <div className="absolute inset-0 pointer-events-none">
          <div className="absolute top-20 left-1/4 w-96 h-96 rounded-full bg-primary/5 blur-3xl" />
          <div className="absolute bottom-0 right-1/4 w-80 h-80 rounded-full bg-chart-2/5 blur-3xl" />
        </div>
        <div className="container relative">
          <div className="max-w-4xl mx-auto text-center">
            <Badge className="mb-6 bg-primary/10 text-primary border-primary/20 px-4 py-1.5">
              <Sparkles className="w-3.5 h-3.5 mr-1.5" />
              AI-Powered Content-to-Commerce Automation
            </Badge>
            <h1 className="font-heading text-5xl md:text-7xl font-bold leading-tight mb-6">
              From Raw Footage{" "}
              <span className="gradient-text">to Viral Post</span>
              {" "}in Minutes
            </h1>
            <p className="text-xl text-muted-foreground max-w-2xl mx-auto mb-10 leading-relaxed">
              Post is your AI Posting Partner. Upload raw footage, generate viral-optimized scripts
              and captions with AI, review drafts in your HITL queue, and auto-publish to every connected platform.
            </p>
            <div className="flex flex-col sm:flex-row gap-4 justify-center">
              <Button size="lg" onClick={handleGetStarted} className="glow-violet text-base px-8 h-12">
                <Play className="w-4 h-4 mr-2" />
                {isAuthenticated ? "Open Dashboard" : "Start Creating Free"}
              </Button>
              <Button size="lg" variant="outline" className="text-base px-8 h-12 border-border bg-card/50">
                Watch Demo
              </Button>
            </div>
            <div className="mt-12 flex flex-wrap items-center justify-center gap-6 text-sm text-muted-foreground">
              {["No credit card required", "5 free drafts/month", "Cancel anytime"].map((t) => (
                <span key={t} className="flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 text-chart-2" />{t}
                </span>
              ))}
            </div>
          </div>

          {/* Dashboard preview card */}
          <div className="mt-20 max-w-5xl mx-auto">
            <div className="card-glass rounded-2xl p-1 glow-violet">
              <div className="bg-card rounded-xl p-6 min-h-64 flex items-center justify-center">
                <div className="grid grid-cols-3 gap-4 w-full max-w-2xl">
                  {[
                    { label: "Drafts Generated", value: liveStats?.draftsGenerated?.toLocaleString() ?? "—", color: "text-primary" },
                    { label: "Posts Published", value: liveStats?.postsPublished?.toLocaleString() ?? "—", color: "text-chart-2" },
                    { label: "Avg. Engagement", value: liveStats?.avgEngagement ?? "—", color: "text-chart-3" },
                  ].map((stat) => (
                    <div key={stat.label} className="bg-muted/50 rounded-lg p-4 text-center">
                      <div className={`font-heading text-2xl font-bold ${stat.color}`}>{stat.value}</div>
                      <div className="text-xs text-muted-foreground mt-1">{stat.label}</div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Platforms */}
      <section id="platforms" className="py-16 border-y border-border/50 bg-card/20">
        <div className="container">
          <p className="text-center text-sm text-muted-foreground mb-8 uppercase tracking-widest">
            Publish directly to
          </p>
          <div className="flex flex-wrap items-center justify-center gap-6">
            {PLATFORMS.map((p) => (
              <div key={p.name} className="flex items-center gap-2 px-4 py-2 rounded-full bg-muted/50 border border-border text-sm font-medium text-foreground">
                <div className="w-2 h-2 rounded-full" style={{ background: p.color }} />
                {p.name}
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Features */}
      <section id="features" className="py-24">
        <div className="container">
          <div className="text-center mb-16">
            <h2 className="font-heading text-4xl font-bold mb-4">
              Everything You Need to{" "}
              <span className="gradient-text">Dominate Social</span>
            </h2>
            <p className="text-muted-foreground text-lg max-w-2xl mx-auto">
              A complete content automation pipeline from raw footage to published post — with human oversight at every step.
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
            {FEATURES.map((f) => (
              <div key={f.title} className="card-glass rounded-xl p-5 hover:border-primary/30 transition-colors group">
                <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center mb-4 group-hover:bg-primary/20 transition-colors">
                  <f.icon className="w-5 h-5 text-primary" />
                </div>
                <h3 className="font-heading font-semibold text-sm mb-2 text-foreground">{f.title}</h3>
                <p className="text-xs text-muted-foreground leading-relaxed">{f.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* How it works */}
      <section className="py-24 bg-card/20 border-y border-border/50">
        <div className="container">
          <div className="text-center mb-16">
            <h2 className="font-heading text-4xl font-bold mb-4">How It Works</h2>
            <p className="text-muted-foreground text-lg">Four steps from raw footage to published viral content</p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-6 max-w-4xl mx-auto">
            {[
              { step: "01", title: "Upload Footage", desc: "Drag and drop raw video from any device or hardware source" },
              { step: "02", title: "AI Generates Draft", desc: "LLM creates viral script, caption, hashtags, and AI thumbnail" },
              { step: "03", title: "You Review & Approve", desc: "Approve, edit, or reject with AI-powered regeneration" },
              { step: "04", title: "Auto-Publish", desc: "Post instantly or schedule across all connected platforms" },
            ].map((item, i) => (
              <div key={item.step} className="relative text-center">
                {i < 3 && (
                  <div className="hidden md:block absolute top-6 left-[60%] w-[80%] h-px bg-gradient-to-r from-primary/40 to-transparent" />
                )}
                <div className="w-12 h-12 rounded-full bg-primary/10 border border-primary/30 flex items-center justify-center mx-auto mb-4">
                  <span className="font-heading text-sm font-bold text-primary">{item.step}</span>
                </div>
                <h3 className="font-heading font-semibold mb-2">{item.title}</h3>
                <p className="text-sm text-muted-foreground">{item.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Pricing */}
      <section id="pricing" className="py-24">
        <div className="container">
          <div className="text-center mb-16">
            <h2 className="font-heading text-4xl font-bold mb-4">
              Simple, <span className="gradient-text">Transparent Pricing</span>
            </h2>
            <Badge className="mb-4 bg-primary/10 text-primary border-primary/20 px-4 py-1.5">First 20 sign-ups get 30 days free</Badge><p className="text-muted-foreground text-lg">Free $0 · Creator $79/mo · Business $179/mo. First 20 sign-ups get 30 days free. Free tier activates 90 days after official launch (not testing).</p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6 max-w-5xl mx-auto">
            {TIERS.map((tier) => (
              <div
                key={tier.name}
                className={`relative rounded-2xl p-6 border transition-all ${
                  tier.highlight
                    ? "border-primary bg-primary/5 glow-violet"
                    : "border-border bg-card"
                }`}
              >
                {tier.highlight && (
                  <div className="absolute -top-3 left-1/2 -translate-x-1/2">
                    <Badge className="bg-primary text-primary-foreground px-3">Most Popular</Badge>
                  </div>
                )}
                <div className="mb-6">
                  <h3 className="font-heading font-bold text-lg mb-1">{tier.name}</h3>
                  <div className="flex items-baseline gap-1 mb-2">
                    <span className="font-heading text-3xl font-bold">{tier.price}</span>
                    <span className="text-muted-foreground text-sm">{tier.period}</span>
                  </div>
                  <p className="text-sm text-muted-foreground">{tier.description}</p>
                </div>
                <Button
                  className={`w-full mb-6 ${tier.highlight ? "glow-violet" : ""}`}
                  variant={tier.highlight ? "default" : "outline"} disabled={tier.disabled}
                  onClick={handleGetStarted}
                >
                  {tier.cta}
                </Button>
                <div className="space-y-2.5">
                  {tier.features.map((f) => (
                    <div key={f} className="flex items-start gap-2 text-sm">
                      <CheckCircle2 className="w-4 h-4 text-chart-2 shrink-0 mt-0.5" />
                      <span>{f}</span>
                    </div>
                  ))}
                  {tier.locked.map((f) => (
                    <div key={f} className="flex items-start gap-2 text-sm text-muted-foreground/50">
                      <div className="w-4 h-4 rounded-full border border-border shrink-0 mt-0.5" />
                      <span>{f}</span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* CTA */}
      <section className="py-24 bg-card/20 border-t border-border/50">
        <div className="container text-center">
          <h2 className="font-heading text-4xl font-bold mb-4">
            Ready to Automate Your{" "}
            <span className="gradient-text">Content Pipeline?</span>
          </h2>
          <p className="text-muted-foreground text-lg mb-8 max-w-xl mx-auto">
            Join creators and brands using Post — your AI Posting Partner — to turn raw footage into viral content automatically.
          </p>
          <Button size="lg" onClick={handleGetStarted} className="glow-violet text-base px-10 h-12">
            <Zap className="w-4 h-4 mr-2" />
            Start for Free
          </Button>
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t border-border/50 py-8">
        <div className="container flex flex-col md:flex-row items-center justify-between gap-4">
          <div className="flex flex-col gap-0.5">
            <div className="flex items-center gap-2">
              <img src="/icons/post-192.png" alt="Post" className="w-6 h-6 object-contain" />
              <span className="font-heading font-bold text-sm tracking-tight">POST</span>
              <span className="text-muted-foreground text-xs ml-1">AI-Powered Content Platform</span>
            </div>
            <span className="text-[10px] text-muted-foreground/60 font-medium tracking-wide pl-0.5">Your AI Posting Partner</span>
          </div>
          <div className="flex items-center gap-4">
  <a href="/terms" className="text-xs text-muted-foreground hover:text-foreground transition-colors">Terms of Service</a>
  <a href="/privacy" className="text-xs text-muted-foreground hover:text-foreground transition-colors">Privacy Policy</a>
  <p className="text-xs text-muted-foreground">© {new Date().getFullYear()} Post. All rights reserved.</p>
</div>
        </div>
      </footer>
    </div>
  );
}
