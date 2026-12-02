// @vitest-environment jsdom
/**
 * The save-failure notice: a write that fails must become visible, because
 * the screen otherwise keeps showing progress that is not on disk.
 */
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ProgressStore } from "../core/ports";
import { initialProfile } from "../core/profile";
import { SaveFailedNotice } from "./Notices";
import { createAppStore } from "./store";
import { StoreProvider } from "./storeContext";

vi.mock("../backup/gistBackup", () => ({
  isBackupConfigured: () => false,
  pushBackup: () => Promise.resolve(),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const progressStore = (saveProfile: () => Promise<void>): ProgressStore => ({
  loadProfile: () => Promise.resolve(initialProfile),
  saveProfile,
  appendAttempt: () => Promise.resolve(),
  loadAttempts: () => Promise.resolve([]),
  loadDailyChallenge: () => Promise.resolve(null),
  saveDailyChallenge: () => Promise.resolve(),
  exportJson: () => Promise.resolve("{}"),
  importJson: () => Promise.resolve(),
});
const clock = { now: () => new Date("2026-12-01T12:00:00") };

function renderWith(saveProfile: () => Promise<void>) {
  const appStore = createAppStore(
    progressStore(saveProfile),
    clock,
    initialProfile,
  );
  render(
    <StoreProvider store={appStore}>
      <SaveFailedNotice />
    </StoreProvider>,
  );
  return appStore;
}

describe("SaveFailedNotice", () => {
  it("stays hidden while saves succeed", async () => {
    const appStore = renderWith(() => Promise.resolve());
    await act(async () => {
      appStore.getState().setProfile({ ...initialProfile, xp: 10 });
    });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("tells the player to reload once a save fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const appStore = renderWith(() =>
      Promise.reject(new Error("QuotaExceededError")),
    );
    await act(async () => {
      appStore.getState().setProfile({ ...initialProfile, xp: 10 });
    });
    expect(screen.getByRole("alert").textContent).toMatch(
      /保存できませんでした.*QuotaExceededError.*再読み込み/,
    );
  });
});
