// The app screens on the landing page, rendered at build time from the client's own
// components with sample messages, so the site never shows a stale screenshot.
// Built by site/build.mjs with Vite; strings for the sample messages come from site/src/i18n.
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { GroupChips, InboxActions, InboxList, InboxTitle } from "@/components/inbox-list";
import {
  ActionToolbar,
  AnswerBar,
  DetailHeader,
  DetailsDisclosure,
  MessageArticle,
  QuestionCard,
  type DetailAction,
} from "@/components/message-detail";
import { I18nProvider, createTranslator, type Locale } from "@/lib/i18n";
import { sectionInbox } from "@/lib/inbox";
import type { ApiMessage } from "@/lib/types";

/** Sample message texts for one locale (site/src/i18n/<lang>.mjs, shots.demo). */
export interface Demo {
  deploy: { title: string; body: string; choices: string[] };
  backup: { title: string; body: string };
  disk: { title: string; body: string };
  ci: { title: string; body: string };
  agent: { title: string; body: string };
  merge: { title: string; choices: string[] };
  ask: { title: string; body: string; choices: string[] };
}

export type Shot = "inbox" | "question" | "markdown" | "reply";

const MINUTE = 60_000;
const noop = () => {};

function message(fields: Partial<ApiMessage> & Pick<ApiMessage, "id" | "title" | "group_name" | "created_at">): ApiMessage {
  return {
    notif_id: null,
    subtitle: "",
    body: "",
    body_type: "text",
    url: null,
    icon: null,
    image: null,
    level: "active",
    badge: null,
    copy_text: null,
    encrypted: 0,
    ciphertext: null,
    iv: null,
    read: 1,
    ...fields,
  };
}

function messages(demo: Demo, now: number) {
  const deploy = message({
    id: "deploy",
    title: demo.deploy.title,
    body: demo.deploy.body,
    group_name: "deploy",
    created_at: now - 3 * MINUTE,
    read: 0,
    choices: JSON.stringify(demo.deploy.choices),
    passkey_choices: JSON.stringify(demo.deploy.choices.slice(-1)),
    deadline_at: now + 12 * MINUTE,
  });
  const ci = message({
    id: "ci",
    title: demo.ci.title,
    body: demo.ci.body,
    body_type: "markdown",
    url: "https://github.com/chada/biubiubiu/actions",
    group_name: "ci",
    created_at: now - 9 * MINUTE,
    read: 0,
  });
  // An agent's open question: two buttons, and a typed reply allowed (ask_human with allow_text).
  const ask = message({
    id: "ask",
    title: demo.ask.title,
    body: demo.ask.body,
    subtitle: "Claude Code",
    group_name: "agents",
    created_at: now - MINUTE,
    read: 0,
    choices: JSON.stringify(demo.ask.choices),
    allow_text: 1,
  });
  const list = [
    ci,
    message({ id: "backup", title: demo.backup.title, body: demo.backup.body, group_name: "backup", created_at: now - 47 * MINUTE, read: 0 }),
    message({ id: "disk", title: demo.disk.title, body: demo.disk.body, group_name: "alerts", level: "timeSensitive", created_at: now - 2 * 60 * MINUTE }),
    message({ id: "agent", title: demo.agent.title, body: demo.agent.body, group_name: "agents", created_at: now - 26 * 60 * MINUTE }),
    message({
      id: "merge",
      title: demo.merge.title,
      group_name: "agents",
      created_at: now - 27 * 60 * MINUTE,
      choices: JSON.stringify(demo.merge.choices),
      answer: demo.merge.choices[0],
      answered_at: now - 27 * 60 * MINUTE + 2 * MINUTE,
      answered_by: "iPhone",
    }),
  ];
  return { deploy, ci, ask, list };
}

function Screen({ locale, children }: { locale: Locale; children: ReactNode }) {
  return (
    <MemoryRouter>
      <I18nProvider initialLocale={locale}>
        {/* site.js adds .dark here, for the components' dark: variants. */}
        <div className="shot-root min-h-full bg-background text-foreground antialiased">
          <div className="mx-auto w-full max-w-lg px-4 pt-4">{children}</div>
        </div>
      </I18nProvider>
    </MemoryRouter>
  );
}

/** Renders each screen to static HTML for `locale`, as of `now`. */
export function renderShots(locale: Locale, demo: Demo, now = Date.now()): Record<Shot, string> {
  const t = createTranslator(locale);
  const { deploy, ci, ask, list } = messages(demo, now);
  const unread = [deploy, ...list].filter((m) => !m.read).length;
  const sections = sectionInbox(list, [deploy], now);
  const groups = [...new Set([deploy, ...list].map((m) => m.group_name))].sort();
  const actions: DetailAction[] = [
    { key: "copy", label: t("common.copy"), onSelect: noop },
    { key: "share", label: t("detail.share"), onSelect: noop },
    { key: "unread", label: t("inbox.markUnread"), onSelect: noop },
    { key: "delete", label: t("common.delete"), onSelect: noop },
  ];
  const html = (node: ReactNode) => renderToStaticMarkup(<Screen locale={locale}>{node}</Screen>);

  return {
    inbox: html(
      <>
        <InboxTitle unread={unread} needCount={sections.needsYou.length} actions={<InboxActions unread={unread} />} />
        <GroupChips groups={groups} filter="" />
        <InboxList sections={sections} />
      </>
    ),
    question: html(
      <>
        <DetailHeader onMore={noop} />
        <div className="space-y-3">
          <QuestionCard message={deploy} decrypted={null} decryptError="" now={now} />
          <div className="px-1">
            <DetailsDisclosure message={deploy} />
          </div>
        </div>
        <AnswerBar message={deploy} now={now} answering="" autoFocusReply={false} onAnswer={async () => false} onHeight={noop} />
      </>
    ),
    markdown: html(
      <>
        <DetailHeader />
        <MessageArticle message={{ ...ci, read: 1 }} decrypted={null} decryptError="" />
        <ActionToolbar actions={actions} onHeight={noop} />
      </>
    ),
    reply: html(
      <>
        <DetailHeader onMore={noop} />
        <div className="space-y-3">
          <QuestionCard message={ask} decrypted={null} decryptError="" now={now} />
          <div className="px-1">
            <DetailsDisclosure message={ask} />
          </div>
        </div>
        <AnswerBar message={ask} now={now} answering="" autoFocusReply={false} onAnswer={async () => false} onHeight={noop} />
      </>
    ),
  };
}
