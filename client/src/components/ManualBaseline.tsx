import { useState } from "react";
import { trpc } from "@/lib/trpc";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
const inp = "w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm";
export default function ManualBaseline() {
const q = trpc.analytics.manualBaseline.useQuery(); const utils = trpc.useUtils();
const [views, setViews] = useState(""); const [likes, setLikes] = useState(""); const [comments, setComments] = useState("");
const [platform, setPlatform] = useState("instagram"); const [category, setCategory] = useState<"food"|"product"|"other">("food"); const [title, setTitle] = useState("");
const done = () => { void q.refetch(); void utils.analytics.profile.invalidate(); };
const add = trpc.analytics.addManualBaseline.useMutation({ onSuccess: () => { toast.success("Manual baseline saved and merged"); setViews(""); setLikes(""); setComments(""); setTitle(""); done(); }, onError: (e: any) => toast.error(e.message) });
const del = trpc.analytics.deleteManualBaseline.useMutation({ onSuccess: done, onError: (e: any) => toast.error(e.message) });
const entries: any[] = (q.data as any)?.entries ?? []; const base: any = (q.data as any)?.baselines;
const numOrNull = (v: string) => v.trim() === "" ? null : Number(v);
return (<Card className="bg-card border-border mb-8"><CardHeader><CardTitle className="text-base">Manual baseline (profile-grid top videos)</CardTitle></CardHeader><CardContent className="space-y-3 text-sm">
<p className="text-muted-foreground">View counts the API cannot get (pre-conversion posts). Stored on your creator profile, flagged <Badge variant="secondary">manual</Badge>, and merged into the food / product baselines the editor uses.</p>
<div className="grid grid-cols-2 lg:grid-cols-4 gap-3"><div><p className="text-muted-foreground">Food merged avg views</p><p className="font-bold text-lg">{base?.food?.views?.avg ?? "-"}</p><p className="text-xs text-muted-foreground">{base?.food?.views?.apiN ?? 0} API + {base?.food?.views?.manualN ?? 0} manual, median {base?.food?.views?.median ?? "-"}</p></div><div><p className="text-muted-foreground">Product merged avg views</p><p className="font-bold text-lg">{base?.productOther?.views?.avg ?? "-"}</p><p className="text-xs text-muted-foreground">{base?.productOther?.views?.apiN ?? 0} API + {base?.productOther?.views?.manualN ?? 0} manual, median {base?.productOther?.views?.median ?? "-"}</p></div></div>
<div className="grid grid-cols-2 lg:grid-cols-3 gap-2">
<label>Views<input aria-label="Views" className={inp} inputMode="numeric" value={views} onChange={e=>setViews(e.target.value)} placeholder="1816" /></label>
<label>Likes<input aria-label="Likes" className={inp} inputMode="numeric" value={likes} onChange={e=>setLikes(e.target.value)} /></label>
<label>Comments<input aria-label="Comments" className={inp} inputMode="numeric" value={comments} onChange={e=>setComments(e.target.value)} /></label>
<label>Platform<select aria-label="Platform" className={inp} value={platform} onChange={e=>setPlatform(e.target.value)}><option value="instagram">Instagram</option><option value="tiktok">TikTok</option><option value="youtube">YouTube</option><option value="facebook">Facebook</option><option value="other">Other</option></select></label>
<label>Category<select aria-label="Category" className={inp} value={category} onChange={e=>setCategory(e.target.value as any)}><option value="food">Food</option><option value="product">Product</option><option value="other">Other</option></select></label>
<label>Title (optional)<input aria-label="Title" className={inp} value={title} onChange={e=>setTitle(e.target.value)} /></label></div>
<Button disabled={add.isPending || !views} onClick={() => add.mutate({ views: Number(views), likes: numOrNull(likes), comments: numOrNull(comments), platform, category, title: title || null })}>{add.isPending ? "Saving..." : "Add top video"}</Button>
<div className="space-y-1">{entries.map((e: any) => (<div key={e.id} className="flex items-center gap-2 flex-wrap"><Badge variant="secondary">manual</Badge><span className="font-medium">{e.views} views</span><span className="text-muted-foreground">{e.category} - {e.platform}{e.likes != null ? ` - ${e.likes} likes` : ""}{e.comments != null ? ` - ${e.comments} comments` : ""}{e.title ? ` - ${e.title}` : ""}</span><Button size="sm" variant="ghost" disabled={del.isPending} onClick={() => del.mutate({ id: e.id })}>Delete</Button></div>))}{!entries.length && <p className="text-muted-foreground">No manual entries yet.</p>}</div>
</CardContent></Card>); }
