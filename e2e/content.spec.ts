/**
 * Full-content verification: replays EVERY authored exercise's 模範解答 — and
 * a sample of generated drills — in a real browser with REAL key events,
 * engine-direct. This is the browser-side complement of
 * src/vim/areaContent.test.ts and generatedContent.test.ts: display-line j/k,
 * R overtype and the / ? search dialog cannot be driven in jsdom, so those
 * exercises are only provable here. Per exercise it asserts that
 *   - the solution reaches the target buffer, and
 *   - the keys the ENGINE counted (R2) equal `par` (domain.md P4) — i.e. the
 *     お手本 is exactly what the player's counter will show.
 */
import { expect, test, type Page } from "@playwright/test";

interface Replayable {
  id: string;
  initial: string;
  target: string;
  par: number;
  solution: string[] | null;
}

/** Solution tokens that are not a single printable key for page.keyboard. */
const KEYMAP: Record<string, string> = {
  "<Esc>": "Escape",
  "<CR>": "Enter",
  " ": "Space",
  "<C-v>": "Control+v",
};

/** The page's module graph is the dev server's: import the engine and the
 * content straight from source and keep them on `window` for the replay. */
async function mountEngine(page: Page): Promise<void> {
  await page.goto("/");
  await page.evaluate(async () => {
    const enginePath = "/src/vim/codeMirrorVimEngine.ts";
    const { createCodeMirrorVimEngine } = await import(
      /* @vite-ignore */ enginePath
    );
    const host = document.createElement("div");
    document.body.appendChild(host);
    const engine = createCodeMirrorVimEngine(host);
    const harness = { engine, counted: 0 };
    engine.onKeystroke(() => (harness.counted += 1));
    Object.assign(window, { __harness: harness });
  });
}

/** Wait until focus is back in the buffer after an Ex / search command. The
 * panel hands focus back asynchronously after Enter; keys sent before that
 * land in the old panel instead of the next exercise. (The panel element
 * itself may stay to show a message, so focus is the signal.) */
async function focusBackInBuffer(page: Page): Promise<void> {
  await page.waitForFunction(
    () => document.activeElement?.classList.contains("cm-content") === true,
  );
}

async function replay(page: Page, exercises: Replayable[]): Promise<string[]> {
  const failures: string[] = [];
  for (const exercise of exercises) {
    if (!exercise.solution) {
      failures.push(`${exercise.id}: no recorded solution`);
      continue;
    }
    await page.evaluate((initial) => {
      const { __harness: harness } = window as unknown as {
        __harness: {
          engine: { reset(b: string): void; focus(): void };
          counted: number;
        };
      };
      harness.engine.reset(initial);
      harness.engine.focus();
      harness.counted = 0;
    }, exercise.initial);
    for (const token of exercise.solution) {
      if (token.startsWith(":")) {
        // An Ex command is typed as its characters plus Enter. The command
        // line is a panel that takes focus after ":"; on a slow machine the
        // rest of the command can outrun it.
        await page.keyboard.press(":");
        await page.waitForFunction(
          () => document.activeElement?.closest(".cm-vim-panel") != null,
        );
        for (const ch of token.slice(1)) {
          await page.keyboard.press(ch === " " ? "Space" : ch);
        }
        await page.keyboard.press("Enter");
        await focusBackInBuffer(page);
      } else {
        await page.keyboard.press(KEYMAP[token] ?? token);
        if (token === "<CR>") await focusBackInBuffer(page);
      }
    }
    // Wait for the buffer to settle on the target instead of a fixed pause
    // (a fixed 15ms was too short on CI); a miss falls through and is
    // reported with the buffer that was actually reached.
    await page
      .waitForFunction(
        (target) =>
          (
            window as unknown as {
              __harness: { engine: { currentBuffer(): string } };
            }
          ).__harness.engine.currentBuffer() === target,
        exercise.target,
        { timeout: 2000 },
      )
      .catch(() => undefined);
    const { buffer, counted } = await page.evaluate(() => {
      const { __harness: harness } = window as unknown as {
        __harness: { engine: { currentBuffer(): string }; counted: number };
      };
      return {
        buffer: harness.engine.currentBuffer(),
        counted: harness.counted,
      };
    });
    if (buffer !== exercise.target) {
      failures.push(
        `${exercise.id}: solution missed target\n  got:    ${JSON.stringify(buffer)}\n  wanted: ${JSON.stringify(exercise.target)}`,
      );
    }
    if (counted !== exercise.par) {
      failures.push(
        `${exercise.id}: par ${exercise.par} but the engine counted ${counted} keys`,
      );
    }
  }
  return failures;
}

test("every authored solution clears its exercise in exactly par keys", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await mountEngine(page);
  const exercises = await page.evaluate(async () => {
    const areasPath = "/src/core/curriculum/areas.ts";
    const { areas } = await import(/* @vite-ignore */ areasPath);
    return (
      areas as {
        lessons: {
          exercises: {
            id: string;
            initialBuffer: string;
            targetBuffer: string;
            par: number;
            solution?: string[];
          }[];
        }[];
      }[]
    ).flatMap((area) =>
      area.lessons.flatMap((lesson) =>
        lesson.exercises.map((e) => ({
          id: e.id,
          initial: e.initialBuffer,
          target: e.targetBuffer,
          par: e.par,
          solution: e.solution ?? null,
        })),
      ),
    );
  });
  expect(exercises.length).toBeGreaterThan(300);
  expect(await replay(page, exercises)).toEqual([]);
});

test("generated drills are solvable in exactly par keys", async ({ page }) => {
  test.setTimeout(120_000);
  await mountEngine(page);
  // Everything unlocked, 20 seeded sessions: covers each template several
  // times, including the j/k-based ones jsdom cannot replay.
  const exercises = await page.evaluate(async () => {
    const areasPath = "/src/core/curriculum/areas.ts";
    const generatePath = "/src/core/generation/generate.ts";
    const { areas } = await import(/* @vite-ignore */ areasPath);
    const { generateDrill } = await import(/* @vite-ignore */ generatePath);
    const unlocked = new Set(
      (areas as { lessons: { unlocks: string[] }[] }[]).flatMap((area) =>
        area.lessons.flatMap((lesson) => lesson.unlocks),
      ),
    );
    const drills: {
      id: string;
      initialBuffer: string;
      targetBuffer: string;
      par: number;
      solution?: string[];
    }[] = [];
    for (let seed = 0; seed < 20; seed++) {
      drills.push(...generateDrill({ seed: `e2e-${seed}`, unlocked }));
    }
    return drills.map((e) => ({
      id: e.id,
      initial: e.initialBuffer,
      target: e.targetBuffer,
      par: e.par,
      solution: e.solution ?? null,
    }));
  });
  expect(exercises).toHaveLength(100);
  expect(await replay(page, exercises)).toEqual([]);
});
