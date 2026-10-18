// Brand glyph, source cards, pills and the terminal.
import type { CSSProperties, ReactNode } from "react";
import { FONT, MONO, type Theme } from "./theme";

/** The glyph with its three speed trails, each animatable: `trails[i]` is 0 (out) → 1 (in). */
export function Glyph({ theme, size, bubble = 1, trails = [1, 1, 1] }: { theme: Theme; size: number; bubble?: number; trails?: number[] }) {
  const bars = [
    { x: 68.42, y: 0, w: 82.58 },
    { x: 0, y: 72.87, w: 151 },
    { x: 56.63, y: 145.74, w: 94.37 },
  ];
  return (
    <svg width={size} height={(size * 259) / 447} viewBox="0 0 447 259" style={{ overflow: "visible" }}>
      <path
        fill={theme.glyphBubble}
        style={{ transform: `scale(${bubble})`, transformOrigin: "308px 100px", opacity: Math.min(1, bubble * 1.5) }}
        d="M346.38 0C401.95 0 447 44.86 447 100.2s-45.05 100.2-100.62 100.2h-64.1l-68.18 58.17c-3.84 3.28-9.77.56-9.77-4.48v-53.7h-7.1c-15.03 0-27.23-12.13-27.23-27.11V27.11C170 12.14 182.19 0 197.23 0Z"
      />
      <g fill={theme.trail} transform="translate(0 10)">
        {bars.map((b, i) => (
          <rect
            key={i}
            x={b.x}
            y={b.y}
            width={b.w}
            height={35.26}
            rx={17.63}
            style={{ transform: `translateX(${(1 - trails[i]) * -260}px)`, opacity: trails[i] }}
          />
        ))}
      </g>
    </svg>
  );
}

/** Three short trails flying from one point to another: a request in flight, "biu". */
export function Biu({ theme, from, to, t }: { theme: Theme; from: [number, number]; to: [number, number]; t: number }) {
  if (t <= 0 || t >= 1) return null;
  const x = from[0] + (to[0] - from[0]) * t;
  const y = from[1] + (to[1] - from[1]) * t;
  const angle = (Math.atan2(to[1] - from[1], to[0] - from[0]) * 180) / Math.PI;
  const fade = Math.min(1, t * 6, (1 - t) * 5);
  return (
    <div style={{ position: "absolute", left: x, top: y, transform: `rotate(${angle}deg)`, opacity: fade }}>
      {[
        [-46, -14, 40],
        [-70, -2, 64],
        [-50, 10, 44],
      ].map(([dx, dy, w], i) => (
        <div key={i} style={{ position: "absolute", left: dx, top: dy, width: w, height: 8, borderRadius: 4, background: theme.trail }} />
      ))}
    </div>
  );
}

export function SourceCard({
  theme,
  icon,
  label,
  code,
  glow,
  style,
}: {
  theme: Theme;
  icon: ReactNode;
  label: string;
  code: string;
  glow: number;
  style?: CSSProperties;
}) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 22,
        height: 112,
        padding: "0 28px",
        borderRadius: 20,
        background: theme.card,
        border: `2px solid ${mix(theme.hairline, theme.brand, glow)}`,
        boxShadow: glow > 0 ? `0 0 0 ${6 * glow}px ${theme.brand}22` : "none",
        fontFamily: FONT,
        ...style,
      }}
    >
      <div
        style={{
          width: 60,
          height: 60,
          borderRadius: 16,
          display: "grid",
          placeItems: "center",
          flexShrink: 0,
          background: mix(theme.stage, theme.brand, glow),
          color: glow > 0.5 ? "#fff" : theme.ink,
        }}
      >
        {icon}
      </div>
      <div style={{ minWidth: 0 }}>
        <div style={{ fontSize: 28, fontWeight: 600, color: theme.ink, letterSpacing: -0.3 }}>{label}</div>
        <div style={{ fontFamily: MONO, fontSize: 21, color: theme.inkTertiary, marginTop: 4, whiteSpace: "nowrap" }}>{code}</div>
      </div>
    </div>
  );
}

export function Pill({ theme, children, style }: { theme: Theme; children: ReactNode; style?: CSSProperties }) {
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 10,
        padding: "10px 18px",
        borderRadius: 999,
        background: theme.card,
        border: `1.5px solid ${theme.hairline}`,
        color: theme.ink,
        fontFamily: FONT,
        fontSize: 22,
        fontWeight: 500,
        whiteSpace: "nowrap",
        ...style,
      }}
    >
      {children}
    </span>
  );
}

export interface TermLine {
  at: number;
  node: ReactNode;
}

/** A terminal window; each line appears at its frame. */
export function Terminal({ theme, title, lines, frame, style }: { theme: Theme; title: string; lines: TermLine[]; frame: number; style?: CSSProperties }) {
  return (
    <div
      style={{
        borderRadius: 20,
        background: theme.term,
        border: `1.5px solid ${theme.termBorder}`,
        boxShadow: theme.shadow,
        overflow: "hidden",
        fontFamily: MONO,
        color: "#edecec",
        ...style,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 10, height: 52, padding: "0 22px", borderBottom: "1.5px solid #2a2820" }}>
        {["#ff5f57", "#febc2e", "#28c840"].map((c) => (
          <i key={c} style={{ width: 14, height: 14, borderRadius: 7, background: c }} />
        ))}
        <span style={{ flex: 1, textAlign: "center", marginRight: 66, color: "#8f8d87", fontSize: 18, fontFamily: FONT }}>{title}</span>
      </div>
      <div style={{ padding: "26px 30px", fontSize: 24, lineHeight: "38px" }}>
        {lines
          .filter((l) => frame >= l.at)
          .map((l, i) => (
            <div key={i} style={{ opacity: Math.min(1, (frame - l.at) / 5), whiteSpace: "pre" }}>
              {l.node}
            </div>
          ))}
      </div>
    </div>
  );
}

/** Blend two #rrggbb colours. */
export function mix(a: string, b: string, t: number) {
  const pa = parse(a);
  const pb = parse(b);
  if (!pa || !pb) return t < 0.5 ? a : b;
  const c = pa.map((v, i) => Math.round(v + (pb[i] - v) * Math.max(0, Math.min(1, t))));
  return `rgb(${c.join(" ")})`;
}
function parse(hex: string) {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
}
