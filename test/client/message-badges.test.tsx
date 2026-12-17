import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { MessageRow } from "@/components/inbox-list";
import { MessageArticle } from "@/components/message-detail";
import { createTranslator } from "@/lib/i18n";
import type { ApiMessage } from "@/lib/types";

const message: ApiMessage = {
  id: "plain", notif_id: null, title: "Title", subtitle: "", body: "Body", body_type: "text",
  url: null, group_name: "default", icon: null, image: null, level: "active", badge: null,
  copy_text: null, encrypted: 0, ciphertext: null, iv: null, created_at: Date.now(), read: 1, choices: null,
};

describe.each([
  ["detail", (message: ApiMessage) => <MessageArticle message={message} decrypted={null} decryptError="" />],
  ["inbox", (message: ApiMessage) => (
    <MemoryRouter>
      <MessageRow message={message} day="today" locale="en" open={false}
        onOpenChange={vi.fn()} onRead={vi.fn()} onDelete={vi.fn()} />
    </MemoryRouter>
  )],
] as const)("%s event badges", (_, render) => {
  it("omits the numeric zero when there are no badges", () => {
    expect(renderToStaticMarkup(render({ ...message, silenced: 0 }))).not.toContain(">0<");
  });

  it("shows the silenced badge even without a source or severity", () => {
    expect(renderToStaticMarkup(render({ ...message, silenced: 1 }))).toContain(createTranslator("en")("event.silenced"));
  });
});
