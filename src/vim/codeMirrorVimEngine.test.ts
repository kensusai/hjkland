// @vitest-environment jsdom
/**
 * Engine spike (PLAN M1 / ADR-0006): drives @replit/codemirror-vim headlessly
 * to verify the commands our curriculum needs. Each `describe` maps to a
 * curriculum area; results are summarized in docs/vim-coverage.md — keep
 * that table in sync when adding cases here.
 */
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { Vim } from "@replit/codemirror-vim";
import { installCodeMirrorDomStubs } from "./cmDomStubs";
import {
  createCodeMirrorVimEngine,
  type CodeMirrorVimEngine,
} from "./codeMirrorVimEngine";

beforeAll(installCodeMirrorDomStubs);

let engine: CodeMirrorVimEngine;

const keys = (sequence: string[]) => {
  for (const k of sequence) engine.sendKey(k);
};

beforeEach(() => {
  engine = createCodeMirrorVimEngine(document.body);
});

afterEach(() => {
  engine.destroy();
});

/** Dispatch a real keydown on the editor's contentDOM, like a browser would.
 * Unlike sendKey(), this goes through the DOM path where the vim extension
 * consumes handled keys — the path that broke keystroke counting in M5. */
const domKey = (key: string) => {
  const el = engine.view.contentDOM;
  el.dispatchEvent(
    new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
  );
};

describe("engine port basics", () => {
  it("reset loads the initial buffer and returns to normal mode", () => {
    engine.reset("hello\nworld");
    expect(engine.currentBuffer()).toBe("hello\nworld");
    expect(engine.currentMode()).toBe("normal");
  });

  it("counts real DOM keystrokes even for keys vim consumes (R2 regression)", () => {
    engine.reset("hello world");
    const seen: string[] = [];
    engine.onKeystroke((k) => seen.push(k));
    // g and w are vim commands the extension handles; Escape is a no-op in
    // normal mode. All must be counted (this broke when counting via
    // domEventHandlers, which vim-handled keys never reached).
    for (const k of ["Escape", "g", "g", "0", "w", "d", "w"]) domKey(k);
    expect(seen).toEqual(["Escape", "g", "g", "0", "w", "d", "w"]);
  });

  it("does not count lock keys or IME intermediates as keystrokes (R2)", () => {
    engine.reset("hello");
    const seen: string[] = [];
    engine.onKeystroke((k) => seen.push(k));
    // Lock keys change nothing in the buffer; Process/Dead are what the
    // browser reports mid-IME composition — counting them would bill one
    // extra "keystroke" per composed character (or per accidental NumLock).
    for (const k of ["NumLock", "ScrollLock", "Process", "Dead"]) domKey(k);
    domKey("x");
    expect(seen).toEqual(["x"]);
  });

  it("does not count IME / input-source keys or composing keydowns (R2)", () => {
    engine.reset("hello");
    const seen: string[] = [];
    engine.onKeystroke((k) => seen.push(k));
    // 英数 / かな on a JIS keyboard, AltGr on European layouts: pressed to
    // get BACK to typing vim commands — billing them punishes the layout.
    for (const k of [
      "Eisu",
      "KanaMode",
      "Hankaku",
      "Zenkaku",
      "HiraganaKatakana",
      "Convert",
      "NonConvert",
      "AltGraph",
      "Unidentified",
    ]) {
      domKey(k);
    }
    engine.view.contentDOM.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "a",
        isComposing: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    domKey("x");
    expect(seen).toEqual(["x"]);
  });

  it("announces mode changes as they happen, including the reset to normal", () => {
    engine.reset("abc");
    const modes: string[] = [];
    engine.onModeChange((mode) => modes.push(mode));
    engine.sendKey("i");
    engine.sendKey("<Esc>");
    engine.sendKey("v");
    engine.sendKey("<Esc>");
    expect(modes).toEqual(["insert", "normal", "visual", "normal"]);
    engine.sendKey("i");
    engine.reset("next"); // a new exercise always starts in normal mode
    expect(modes.at(-1)).toBe("normal");
  });

  it("does not stack another Y mapping on every reset", () => {
    const unmapAllY = () => {
      let removed = 0;
      try {
        while (removed < 50 && Vim.unmap("Y", "normal")) removed += 1;
      } catch {
        // some library versions throw once nothing is left to unmap
      }
      return removed;
    };
    // Start from a known state: exactly one Y mapping.
    unmapAllY();
    Vim.map("Y", "y$", "normal");
    for (let i = 0; i < 5; i++) engine.reset("abc def");
    const afterResets = unmapAllY();
    Vim.map("Y", "y$", "normal"); // restore the engine-global default
    expect(afterResets).toBe(1);
  });

  it("setEditable(false) freezes the buffer against every input path", () => {
    engine.reset("abc");
    engine.setEditable(false);
    engine.sendKey("x"); // programmatic path
    expect(engine.currentBuffer()).toBe("abc");
    domKey("x"); // DOM path (what a real keyboard hits)
    expect(engine.currentBuffer()).toBe("abc");
    engine.setEditable(true);
    engine.sendKey("x");
    expect(engine.currentBuffer()).toBe("bc");
  });

  it("reset re-enables editing after a freeze", () => {
    engine.reset("abc");
    engine.setEditable(false);
    engine.reset("xyz");
    engine.sendKey("x");
    expect(engine.currentBuffer()).toBe("yz");
  });

  it("counts keystrokes including Esc (R2)", () => {
    engine.reset("abc");
    const seen: string[] = [];
    engine.onKeystroke((k) => seen.push(k));
    keys(["i"]);
    engine.typeText("x");
    keys(["<Esc>"]);
    expect(seen).toEqual(["i", "x", "<Esc>"]);
  });

  it("notifies buffer changes for the clear judgment (R1)", () => {
    engine.reset("abc");
    const buffers: string[] = [];
    engine.onBufferChange((b) => buffers.push(b));
    keys(["x"]);
    expect(buffers).toEqual(["bc"]);
  });

  it("undo history cannot reach the previous exercise after reset", () => {
    engine.reset("first");
    keys(["x"]);
    expect(engine.currentBuffer()).toBe("irst");
    engine.reset("second");
    keys(["u"]);
    expect(engine.currentBuffer()).toBe("second");
  });
});

