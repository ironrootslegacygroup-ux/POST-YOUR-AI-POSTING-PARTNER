import { useState } from "react";
import { trpc } from "@/lib/trpc";
import { useAuth } from "@/_core/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { useLocation } from "wouter";
import { toast } from "sonner";
import { Zap, ArrowRight, ArrowLeft, CheckCircle2, Sparkles } from "lucide-react";
import { startLogin } from "@/const";

const PLATFORMS = ["TikTok", "Instagram", "YouTube", "Facebook", "X / Twitter", "LinkedIn"];
const NICHES = ["Fashion & Beauty", "Fitness & Health", "Food & Cooking", "Travel", "Tech & Gaming", "Business & Finance", "Education", "Entertainment", "Lifestyle", "E-commerce", "Other"];
const VOICES = ["Energetic & Hype", "Professional & Authoritative", "Casual & Friendly", "Educational & Informative", "Funny & Entertaining", "Inspirational & Motivational"];

const STEPS = [
  { id: 1, title: "Your Niche", subtitle: "What type of content do you create?" },
  { id: 2, title: "Brand Voice", subtitle: "How do you want to sound?" },
  { id: 3, title: "Your Audience", subtitle: "Who are you creating for?" },
  { id: 4, title: "Content Goals", subtitle: "What do you want to achieve?" },
  { id: 5, title: "Platforms", subtitle: "Where do you publish?" },
];

