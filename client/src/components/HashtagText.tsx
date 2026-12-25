import { Copy } from "lucide-react";
import { toast } from "sonner";
import { formatHashtags } from "@shared/hashtags";

/** Clean hashtag line; Copy puts the description AND hashtags on the clipboard, ready to paste. */
export function HashtagText({ value, caption, testId = "hashtags-text" }: { value: unknown; caption?: string | null; testId?: string }) {
  const text = formatHashtags(value);
  if (!text) return <p className="text-xs text-muted-foreground">No hashtags</p>;
  const full = [caption?.trim(), text].filter(Boolean).join("\n\n");
  const copy = () => navigator.clipboard.writeText(full).then(() => toast.success(caption?.trim() ? "Description and hashtags copied" : "Hashtags copied"));
  return (
    <div className="flex items-start gap-2">
      <p className="flex-1 text-xs text-primary leading-relaxed break-words select-all" data-testid={testId}>{text}</p>
      <button onClick={copy} className="shrink-0 p-1.5 rounded-md hover:bg-muted text-muted-foreground hover:text-primary transition-colors" aria-label="Copy description and hashtags" data-testid={`${testId}-copy`}>
        <Copy className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}