describe("area 1: basic motions and mode switching", () => {
  // NOTE: j/k (and / search below) depend on DOM layout / the search dialog
  // and cannot be driven headlessly — they are browser-verification items in
  // docs/vim-coverage.md. Line jumps here use logical motions (2G, G, gg).
  it("w / 0 $ / gg G / 2G move the cursor (verified via edits)", () => {
    engine.reset("foo bar baz\nsecond line\nthird line");
    // Verify motions indirectly through an edit at the target position —
    // buffer content is what the port exposes.
    keys(["w", "x"]); // cursor to "bar", delete 'b'
    expect(engine.currentBuffer()).toBe("foo ar baz\nsecond line\nthird line");
    keys(["$", "x"]); // end of line, delete 'z'
    expect(engine.currentBuffer()).toBe("foo ar ba\nsecond line\nthird line");
    keys(["2", "G", "0", "x"]); // line 2, line start, delete 's'
    expect(engine.currentBuffer()).toBe("foo ar ba\necond line\nthird line");
    keys(["G", "x"]); // last line
    expect(engine.currentBuffer()).toBe("foo ar ba\necond line\nhird line");
    keys(["g", "g", "x"]); // back to first line
    expect(engine.currentBuffer()).toBe("oo ar ba\necond line\nhird line");
  });

  it("f/t jump within the line", () => {
    engine.reset("abcXdefXghi");
    keys(["f", "X", "x"]);
    expect(engine.currentBuffer()).toBe("abcdefXghi");
    keys(["0", "t", "X", "x"]); // t stops just before X
    expect(engine.currentBuffer()).toBe("abcdeXghi");
  });

  it("i/a enter insert mode, Esc returns to normal", () => {
    engine.reset("ab");
    keys(["a"]);
    expect(engine.currentMode()).toBe("insert");
    engine.typeText("X");
    keys(["<Esc>"]);
    expect(engine.currentMode()).toBe("normal");
    expect(engine.currentBuffer()).toBe("aXb");
  });

  it("o opens a line below and enters insert", () => {
    engine.reset("one\ntwo");
    keys(["o"]);
    engine.typeText("new");
    keys(["<Esc>"]);
    expect(engine.currentBuffer()).toBe("one\nnew\ntwo");
  });

  it("counts multiply motions and edits (3x, 2dd)", () => {
    engine.reset("abcdef\n1\n2\n3");
    keys(["3", "x"]);
    expect(engine.currentBuffer()).toBe("def\n1\n2\n3");
    keys(["2", "G", "2", "d", "d"]);
    expect(engine.currentBuffer()).toBe("def\n3");
  });
});

