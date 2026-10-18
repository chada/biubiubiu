// The hero video: what biubiubiu is, what can reach your phone through it, then an agent
// asking a question and getting the answer from the phone. About 23 seconds, made to loop.
import { useEffect, useState } from "react";
import { AbsoluteFill, Easing, continueRender, delayRender, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { ActivityIcon, BotIcon, ClockIcon, GitBranchIcon } from "lucide-react";
import type { Locale } from "@/lib/i18n";
import type { ApiMessage } from "@/lib/types";
import { Biu, Glyph, Pill, SourceCard, Terminal, type TermLine } from "./parts";
import { AppQuestion, Finger, LockScreen, Notification, PHONE_H, Phone, notificationHeight, type Notif } from "./phone";
import { strings, type Strings } from "./strings";
import { FONT, THEMES, type Theme, type ThemeName } from "./theme";

export interface HeroProps {
  locale: Locale;
  theme: ThemeName;
}

export const HERO_FRAMES = 696;

// Scene starts, in frames at 30 fps. MAIN runs the sources and the agent question around one phone.
const MAIN = 96;
const MAIN_END = 616;
const OUTRO = 596;

// Main-scene timeline (frames from MAIN).
const FIRE = [30, 62, 94, 126]; // each source sends; its banner lands FLIGHT later
const FLIGHT = 12;
const PILLS = 162;
const SWITCH = 214; // sources out, terminal in
const TERM_IN = 228;
const TYPE = [242, 266];
const ASK = 290; // the agent calls ask_human
const ARRIVE = 310; // the question reaches the phone
const TAP_BANNER = 350;
const OPEN_APP = 358;
const TAP_CHOICE = 414;
const ANSWERED = 420;
const REPLY = 430;
const DEPLOY = 446;
const LIVE = 470;

// Layout, in video pixels.
const LEFT = 150;
const PHONE_SCALE = 940 / PHONE_H;
const PHONE_X = 1236;
const PHONE_Y = (1080 - 940) / 2;
const CARD_W = 760;
const CARD_Y = 340;
const CARD_STEP = 132;
const LIST_TOP = 236; // first banner on the lock screen, in screen points
// Where the fingertip presses, in screen points: the banner, then the "Ship it" button.
const BANNER_TAP = { x: 210, y: LIST_TOP + 40 };
const CHOICE_TAP = { x: 195, y: 648 };

const NOW = new Date(2026, 9, 16, 9, 41).getTime();
const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;
const ease = Easing.bezier(0.2, 0.8, 0.2, 1);

/** 0→1 over [start, end] with an ease-out, held at the ends. */
function tween(frame: number, start: number, end: number) {
  return interpolate(frame, [start, end], [0, 1], { ...clamp, easing: ease });
}

/** A screen point on the phone, in video pixels. */
function onPhone(x: number, y: number): [number, number] {
  return [PHONE_X + (12 + x) * PHONE_SCALE, PHONE_Y + (12 + y) * PHONE_SCALE];
}

export function Hero({ locale, theme: themeName }: HeroProps) {
  const [handle] = useState(() => delayRender("fonts"));
  useEffect(() => {
    document.fonts.ready.then(() => continueRender(handle));
  }, [handle]);

  const frame = useCurrentFrame();
  const theme = THEMES[themeName];
  const s = strings(locale);

  return (
    <AbsoluteFill style={{ background: theme.stage, fontFamily: FONT, overflow: "hidden" }}>
      {frame < MAIN + 20 && <Intro frame={frame} theme={theme} s={s} />}
      {frame >= MAIN && frame < MAIN_END && <Main frame={frame - MAIN} theme={theme} s={s} locale={locale} dark={themeName === "dark"} />}
      {frame >= OUTRO && <Outro frame={frame - OUTRO} theme={theme} s={s} />}
    </AbsoluteFill>
  );
}

/** The glyph flies in trail by trail, then the name and what it is. */
function Intro({ frame, theme, s }: { frame: number; theme: Theme; s: Strings }) {
  const { fps } = useVideoConfig();
  const bubble = spring({ frame: frame - 6, fps, config: { damping: 12, mass: 0.6 } });
  const trails = [16, 10, 20].map((at) => spring({ frame: frame - at, fps, config: { damping: 16, mass: 0.5 } }));
  const word = tween(frame, 26, 44);
  const tag = tween(frame, 40, 58);
  const out = tween(frame, MAIN - 6, MAIN + 14);
  return (
    <AbsoluteFill style={{ alignItems: "center", justifyContent: "center", opacity: 1 - out, transform: `scale(${1 - out * 0.04})` }}>
      <div style={{ display: "flex", alignItems: "center", gap: 36 }}>
        <Glyph theme={theme} size={240} bubble={bubble} trails={trails} />
        <div style={{ fontSize: 132, fontWeight: 700, letterSpacing: -4, color: theme.ink, opacity: word, transform: `translateX(${(1 - word) * -30}px)` }}>
          biubiubiu
        </div>
      </div>
      <div style={{ marginTop: 34, fontSize: 40, color: theme.inkSecondary, opacity: tag, transform: `translateY(${(1 - tag) * 16}px)` }}>{s.video.tagline}</div>
    </AbsoluteFill>
  );
}

function Main({ frame, theme, s, locale, dark }: { frame: number; theme: Theme; s: Strings; locale: Locale; dark: boolean }) {
  const { fps } = useVideoConfig();
  const v = s.video;
  const icon = staticFile("apple-touch-icon.png");
  const enter = tween(frame, 0, 26);
  const leave = tween(frame, MAIN_END - MAIN - 20, MAIN_END - MAIN);
  const switched = tween(frame, SWITCH, SWITCH + 20);

  // Phone: rises in, buzzes when the question lands.
  const buzz = frame >= ARRIVE && frame < ARRIVE + 14 ? Math.sin((frame - ARRIVE) * 2.4) * 5 * (1 - (frame - ARRIVE) / 14) : 0;

  // Banners from the sources, newest on top; they clear when the agent scene starts.
  const icons = [ClockIcon, ActivityIcon, GitBranchIcon, BotIcon];
  const codes = [
    "curl push.example.com/k3y/Backup%20done",
    `POST /api/send {"title":"${v.sources[1].title}"}`,
    `POST /api/send {"title":"${v.sources[2].title}"}`,
    "MCP · send_notification",
  ];
  const banners: { n: Notif; at: number }[] = v.sources.map((src, i) => ({
    n: { key: src.title, app: "biubiubiu", title: src.title, body: src.body, when: s.mock.now, icon },
    at: FIRE[i] + FLIGHT,
  }));
  const demo = s.shots.demo.deploy;
  const question: Notif = { key: "q", app: "biubiubiu", title: demo.title, body: demo.body, when: s.mock.now, icon };

  const shown = banners.filter((b) => frame >= b.at).reverse();
  let y = LIST_TOP;
  const clearing = tween(frame, SWITCH, SWITCH + 16);
  const stack = shown.map((b) => {
    const top = y;
    y += notificationHeight(b.n) + 10;
    return { ...b, top };
  });
  const qIn = spring({ frame: frame - ARRIVE, fps, config: { damping: 14, mass: 0.7 } });

  // The fingertip: on the banner, then on "Ship it".
  const press = (at: number) => interpolate(frame, [at, at + 4, at + 10], [0, 1, 0], clamp);
  const toChoice = tween(frame, OPEN_APP + 26, OPEN_APP + 50);
  const finger = {
    x: interpolate(toChoice, [0, 1], [BANNER_TAP.x, CHOICE_TAP.x]),
    y: interpolate(toChoice, [0, 1], [BANNER_TAP.y, CHOICE_TAP.y]),
    opacity: tween(frame, TAP_BANNER - 14, TAP_BANNER - 4) * (1 - tween(frame, TAP_CHOICE + 12, TAP_CHOICE + 22)),
    press: Math.max(press(TAP_BANNER), press(TAP_CHOICE)),
  };
  const app = tween(frame, OPEN_APP, OPEN_APP + 18);

  const message: ApiMessage = {
    id: "deploy",
    notif_id: null,
    title: demo.title,
    subtitle: "",
    body: demo.body,
    body_type: "text",
    url: null,
    icon: null,
    image: null,
    level: "timeSensitive",
    badge: null,
    copy_text: null,
    encrypted: 0,
    ciphertext: null,
    iv: null,
    read: 1,
    group_name: "deploy",
    created_at: NOW - 6000,
    choices: JSON.stringify(demo.choices),
    passkey_choices: JSON.stringify(demo.choices.slice(-1)),
    deadline_at: NOW + 15 * 60_000,
    ...(frame >= ANSWERED ? { answer: demo.choices[0], answered_at: NOW, answered_by: "iPhone" } : {}),
  };

  // Terminal: the prompt types out, CI passes, the agent asks and waits, the answer comes back.
  const spinner = "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏"[Math.floor(frame / 2) % 10];
  const typed = [...v.term.prompt].slice(0, Math.round(interpolate(frame, TYPE, [0, [...v.term.prompt].length], clamp))).join("");
  const dim = { color: "#8f8d87" };
  const ok = { color: "#4ade80" };
  const lines: TermLine[] = [
    { at: TERM_IN, node: <><span style={{ color: theme.trail }}>❯ </span>{typed}{frame < TYPE[1] + 8 && frame % 16 < 8 ? "▍" : ""}</> },
    { at: TYPE[1] + 10, node: <><span style={ok}>● </span>{v.term.ci}</> },
    { at: ASK, node: <><span style={{ color: theme.trail }}>● </span><b>biubiubiu</b> · ask_human</> },
    { at: ASK + 4, node: <span style={dim}>{`  ⎿ title: "${demo.title}"`}</span> },
    { at: ASK + 8, node: <span style={dim}>{`    choices: ${demo.choices.join(" · ")}`}</span> },
    {
      at: ASK + 16,
      node: frame < REPLY ? <><span style={{ color: theme.trail }}>{spinner} </span><span style={dim}>{v.term.waiting}</span></> : <><span style={ok}>✓ </span>{v.term.answer.replace("{answer}", demo.choices[0])}</>,
    },
    { at: DEPLOY, node: <><span style={frame < LIVE ? { color: theme.trail } : ok}>{frame < LIVE ? spinner : "●"} </span>{v.term.deploying}</> },
    { at: LIVE, node: <><span style={ok}>✓ </span><b>{v.term.done}</b></> },
  ];

  const caption = (title: string, sub: string, opacity: number, shift: number) => (
    // Anchored at the bottom, just above the cards or the terminal, so a longer translation grows upward.
    <div style={{ position: "absolute", left: LEFT, bottom: 1080 - CARD_Y + 48, width: 1000, opacity, transform: `translateY(${shift}px)` }}>
      <div style={{ fontSize: 64, fontWeight: 650, letterSpacing: -1.8, lineHeight: 1.08, color: theme.ink, textWrap: "balance" }}>{title}</div>
      <div style={{ marginTop: 20, fontSize: 30, lineHeight: 1.4, color: theme.inkSecondary, maxWidth: 860, textWrap: "pretty" }}>{sub}</div>
    </div>
  );

  return (
    <AbsoluteFill style={{ opacity: 1 - leave }}>
      {caption(v.fan_title, v.fan_sub, enter * (1 - switched), (1 - enter) * 20 - switched * 20)}
      {caption(v.ask_title, v.ask_sub, tween(frame, SWITCH + 10, SWITCH + 30), (1 - tween(frame, SWITCH + 10, SWITCH + 30)) * 20)}

      {frame < SWITCH + 24 &&
        v.sources.map((src, i) => {
          const Icon = icons[i];
          const appear = tween(frame, 8 + i * 5, 28 + i * 5);
          const glow = interpolate(frame, [FIRE[i] - 2, FIRE[i] + 2, FIRE[i] + 20], [0, 1, 0], clamp);
          return (
            <SourceCard
              key={src.label}
              theme={theme}
              icon={<Icon size={30} strokeWidth={2} />}
              label={src.label}
              code={codes[i]}
              glow={glow}
              style={{
                position: "absolute",
                left: LEFT,
                top: CARD_Y + i * CARD_STEP,
                width: CARD_W,
                opacity: appear * (1 - switched),
                transform: `translateX(${(1 - appear) * -40 - switched * 60}px)`,
              }}
            />
          );
        })}

      {frame >= PILLS && frame < SWITCH + 24 && (
        <div style={{ position: "absolute", left: LEFT, top: CARD_Y + 4 * CARD_STEP + 6, display: "flex", gap: 10, flexWrap: "wrap", width: 1060 }}>
          {v.pills.map((p, i) => {
            const a = tween(frame, PILLS + i * 6, PILLS + i * 6 + 14);
            return (
              <Pill key={p} theme={theme} style={{ opacity: a * (1 - switched), transform: `translateY(${(1 - a) * 14}px)` }}>
                <span style={{ width: 8, height: 8, borderRadius: 4, background: theme.trail }} />
                {p}
              </Pill>
            );
          })}
        </div>
      )}

      {frame >= TERM_IN && (
        <Terminal
          theme={theme}
          title="~/shop — agent"
          lines={lines}
          frame={frame}
          style={{
            position: "absolute",
            left: LEFT,
            top: CARD_Y,
            width: 940,
            height: 470,
            opacity: tween(frame, TERM_IN, TERM_IN + 18),
            transform: `translateY(${(1 - tween(frame, TERM_IN, TERM_IN + 22)) * 40}px)`,
          }}
        />
      )}

      <Phone
        theme={theme}
        style={{
          left: PHONE_X,
          top: PHONE_Y,
          transformOrigin: "0 0",
          transform: `translate(${buzz}px, ${(1 - enter) * 80}px) scale(${PHONE_SCALE})`,
          opacity: enter,
        }}
      >
        {frame < OPEN_APP + 18 && (
        <LockScreen theme={theme} date={s.mock.date} time={s.mock.time}>
          {stack.map((b) => {
            const land = spring({ frame: frame - b.at, fps, config: { damping: 13, mass: 0.6 } });
            return (
              <Notification
                key={b.n.key}
                theme={theme}
                n={b.n}
                style={{
                  top: b.top,
                  opacity: Math.min(1, land * 1.4) * (1 - clearing),
                  transform: `translateX(${(1 - land) * -60 - clearing * 40}px) scale(${0.96 + land * 0.04})`,
                  transition: "none",
                }}
              />
            );
          })}
          {frame >= ARRIVE && (
            <Notification
              theme={theme}
              n={question}
              style={{
                top: LIST_TOP,
                opacity: Math.min(1, qIn * 1.4),
                transform: `translateX(${(1 - qIn) * -60}px) scale(${(0.96 + qIn * 0.04) * (1 - press(TAP_BANNER) * 0.03)})`,
              }}
            />
          )}
        </LockScreen>
        )}
        {frame >= OPEN_APP && (
          <div style={{ position: "absolute", inset: 0, opacity: app, transform: `scale(${0.88 + app * 0.12})`, transformOrigin: `50% ${LIST_TOP + 40}px` }}>
            <AppQuestion locale={locale} dark={dark} message={message} now={NOW} />
          </div>
        )}
        <Finger {...finger} />
      </Phone>

      {FIRE.map((at, i) => (
        <Biu
          key={i}
          theme={theme}
          from={[LEFT + CARD_W + 30, CARD_Y + i * CARD_STEP + 56]}
          to={onPhone(40, LIST_TOP + 30)}
          t={interpolate(frame, [at, at + FLIGHT], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "extend" })}
        />
      ))}
      <Biu theme={theme} from={[LEFT + 940 + 20, CARD_Y + 200]} to={onPhone(40, LIST_TOP + 30)} t={interpolate(frame, [ASK + 10, ARRIVE], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "extend" })} />
    </AbsoluteFill>
  );
}

