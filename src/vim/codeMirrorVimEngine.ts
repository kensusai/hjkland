/**
 * VimEngine implementation on CodeMirror 6 + @replit/codemirror-vim
 * (ADR-0003, ADR-0006). This is the only module allowed to touch the
 * CodeMirror API surface — ui and core see the VimEngine port only.
 *
 * How it works: one EditorView hosts the vim extension. reset() swaps in a
 * fresh EditorState so undo history cannot reach back into the previous
 * exercise (pressing `u` on exercise N must never restore exercise N-1).
 * reset() also wipes the library's global vim state (registers, jump list,
 * search history), so every exercise starts from a clean vim. Key mappings
 * are NOT part of that state and survive, which is why Y is mapped once.
 */
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { EditorState } from "@codemirror/state";
import { drawSelection, EditorView, keymap } from "@codemirror/view";
import { getCM, Vim, vim } from "@replit/codemirror-vim";
import type { VimEngine, VimMode } from "../core/ports";

// Neovim-modern defaults (domain.md P9): Y yanks to end of line, not the
// whole line. Applied once, globally — Vim keymaps are engine-global state.
Vim.map("Y", "y$", "normal");

/** Keys that never count as a keystroke on their own (R2 counts real input).
 * Includes lock keys, the IME intermediates ("Process"/"Dead") the browser
 * reports during composition — those would double-bill composed characters —
 * and input-source switches (英数/かな on JIS, AltGr): they are pressed to
 * get back to typing vim commands, so billing them punishes the keyboard. */
const PURE_MODIFIERS = new Set([
  "Shift",
  "Control",
  "Alt",
  "Meta",
  "CapsLock",
  "NumLock",
  "ScrollLock",
  "Fn",
  "Process",
  "Dead",
  "Eisu",
  "KanaMode",
  "Hankaku",
  "Zenkaku",
  "ZenkakuHankaku",
  "Hiragana",
  "Katakana",
  "HiraganaKatakana",
  "Romaji",
  "Convert",
  "NonConvert",
  "Alphanumeric",
  "AltGraph",
  "Unidentified",
]);

/**
 * What ui sees: the core port plus the DOM lifecycle of a mounted editor.
 * These extras stay out of core/ports.ts because core never needs them, and
 * nothing here names a CodeMirror type — that is what keeps ui behind the
 * port (ADR-0005 rule 2) even though it owns the editor's host element.
 */
export interface MountedVimEngine extends VimEngine {
  /** Give the editor keyboard focus (call when an exercise starts). */
  focus(): void;
  /** Drop keyboard focus (call when a result dialog opens — the buffer is
   * judged and must not react to further keys). */
  blur(): void;
  /**
   * Freeze/unfreeze the buffer. While frozen, every buffer-mutating
   * transaction is dropped at the state level — blur() alone is a focus-race
   * away from letting in-flight keys edit a judged buffer (result dialog).
   * reset() always unfreezes (a new exercise is playable by definition).
   */
  setEditable(editable: boolean): void;
  /**
   * Subscribe to mode changes (and the return to normal on reset()), for the
   * mode indicator. Reading currentMode() from an onKeystroke listener is NOT
   * a substitute: keystrokes are announced before vim handles the key, so it
   * would show the mode one key late. Returns an unsubscribe function.
   */
  onModeChange(listener: (mode: VimMode) => void): () => void;
  /** Unmount the editor and drop every listener. The engine is unusable after. */
  destroy(): void;
}

/**
 * Harness surface for tests and solution replays: programmatic input and the
 * raw EditorView. Never hand this type to ui — `view` is the CodeMirror API.
 */
export interface CodeMirrorVimEngine extends MountedVimEngine {
  readonly view: EditorView;
  /**
   * Drive a key through the vim emulation programmatically (tests, replays).
   * In the browser, real keyboard input flows through CodeMirror itself and
   * must NOT be sent here too, or keystrokes would be counted twice.
   */
  sendKey(key: string): void;
  /** Insert text at the selection as if typed in insert mode (tests). */
  typeText(text: string): void;
  /** Run an Ex command line, e.g. "%s/foo/bar/g" (tests, lesson replays). */
  sendEx(command: string): void;
}

/**
 * Mount a vim editor into `parent` for ui. Same engine as
 * createCodeMirrorVimEngine, typed down to what ui is allowed to touch.
 */
export function createVimEngine(parent: Element): MountedVimEngine {
  return createCodeMirrorVimEngine(parent);
}

