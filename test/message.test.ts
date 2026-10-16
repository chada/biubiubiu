import { describe, expect, it } from "vitest";
import { isEmptyMessage, normalizeMessage, normalizeTarget } from "../workers/message";
import { topicForId } from "../workers/util";

describe("normalizeMessage", () => {
  it("reads a boolean-like markdown string next to a body as a flag", () => {
    for (const flag of ["true", "1", "TRUE"]) {
      const input = normalizeMessage({ body: "**hi**", markdown: flag });
      expect(input.body).toBe("**hi**");
      expect(input.markdown).toBe(true);
    }
    const off = normalizeMessage({ body: "plain", markdown: "false" });
    expect(off.body).toBe("plain");
    expect(off.markdown).toBe(false);
    // Without a body, a markdown string is still the content (Bark rule).
    expect(normalizeMessage({ markdown: "true" }).body).toBe("true");
  });

  it("applies defaults to an empty message", () => {
    expect(normalizeMessage({})).toEqual({
      title: "",
      subtitle: "",
      body: "",
      markdown: false,
      url: undefined,
      group: "default",
      icon: undefined,
      image: undefined,
      level: "active",
      badge: undefined,
      copy: undefined,
      action: undefined,
      notifId: undefined,
      isArchive: true,
      ttl: undefined,
      ciphertext: undefined,
      iv: undefined,
      delete: false,
    });
  });

  it("trims title, subtitle and group, and falls back to the default group", () => {
    const input = normalizeMessage({ title: "  Hi ", subtitle: " sub ", body: "  keep  ", group: "  vip  " });
    expect(input).toMatchObject({ title: "Hi", subtitle: "sub", body: "  keep  ", group: "vip" });
    expect(normalizeMessage({ group: "   " }).group).toBe("default");
    expect(normalizeMessage({ group: "" }).group).toBe("default");
  });

  it("accepts JSON booleans and numbers", () => {
    const input = normalizeMessage({ markdown: true, body: "**b**", isArchive: false, delete: true, badge: 3, ttl: 60.9 });
    expect(input).toMatchObject({ markdown: true, body: "**b**", isArchive: false, delete: true, badge: 3, ttl: 60 });
    expect(normalizeMessage({ markdown: 1, body: "x" })).toMatchObject({ markdown: true, body: "x" });
    expect(normalizeMessage({ markdown: false, body: "x" })).toMatchObject({ markdown: false, body: "x" });
    expect(normalizeMessage({ id: 42 }).notifId).toBe("42");
  });

  it("accepts Bark string params", () => {
    const input = normalizeMessage({ isArchive: "0", delete: "1", badge: "5", ttl: "3600", level: "time-sensitive" });
    expect(input).toMatchObject({ isArchive: false, delete: true, badge: 5, ttl: 3600, level: "timeSensitive" });
    expect(normalizeMessage({ isArchive: "true" }).isArchive).toBe(true);
    expect(normalizeMessage({ isArchive: "yes" }).isArchive).toBe(false);
    expect(normalizeMessage({ badge: "abc", ttl: "" })).toMatchObject({ badge: undefined, ttl: undefined });
  });

  it("uses a markdown string as the body", () => {
    expect(normalizeMessage({ markdown: "# Title", body: "ignored" })).toMatchObject({ markdown: true, body: "# Title" });
    expect(normalizeMessage({ markdown: "" })).toMatchObject({ markdown: true, body: "" });
  });

  it("treats an empty id as no id", () => {
    expect(normalizeMessage({ id: "" }).notifId).toBeUndefined();
    expect(normalizeMessage({ id: null }).notifId).toBeUndefined();
    expect(normalizeMessage({ id: "deploy" }).notifId).toBe("deploy");
  });

  it("normalizes the level", () => {
    expect(normalizeMessage({ level: "PASSIVE" }).level).toBe("passive");
    expect(normalizeMessage({ level: "timeSensitive" }).level).toBe("timeSensitive");
    expect(normalizeMessage({ level: "critical" }).level).toBe("critical");
    expect(normalizeMessage({ level: "loud" }).level).toBe("active");
  });

  it("keeps ciphertext and iv, including an empty iv", () => {
    expect(normalizeMessage({ ciphertext: "abc", iv: "1234567890123456" })).toMatchObject({
      ciphertext: "abc",
      iv: "1234567890123456",
    });
    expect(normalizeMessage({ ciphertext: "", iv: "" })).toMatchObject({ ciphertext: undefined, iv: "" });
  });

  it("drops empty optional strings", () => {
    const input = normalizeMessage({ url: "", icon: "", image: "", copy: "", action: "" });
    expect(input).toMatchObject({ url: undefined, icon: undefined, image: undefined, copy: undefined, action: undefined });
  });
});

describe("normalizeTarget", () => {
  it("prefers deviceKeys, then toGroup, then userId", () => {
    expect(normalizeTarget({ deviceKeys: ["a", 1], toGroup: "g", userId: "u" })).toEqual({ deviceKeys: ["a", "1"] });
    expect(normalizeTarget({ deviceKeys: [], toGroup: "g", userId: "u" })).toEqual({ toGroup: "g" });
    expect(normalizeTarget({ userId: "u" })).toEqual({ userId: "u" });
    expect(normalizeTarget({})).toEqual({});
  });
});

describe("isEmptyMessage", () => {
  it("flags a message with nothing to show", () => {
    expect(isEmptyMessage(normalizeMessage({}))).toBe(true);
    expect(isEmptyMessage(normalizeMessage({ body: " \n ", url: "https://example.com" }))).toBe(true);
    // delete without an id is an ordinary (empty) send.
    expect(isEmptyMessage(normalizeMessage({ delete: true }))).toBe(true);
  });

  it("accepts any of title, subtitle, body, markdown, ciphertext, or a delete by id", () => {
    for (const params of [
      { title: "t" },
      { subtitle: "s" },
      { body: "b" },
      { markdown: "**m**" },
      { ciphertext: "abc", iv: "1234567890123456" },
      { delete: "1", id: "n1" },
    ]) {
      expect(isEmptyMessage(normalizeMessage(params))).toBe(false);
    }
  });
});

describe("topicForId", () => {
  // Apple rejects a topic that is not decodable base64url (length 4n+1) with BadWebPushTopic.
  it("is always 32 base64url-safe chars, even for ids that would pass through", async () => {
    for (const id of ["biubiubiu-dogfood", "demo-weekly-1792123423782", "claude-dogfood", "x", "a".repeat(100)]) {
      const topic = await topicForId(id);
      expect(topic).toMatch(/^[0-9a-f]{32}$/);
      expect(await topicForId(id)).toBe(topic);
    }
    expect(await topicForId("a")).not.toBe(await topicForId("b"));
  });
});
