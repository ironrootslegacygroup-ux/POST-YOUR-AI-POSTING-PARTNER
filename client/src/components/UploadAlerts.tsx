import { useEffect } from "react";
import { useLocation } from "wouter";
import { toast } from "sonner";
import { onUploadProgress, retryUpload } from "@/lib/uploadManager";

/** App-wide: a failed or stalled upload always surfaces with a Retry button (Generate Viral Clip shows its own). */
export function UploadAlerts() {
  const [location] = useLocation();
  useEffect(() => onUploadProgress((p) => {
    const id = `upload-${p.draftId}`;
    if (p.done) { toast.dismiss(id); return; }
    if (!p.failed || location.startsWith("/create")) return;
    toast.error(p.failed, {
      id, duration: Infinity,
      action: { label: "Retry", onClick: () => { void retryUpload(p.draftId).then((ok) => { if (!ok) toast.error("This upload can't be resumed here. Please select the video again."); }); } },
    });
  }), [location]);
  return null;
}