/** Mount a vim editor with the full harness surface (tests, replays, e2e). */
export function createCodeMirrorVimEngine(
  parent: Element,
): CodeMirrorVimEngine {
  const keystrokeListeners = new Set<(key: string) => void>();
  const bufferListeners = new Set<(buffer: string) => void>();
  const modeListeners = new Set<(mode: VimMode) => void>();
  let mode: VimMode = "normal";
  let editable = true;

  const emitKeystroke = (key: string) => {
    for (const listener of keystrokeListeners) listener(key);
  };
  const setMode = (next: VimMode) => {
    if (next === mode) return;
    mode = next;
    for (const listener of modeListeners) listener(next);
  };

  const makeState = (doc: string) =>
    EditorState.create({
      doc,
      extensions: [
        // The freeze gate (setEditable): dropping the transaction here blocks
        // every mutation source at once — vim commands, DOM input, paste.
        EditorState.transactionFilter.of((tr) =>
          editable || !tr.docChanged ? tr : [],
        ),
        // vim() must precede other keymaps so it sees keys first.
        vim(),
        // Blockwise visual (<C-v>) is emulated with one selection range per
        // line; without this facet CM collapses them to a single range and
        // block edits silently apply to the last line only.
        EditorState.allowMultipleSelections.of(true),
        // draw the insert-mode caret (without this only vim's normal-mode
        // fat cursor is visible — playtest bug)
        drawSelection({ cursorBlinkRate: 0 }), // steady caret: learners always see where they are
        history(),
        keymap.of([...defaultKeymap, ...historyKeymap]),
        EditorView.updateListener.of((update) => {
          if (!update.docChanged) return;
          const text = update.state.doc.toString();
          for (const listener of bufferListeners) listener(text);
        }),
      ],
    });

  const view = new EditorView({ parent, state: makeState("") });

  // Count keystrokes on the CAPTURE phase, before the vim extension handles
  // (and swallows) the key. CodeMirror's domEventHandlers run after vim, so
  // motions/operators like g, l, dw never reach them — only unhandled keys
  // (Escape) did, which is why counting was broken until this was added.
  // R2 requires counting every key, including Esc and mode switches.
  const onDomKeydown = (event: KeyboardEvent) => {
    // isComposing: keydowns fired while an IME composition is open belong to
    // the IME, not to vim.
    if (event.isComposing || PURE_MODIFIERS.has(event.key)) return;
    emitKeystroke(event.key);
  };
  // Listen on view.dom (not contentDOM) so keys typed in the vim search / ex
  // command panel — which lives inside the editor DOM but outside the content
  // area — are also counted (R2). Without this, :s and / typing was free.
  view.dom.addEventListener("keydown", onDomKeydown, true);

  const cm = () => {
    const instance = getCM(view);
    if (!instance) throw new Error("vim extension is not active on the view");
    // The package's public helpers (handleKey/handleEx) declare a stricter
    // parameter type than getCM returns; the instance is the same object.
    return instance as Parameters<typeof Vim.handleEx>[0];
  };

  // The vim plugin (and its mode events) is recreated with each state, so
  // mode tracking must be re-attached after every reset().
  const attachModeTracking = () => {
    cm().on("vim-mode-change", (event: { mode: string }) => {
      // Map vim's richer set onto the port's three UI-relevant modes:
      // replace behaves like insert for display; command-line etc. keep
      // the previous mode until vim switches back.
      if (event.mode === "insert" || event.mode === "replace") {
        setMode("insert");
      } else if (event.mode === "visual") setMode("visual");
      else if (event.mode === "normal") setMode("normal");
    });
  };
  attachModeTracking();

  return {
    view,
    reset(initialBuffer: string) {
      // Vim keeps module-global state (jump list, registers, search history).
      // A stale jump mark from a longer previous exercise crashes `G` on a
      // shorter buffer (RangeError in recordJumpPosition), so wipe it —
      // exercises are independent anyway.
      Vim.resetVimGlobalState_();
      // (Key mappings such as Y are not global state: the module-level
      // Vim.map above stays in force. Re-mapping here would stack one more
      // entry on the library's keymap list per exercise.)
      // A vim message (Ex error, "no match") closes itself on a timer that
      // belongs to the outgoing vim instance but acts on this same view. Left
      // running, it removes the NEXT exercise's command line mid-typing and
      // the rest of the command lands in the buffer as normal-mode keys.
      cm().state.currentNotificationClose?.();
      view.setState(makeState(initialBuffer));
      setMode("normal");
      editable = true;
      attachModeTracking();
    },
    currentBuffer: () => view.state.doc.toString(),
    currentMode: () => mode,
    onKeystroke(listener) {
      keystrokeListeners.add(listener);
      return () => keystrokeListeners.delete(listener);
    },
    onBufferChange(listener) {
      bufferListeners.add(listener);
      return () => bufferListeners.delete(listener);
    },
    sendKey(key) {
      emitKeystroke(key);
      Vim.handleKey(cm(), key, "user");
    },
    typeText(text) {
      for (const ch of text) emitKeystroke(ch);
      cm().replaceSelection(text);
    },
    sendEx(command) {
      Vim.handleEx(cm(), command);
    },
    focus() {
      view.focus();
    },
    blur() {
      view.contentDOM.blur();
    },
    setEditable(value: boolean) {
      editable = value;
    },
    onModeChange(listener) {
      modeListeners.add(listener);
      return () => modeListeners.delete(listener);
    },
    destroy() {
      view.dom.removeEventListener("keydown", onDomKeydown, true);
      keystrokeListeners.clear();
      bufferListeners.clear();
      modeListeners.clear();
      view.destroy();
    },
  };
}
