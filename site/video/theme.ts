// The marketing site's tokens (site/src/styles.css), light and dark. The stage is the
// hero frame's own colour, so the video sits in it without an edge.
export type ThemeName = "light" | "dark";

export const THEMES = {
  light: {
    stage: "#f2f1ed",
    card: "#f7f7f4",
    ink: "#26251e",
    inkSecondary: "#5c5b55",
    inkTertiary: "#6b6a64",
    hairline: "#e3e2dd",
    brand: "#0007cb",
    glyphBubble: "#0007cb",
    trail: "#22d3ee",
    phoneBody: "#1a1a24",
    term: "#1b1913",
    termBorder: "transparent",
    shadow: "0 24px 60px rgb(38 37 30 / 0.16), 0 2px 6px rgb(38 37 30 / 0.06)",
    lock: {
      wallpaper: "linear-gradient(180deg, #fbfbf9 0%, #efeee9 100%)",
      ink: "#1d1d1b",
      inkSoft: "#6b6a64",
      notif: "#ffffff",
      notifBorder: "rgb(38 37 30 / 0.06)",
      notifShadow: "0 6px 18px rgb(38 37 30 / 0.08)",
      title: "#111111",
      body: "#3d3c38",
      when: "#8f8d87",
    },
  },
  dark: {
    stage: "#1b1913",
    card: "#14120b",
    ink: "#edecec",
    inkSecondary: "#b5b3ad",
    inkTertiary: "#8f8d87",
    hairline: "#2a2820",
    brand: "#588cff",
    glyphBubble: "#ffffff",
    trail: "#a5f3fc",
    phoneBody: "#0a0a0f",
    term: "#0e0d08",
    termBorder: "#2a2820",
    shadow: "0 24px 60px rgb(0 0 0 / 0.55), 0 2px 6px rgb(0 0 0 / 0.4)",
    lock: {
      wallpaper: "linear-gradient(180deg, #242320 0%, #131210 100%)",
      ink: "#f5f5f2",
      inkSoft: "#a3a19b",
      notif: "rgb(52 51 47 / 0.92)",
      notifBorder: "rgb(255 255 255 / 0.06)",
      notifShadow: "0 6px 18px rgb(0 0 0 / 0.3)",
      title: "#f5f5f2",
      body: "#c9c7c1",
      when: "#8f8d87",
    },
  },
} as const;

export type Theme = (typeof THEMES)[ThemeName];

export const FONT = '"Inter Variable", "Hiragino Sans", "PingFang SC", "Apple SD Gothic Neo", system-ui, sans-serif';
export const MONO = '"SF Mono", ui-monospace, Menlo, monospace';
