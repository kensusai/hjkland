import { describe, expect, it } from "vitest";
import { commandId, type CommandId } from "../ids";
import { localDate } from "../localDate";
import { canGenerate, generateDailyChallenge, generateDrill } from "./generate";

const unlockedAll = new Set<CommandId>(
  ["w", "l", "x", "j", "dd", "$", "f"].map(commandId),
);
const unlockedNone = new Set<CommandId>();

describe("generateDailyChallenge (R13, R14)", () => {
  it("is deterministic: same date, same exercise", () => {
    const a = generateDailyChallenge(localDate("2026-07-11"), unlockedAll);
    const b = generateDailyChallenge(localDate("2026-07-11"), unlockedAll);
    expect(a).toEqual(b);
  });

  it("varies across dates (no identical challenge two days running)", () => {
    const days = [
      "2026-07-11",
      "2026-07-12",
      "2026-07-13",
      "2026-07-14",
      "2026-07-15",
    ].map((d) => generateDailyChallenge(localDate(d), unlockedAll));
    const buffers = new Set(days.map((r) => r?.exercise.initialBuffer));
    expect(buffers.size).toBeGreaterThan(1);
  });

  it("returns null when nothing is unlocked yet (R6)", () => {
    expect(
      generateDailyChallenge(localDate("2026-07-11"), unlockedNone),
    ).toBeNull();
    expect(canGenerate(unlockedNone)).toBe(false);
  });

  it("never generates an already-solved or trivial exercise", () => {
    for (let day = 1; day <= 28; day++) {
      const record = generateDailyChallenge(
        localDate(`2026-07-${String(day).padStart(2, "0")}`),
        unlockedAll,
      );
      expect(record).not.toBeNull();
      expect(record!.exercise.initialBuffer).not.toBe(
        record!.exercise.targetBuffer,
      );
      // domain.md 例外ケース: par の下限。1〜2打の即金お題は出さない
      expect(record!.exercise.par).toBeGreaterThanOrEqual(3);
    }
  });

  it("holds the par floor across a year of dailies and many drill seeds", () => {
    for (let month = 1; month <= 12; month++) {
      for (let day = 1; day <= 28; day++) {
        const record = generateDailyChallenge(
          localDate(
            `2026-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
          ),
          unlockedAll,
        );
        expect(record!.exercise.par).toBeGreaterThanOrEqual(3);
      }
    }
    for (let s = 0; s < 100; s++) {
      for (const ex of generateDrill({
        seed: `p${s}`,
        unlocked: unlockedAll,
      })) {
        expect(ex.par).toBeGreaterThanOrEqual(3);
      }
    }
  });
});

describe("generateDrill (R6, R19, P6)", () => {
  it("produces the requested count with only-unlocked templates", () => {
    const drill = generateDrill({ seed: "s", unlocked: unlockedAll });
    expect(drill).toHaveLength(5);
  });

  it("respects a reduced unlock set (R6)", () => {
    // Only f and x unlocked → only the f-jump and snipe templates qualify,
    // and both practice f.
    const drill = generateDrill({
      seed: "s",
      unlocked: new Set([commandId("f"), commandId("x")]),
      count: 8,
    });
    expect(drill).toHaveLength(8);
    for (const ex of drill) {
      const practiced = new Set(ex.practicedCommands);
      expect(practiced.has(commandId("f"))).toBe(true);
    }
  });

  it("weights weak commands higher (R19)", () => {
    // With dd weak, duplicate-line exercises should appear noticeably more
    // often than without weighting, across many seeds.
    const count = (weak: CommandId[] | undefined) => {
      let hits = 0;
      for (let s = 0; s < 200; s++) {
        const [ex] = generateDrill({
          seed: `w${s}`,
          unlocked: unlockedAll,
          weakCommands: weak,
          count: 1,
        });
        if (ex!.practicedCommands.includes(commandId("dd"))) hits++;
      }
      return hits;
    };
    const unweighted = count(undefined);
    const weighted = count([commandId("dd")]);
    expect(weighted).toBeGreaterThan(unweighted);
  });

  it("covers distinct drill types in one session when enough are unlocked", () => {
    const allArea2 = new Set<CommandId>(
      ["h", "j", "k", "l", "x", "0", "w", "f", "$", "dd", "p", "G", "ciw"].map(
        commandId,
      ),
    );
    for (let s = 0; s < 20; s++) {
      const drill = generateDrill({ seed: `v${s}`, unlocked: allArea2 });
      const kinds = new Set(drill.map((ex) => ex.practicedCommands.join(",")));
      // 9 templates usable, 5 exercises → all five must be different types
      expect(kinds.size).toBe(5);
    }
  });

  it("is reproducible for the same seed", () => {
    const a = generateDrill({ seed: "same", unlocked: unlockedAll });
    const b = generateDrill({ seed: "same", unlocked: unlockedAll });
    expect(a).toEqual(b);
  });
});

describe("canGenerate (R6)", () => {
  it("is true once some template's commands are all unlocked", () => {
    expect(canGenerate(unlockedAll)).toBe(true);
    // x alone unlocks nothing: every template needs a motion as well
    expect(canGenerate(new Set([commandId("x")]))).toBe(false);
  });
});

describe("duplicate-line drills stay honest", () => {
  it("never leaves a second repeated line that deleting cannot clear", () => {
    const unlocked = new Set<CommandId>(["j", "dd"].map(commandId));
    for (let seed = 0; seed < 300; seed++) {
      for (const exercise of generateDrill({ seed: String(seed), unlocked })) {
        const target = exercise.targetBuffer.split("\n");
        expect(
          target.some((line, i) => i > 0 && line === target[i - 1]),
          `seed ${seed}: ${JSON.stringify(exercise.targetBuffer)}`,
        ).toBe(false);
      }
    }
  });
});
