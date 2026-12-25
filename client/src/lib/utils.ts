import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

// Navigate the whole browser tab (escapes iframes) — required for OAuth pages that refuse framing.
export function topLevelRedirect(path: string) {
  const url = new URL(path, window.location.origin).toString();
  try {
    if (!window.top) throw new Error("no top");
    window.top.location.href = url;
  } catch {
    window.open(url, "_top");
  }
}
