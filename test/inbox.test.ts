import { describe, expect, it } from "vitest";
import { dayKey, deadlineTone, groupHue, groupInitial, sectionInbox, timeLeft, GROUP_HUES } from "../app/lib/inbox";
import type { ApiMessage } from "../app/lib/types";

// Local-calendar times, so the tests hold in any time zone.
const NOW = new Date(2026, 9, 16, 10, 0).getTime();
const at = (day: number, hour: number) => new Date(2026, 9, day, hour, 0).getTime();

function message(id: string, created: number, extra: Partial<ApiMessage> = {}): ApiMessage {
  return {
    id,
    notif_id: null,
    title: id,
    subtitle: "",
    body: "",
    body_type: "text",
    url: null,
    group_name: "default",
    icon: null,
    image: null,
    level: "active",
    badge: null,
    copy_text: null,
    encrypted: 0,
    ciphertext: null,
    iv: null,
    created_at: created,
    read: 0,
    choices: null,
    ...extra,
  };
}

const question = (id: string, created: number, extra: Partial<ApiMessage> = {}) =>
  message(id, created, { choices: '["Yes","No"]', answer: null, deadline_at: null, ...extra });

describe("dayKey", () => {
  it("buckets by local calendar day", () => {
    expect(dayKey(at(16, 0), NOW)).toBe("today");
    expect(dayKey(at(15, 23), NOW)).toBe("yesterday");
    expect(dayKey(at(15, 0), NOW)).toBe("yesterday");
    expect(dayKey(at(10, 0), NOW)).toBe("week");
    expect(dayKey(at(9, 23), NOW)).toBe("earlier");
  });
});

describe("sectionInbox", () => {
  it("pins open questions, soonest deadline first, and groups the rest by day", () => {
    const sections = sectionInbox(
      [
        message("plain-today", at(16, 9)),
        question("no-deadline", at(16, 8)),
        question("due-later", at(15, 9), { deadline_at: NOW + 3_600_000 }),
        question("due-soon", at(14, 9), { deadline_at: NOW + 60_000 }),
        question("answered", at(16, 7), { answer: "Yes" }),
        question("expired", at(15, 8), { deadline_at: NOW - 1 }),
        message("old", at(1, 9)),
      ],
      [],
      NOW
    );
    expect(sections.needsYou.map((m) => m.id)).toEqual(["due-soon", "due-later", "no-deadline"]);
    expect(sections.days.map((d) => [d.key, d.messages.map((m) => m.id)])).toEqual([
      ["today", ["plain-today", "answered"]],
      ["yesterday", ["expired"]],
      ["earlier", ["old"]],
    ]);
  });

  it("adds open questions fetched separately, without duplicates", () => {
    const shared = question("shared", at(16, 9));
    const older = question("older", at(1, 9));
    const sections = sectionInbox([shared, message("plain", at(16, 8))], [shared, older], NOW);
    expect(sections.needsYou.map((m) => m.id)).toEqual(["shared", "older"]);
    expect(sections.days).toEqual([{ key: "today", messages: [expect.objectContaining({ id: "plain" })] }]);
  });
});

describe("groups", () => {
  it("gives each group a stable colour in range", () => {
    expect(groupHue("ci")).toBe(groupHue("ci"));
    for (const name of ["default", "ci", "agents", "backups", "日本語"]) {
      expect(groupHue(name)).toBeGreaterThanOrEqual(0);
      expect(groupHue(name)).toBeLessThan(GROUP_HUES);
    }
  });

  it("uses the first character, uppercased", () => {
    expect(groupInitial("agents")).toBe("A");
    expect(groupInitial(" 部署")).toBe("部");
    expect(groupInitial("")).toBe("?");
  });
});

describe("timeLeft", () => {
  it("rounds up and flags the last five minutes", () => {
    expect(timeLeft(NOW + 30_000, NOW)).toEqual({ value: 1, unit: "minute", urgent: true });
    expect(timeLeft(NOW + 8 * 60_000, NOW)).toEqual({ value: 8, unit: "minute", urgent: false });
    expect(timeLeft(NOW + 90 * 60_000, NOW)).toEqual({ value: 2, unit: "hour", urgent: false });
    expect(timeLeft(NOW + 3 * 86_400_000, NOW)).toEqual({ value: 3, unit: "day", urgent: false });
    expect(timeLeft(NOW, NOW)).toBeNull();
  });

  it("is loud only close to the deadline", () => {
    const tone = (ms: number) => deadlineTone(timeLeft(NOW + ms, NOW)!);
    expect(tone(3 * 60_000)).toBe("urgent");
    expect(tone(40 * 60_000)).toBe("soon");
    expect(tone(3 * 3_600_000)).toBe("later");
  });
});
