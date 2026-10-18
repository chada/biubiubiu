// The phone: a bezel around a 390×844pt screen (an iPhone's logical size), scaled as a whole,
// so the lock screen and the app's real components are laid out at true phone size.
import type { CSSProperties, ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { AnswerBar, AnswerReceipt, ActionToolbar, DetailHeader, DetailsDisclosure, QuestionCard, type DetailAction } from "@/components/message-detail";
import { I18nProvider, createTranslator, type Locale } from "@/lib/i18n";
import type { ApiMessage } from "@/lib/types";
import { FONT, type Theme } from "./theme";

export const SCREEN_W = 390;
export const SCREEN_H = 844;
const BEZEL = 12;
export const PHONE_W = SCREEN_W + BEZEL * 2;
export const PHONE_H = SCREEN_H + BEZEL * 2;

export function Phone({ theme, style, children }: { theme: Theme; style?: CSSProperties; children: ReactNode }) {
  return (
    <div
      style={{
        position: "absolute",
        width: PHONE_W,
        height: PHONE_H,
        padding: BEZEL,
        borderRadius: 64,
        background: theme.phoneBody,
        boxShadow: theme.shadow,
        ...style,
      }}
    >
      <div style={{ position: "relative", width: SCREEN_W, height: SCREEN_H, borderRadius: 52, overflow: "hidden", isolation: "isolate" }}>
        {children}
        <div style={{ position: "absolute", top: 11, left: (SCREEN_W - 124) / 2, width: 124, height: 36, borderRadius: 18, background: "#000", zIndex: 50 }} />
      </div>
    </div>
  );
}

/** Time on the left (the lock screen leaves it out), signal, Wi-Fi and battery on the right. */
export function StatusBar({ color, time }: { color: string; time?: string }) {
  return (
    <div style={{ position: "absolute", inset: "0 0 auto 0", height: 54, zIndex: 40, color, fontFamily: FONT, pointerEvents: "none" }}>
      {time && <span style={{ position: "absolute", left: 50, top: 17, fontSize: 17, fontWeight: 600 }}>{time}</span>}
      {/* Signal, Wi-Fi and battery. */}
      <div style={{ position: "absolute", right: 30, top: 21, height: 13, display: "flex", alignItems: "flex-end", gap: 2 }}>
        {[5, 7.5, 10, 13].map((h) => (
          <i key={h} style={{ width: 3.5, height: h, borderRadius: 1, background: color }} />
        ))}
        <svg width="17" height="12" viewBox="0 0 17 12" style={{ marginLeft: 5, marginBottom: 0.5 }}>
          <path fill={color} d="M1.2 3.6a10.6 10.6 0 0 1 14.6 0l-1.5 1.6a8.4 8.4 0 0 0-11.6 0zM3.9 6.4a6.7 6.7 0 0 1 9.2 0l-1.5 1.6a4.5 4.5 0 0 0-6.2 0zM6.6 9.2a2.8 2.8 0 0 1 3.8 0L8.5 11.1z" />
        </svg>
        <div style={{ marginLeft: 5, width: 25, height: 12.5, borderRadius: 4, border: `1.2px solid ${color}`, opacity: 1, padding: 1.5, position: "relative", boxSizing: "border-box", borderColor: `color-mix(in srgb, ${color} 40%, transparent)` }}>
          <div style={{ width: "85%", height: "100%", borderRadius: 2, background: color }} />
        </div>
      </div>
    </div>
  );
}

/** A plain lock screen: a soft neutral wallpaper in the video's theme. */
export function LockScreen({ theme, date, time, children }: { theme: Theme; date: string; time: string; children?: ReactNode }) {
  const lock = theme.lock;
  return (
    <div style={{ position: "absolute", inset: 0, zIndex: 0, background: lock.wallpaper, color: lock.ink, fontFamily: FONT, textAlign: "center" }}>
      <StatusBar color={lock.ink} />
      <div style={{ marginTop: 74, fontSize: 19, fontWeight: 500, color: lock.inkSoft }}>{date}</div>
      <div style={{ fontSize: 96, lineHeight: 1, fontWeight: 600, letterSpacing: -3, marginTop: 2 }}>{time}</div>
      {children}
    </div>
  );
}

export interface Notif {
  key: string;
  app: string;
  title: string;
  body: string;
  when: string;
  icon: string;
}

/** An iOS-style banner on the lock screen. */
export function Notification({ theme, n, style }: { theme: Theme; n: Notif; style?: CSSProperties }) {
  const lock = theme.lock;
  return (
    <div
      style={{
        position: "absolute",
        left: 12,
        right: 12,
        textAlign: "left",
        background: lock.notif,
        border: `1px solid ${lock.notifBorder}`,
        boxShadow: lock.notifShadow,
        color: lock.title,
        borderRadius: 22,
        padding: "12px 14px",
        fontSize: 15,
        lineHeight: "20px",
        display: "flex",
        gap: 10,
        ...style,
      }}
    >
      <img src={n.icon} style={{ width: 38, height: 38, borderRadius: 9, flexShrink: 0, marginTop: 1 }} />
      <div style={{ minWidth: 0, flex: 1 }}>
        <div style={{ display: "flex", gap: 8 }}>
          <strong style={{ fontWeight: 600, flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{n.title}</strong>
          <span style={{ color: lock.when, fontSize: 13 }}>{n.when}</span>
        </div>
        <div style={{ color: lock.body, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{n.body}</div>
      </div>
    </div>
  );
}

/** Height of a banner, from how many lines its body wraps to (wide CJK characters count double). */
export function notificationHeight(n: Notif) {
  const units = [...n.body].reduce((sum, ch) => sum + (/[　-鿿가-힯＀-￯]/.test(ch) ? 1.9 : 1), 0);
  const lines = Math.min(2, Math.ceil(units / 36));
  return 24 + 20 + lines * 20;
}

/** The app's message screen for a question, open or answered: the client's own components. */
export function AppQuestion({ locale, dark, message, now }: { locale: Locale; dark: boolean; message: ApiMessage; now: number }) {
  const t = createTranslator(locale);
  const noop = () => {};
  const actions: DetailAction[] = [
    { key: "copy", label: t("common.copy"), onSelect: noop },
    { key: "share", label: t("detail.share"), onSelect: noop },
    { key: "unread", label: t("inbox.markUnread"), onSelect: noop },
    { key: "delete", label: t("common.delete"), onSelect: noop },
  ];
  const open = !message.answer;
  return (
    <div className={dark ? "dark" : undefined} style={{ position: "absolute", inset: 0 }}>
      <MemoryRouter>
        <I18nProvider initialLocale={locale}>
          <div
            className="bg-background text-foreground antialiased"
            style={{ position: "absolute", inset: 0, paddingTop: 54, overflow: "hidden", contain: "layout paint", fontFamily: FONT }}
          >
            <StatusBar color={dark ? "#fff" : "#000"} time="9:41" />
            <div className="mx-auto w-full max-w-lg px-4">
              <DetailHeader onMore={open ? noop : undefined} />
              <div className="space-y-3">
                <QuestionCard message={message} decrypted={null} decryptError="" now={now} />
                {/* The receipt checks expiry against the real clock, so only show it once answered. */}
                {!open && <AnswerReceipt message={message} deviceName="iPhone" />}
                <div className="px-1">
                  <DetailsDisclosure message={message} />
                </div>
              </div>
              {open ? (
                <AnswerBar message={message} now={now} answering="" autoFocusReply={false} onAnswer={async () => false} onHeight={noop} />
              ) : (
                <ActionToolbar actions={actions} onHeight={noop} />
              )}
            </div>
          </div>
        </I18nProvider>
      </MemoryRouter>
    </div>
  );
}

/** A fingertip: drifts in, presses (press 0→1→0) with a ripple. */
export function Finger({ x, y, opacity, press }: { x: number; y: number; opacity: number; press: number }) {
  return (
    <div style={{ position: "absolute", left: x - 28, top: y - 28, width: 56, height: 56, opacity, zIndex: 60, pointerEvents: "none" }}>
      <div
        style={{
          position: "absolute",
          inset: 0,
          borderRadius: "50%",
          border: "2px solid rgb(255 255 255 / 0.9)",
          transform: `scale(${1 + press * 0.9})`,
          opacity: press * 0.8,
        }}
      />
      <div
        style={{
          position: "absolute",
          inset: 0,
          borderRadius: "50%",
          background: "rgb(140 140 150 / 0.55)",
          border: "2px solid rgb(255 255 255 / 0.85)",
          boxShadow: "0 4px 14px rgb(0 0 0 / 0.25)",
          transform: `scale(${1 - press * 0.18})`,
        }}
      />
    </div>
  );
}
