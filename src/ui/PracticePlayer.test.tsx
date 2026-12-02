// @vitest-environment jsdom
/**
 * PracticePlayer session wiring. The engine is faked (the real CodeMirror
 * engine has its own tests): what these tests pin is the session lifecycle —
 * exactly one live session at a time, exactly one record per attempt.
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { commandId, exerciseId } from "../core/ids";
import type { Attempt } from "../core/practice/attempt";
import type { Exercise } from "../core/practice/exercise";
import type { ProgressStore } from "../core/ports";
import { initialProfile } from "../core/profile";
import { createAppStore } from "./store";
import { StoreProvider } from "./storeContext";
import { PracticePlayer } from "./PracticePlayer";

interface FakeVimEngine {
  view: unknown;
  reset(buffer: string): void;
  currentBuffer(): string;
  currentMode(): string;
  onKeystroke(listener: (key: string) => void): () => void;
  onBufferChange(listener: (buffer: string) => void): () => void;
  sendKey(key: string): void;
  typeText(text: string): void;
  sendEx(command: string): void;
  focus(): void;
  blur(): void;
  setEditable(editable: boolean): void;
  onModeChange(listener: (mode: string) => void): () => void;
  destroy(): void;
  /** Test hooks: simulate a pressed key / a buffer edit. */
  pressKey(key: string): void;
  changeBuffer(buffer: string): void;
  /** Test hook: vim switched mode (after handling a key). */
  changeMode(mode: string): void;
  /** Test hook: last value passed to setEditable (null = never called). */
  lastEditable: boolean | null;
}

