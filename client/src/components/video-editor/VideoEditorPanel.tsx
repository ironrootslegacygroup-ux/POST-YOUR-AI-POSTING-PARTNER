import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { trpc } from "@/lib/trpc";
import type { ManualShot, VideoStyle } from "@shared/videoStyle";
import { Clapperboard, Loader2, Type } from "lucide-react";
import { useEffect, useState } from "react";
import { ShotTimeline, frameUrl } from "./ShotTimeline";
import { ShotTrimmer } from "./ShotTrimmer";
import { TextLayerControls } from "./TextLayerControls";
import { TextStylePreview } from "./TextStylePreview";

export type VideoEdit = { shots: ManualShot[]; style: VideoStyle };

/** Full video editing inside Edit: text style/position + clip trim/reorder. Reports changes upward. */
export function VideoEditorPanel({ draftId, hook, firstLine, onChange }: {
  draftId: number; hook: string; firstLine: string; onChange: (edit: VideoEdit | null) => void;
}) {
  const { data, isLoading } = trpc.editor.getTimeline.useQuery({ draftId }, { refetchOnWindowFocus: false });
  const [edit, setEdit] = useState<VideoEdit | null>(null);
  const [sel, setSel] = useState(0);
  useEffect(() => { if (data && !edit) setEdit({ shots: data.shots, style: data.style as VideoStyle }); }, [data]); // eslint-disable-line react-hooks/exhaustive-deps

  const update = (next: VideoEdit) => {
    setEdit(next);
    const dirty = !!data && JSON.stringify(next) !== JSON.stringify({ shots: data.shots, style: data.style });
    onChange(dirty ? next : null);
  };

  if (isLoading || !edit) return <div className="flex h-40 items-center justify-center"><Loader2 className="h-5 w-5 animate-spin text-primary" /></div>;
  if (!data?.editable) return <p className="text-xs text-muted-foreground" data-testid="video-editor-unavailable">The original footage for this draft is no longer on POST, so only text can be edited.</p>;

  const shot = edit.shots[Math.min(sel, edit.shots.length - 1)];
  const first = edit.shots[0] ? data.sources[edit.shots[0].src] : undefined;
  const poster = first ? frameUrl(draftId, first.src, edit.shots[0].start + 0.05, 540) : null;

  return (
    <Tabs defaultValue="text" className="w-full" data-testid="video-editor-panel">
      <TabsList className="grid w-full grid-cols-2">
        <TabsTrigger value="text" data-testid="video-editor-tab-text"><Type className="mr-1.5 h-4 w-4" />Text style</TabsTrigger>
        <TabsTrigger value="clips" data-testid="video-editor-tab-clips"><Clapperboard className="mr-1.5 h-4 w-4" />Clips</TabsTrigger>
      </TabsList>
      <TabsContent value="text" className="mt-4">
        <div className="grid gap-4 md:grid-cols-[minmax(0,280px)_1fr]">
          <TextStylePreview posterUrl={poster} hook={hook} line={firstLine} style={edit.style} onChange={(style) => update({ ...edit, style })} />
          <div className="space-y-3">
            <TextLayerControls label="Hook" value={edit.style.hook} testPrefix="hook-style" onChange={(hookStyle) => update({ ...edit, style: { ...edit.style, hook: hookStyle } })} />
            <TextLayerControls label="On-screen text" value={edit.style.lines} testPrefix="lines-style" onChange={(lines) => update({ ...edit, style: { ...edit.style, lines } })} />
          </div>
        </div>
      </TabsContent>
      <TabsContent value="clips" className="mt-4">
        <div className="grid gap-4 xl:grid-cols-[1fr_260px]">
          <ShotTimeline draftId={draftId} sources={data.sources} shots={edit.shots} selected={sel} onSelect={setSel} onChange={(shots) => update({ ...edit, shots })} />
          {shot && data.sources[shot.src] && (
            <div className="rounded-xl border border-border bg-background/40 p-3">
              <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Trim shot {Math.min(sel, edit.shots.length - 1) + 1}</p>
              <ShotTrimmer source={data.sources[shot.src]} shot={shot}
                onChange={(s) => update({ ...edit, shots: edit.shots.map((x, i) => (i === Math.min(sel, edit.shots.length - 1) ? s : x)) })} />
            </div>
          )}
        </div>
      </TabsContent>
    </Tabs>
  );
}
