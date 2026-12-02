// @vitest-environment jsdom
/**
 * What each screen does with a finished attempt: the rules live in core, but
 * the ORDER and ONCE-ness of applying them is screen wiring — XP paid once,
 * the lesson cleared and the streak extended on the last ride only, the
 * daily record frozen and flagged.
 */
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { areas } from "../core/curriculum/areas";
import { unlockedCommands } from "../core/curriculum/curriculum";
import { generateDailyChallenge } from "../core/generation/generate";
import { localDate } from "../core/localDate";
import type { Attempt } from "../core/practice/attempt";
import type { DailyChallengeRecord, ProgressStore } from "../core/ports";
import { initialProfile, type Profile } from "../core/profile";
import { DailyScreen } from "./DailyScreen";
import { lastFakeEngine, resetFakeEngines } from "./fakeVimEngine";
import { LessonScreen } from "./LessonScreen";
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
  playLessonComplete: () => {},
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
  resetFakeEngines();
  localStorage.clear();
});

const clock = { now: () => new Date("2026-12-01T12:00:00") };
const today = localDate("2026-12-01");

function mount(
  ui: React.ReactNode,
  profile: Profile,
  daily: DailyChallengeRecord | null = null,
) {
  const appended: Attempt[] = [];
  const savedDaily: DailyChallengeRecord[] = [];
  const progressStore: ProgressStore = {
    loadProfile: () => Promise.resolve(profile),
    saveProfile: () => Promise.resolve(),
    appendAttempt: (attempt) => {
      appended.push(attempt);
      return Promise.resolve();
    },
    loadAttempts: () => Promise.resolve([]),
    loadDailyChallenge: () => Promise.resolve(daily),
    saveDailyChallenge: (record) => {
      savedDaily.push(record);
      return Promise.resolve();
    },
    exportJson: () => Promise.resolve("{}"),
    importJson: () => Promise.resolve(),
  };
  const appStore = createAppStore(progressStore, clock, profile);
  render(<StoreProvider store={appStore}>{ui}</StoreProvider>);
  return { appStore, appended, savedDaily };
}

/** Clear the exercise on screen in one key. */
function clearWith(target: string) {
  act(() => {
    lastFakeEngine().pressKey("x");
    lastFakeEngine().changeBuffer(target);
  });
}

describe("LessonScreen", () => {
  const lesson = areas[0]!.lessons[0]!;

  it("clears the lesson, pays its XP and extends the streak only on the last ride", () => {
    const { appStore, appended } = mount(
      <LessonScreen areaIndex={0} lessonIndex={0} />,
      initialProfile,
    );
    lesson.exercises.forEach((exercise, i) => {
      clearWith(exercise.targetBuffer);
      const profile = appStore.getState().profile;
      const isLast = i === lesson.exercises.length - 1;
      expect(
        profile.lessonClears[lesson.id] !== undefined,
        `ride ${i + 1}`,
      ).toBe(isLast);
      expect(profile.streak.current, `ride ${i + 1}`).toBe(isLast ? 1 : 0);
      if (!isLast) {
        act(() => screen.getByRole("button", { name: /次のライド/ }).click());
      }
    });
    expect(appended).toHaveLength(lesson.exercises.length);
    expect([...unlockedCommands(appStore.getState().profile, areas)]).toEqual(
      lesson.unlocks,
    );
  });

  it("pays an exercise's XP once: a repeat clear earns nothing", () => {
    const { appStore } = mount(
      <LessonScreen areaIndex={0} lessonIndex={0} />,
      initialProfile,
    );
    const first = lesson.exercises[0]!;
    clearWith(first.targetBuffer);
    const afterFirst = appStore.getState().profile.xp;
    expect(afterFirst).toBeGreaterThan(0);
    // (the side panel and the result dialog both offer it; either retries)
    act(() =>
      screen.getAllByRole("button", { name: "もう一回乗る" })[0]!.click(),
    );
    clearWith(first.targetBuffer);
    expect(appStore.getState().profile.xp).toBe(afterFirst);
  });
});

describe("DailyScreen", () => {
  // Area 1 cleared → enough unlocked for a daily to exist.
  const profile: Profile = {
    ...initialProfile,
    lessonClears: Object.fromEntries(
      areas[0]!.lessons.map((l) => [
        l.id,
        { clearedAt: new Date("2026-11-01T12:00:00") },
      ]),
    ),
  };
  const expected = generateDailyChallenge(
    today,
    unlockedCommands(profile, areas),
  )!;

  it("freezes today's record on first open, then pays XP once and extends the streak", async () => {
    const { appStore, savedDaily } = mount(<DailyScreen />, profile);
    await screen.findByText(expected.exercise.title);
    await waitFor(() => lastFakeEngine()); // mounted in an effect
    expect(savedDaily).toEqual([expected]); // frozen before play (R13)

    clearWith(expected.exercise.targetBuffer);
    const afterFirst = appStore.getState().profile;
    expect(afterFirst.xp).toBeGreaterThan(profile.xp);
    expect(afterFirst.streak.current).toBe(1);
    expect(savedDaily.at(-1)).toMatchObject({ xpGranted: true }); // R15

    act(() => screen.getByRole("button", { name: "ベスト更新を狙う" }).click());
    clearWith(expected.exercise.targetBuffer);
    expect(appStore.getState().profile.xp).toBe(afterFirst.xp);
  });

  it("plays the stored record as is when the day's challenge already exists", async () => {
    const stored = { ...expected, xpGranted: true };
    const { appStore, savedDaily } = mount(<DailyScreen />, profile, stored);
    await screen.findByText(stored.exercise.title);
    await waitFor(() => lastFakeEngine()); // mounted in an effect
    expect(savedDaily).toEqual([]); // nothing to freeze again
    clearWith(stored.exercise.targetBuffer);
    expect(appStore.getState().profile.xp).toBe(profile.xp); // already paid today
  });
});