describe("area 2: operators and text objects", () => {
  it("dw / dd / x delete", () => {
    engine.reset("foo bar\nsecond");
    keys(["d", "w"]);
    expect(engine.currentBuffer()).toBe("bar\nsecond");
    keys(["d", "d"]);
    expect(engine.currentBuffer()).toBe("second");
  });

  it("diw / ciw on inner word", () => {
    engine.reset("foo bar baz");
    keys(["w", "d", "i", "w"]);
    expect(engine.currentBuffer()).toBe("foo  baz");
    keys(["0", "c", "i", "w"]);
    expect(engine.currentMode()).toBe("insert");
    engine.typeText("qux");
    keys(["<Esc>"]);
    expect(engine.currentBuffer()).toBe("qux  baz");
  });

  it('di" / ci" on quoted strings', () => {
    engine.reset('say "hello world" end');
    keys(["f", '"', "d", "i", '"']);
    expect(engine.currentBuffer()).toBe('say "" end');
  });

  it('yi" yanks quoted content, seeking forward from before the quote', () => {
    engine.reset('msg = "hi" end');
    keys(["y", "i", '"', "$", "p"]);
    expect(engine.currentBuffer()).toBe('msg = "hi" endhi');
  });

  it('vi" + p pastes over the quoted content', () => {
    engine.reset('"a" and "b"');
    keys(["y", "i", '"', "f", "b", "v", "i", '"', "p"]);
    expect(engine.currentBuffer()).toBe('"a" and "a"');
  });

  it("yy / p yank and paste linewise", () => {
    engine.reset("alpha\nbeta");
    keys(["y", "y", "p"]);
    expect(engine.currentBuffer()).toBe("alpha\nalpha\nbeta");
  });

  it("Y behaves like y$ (Neovim default, domain.md P9)", () => {
    engine.reset("abc def");
    keys(["w", "Y", "0", "p"]); // yank "def", paste after 'a'
    expect(engine.currentBuffer()).toBe("adefbc def");
  });

  it("the dot command repeats the last change", () => {
    engine.reset("aa bb cc");
    keys(["d", "w", "."]);
    expect(engine.currentBuffer()).toBe("cc");
  });

  it("visual mode selection with operator (viw + d)", () => {
    engine.reset("foo bar baz");
    keys(["w", "v", "i", "w"]);
    expect(engine.currentMode()).toBe("visual");
    keys(["d"]);
    expect(engine.currentBuffer()).toBe("foo  baz");
    expect(engine.currentMode()).toBe("normal");
  });
});

describe("area 3: search and substitute", () => {
  // "/" and "n" go through the vim search dialog (a real DOM input) and
  // cannot be driven via Vim.handleKey — browser-verification items in
  // docs/vim-coverage.md. Regex behavior itself is covered by :s and :g.
  it(":s substitutes on the current line, :%s on all lines", () => {
    engine.reset("foo x\nfoo y");
    engine.sendEx("s/foo/bar/");
    expect(engine.currentBuffer()).toBe("bar x\nfoo y");
    engine.sendEx("%s/foo/baz/g");
    expect(engine.currentBuffer()).toBe("bar x\nbaz y");
  });

  it(":g runs a command on matching lines", () => {
    engine.reset("keep\nlog: a\nkeep2\nlog: b");
    engine.sendEx("g/^log/d");
    expect(engine.currentBuffer()).toBe("keep\nkeep2");
  });
});

describe("area 4: registers", () => {
  it('named registers "ayy and "ap survive other yanks', () => {
    engine.reset("first\nsecond");
    keys(['"', "a", "y", "y"]); // yank "first" into register a
    keys(["j", "y", "y"]); // unnamed register now holds "second"
    keys(['"', "a", "p"]); // paste register a below "second"
    expect(engine.currentBuffer()).toBe("first\nsecond\nfirst");
  });
});

describe("area 7: visual mode (v / V / <C-v>)", () => {
  // NOTE: j/k inside visual mode are display-line motions and cannot be
  // driven headlessly (same jsdom limit as s1-l3) — headless verification
  // uses logical motions (2G, G); the j-based play solutions are verified
  // in a real browser (e2e/content.spec.ts).
  it("v + motion selects charwise and d deletes the selection", () => {
    engine.reset("foo bar baz");
    keys(["v", "e", "d"]);
    expect(engine.currentBuffer()).toBe(" bar baz");
  });

  it("reports visual mode while selecting and normal after the operator", () => {
    engine.reset("abc");
    keys(["v"]);
    expect(engine.currentMode()).toBe("visual");
    keys(["<Esc>"]);
    expect(engine.currentMode()).toBe("normal");
  });

  it("V 2G d cuts whole lines and p pastes them below the cursor line", () => {
    engine.reset("one\ntwo\nthree\nfour");
    keys(["V", "2", "G", "d"]); // cut one+two (linewise)
    expect(engine.currentBuffer()).toBe("three\nfour");
    keys(["G", "p"]); // to the last line, paste below
    expect(engine.currentBuffer()).toBe("three\nfour\none\ntwo");
  });

  it("V y p duplicates a line without cutting it", () => {
    engine.reset("alpha\nbeta");
    keys(["V", "y", "p"]);
    expect(engine.currentBuffer()).toBe("alpha\nalpha\nbeta");
  });

  it("<C-v> 3G d deletes a one-column block", () => {
    engine.reset("Xa\nXb\nXc");
    keys(["<C-v>", "3", "G", "d"]);
    expect(engine.currentBuffer()).toBe("a\nb\nc");
  });

  it("<C-v> 2G l d deletes a 2x2 block", () => {
    engine.reset("XXab\nXXcd");
    keys(["<C-v>", "2", "G", "l", "d"]);
    expect(engine.currentBuffer()).toBe("ab\ncd");
  });

  it("<C-v> 2G y then p pastes the block after the cursor column", () => {
    engine.reset("ab\ncd");
    keys(["<C-v>", "2", "G", "y", "p"]);
    expect(engine.currentBuffer()).toBe("aab\nccd");
  });
});