export default function Onboarding() {
  const { isAuthenticated, loading } = useAuth();
  const [, navigate] = useLocation();
  const [step, setStep] = useState(1);
  const [form, setForm] = useState({
    niche: "",
    customNiche: "",
    brandVoice: "",
    targetAudience: "",
    contentGoals: "",
    platformPreferences: [] as string[],
    styleKeywords: "",
    competitorHandles: "",
  });

  const saveProfile = trpc.onboarding.saveProfile.useMutation({
    onSuccess: () => {
      toast.success("Profile saved! Welcome to Post — Your AI Posting Partner.");
      navigate("/dashboard");
    },
    onError: (err) => toast.error(err.message),
  });

  if (loading) return <div className="min-h-screen bg-background flex items-center justify-center"><div className="w-8 h-8 border-2 border-primary border-t-transparent rounded-full animate-spin" /></div>;
  if (!isAuthenticated) return (
    <div className="min-h-screen bg-background flex items-center justify-center">
      <div className="text-center">
        <p className="text-muted-foreground mb-4">Sign in to complete onboarding</p>
        <Button onClick={() => startLogin()}>Sign In</Button>
      </div>
    </div>
  );

  const togglePlatform = (p: string) => {
    setForm((f) => ({
      ...f,
      platformPreferences: f.platformPreferences.includes(p)
        ? f.platformPreferences.filter((x) => x !== p)
        : [...f.platformPreferences, p],
    }));
  };

  const canProceed = () => {
    if (step === 1) return form.niche !== "";
    if (step === 2) return form.brandVoice !== "";
    if (step === 3) return form.targetAudience.trim().length > 10;
    if (step === 4) return form.contentGoals.trim().length > 10;
    if (step === 5) return form.platformPreferences.length > 0;
    return true;
  };

  const handleFinish = () => {
    const niche = form.niche === "Other" ? form.customNiche : form.niche;
    saveProfile.mutate({
      niche,
      brandVoice: form.brandVoice,
      targetAudience: form.targetAudience,
      contentGoals: form.contentGoals,
      platformPreferences: form.platformPreferences,
      styleKeywords: form.styleKeywords,
      competitorHandles: form.competitorHandles,
    });
  };

  return (
    <div className="min-h-screen bg-background flex items-center justify-center p-4 mesh-bg">
      <div className="w-full max-w-lg">
        {/* Header */}
        <div className="text-center mb-8">
          <div className="w-12 h-12 rounded-xl bg-primary flex items-center justify-center mx-auto mb-4 glow-violet">
            <Sparkles className="w-6 h-6 text-primary-foreground" />
          </div>
          <h1 className="font-heading text-2xl font-bold">Set Up Your Brand Profile</h1>
          <p className="text-muted-foreground text-sm mt-2">This helps our AI generate content that sounds exactly like you</p>
        </div>

        {/* Progress */}
        <div className="flex items-center gap-2 mb-8">
          {STEPS.map((s) => (
            <div key={s.id} className="flex-1 flex items-center gap-2">
              <div className={`flex-1 h-1.5 rounded-full transition-all ${s.id <= step ? "bg-primary" : "bg-muted"}`} />
            </div>
          ))}
        </div>

        {/* Step card */}
        <div className="bg-card border border-border rounded-2xl p-6">
          <div className="mb-6">
            <p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">Step {step} of {STEPS.length}</p>
            <h2 className="font-heading text-xl font-bold">{STEPS[step - 1]?.title}</h2>
            <p className="text-muted-foreground text-sm">{STEPS[step - 1]?.subtitle}</p>
          </div>

          {step === 1 && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2">
                {NICHES.map((n) => (
                  <button
                    key={n}
                    onClick={() => setForm((f) => ({ ...f, niche: n }))}
                    className={`px-3 py-2.5 rounded-lg text-sm text-left transition-all border ${
                      form.niche === n
                        ? "border-primary bg-primary/10 text-primary"
                        : "border-border bg-muted/30 hover:border-primary/40 text-foreground"
                    }`}
                  >
                    {n}
                  </button>
                ))}
              </div>
              {form.niche === "Other" && (
                <Input
                  placeholder="Describe your niche..."
                  value={form.customNiche}
                  onChange={(e) => setForm((f) => ({ ...f, customNiche: e.target.value }))}
                  className="bg-input border-border"
                />
              )}
            </div>
          )}

          {step === 2 && (
            <div className="grid grid-cols-2 gap-2">
              {VOICES.map((v) => (
                <button
                  key={v}
                  onClick={() => setForm((f) => ({ ...f, brandVoice: v }))}
                  className={`px-3 py-3 rounded-lg text-sm text-left transition-all border ${
                    form.brandVoice === v
                      ? "border-primary bg-primary/10 text-primary"
                      : "border-border bg-muted/30 hover:border-primary/40 text-foreground"
                  }`}
                >
                  {v}
                </button>
              ))}
            </div>
          )}

          {step === 3 && (
            <div className="space-y-4">
              <Textarea
                placeholder="e.g. Women aged 25-35 interested in sustainable fashion, budget-conscious shoppers who follow trends..."
                value={form.targetAudience}
                onChange={(e) => setForm((f) => ({ ...f, targetAudience: e.target.value }))}
                className="bg-input border-border min-h-28 resize-none"
                rows={4}
              />
              <div>
                <label className="text-xs text-muted-foreground mb-1 block">Style Keywords (optional)</label>
                <Input
                  placeholder="e.g. minimal, bold, aesthetic, raw, cinematic"
                  value={form.styleKeywords}
                  onChange={(e) => setForm((f) => ({ ...f, styleKeywords: e.target.value }))}
                  className="bg-input border-border"
                />
              </div>
            </div>
          )}

          {step === 4 && (
            <div className="space-y-4">
              <Textarea
                placeholder="e.g. Grow my following to 100k, drive traffic to my Shopify store, build brand awareness for product launches..."
                value={form.contentGoals}
                onChange={(e) => setForm((f) => ({ ...f, contentGoals: e.target.value }))}
                className="bg-input border-border min-h-28 resize-none"
                rows={4}
              />
              <div>
                <label className="text-xs text-muted-foreground mb-1 block">Competitor / Inspiration Handles (optional)</label>
                <Input
                  placeholder="e.g. @creator1, @brand2"
                  value={form.competitorHandles}
                  onChange={(e) => setForm((f) => ({ ...f, competitorHandles: e.target.value }))}
                  className="bg-input border-border"
                />
              </div>
            </div>
          )}

          {step === 5 && (
            <div className="grid grid-cols-2 gap-2">
              {PLATFORMS.map((p) => (
                <button
                  key={p}
                  onClick={() => togglePlatform(p)}
                  className={`px-3 py-3 rounded-lg text-sm text-left transition-all border flex items-center gap-2 ${
                    form.platformPreferences.includes(p)
                      ? "border-primary bg-primary/10 text-primary"
                      : "border-border bg-muted/30 hover:border-primary/40 text-foreground"
                  }`}
                >
                  {form.platformPreferences.includes(p) && <CheckCircle2 className="w-4 h-4 shrink-0" />}
                  {p}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Navigation */}
        <div className="flex items-center justify-between mt-6">
          <Button
            variant="ghost"
            onClick={() => setStep((s) => s - 1)}
            disabled={step === 1}
            className="text-muted-foreground"
          >
            <ArrowLeft className="w-4 h-4 mr-2" />
            Back
          </Button>
          {step < STEPS.length ? (
            <Button
              onClick={() => setStep((s) => s + 1)}
              disabled={!canProceed()}
              className="glow-violet"
            >
              Continue
              <ArrowRight className="w-4 h-4 ml-2" />
            </Button>
          ) : (
            <Button
              onClick={handleFinish}
              disabled={!canProceed() || saveProfile.isPending}
              className="glow-violet"
            >
              {saveProfile.isPending ? "Saving..." : "Complete Setup"}
              <Zap className="w-4 h-4 ml-2" />
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
