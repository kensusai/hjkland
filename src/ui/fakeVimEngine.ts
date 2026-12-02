/**
 * Test double for the mounted vim engine: screens under test get an engine
 * whose keys and buffer edits the test drives by hand. Use from a test file:
 *
 *   vi.mock("../vim/codeMirrorVimEngine", async () =>
 *     (await import("./fakeVimEngine")).fakeEngineModule);
 *
 * then reach the live instance through `lastFakeEngine()`.
 */
import type { VimMode } from "../core/ports";
import type { MountedVimEngine } from "../vim/codeMirrorVimEngine";

export interface FakeVimEngine extends MountedVimEngine {
  /** Simulate one pressed key (announced before any buffer change). */
  pressKey(key: string): void;
  /** Simulate the buffer becoming `buffer`. */
  changeBuffer(buffer: string): void;
}

const created: FakeVimEngine[] = [];

function createFakeVimEngine(): FakeVimEngine {
  const keyListeners = new Set<(key: string) => void>();
  const bufferListeners = new Set<(buffer: string) => void>();
  const modeListeners = new Set<(mode: VimMode) => void>();
  let buffer = "";
  const engine: FakeVimEngine = {
    reset(initial) {
      buffer = initial;
      for (const listener of [...modeListeners]) listener("normal");
    },
    currentBuffer: () => buffer,
    currentMode: () => "normal",
    onKeystroke(listener) {
      keyListeners.add(listener);
      return () => keyListeners.delete(listener);
    },
    onBufferChange(listener) {
      bufferListeners.add(listener);
      return () => bufferListeners.delete(listener);
    },
    onModeChange(listener) {
      modeListeners.add(listener);
      return () => modeListeners.delete(listener);
    },
    focus() {},
    blur() {},
    setEditable() {},
    destroy() {
      keyListeners.clear();
      bufferListeners.clear();
      modeListeners.clear();
    },
    pressKey(key) {
      for (const listener of [...keyListeners]) listener(key);
    },
    changeBuffer(next) {
      buffer = next;
      for (const listener of [...bufferListeners]) listener(next);
    },
  };
  created.push(engine);
  return engine;
}

/**
 * The engine of the most recently mounted player. Throws while none is
 * mounted — so after an async screen load, wait for it:
 * `await waitFor(() => lastFakeEngine())`. The player mounts its engine in an
 * effect, which React may run a tick after the screen's text has appeared.
 */
export function lastFakeEngine(): FakeVimEngine {
  const engine = created.at(-1);
  if (!engine) throw new Error("no engine was created yet");
  return engine;
}

/** Forget engines of earlier tests (call from afterEach), so a stale one can
 * never be mistaken for the current player's. */
export function resetFakeEngines(): void {
  created.length = 0;
}

/** Stand-in for the module `../vim/codeMirrorVimEngine`. */
export const fakeEngineModule = { createVimEngine: createFakeVimEngine };