const hoisted = vi.hoisted(() => {
  const engines: FakeVimEngine[] = [];
  const makeEngine = (): FakeVimEngine => {
    const keyListeners = new Set<(key: string) => void>();
    const bufferListeners = new Set<(buffer: string) => void>();
    const modeListeners = new Set<(mode: string) => void>();
    let buffer = "";
    return {
      view: null,
      lastEditable: null,
      reset(initial: string) {
        buffer = initial;
        this.lastEditable = true; // reset always unfreezes (engine contract)
        this.changeMode("normal"); // ...and returns to normal mode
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
      sendKey() {},
      typeText() {},
      sendEx() {},
      focus() {},
      blur() {},
      setEditable(value: boolean) {
        this.lastEditable = value;
      },
      onModeChange(listener) {
        modeListeners.add(listener);
        return () => modeListeners.delete(listener);
      },
      destroy() {
        keyListeners.clear();
        bufferListeners.clear();
        modeListeners.clear();
      },
      changeMode(mode) {
        for (const listener of [...modeListeners]) listener(mode);
      },
      pressKey(key) {
        for (const listener of [...keyListeners]) listener(key);
      },
      changeBuffer(next) {
        buffer = next;
        for (const listener of [...bufferListeners]) listener(next);
      },
    };
  };
  return { engines, makeEngine };
});

vi.mock("../vim/codeMirrorVimEngine", () => ({
  createVimEngine: () => {
    const engine = hoisted.makeEngine();
    hoisted.engines.push(engine);
    return engine;
  },
}));

vi.mock("./sound", () => ({
  isMuted: () => true,
  toggleMuted: () => true,
  playClear: () => {},
  isBgmMuted: () => true,
  toggleBgm: () => true,
  startBgm: () => {},
  stopBgm: () => {},
}));

afterEach(() => {
  cleanup();
  hoisted.engines.length = 0;
  localStorage.clear();
});

const exercise: Exercise = {
  id: exerciseId("t-ex"),
  title: "テスト",
  hint: "",
  initialBuffer: "abc",
  targetBuffer: "ac",
  par: 3,
  practicedCommands: [commandId("x")],
};

function renderPlayer(exercises: Exercise[] = [exercise]) {
  const appended: Attempt[] = [];
  const progressStore: ProgressStore = {
    loadProfile: () => Promise.resolve(initialProfile),
    saveProfile: () => Promise.resolve(),
    appendAttempt: (attempt) => {
      appended.push(attempt);
      return Promise.resolve();
    },
    loadAttempts: () => Promise.resolve([]),
    loadDailyChallenge: () => Promise.resolve(null),
    saveDailyChallenge: () => Promise.resolve(),
    exportJson: () => Promise.resolve("{}"),
    importJson: () => Promise.resolve(),
  };
  const clock = { now: () => new Date("2026-07-22T12:00:00") };
  const appStore = createAppStore(progressStore, clock, initialProfile);
  const onAttemptFinished = vi.fn();
  const { unmount } = render(
    <StoreProvider store={appStore}>
      <PracticePlayer
        exercises={exercises}
        source="drill"
        onAttemptFinished={onAttemptFinished}
        renderResult={(_info, controls, results) => (
          <div>
            <span data-testid="results">{results.join(",")}</span>
            <button type="button" onClick={controls.retry}>
              RETRY
            </button>
          </div>
        )}
      />
    </StoreProvider>,
  );
  const engine = hoisted.engines.at(-1);
  if (!engine) throw new Error("engine was not created");
  return { engine, onAttemptFinished, appended, unmount };
}

describe("PracticePlayer session lifecycle", () => {
  it("fires onAttemptFinished exactly once after a zero-key retry (leak regression)", () => {
    const { engine, onAttemptFinished } = renderPlayer();
    // Retry before pressing any key: the first session must be torn down,
    // not left listening alongside the new one.
    fireEvent.click(screen.getByRole("button", { name: "もう一回乗る" }));
    act(() => {
      engine.pressKey("x");
      engine.changeBuffer(exercise.targetBuffer);
    });
    expect(onAttemptFinished).toHaveBeenCalledTimes(1);
  });

  it("freezes the engine the moment the attempt is judged", () => {
    const { engine } = renderPlayer();
    expect(engine.lastEditable).toBe(true); // session start = playable
    act(() => {
      engine.pressKey("x");
      engine.changeBuffer(exercise.targetBuffer);
    });
    expect(engine.lastEditable).toBe(false); // judged = frozen behind dialog
  });

  it("records one abandoned attempt when retrying mid-attempt, none on a zero-key retry", () => {
    const { engine, onAttemptFinished, appended } = renderPlayer();
    act(() => {
      engine.pressKey("j");
    });
    fireEvent.click(screen.getByRole("button", { name: "もう一回乗る" })); // 1 key → recorded
    fireEvent.click(screen.getByRole("button", { name: "もう一回乗る" })); // 0 keys → discarded
    expect(appended).toHaveLength(1);
    expect(appended[0]?.result).toBe("abandoned");
    act(() => {
      engine.pressKey("x");
      engine.changeBuffer(exercise.targetBuffer);
    });
    expect(onAttemptFinished).toHaveBeenCalledTimes(1);
  });

  it("records an abandoned attempt when the player leaves mid-attempt", () => {
    const { engine, appended, unmount } = renderPlayer();
    act(() => {
      engine.pressKey("j");
      engine.pressKey("x");
    });
    unmount(); // ← マップ
    expect(appended).toHaveLength(1);
    expect(appended[0]).toMatchObject({ result: "abandoned", keystrokes: 2 });
  });

  it("records nothing when leaving before a key or after the clear", () => {
    const untouched = renderPlayer();
    untouched.unmount();
    expect(untouched.appended).toHaveLength(0);

    const cleared = renderPlayer();
    act(() => {
      cleared.engine.pressKey("x");
      cleared.engine.changeBuffer(exercise.targetBuffer);
    });
    cleared.unmount();
    expect(cleared.appended).toHaveLength(0); // the clear is the parent's to record
  });

  it("shows the mode vim is in now, not the one before the last key", () => {
    const { engine } = renderPlayer();
    expect(screen.getByText("NORMAL")).toBeDefined();
    act(() => {
      engine.pressKey("i"); // announced BEFORE vim handles it...
      engine.changeMode("insert"); // ...then vim switches
    });
    expect(screen.getByText("INSERT")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "もう一回乗る" }));
    expect(screen.getByText("NORMAL")).toBeDefined(); // a retry starts in normal
  });

  it("keeps the best result of an exercise when a retry does worse", () => {
    const { engine } = renderPlayer();
    act(() => {
      engine.pressKey("x"); // 1 key on par 3 → gold
      engine.changeBuffer(exercise.targetBuffer);
    });
    expect(screen.getByTestId("results").textContent).toBe("gold");
    fireEvent.click(screen.getByRole("button", { name: "RETRY" }));
    act(() => {
      for (let i = 0; i < 20; i++) engine.pressKey("l"); // far over par → bronze
      engine.changeBuffer("abc"); // away from the target, then back onto it
      engine.changeBuffer(exercise.targetBuffer);
    });
    expect(screen.getByTestId("results").textContent).toBe("gold");
  });

  it("keeps Tab inside the result dialog", () => {
    const { engine } = renderPlayer();
    act(() => {
      engine.pressKey("x");
      engine.changeBuffer(exercise.targetBuffer);
    });
    const inDialog = screen.getByRole("button", { name: "RETRY" });
    const behind = screen.getByRole("button", { name: "もう一回乗る" });
    behind.focus();
    fireEvent.keyDown(window, { key: "Tab" });
    expect(document.activeElement).toBe(inDialog);
    fireEvent.keyDown(window, { key: "Tab" }); // only button → stays put
    expect(document.activeElement).toBe(inDialog);
  });
});
