// @vitest-environment jsdom
/**
 * DrillScreen wiring around the player: difficulty aids and the states the
 * player can get stuck in. The engine is the shared fake; nothing here types keys.
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { areas } from "../core/curriculum/areas";
import type { ProgressStore } from "../core/ports";
import { initialProfile, type Profile } from "../core/profile";
import { DrillScreen } from "./DrillScreen";
import { createAppStore } from "./store";
import { StoreProvider } from "./storeContext";

vi.mock(
  "../vim/codeMirrorVimEngine",
  async () => (await import("./fakeVimEngine")).fakeEngineModule,
);
vi.mock("./sound", () => ({
  isMuted: () => true,
  toggleMuted: () => true,
  playClear: () => {},
  isBgmMuted: () => true,
  toggleBgm: () => true,
  startBgm: () => {},
  stopBgm: () => {},
}));
vi.mock("../backup/gistBackup", () => ({
  isBackupConfigured: () => false,
  pushBackup: () => Promise.resolve(),
}));

afterEach(() => {
  cleanup();
  localStorage.clear();
});

/** Area 1 cleared: enough commands unlocked for every basic drill template. */
const area1Cleared: Profile = {
  ...initialProfile,
  lessonClears: Object.fromEntries(
    areas[0]!.lessons.map((l) => [
      l.id,
      { clearedAt: new Date("2026-07-01T12:00:00") },
    ]),
  ),
};

function renderDrill(overrides: Partial<ProgressStore> = {}) {
  const progressStore: ProgressStore = {
    loadProfile: () => Promise.resolve(area1Cleared),
    saveProfile: () => Promise.resolve(),
    appendAttempt: () => Promise.resolve(),
    loadAttempts: () => Promise.resolve([]),
    loadDailyChallenge: () => Promise.resolve(null),
    saveDailyChallenge: () => Promise.resolve(),
    exportJson: () => Promise.resolve("{}"),
    importJson: () => Promise.resolve(),
    ...overrides,
  };
  const clock = { now: () => new Date("2026-12-01T12:00:00") };
  const appStore = createAppStore(progressStore, clock, area1Cleared);
  render(
    <StoreProvider store={appStore}>
      <DrillScreen />
    </StoreProvider>,
  );
  return appStore;
}

describe("DrillScreen", () => {
  it("shows the ride's hint on normal difficulty", async () => {
    renderDrill();
    expect(await screen.findByText(/💡/)).toBeDefined();
  });

  it("hides the hint on hard difficulty, like lessons and the daily do", async () => {
    localStorage.setItem("hjkland-difficulty", "hard");
    renderDrill();
    await screen.findByText(/ライドチケット/);
    expect(screen.queryByText(/💡/)).toBeNull();
  });

  it("offers a way back when the attempt history cannot be loaded", async () => {
    const appStore = renderDrill({
      loadAttempts: () => Promise.reject(new Error("corrupt attempt record")),
    });
    await screen.findByText(/読み込めませんでした/);
    screen.getByRole("button", { name: "パークへ" }).click();
    expect(appStore.getState().route).toEqual({ screen: "home" });
  });
});
