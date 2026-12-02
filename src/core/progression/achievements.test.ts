import { describe, expect, it } from "vitest";
import { achievementId, exerciseId, lessonId } from "../ids";
import { initialProfile, type Profile } from "../profile";
import { areas } from "../curriculum/areas";
import { achievementDefs, evaluateAchievements } from "./achievements";
import { beltForLevel } from "./belt";
import { requiredXpForLevel } from "./xp";

const now = new Date("2026-07-11T20:00:00");

describe("evaluateAchievements (R18)", () => {
  it("unlocks nothing on a fresh profile", () => {
    const { profile, newlyUnlocked } = evaluateAchievements(
      initialProfile,
      now,
    );
    expect(newlyUnlocked).toEqual([]);
    expect(profile).toBe(initialProfile);
  });

  it("unlocks satisfied achievements exactly once", () => {
    const withLesson: Profile = {
      ...initialProfile,
      lessonClears: { [lessonId("s1-l1-x")]: { clearedAt: now } },
    };
    const first = evaluateAchievements(withLesson, now);
    expect(first.newlyUnlocked.map((d) => d.id)).toEqual([
      achievementId("first-lesson"),
    ]);
    expect(
      first.profile.achievements[achievementId("first-lesson")]?.unlockedAt,
    ).toBe(now);
    // Second evaluation: already recorded, nothing new (R18: 取り消されない).
    const second = evaluateAchievements(first.profile, new Date());
    expect(second.newlyUnlocked).toEqual([]);
    expect(second.profile).toBe(first.profile);
  });

  it("unlocks medal- and streak-based achievements", () => {
    const strong: Profile = {
      ...initialProfile,
      exerciseBests: {
        [exerciseId("daily-2026-07-11")]: { medal: "gold", keystrokes: 3 },
      },
      streak: { current: 7, longest: 7, lastActiveDate: null, freezes: 0 },
    };
    const { newlyUnlocked } = evaluateAchievements(strong, now);
    const ids = newlyUnlocked.map((d) => d.id);
    expect(ids).toContain(achievementId("first-gold"));
    expect(ids).toContain(achievementId("streak-7"));
    expect(ids).toContain(achievementId("daily-debut"));
    expect(ids).not.toContain(achievementId("streak-30"));
  });
});

describe("each achievement's own condition", () => {
  const unlockedBy = (profile: Profile) =>
    evaluateAchievements(profile, now).newlyUnlocked.map((d) => d.id);
  const golds = (n: number): Profile["exerciseBests"] =>
    Object.fromEntries(
      Array.from({ length: n }, (_, i) => [
        exerciseId(`ex-${i}`),
        { medal: "gold" as const, keystrokes: 3 },
      ]),
    );

  it("golds-10 needs ten perfect rides", () => {
    const id = achievementId("golds-10");
    expect(
      unlockedBy({ ...initialProfile, exerciseBests: golds(9) }),
    ).not.toContain(id);
    expect(
      unlockedBy({ ...initialProfile, exerciseBests: golds(10) }),
    ).toContain(id);
  });

  it("streak-30 looks at the longest streak, not the current one", () => {
    const streak = {
      current: 1,
      longest: 30,
      lastActiveDate: null,
      freezes: 0,
    };
    expect(unlockedBy({ ...initialProfile, streak })).toContain(
      achievementId("streak-30"),
    );
  });

  it("stage1-master needs every lesson of the first area", () => {
    const id = achievementId("stage1-master");
    const lessons = areas[0]!.lessons;
    const clears = (n: number) =>
      Object.fromEntries(
        lessons.slice(0, n).map((l) => [l.id, { clearedAt: now }]),
      );
    expect(
      unlockedBy({
        ...initialProfile,
        lessonClears: clears(lessons.length - 1),
      }),
    ).not.toContain(id);
    expect(
      unlockedBy({ ...initialProfile, lessonClears: clears(lessons.length) }),
    ).toContain(id);
  });

  it("level-5 unlocks at the level whose passport is the monthly pass", () => {
    const id = achievementId("level-5");
    const def = achievementDefs.find((d) => d.id === id)!;
    const xp = requiredXpForLevel(5);
    expect(unlockedBy({ ...initialProfile, xp: xp - 1 })).not.toContain(id);
    expect(unlockedBy({ ...initialProfile, xp })).toContain(id);
    // The name promises the pass the player holds at that level (belt.ts).
    expect(def.name).toBe(`${beltForLevel(5)}級`);
  });
});