/** The name again, and the offer; then back to the empty stage the intro starts from. */
function Outro({ frame, theme, s }: { frame: number; theme: Theme; s: Strings }) {
  const { fps } = useVideoConfig();
  const bubble = spring({ frame: frame - 8, fps, config: { damping: 14, mass: 0.6 } });
  const trails = [18, 12, 22].map((at) => spring({ frame: frame - at, fps, config: { damping: 16, mass: 0.5 } }));
  const line = tween(frame, 26, 44);
  const sub = tween(frame, 36, 54);
  const out = tween(frame, 84, 100);
  return (
    <AbsoluteFill style={{ alignItems: "center", justifyContent: "center", opacity: 1 - out }}>
      <div style={{ display: "flex", alignItems: "center", gap: 26 }}>
        <Glyph theme={theme} size={150} bubble={bubble} trails={trails} />
        <div style={{ fontSize: 88, fontWeight: 700, letterSpacing: -2.6, color: theme.ink, opacity: bubble }}>biubiubiu</div>
      </div>
      <div style={{ marginTop: 40, fontSize: 52, fontWeight: 600, letterSpacing: -1.2, color: theme.ink, opacity: line, transform: `translateY(${(1 - line) * 16}px)` }}>
        {s.video.outro}
      </div>
      <div style={{ marginTop: 18, fontSize: 30, color: theme.inkSecondary, opacity: sub }}>{s.video.outro_sub}</div>
    </AbsoluteFill>
  );
}
