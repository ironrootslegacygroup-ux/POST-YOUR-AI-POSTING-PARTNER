/** Manual video-edit styling shared by the editor UI and the ffmpeg renderer. */
export const VIDEO_FONTS = [
  { id: "classic", label: "Classic", file: null },
  { id: "anton", label: "Anton", file: "anton.ttf" },
  { id: "bebas-neue", label: "Bebas Neue", file: "bebas-neue.ttf" },
  { id: "montserrat", label: "Montserrat", file: "montserrat.ttf" },
  { id: "poppins", label: "Poppins", file: "poppins.ttf" },
  { id: "oswald", label: "Oswald", file: "oswald.ttf" },
  { id: "permanent-marker", label: "Permanent Marker", file: "permanent-marker.ttf" },
] as const;
export type VideoFontId = (typeof VIDEO_FONTS)[number]["id"];

export type TextLayerStyle = { font: VideoFontId; color: string; box: boolean; x: number; y: number };
export type VideoStyle = { hook: TextLayerStyle; lines: TextLayerStyle };

/** x/y = center of the text block as a fraction of the 1080x1920 frame. */
export const DEFAULT_VIDEO_STYLE: VideoStyle = {
  hook: { font: "classic", color: "#FFFFFF", box: true, x: 0.5, y: 0.5 },
  lines: { font: "classic", color: "#FFFFFF", box: true, x: 0.5, y: 0.73 },
};

export type ManualShot = { src: number; start: number; dur: number };
export const MIN_SHOT_SEC = 0.5;
export const MAX_SHOT_SEC = 15;