describe("area 5 candidates: efficiency ops (A I r R J ct/dt ~)", () => {
  it("A appends at end of line, I inserts at first non-blank", () => {
    engine.reset("abc");
    keys(["A"]);
    engine.typeText("!");
    keys(["<Esc>"]);
    expect(engine.currentBuffer()).toBe("abc!");
    keys(["I"]);
    engine.typeText(">");
    keys(["<Esc>"]);
    expect(engine.currentBuffer()).toBe(">abc!");
  });

  it("r replaces one char in place", () => {
    // NOTE: R (overtype) works only via real key events — typeText inserts
    // instead of overtyping. Verified in the browser by e2e/content.spec.ts.
    engine.reset("cat");
    keys(["r", "b"]);
    expect(engine.currentBuffer()).toBe("bat");
  });

  it("J joins the next line with a space", () => {
    engine.reset("foo\nbar");
    keys(["J"]);
    expect(engine.currentBuffer()).toBe("foo bar");
  });

  it("ct) / dt, stop before the target char", () => {
    engine.reset("fn(old)");
    keys(["f", "(", "l", "c", "t", ")"]);
    engine.typeText("new");
    keys(["<Esc>"]);
    expect(engine.currentBuffer()).toBe("fn(new)");
    engine.reset("aaa, bbb");
    keys(["d", "t", ","]);
    expect(engine.currentBuffer()).toBe(", bbb");
  });

  it("~ toggles case and advances", () => {
    engine.reset("abc");
    keys(["~", "~"]);
    expect(engine.currentBuffer()).toBe("ABc");
  });
});

describe("area 6 candidates: search (/ ? n N * # ; ,)", () => {
  it("* searches the word under the cursor; n/N repeat", () => {
    engine.reset("foo bar\nfoo baz\nfoo qux");
    keys(["*", "x"]); // jump to next "foo", delete its f
    expect(engine.currentBuffer()).toBe("foo bar\noo baz\nfoo qux");
    keys(["n", "x"]);
    expect(engine.currentBuffer()).toBe("foo bar\noo baz\noo qux");
  });

  it("# searches backwards for the word under the cursor", () => {
    engine.reset("foo a\nfoo b\nfoo c");
    keys(["G"]); // last line's foo
    keys(["#", "x"]);
    expect(engine.currentBuffer()).toBe("foo a\noo b\nfoo c");
  });

  it("; and , repeat the last f jump forwards/backwards", () => {
    engine.reset("aXbXc");
    keys(["f", "X", ";", "x"]);
    expect(engine.currentBuffer()).toBe("aXbc");
    engine.reset("aXbXc");
    keys(["f", "X", ";", ",", "x"]);
    expect(engine.currentBuffer()).toBe("abXc");
  });

  // NOTE: / and ? open the search dialog, which sendKey cannot drive — the
  // typed pattern would execute as normal-mode commands. Search lessons are
  // verified with real key events in e2e/content.spec.ts.
});

describe("reset() and leftover vim notifications", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  // A vim message (e.g. an Ex error) closes itself on a timer. If that timer
  // outlives the exercise it would tear down the NEXT exercise's command
  // line mid-typing, and the rest of the command would be typed into the
  // buffer as normal-mode keys.
  it("a message from the previous exercise cannot close the next exercise's command line", () => {
    vi.useFakeTimers();
    engine.reset("one");
    engine.sendEx("nosuchcommand");
    expect(engine.view.dom.querySelector(".cm-vim-panel")).not.toBeNull();

    engine.reset("two");
    expect(engine.view.dom.querySelector(".cm-vim-panel")).toBeNull();
    engine.sendKey(":");
    expect(engine.view.dom.querySelector(".cm-vim-panel input")).not.toBeNull();

    vi.advanceTimersByTime(20_000);
    expect(engine.view.dom.querySelector(".cm-vim-panel input")).not.toBeNull();
  });
});
