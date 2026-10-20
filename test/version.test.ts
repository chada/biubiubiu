import { describe, expect, it } from "vitest";
import { compareVersions } from "../app/lib/version";

describe("compareVersions", () => {
  it("orders versions numerically, not as strings", () => {
    expect(compareVersions("0.10.0", "0.9.3")).toBe(1);
    expect(compareVersions("0.1.0", "0.1.1")).toBe(-1);
    expect(compareVersions("1.0.0", "0.99.99")).toBe(1);
  });

  it("ignores a leading v", () => {
    expect(compareVersions("v0.2.0", "0.2.0")).toBe(0);
  });

  it("returns null for anything that isn't x.y.z", () => {
    expect(compareVersions("0.2.0-beta.1", "0.2.0")).toBeNull();
    expect(compareVersions("main", "0.2.0")).toBeNull();
  });
});
