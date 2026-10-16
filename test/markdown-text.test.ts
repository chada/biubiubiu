import { describe, expect, it } from "vitest";
import { stripMarkdown } from "../app/lib/markdown-text";

describe("stripMarkdown", () => {
  it("removes emphasis, code and links", () => {
    expect(stripMarkdown("EU revenue on **Oct 12** is **$232k**")).toBe("EU revenue on Oct 12 is $232k");
    expect(stripMarkdown("*soft* and _also_ ~~gone~~ `npm test`")).toBe("soft and also gone npm test");
    expect(stripMarkdown("See [the dashboard](https://example.com/d)")).toBe("See the dashboard");
  });

  it("drops block markers and joins lines", () => {
    expect(stripMarkdown("# Deploy\n\n- step **one**\n> quoted\n```\ncode\n```")).toBe(
      "Deploy step one quoted code",
    );
  });

  it("leaves plain text and snake_case alone", () => {
    expect(stripMarkdown("2 * 3 = 6, file my_var_name.ts")).toBe("2 * 3 = 6, file my_var_name.ts");
  });
});
