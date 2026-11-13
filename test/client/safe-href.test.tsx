import { describe, expect, it } from "vitest";
import { safeHref } from "../../app/lib/utils";

describe("safeHref", () => {
  it.each([
    "https://example.com/a?b=1#c", "http://example.com", "HTTPS://EXAMPLE.COM", "mailto:me@example.com",
    "/inbox", "#top", "relative/path", "?q=1", "//cdn.example.com/x",
  ])("allows %s", (url) => expect(safeHref(url)).toBe(url));

  it.each([
    "javascript:alert(1)", "JaVaScRiPt:alert(1)", "  javascript:alert(1)", "\u0001javascript:alert(1)",
    "java\tscript:alert(1)", "java\nscript:alert(1)", "data:text/html,<script>1</script>", "vbscript:msgbox(1)",
    "file:///etc/passwd", "blob:https://example.com/x", "", "   ",
  ])("rejects %j", (url) => expect(safeHref(url)).toBeNull());

  it("drops leading whitespace from allowed URLs", () => {
    expect(safeHref("  https://example.com")).toBe("https://example.com");
  });
});
