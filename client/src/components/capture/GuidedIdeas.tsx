import { useState, useEffect, useRef } from "react";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import { Sparkles, Loader2, Clapperboard, Wand2 } from "lucide-react";

type Angle = { title: string; hook: string; format: string; why: string; business?: string };
type Shot = { shotType: string; cameraAngle: string; durationSeconds: number; whatToCapture: string };
type Instructions = { shots: Shot[]; caption: string; hookLine: string };

const ONBOARD_PROMPT = "Tell POST about yourself — who you are, what you do, what you sell, and what you want to achieve. The more detail you share, the smarter POST gets.";

/** Guided Capture ideas: what to film today, tailored to the brand. */
export function GuidedIdeas() {
  const utils = trpc.useUtils();
  const { data: status } = trpc.brand.status.useQuery();
  const suggest = trpc.coach.suggestAngles.useMutation();
  const generate = trpc.coach.generateInstructions.useMutation();
  const buildBrand = trpc.brand.buildFromDescription.useMutation();
  const syncSocial = trpc.brand.syncFromSocial.useMutation();
  const [angles, setAngles] = useState<Angle[]>([]);
  const [instr, setInstr] = useState<Record<number, Instructions>>({});
  const [onboard, setOnboard] = useState(false);
  const [desc, setDesc] = useState("");
  const syncedRef = useRef(false);

  // Silently (re)build brand intelligence from any connected social accounts.
  useEffect(() => {
    if (status && status.connectedSocials > 0 && !status.hasBrand && !syncedRef.current) {
      syncedRef.current = true;
      syncSocial.mutateAsync().then(() => utils.brand.status.invalidate()).catch(() => {});
    }
  }, [status]);

  const run = async () => {
    try {
      const r = await suggest.mutateAsync({});
      if (r.needsOnboarding) { setOnboard(true); setAngles([]); return; }
      setOnboard(false); setAngles(r.angles); setInstr({});
    } catch { toast.error("Couldn't fetch ideas."); }
  };

  const submitDesc = async () => {
    if (desc.trim().length < 10) { toast.error("Add a little more detail so POST can learn your brand."); return; }
    try {
      await buildBrand.mutateAsync({ description: desc });
      await utils.brand.status.invalidate();
      setOnboard(false);
      await run();
    } catch { toast.error("Couldn't save that. Try again."); }
  };

  const getInstr = async (i: number, a: Angle) => {
    try { const r = await generate.mutateAsync({ angleTitle: a.title, hook: a.hook, format: a.format }); setInstr((p) => ({ ...p, [i]: r })); }
    catch { toast.error("Couldn't generate instructions."); }
  };

  if (onboard) {
    return (
      <div className="space-y-4" data-testid="guided-onboarding">
        <p className="text-sm text-muted-foreground">{ONBOARD_PROMPT}</p>
        <textarea value={desc} onChange={(e) => setDesc(e.target.value)} rows={6} data-testid="brand-description-input"
          placeholder="e.g. I run a neighborhood bakery and also sell gift boxes online. I want more weekend foot traffic and online orders…"
          className="w-full rounded-xl bg-muted border border-border p-3 text-sm resize-none" />
        <Button onClick={submitDesc} disabled={buildBrand.isPending} className="w-full glow-violet" data-testid="save-brand-btn">
          {buildBrand.isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Sparkles className="w-4 h-4 mr-2" />}
          Build my brand & get ideas
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-5" data-testid="guided-capture">
      <p className="text-sm text-muted-foreground">POST reads your brand + today's trends and tells you exactly what to film — tailored to each of your businesses.</p>
      {status?.businesses && status.businesses.length > 0 && (
        <div className="flex flex-wrap gap-1.5" data-testid="brand-businesses">
          {status.businesses.map((b, i) => <Badge key={i} className="bg-primary/15 text-primary border-primary/30 text-[10px]">{b.name} · {b.niche}</Badge>)}
        </div>
      )}
      <Button size="lg" onClick={run} disabled={suggest.isPending} className="w-full glow-violet" data-testid="guided-suggest-btn">
        {suggest.isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Sparkles className="w-4 h-4 mr-2" />}
        Give me 3 things to film
      </Button>
      {angles.map((a, i) => (
        <div key={i} className="rounded-2xl border border-border bg-card p-5 space-y-3" data-testid={`guided-angle-${i}`}>
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-bold">{a.title}</h3>
            <Badge className="bg-muted text-muted-foreground border-border text-[10px] shrink-0">{a.format}</Badge>
          </div>
          {a.business && <Badge className="bg-primary/10 text-primary border-primary/20 text-[10px]" data-testid={`angle-business-${i}`}>{a.business}</Badge>}
          <p className="text-sm"><span className="text-primary font-semibold">Hook:</span> “{a.hook}”</p>
          {instr[i] ? (
            <div className="rounded-xl bg-muted/40 p-4 space-y-2" data-testid={`guided-instructions-${i}`}>
              {instr[i].shots.map((s, si) => (
                <div key={si} className="text-sm border-l-2 border-primary/40 pl-3">
                  <span className="font-semibold">{s.shotType}</span> · {s.cameraAngle} · ~{s.durationSeconds}s
                  <div className="text-muted-foreground text-xs">{s.whatToCapture}</div>
                </div>
              ))}
              <Link href="/create"><Button size="sm" className="glow-violet mt-1" data-testid={`guided-film-btn-${i}`}><Clapperboard className="w-4 h-4 mr-1" />Film & Upload</Button></Link>
            </div>
          ) : (
            <Button size="sm" variant="outline" onClick={() => getInstr(i, a)} disabled={generate.isPending} data-testid={`guided-get-instr-${i}`}>
              {generate.isPending ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <Wand2 className="w-4 h-4 mr-1" />}How to film it
            </Button>
          )}
        </div>
      ))}
    </div>
  );
}

