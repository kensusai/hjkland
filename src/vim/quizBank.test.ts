// @vitest-environment jsdom
/**
 * Quiz bank verification: every authored question has exactly ONE right
 * choice. Each item is replayed through the real vim engine twice over —
 *   - its own command label must produce the shown before → after, and
 *   - no other label of the same category (the pool distractors are drawn
 *     from, see generateQuiz) may produce it too.
 * Without the second check a correct answer can be marked wrong (e.g. `e`
 * offered as a decoy for a one-character `l` move that `e` also performs).
 *
 * Labels are lesson labels such as "h l" or "diw daw": each space-separated
 * part is a command; for the item's own answer the parts in order count as
 * well ("yy p" = yy then p).
 * `f` / `t` are tried with every character of the buffer.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { BANK, CURSOR } from "../core/quiz";
import { installCodeMirrorDomStubs } from "./cmDomStubs";
import {
  createCodeMirrorVimEngine,
  type CodeMirrorVimEngine,
} from "./codeMirrorVimEngine";

beforeAll(installCodeMirrorDomStubs);

let engine: CodeMirrorVimEngine;
beforeEach(() => {
  engine = createCodeMirrorVimEngine(document.body);
});
afterEach(() => {
  engine.destroy();
});

interface Snapshot {
  text: string;
  /** Offset of the cursor in `text`; null when the prompt shows no cursor. */
  cursor: number | null;
}

/** Split a prompt like "ab▮cd" into buffer text and cursor offset. */
function parse(marked: string): Snapshot {
  const at = marked.indexOf(CURSOR);
  return at === -1
    ? { text: marked, cursor: null }
    : { text: marked.replace(CURSOR, ""), cursor: at };
}

/** Concrete key sequences a label stands for, given the buffer in play. */
function sequencesFor(
  label: string,
  text: string,
  { chained }: { chained: boolean },
): string[][] {
  const sequences: string[][] = [];
  for (const part of label.split(" ")) {
    if (part === "f" || part === "t") {
      for (const ch of new Set(text.replace(/\n/g, ""))) {
        sequences.push([part, ch === " " ? "<Space>" : ch]);
      }
    } else if (/^[\x21-\x7e]+$/.test(part)) {
      sequences.push([...part]);
    }
    // anything else (と, 数) is prose inside the label, not a command
  }
  if (chained && sequences.length > 1 && !/(^| )[ft]( |$)/.test(label)) {
    sequences.push(sequences.flat());
  }
  return sequences;
}

/**
 * j / k need layout that jsdom lacks (see areaContent.test.ts), so they are
 * modelled directly: one line down/up, same column, clamped to the line.
 */
function verticalMove(start: Snapshot, delta: 1 | -1): Snapshot {
  const lines = start.text.split("\n");
  let row = 0;
  let col = start.cursor ?? 0;
  while (col > lines[row]!.length) col -= lines[row++]!.length + 1;
  const target = Math.min(Math.max(row + delta, 0), lines.length - 1);
  const clamped = Math.min(col, Math.max(lines[target]!.length - 1, 0));
  const offset = lines
    .slice(0, target)
    .reduce((sum, line) => sum + line.length + 1, clamped);
  return { text: start.text, cursor: offset };
}

/**
 * Does running `sequence` from `before` give exactly the shown `after`?
 * `mayType` lets a change command (ciw, ci() finish by typing text at the
 * cursor. Only the item's own answer gets that: a decoy that needs the player
 * to imagine extra typing is not a second right answer.
 */
function reproduces(
  sequence: string[],
  before: Snapshot,
  after: Snapshot,
  mayType: boolean,
): boolean {
  if (sequence.length === 1 && (sequence[0] === "j" || sequence[0] === "k")) {
    const moved = verticalMove(before, sequence[0] === "j" ? 1 : -1);
    return moved.text === after.text && moved.cursor === after.cursor;
  }
  engine.reset(before.text);
  engine.view.dispatch({ selection: { anchor: before.cursor ?? 0 } });
  for (const key of sequence) engine.sendKey(key);
  const text = engine.currentBuffer();
  const cursor = engine.view.state.selection.main.head;
  if (mayType && engine.currentMode() === "insert" && text !== after.text) {
    return (
      after.text.length > text.length &&
      after.text.startsWith(text.slice(0, cursor)) &&
      after.text.endsWith(text.slice(cursor))
    );
  }
  if (text !== after.text) return false;
  return after.cursor === null || cursor === after.cursor;
}

describe("quiz bank: one right answer per question", () => {
  for (const item of BANK) {
    const before = parse(item.before);
    const after = parse(item.after);

    it(`"${item.command}" produces its shown change`, () => {
      const works = sequencesFor(item.command, before.text, {
        chained: true,
      }).some((sequence) => reproduces(sequence, before, after, true));
      expect(works).toBe(true);
    });

    it(`"${item.command}" is the only choice that does`, () => {
      const rivals = BANK.filter(
        (other) =>
          other.category === item.category && other.command !== item.command,
      ).flatMap((other) =>
        sequencesFor(other.command, before.text, { chained: false })
          .filter((sequence) => reproduces(sequence, before, after, false))
          .map((sequence) => `${other.command} (${sequence.join("")})`),
      );
      expect(rivals).toEqual([]);
    });
  }
});
