import { describe, expect, it } from "vitest";
import { eventDataText } from "../app/lib/event-data";
import { isQuestion } from "../app/lib/questions";
import type { ApiMessage } from "../app/lib/types";

describe("event data presentation", () => {
  it("formats serialized nested JSON for readable text display", () => {
    expect(eventDataText('{"status":"failed","context":{"attempt":2}}')).toBe(
      '{\n  "status": "failed",\n  "context": {\n    "attempt": 2\n  }\n}'
    );
  });

  it("keeps malformed input as plain text without evaluating it", () => {
    expect(eventDataText("<script>alert(1)</script>")).toBe("<script>alert(1)</script>");
  });

  it("keeps free-text and empty-choice questions in the Needs you flow", () => {
    expect(isQuestion({ choices: "[]" } as ApiMessage)).toBe(true);
    expect(isQuestion({ choices: null, allow_text: 1 } as ApiMessage)).toBe(true);
    expect(isQuestion({ choices: null, allow_text: 0 } as ApiMessage)).toBe(false);
  });
});
