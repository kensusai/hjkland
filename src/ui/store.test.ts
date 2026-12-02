/**
 * App store ↔ cloud backup wiring (ADR-0008). The debounced auto-push must
 * stay off after a failed boot restore: the local store is empty at that
 * point, so pushing it would replace the good snapshot with a blank one.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commandId, exerciseId } from "../core/ids";
import { localDate } from "../core/localDate";
import type { DailyChallengeRecord, ProgressStore } from "../core/ports";
import type { Attempt } from "../core/practice/attempt";
import { initialProfile } from "../core/profile";
import { createAppStore } from "./store";

const gist = vi.hoisted(() => ({
  pushBackup: vi.fn<(json: string) => Promise<void>>(() => Promise.resolve()),
}));

vi.mock("../backup/gistBackup", () => ({
  isBackupConfigured: () => true,
  pushBackup: gist.pushBackup,
}));

const progressStore: ProgressStore = {
  loadProfile: () => Promise.resolve(initialProfile),
  saveProfile: () => Promise.resolve(),
  appendAttempt: () => Promise.resolve(),
  loadAttempts: () => Promise.resolve([]),
  loadDailyChallenge: () => Promise.resolve(null),
  saveDailyChallenge: () => Promise.resolve(),
  exportJson: () => Promise.resolve("{}"),
  importJson: () => Promise.resolve(),
};
const clock = { now: () => new Date("2026-12-01T12:00:00") };
const played = { ...initialProfile, xp: 10 };
const exercise = {
  id: exerciseId("s1-l1-e1"),
  title: "t",
  initialBuffer: "ab",
  targetBuffer: "b",
  par: 1,
  practicedCommands: [commandId("x")],
};
const attempt: Attempt = {
  exerciseId: exercise.id,
  source: "lesson",
  playedAt: new Date("2026-12-01T12:00:00"),
  result: "cleared",
  keystrokes: 1,
  medal: "gold",
  practicedCommands: exercise.practicedCommands,
  durationMs: 0,
};
const dailyRecord: DailyChallengeRecord = {
  date: localDate("2026-12-01"),
  seed: "daily-2026-12-01",
  exercise,
  xpGranted: false,
};

beforeEach(() => {
  vi.useFakeTimers();
  gist.pushBackup.mockClear();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("auto backup", () => {
  it("pushes once progress changes settle", async () => {
    const appStore = createAppStore(progressStore, clock, initialProfile);
    appStore.getState().setProfile(played);
    await vi.advanceTimersByTimeAsync(5000);
    expect(gist.pushBackup).toHaveBeenCalledTimes(1);
  });

  it("never pushes while suspended by a failed restore", async () => {
    const appStore = createAppStore(progressStore, clock, initialProfile, {
      status: "suspended",
      reason: "GitHub API エラー (500)",
    });
    appStore.getState().setProfile(played);
    await vi.advanceTimersByTimeAsync(5000);
    expect(gist.pushBackup).not.toHaveBeenCalled();
  });

  it("pushes again once the owner resumes it", async () => {
    const appStore = createAppStore(progressStore, clock, initialProfile, {
      status: "suspended",
      reason: "offline",
    });
    appStore.getState().resumeBackupSync();
    appStore.getState().setProfile(played);
    await vi.advanceTimersByTimeAsync(5000);
    expect(gist.pushBackup).toHaveBeenCalledTimes(1);
  });
});

describe("save failures", () => {
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  const quotaExceeded = () => Promise.reject(new Error("QuotaExceededError"));

  it("surfaces a failed profile save instead of dropping it", async () => {
    const appStore = createAppStore(
      { ...progressStore, saveProfile: quotaExceeded },
      clock,
      initialProfile,
    );
    appStore.getState().setProfile(played);
    await vi.advanceTimersByTimeAsync(0);
    expect(appStore.getState().saveFailure).toBe("QuotaExceededError");
  });

  it("surfaces failed attempt and daily-record writes made by screens", async () => {
    for (const failing of ["appendAttempt", "saveDailyChallenge"] as const) {
      const appStore = createAppStore(
        { ...progressStore, [failing]: quotaExceeded },
        clock,
        initialProfile,
      );
      const { store } = appStore.getState();
      // Screens fire these without awaiting: the write must settle quietly
      // and leave the failure in the store for the notice to show.
      await (failing === "appendAttempt"
        ? store.appendAttempt(attempt)
        : store.saveDailyChallenge(dailyRecord));
      expect(appStore.getState().saveFailure, failing).toBe(
        "QuotaExceededError",
      );
    }
  });

  it("reports nothing while saves succeed", async () => {
    const appStore = createAppStore(progressStore, clock, initialProfile);
    appStore.getState().setProfile(played);
    await appStore.getState().store.appendAttempt(attempt);
    await vi.advanceTimersByTimeAsync(0);
    expect(appStore.getState().saveFailure).toBeNull();
  });
});
