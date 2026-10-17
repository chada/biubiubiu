import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hiddenIds, scheduleDelete, undoDelete } from "../app/lib/deferred-deletes";

/** Lets the commit promise chain settle under fake timers. */
const settle = () => vi.advanceTimersByTimeAsync(0);

describe("deferred deletes", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("hides at once and cancels on undo", async () => {
    const commit = vi.fn(async () => true);
    scheduleDelete("a", commit, 5000);
    expect(hiddenIds().has("a")).toBe(true);
    expect(undoDelete("a")).toBe(true);
    expect(hiddenIds().has("a")).toBe(false);
    await vi.advanceTimersByTimeAsync(6000);
    expect(commit).not.toHaveBeenCalled();
    expect(undoDelete("a")).toBe(false);
  });

  it("commits after the window and stays hidden when it worked", async () => {
    const commit = vi.fn(async () => true);
    scheduleDelete("b", commit, 5000);
    await vi.advanceTimersByTimeAsync(4999);
    expect(commit).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await settle();
    expect(commit).toHaveBeenCalledTimes(1);
    expect(hiddenIds().has("b")).toBe(true);
    expect(undoDelete("b")).toBe(false);
  });

  it("shows the row again when the delete fails", async () => {
    scheduleDelete("c", async () => false, 5000);
    scheduleDelete("d", () => Promise.reject(new Error("offline")), 5000);
    await vi.advanceTimersByTimeAsync(5000);
    await settle();
    expect(hiddenIds().has("c")).toBe(false);
    expect(hiddenIds().has("d")).toBe(false);
  });
});
