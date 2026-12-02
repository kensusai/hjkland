/**
 * PracticePlayer: the shared exercise-playing surface (editor pane, battle
 * strip, key log, result modal). Third screen needed it — extracted per the
 * rule of three (lesson / daily / drill). Owns nothing but presentation and
 * session lifecycle; what happens to a finished attempt is the parent's
 * business via onAttemptFinished.
 */
import { motion } from "motion/react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { Attempt } from "../core/practice/attempt";
import { betterMedal } from "../core/practice/best";
import type { Exercise, ExerciseSource } from "../core/practice/exercise";
import { medalThresholds, type Medal } from "../core/practice/medal";
import {
  startPracticeSession,
  type PracticeSession,
} from "../core/practice/session";
import type { VimMode } from "../core/ports";
import { levelProgress } from "../core/progression/xp";
import { configFor, type Difficulty } from "../core/difficulty";
import { GuideHintPanel } from "./Mascot";
import {
  isBgmMuted,
  isMuted,
  playClear,
  startBgm,
  stopBgm,
  toggleBgm,
  toggleMuted,
} from "./sound";
import { useAppStore } from "./storeContext";
import {
  createVimEngine,
  type MountedVimEngine,
} from "../vim/codeMirrorVimEngine";

/** 評価はアイコンを使わず言葉だけで見せる(疾走感優先、domain.md)。 */
const RESULT_WORD: Record<Medal, string> = {
  gold: "パーフェクトライド!!",
  silver: "ナイスライド!",
  bronze: "完走",
};
/** 一覧・記録用の短い評価ワード(チップ表示)。 */
export const RESULT_SHORT: Record<Medal, string> = {
  gold: "パーフェクト",
  silver: "ナイス",
  bronze: "完走",
};

/**
 * Best result so far for each exercise of the session (null = not cleared
 * yet), by index. The single source for "which ride went how": a retry that
 * does worse never lowers it, same as the stored best (R4).
 */
export type ExerciseResults = (Medal | null)[];

export interface FinishedInfo {
  attempt: Attempt;
  /** Index of the exercise within the exercises prop. */
  exerciseIndex: number;
  isLastExercise: boolean;
}

export function PracticePlayer({
  exercises,
  source,
  headerLeft,
  sidePanel,
  onAttemptFinished,
  renderResult,
}: {
  exercises: Exercise[];
  source: ExerciseSource;
  /** Extra content in the header's left side (back button, titles). */
  headerLeft?: ReactNode;
  /** Extra side panel above ゴール (e.g. the lesson brief). A function form
   * receives the live context, e.g. for per-exercise hints or a panel that
   * reacts to every key (keystrokes updates on each one). */
  sidePanel?:
    | ReactNode
    | ((context: {
        exercise: Exercise;
        keystrokes: number;
        showHints: boolean;
        difficulty: Difficulty;
        results: ExerciseResults;
      }) => ReactNode);
  /** Called once per CLEARED attempt. Abandoned retries are appended to the
   * store internally and never reach this callback. */
  onAttemptFinished: (info: FinishedInfo) => void;
  /**
   * Renders the result modal content for a finished attempt; returning
   * null closes the modal (used while parent updates state). The default
   * advance/retry controls are provided by the parent through this hook.
   */
  renderResult: (
    info: FinishedInfo,
    controls: { retry: () => void; advance: () => void },
    results: ExerciseResults,
  ) => ReactNode;
}) {
  const clock = useAppStore((s) => s.clock);
  const store = useAppStore((s) => s.store);
  const difficulty = useAppStore((s) => s.difficulty);
  const aids = configFor(difficulty);

  const hostRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<MountedVimEngine | null>(null);
  const sessionRef = useRef<PracticeSession | null>(null);

  const [exerciseIndex, setExerciseIndex] = useState(0);
  const [keystrokes, setKeystrokes] = useState(0);
  const [recentKeys, setRecentKeys] = useState<string[]>([]);
  const [mode, setMode] = useState<VimMode>("normal");
  const [finished, setFinished] = useState<FinishedInfo | null>(null);
  const [results, setResults] = useState<ExerciseResults>(() =>
    exercises.map(() => null),
  );

  const exercise = exercises[exerciseIndex];

  // The parent recreates this callback every render (it closes over the
  // profile); going through a ref keeps startExercise stable so profile
  // updates don't restart the running session and close the result modal.
  const onAttemptFinishedRef = useRef(onAttemptFinished);
  onAttemptFinishedRef.current = onAttemptFinished;
  // The unmount cleanup below runs from a mount-only effect.
  const storeRef = useRef(store);
  storeRef.current = store;

  const startExercise = useCallback(() => {
    const engine = engineRef.current;
    if (!engine || !exercise) return;
    // A still-playing session keeps its engine subscriptions and would fire
    // onCleared alongside the new session's (double-recorded attempts). End
    // it first, always. Giving up mid-attempt is recorded (analytics input);
    // a zero-key abandon is noise and is discarded.
    const previous = sessionRef.current;
    if (previous?.state() === "playing") {
      const abandoned = previous.abandon();
      if (abandoned.keystrokes > 0) void store.appendAttempt(abandoned);
    }
    setKeystrokes(0);
    setRecentKeys([]);
    setFinished(null);
    const session = startPracticeSession({
      exercise,
      source,
      engine,
      clock,
      difficulty,
    });
    sessionRef.current = session;
    const isLast = exerciseIndex === exercises.length - 1;
    session.onCleared((attempt) => {
      const medal = attempt.medal;
      if (medal) {
        setResults((rs) =>
          rs.map((r, i) => (i === exerciseIndex ? betterMedal(r, medal) : r)),
        );
        playClear(medal);
      }
      // The buffer is judged: freeze it (drops in-flight keys a fast typist
      // still has queued) and drop focus so Enter belongs to the dialog.
      engine.setEditable(false);
      engine.blur();
      const info = { attempt, exerciseIndex, isLastExercise: isLast };
      onAttemptFinishedRef.current(info);
      setFinished(info);
    });
    engine.focus();
  }, [
    clock,
    difficulty,
    exercise,
    exerciseIndex,
    exercises.length,
    source,
    store,
  ]);

  useEffect(() => {
    if (!hostRef.current) return;
    const engine = createVimEngine(hostRef.current);
    engineRef.current = engine;
    const offKeys = engine.onKeystroke((key) => {
      if (sessionRef.current?.state() !== "playing") return; // judged: freeze
      setKeystrokes((n) => n + 1);
      setRecentKeys((keys) => [...keys.slice(-19), key]);
    });
    // Not read inside onKeystroke: that fires before vim handles the key and
    // would show the previous mode (one key late).
    const offMode = engine.onModeChange(setMode);
    return () => {
      // Leaving mid-attempt (← マップ) is giving up: record it like a retry
      // does, so weakness analysis sees it (domain.md 例外ケース).
      const session = sessionRef.current;
      if (session?.state() === "playing") {
        const abandoned = session.abandon();
        if (abandoned.keystrokes > 0) {
          void storeRef.current.appendAttempt(abandoned);
        }
      }
      offKeys();
      offMode();
      engine.destroy();
      engineRef.current = null;
    };
  }, []);

  useEffect(() => {
    startExercise();
  }, [startExercise]);

  // Park BGM for the whole practice session (its own toggle, next to SFX).
  // Mount follows a navigation click, so the AudioContext may start.
  useEffect(() => {
    startBgm();
    return stopBgm;
  }, []);

  // Enter must ALWAYS fire the dialog's primary action. autoFocus covers the
  // normal case, but any neutral click (the dark backdrop, the 答え合わせ
  // text) drops focus to <body> and Enter would go nowhere — owner bug
  // report 2026-07-23, pinned by e2e/result-dialog.spec.ts.
  const dialogRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!finished) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const dialog = dialogRef.current;
      if (!dialog) return;
      if (event.key === "Tab") {
        // Modal: Tab cycles through the dialog's buttons instead of walking
        // out to the frozen screen behind it.
        const buttons = [...dialog.querySelectorAll("button")];
        if (buttons.length === 0) return;
        const at = buttons.findIndex((b) => b === document.activeElement);
        const step = event.shiftKey ? -1 : 1;
        const nextIndex = (at + step + buttons.length) % buttons.length;
        event.preventDefault();
        buttons[at === -1 ? 0 : nextIndex]?.focus();
        return;
      }
      if (event.key !== "Enter") return;
      if (dialog.contains(document.activeElement)) return;
      event.preventDefault();
      dialog.querySelector("button")?.click(); // first button = primary
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [finished]);

  if (!exercise) return null;

  // startExercise itself abandons (and records) any still-playing session.
  const retry = startExercise;

  const advance = () => setExerciseIndex((i) => i + 1);

  // Same lines the judgment uses (R3) — never re-derive them here.
  const { goldMax: goldLine, silverMax: silverLine } = medalThresholds(
    exercise.par,
    difficulty,
  );
  const gaugePercent = Math.min(100, (keystrokes / silverLine) * 100);
  const parMarker = (goldLine / silverLine) * 100;
  // Which medal is still reachable — the gauge/counter change color the
  // moment a line is crossed (playtest feedback: crossing felt like nothing).
  const zone =
    keystrokes <= goldLine
      ? "gold"
      : keystrokes <= silverLine
        ? "silver"
        : "bronze";
  const zoneColor = {
    gold: "bg-matcha",
    silver: "bg-silver",
    bronze: "bg-bronze",
  }[zone];
  const zoneText = {
    gold: "text-matcha",
    silver: "text-silver",
    bronze: "text-bronze",
  }[zone];
  const resultHint =
    zone === "gold"
      ? `パーフェクトまであと ${goldLine - keystrokes}`
      : zone === "silver"
        ? `ナイスまであと ${silverLine - keystrokes}`
        : "完走確定 — 何キーでもクリアはできる";

  return (
    <div className="mx-auto flex min-h-screen max-w-[1440px] flex-col">
      <header className="flex items-center justify-between border-b-3 border-ink bg-white/40 px-12 py-3 font-mono">
        <div className="flex items-center gap-4">
          {headerLeft}
          <SoundToggle />
          <BgmToggle />
        </div>
        <div className="flex items-center gap-1" aria-label="進行">
          <span className="mr-2 text-[0.625rem] tracking-widest text-cream-faint">
            ライド
          </span>
          {results.map((r, i) => (
            <span
              key={i}
              className={`h-4 w-4 border-2 ${
                i === exerciseIndex && r === null
                  ? "blink border-gold"
                  : r === null
                    ? "border-ink-bold bg-raised"
                    : "border-matcha-dim bg-matcha"
              }`}
            />
          ))}
          <span className="ml-2 text-[0.6875rem] text-cream-faint">
            {exerciseIndex + 1}/{exercises.length}
          </span>
        </div>
      </header>

      <div className="flex items-center justify-center gap-8 border-b-3 border-ink bg-white/55 py-3 font-mono">
        <div className="flex items-baseline gap-2">
          <span className="text-[0.625rem] tracking-widest text-cream-faint">
            キー
          </span>
          <motion.span
            key={keystrokes}
            initial={{ scale: keystrokes > 0 ? 1.35 : 1 }}
            animate={{ scale: 1 }}
            transition={{ type: "spring", stiffness: 700, damping: 22 }}
            className={`inline-block text-3xl font-black ${zoneText} [text-shadow:3px_3px_0_rgb(43_58_74/0.4)]`}
          >
            {keystrokes}
          </motion.span>
        </div>
        <div className="flex items-center gap-3">
          {/* re-mount on zone change → a visible pulse the moment a line is crossed */}
          <motion.div
            key={zone}
            initial={{ scale: zone === "gold" ? 1 : 1.08 }}
            animate={{ scale: 1 }}
            transition={{ type: "spring", stiffness: 500, damping: 18 }}
            className="relative h-[18px] w-[280px] border-3 border-ink-bold bg-white"
          >
            <div
              className={`absolute inset-y-0 left-0 ${zoneColor} transition-[width] duration-150`}
              style={{ width: `${gaugePercent}%` }}
            />
            <div
              className="absolute -top-1.5 h-6 w-[3px] bg-cream-dim"
              style={{ left: `${parMarker}%` }}
            />
          </motion.div>
          <span
            className={`text-xs font-extrabold ${zone === "gold" ? "text-gold" : zoneText}`}
          >
            {resultHint}
          </span>
        </div>
        <div className="text-sm text-cream-dim">お手本 {exercise.par} キー</div>
      </div>

      {/* Quest banner: the ride title is the star of the screen (playtest feedback:
          it was buried in the header, small and hard to notice). */}
      <div className="flex items-end justify-between gap-6 px-12 pt-6">
        <h1 className="text-3xl font-black tracking-wide [text-shadow:3px_3px_0_rgb(255_255_255/0.85)]">
          <span className="mr-3 align-middle font-mono text-sm font-black tracking-[0.3em] text-gold">
            ▶ ライド
          </span>
          {exercise.title}
        </h1>
        <p className="whitespace-nowrap pb-1 text-lg text-cream-dim">
          ゴールと同じ形にすればクリア。お手本以内ならパーフェクトライド!
        </p>
      </div>

      <main className="grid flex-1 grid-cols-[1fr_500px] gap-6 px-12 pb-6 pt-4">
        <section className="pixel-panel flex flex-col overflow-hidden !bg-editor">
          <div className="flex items-center justify-between border-b-3 border-ink bg-raised px-4 py-1.5 font-mono text-[0.625rem] tracking-widest text-cream-faint">
            <span>バッファ</span>
            <span>VIM エミュレーション</span>
          </div>
          <div ref={hostRef} className="editor-host min-h-[300px] flex-1" />
          <div className="flex items-center justify-between border-t-3 border-ink bg-raised px-4 py-1.5 font-mono text-xs">
            <span className="bg-matcha px-3 font-black tracking-widest text-[#17260a]">
              {mode.toUpperCase()}
            </span>
            <span className="text-cream-faint">hjkland</span>
          </div>
        </section>

        <aside className="flex flex-col gap-5">
          {(typeof sidePanel === "function"
            ? sidePanel({
                exercise,
                keystrokes,
                showHints: aids.showHints,
                difficulty,
                results,
              })
            : sidePanel) ??
            (aids.showHints ? <GuideHintPanel hint={exercise.hint} /> : null)}

          <div className="pixel-panel p-4">
            <div className="mb-2 font-mono text-sm font-black tracking-[0.2em] text-cream-dim">
              ゴール — この形にしよう
            </div>
            <pre className="overflow-x-auto rounded-lg border-2 border-ink bg-editor p-3 font-mono text-lg leading-9 text-editor-text">
              {exercise.targetBuffer}
            </pre>
          </div>

          {aids.showKeyLog && (
            <div className="pixel-panel p-4">
              <div className="mb-2 font-mono text-sm font-black tracking-[0.2em] text-cream-dim">
                インプット — 入力キー
              </div>
              <div className="flex min-h-8 flex-wrap gap-1">
                {recentKeys.map((key, i) => (
                  <kbd
                    key={`${i}-${key}`}
                    className="min-w-[32px] border-2 border-b-4 border-ink-bold bg-raised px-2 text-center font-mono text-lg font-bold"
                  >
                    {key === " " ? "␣" : key}
                  </kbd>
                ))}
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={retry}
            className="btn-chunky border-2 border-b-[5px] border-ink-bold bg-raised py-2.5 font-mono font-extrabold text-cream-dim"
          >
            もう一回乗る
          </button>
        </aside>
      </main>

      {finished && (
        <div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-label="結果"
          // Keep keyboard focus on the primary button even when the player
          // clicks the backdrop or non-interactive dialog text.
          onMouseDown={(event) => event.preventDefault()}
          className="fixed inset-0 z-10 flex items-center justify-center bg-black/70"
        >
          {/* the moment of the clear: a quick gold flash behind the modal */}
          <div aria-hidden="true" className="clear-flash fixed inset-0" />
          <motion.div
            initial={{ scale: 0.7, opacity: 0, y: 24 }}
            animate={{ scale: 1, opacity: 1, y: 0 }}
            transition={{ type: "spring", stiffness: 420, damping: 26 }}
            className="pixel-panel w-[640px] p-8 text-center [background:repeating-conic-gradient(from_0deg_at_50%_40%,rgb(255_210_94/0.08)_0deg_12deg,transparent_12deg_24deg),var(--color-surface)]"
          >
            {renderResult(finished, { retry: startExercise, advance }, results)}
            {aids.showSolution && (
              <SolutionReveal
                exercise={exercise}
                keystrokes={finished.attempt.keystrokes}
              />
            )}
          </motion.div>
        </div>
      )}
    </div>
  );
}

/**
 * Shared result-modal footer: XP/level chips and the primary/retry buttons.
 * The three screens (lesson/daily/drill) only differ in their celebration
 * line and primary action — pass those in; everything else lives here.
 */
export function ResultFooter({
  xpGained,
  primaryLabel,
  onPrimary,
  onRetry,
  retryLabel = "もう一回乗る",
  extraChips,
}: {
  xpGained: number;
  primaryLabel: string;
  onPrimary: () => void;
  onRetry: () => void;
  retryLabel?: string;
  extraChips?: ReactNode;
}) {
  const profile = useAppStore((s) => s.profile);
  const { level, intoLevel, neededForNext } = levelProgress(profile.xp);
  return (
    <>
      <div className="mt-4 flex justify-center gap-3 font-mono font-extrabold">
        {xpGained > 0 && (
          <span className="border-2 border-ink bg-raised px-3 py-1 text-gold">
            +{xpGained} XP
          </span>
        )}
        <span className="border-2 border-ink bg-raised px-3 py-1">
          Lv.{level} {intoLevel}/{neededForNext}
        </span>
        {extraChips}
      </div>
      <div className="mt-6 flex gap-3">
        <button
          type="button"
          autoFocus
          onClick={onPrimary}
          className="btn-chunky flex-1 border-b-[6px] border-shu-dark bg-shu py-3 font-black tracking-widest text-[#fff6ec]"
        >
          {primaryLabel}
        </button>
        <button
          type="button"
          onClick={onRetry}
          className="btn-chunky flex-1 border-2 border-b-[5px] border-ink-bold bg-raised py-3 font-mono font-extrabold text-cream-dim"
        >
          {retryLabel}
        </button>
      </div>
    </>
  );
}

/**
 * 答え合わせ: the model solution and its reasoning, shown after every attempt
 * (playtest feedback: clearing by brute force taught nothing). The par is the
 * model's length, so this is also "how the par is even possible".
 */
function SolutionReveal({
  exercise,
  keystrokes,
}: {
  exercise: Exercise;
  keystrokes: number;
}) {
  const solution = exercise.solution;
  if (!solution) return null;
  const beat = keystrokes <= exercise.par;
  return (
    <div className="mt-5 border-t-2 border-ink pt-4 text-left">
      <div className="mb-2 font-mono text-sm font-black tracking-[0.2em] text-cream-dim">
        答え合わせ — 模範解答({exercise.par} キー)
        {beat ? " / お手本と互角以上!!" : ` / あなた: ${keystrokes} キー`}
      </div>
      <div className="flex flex-wrap gap-1.5">
        {solution.map((key, i) => (
          <kbd
            key={i}
            className="min-w-[32px] border-2 border-b-4 border-ink-bold bg-raised px-2 text-center font-mono text-xl font-bold text-gold"
          >
            {key === "<Esc>" ? "Esc" : key === " " ? "␣" : key}
          </kbd>
        ))}
      </div>
      {exercise.hint && (
        <p className="mt-2 text-lg text-cream-dim">🎯 {exercise.hint}</p>
      )}
    </div>
  );
}

/** Mute toggle for the retro sound effects (preference lives in localStorage). */
function SoundToggle() {
  const [muted, setMuted] = useState(isMuted());
  return (
    <button
      type="button"
      aria-label={muted ? "効果音をオンにする" : "効果音をオフにする"}
      onClick={() => setMuted(toggleMuted())}
      className="text-sm text-cream-faint hover:text-cream"
    >
      {muted ? "🔇" : "🔊"}
    </button>
  );
}

/** Toggle for the park BGM (independent of the SFX mute). */
function BgmToggle() {
  const [muted, setMuted] = useState(isBgmMuted());
  return (
    <button
      type="button"
      aria-label={muted ? "BGMをオンにする" : "BGMをオフにする"}
      onClick={() => setMuted(toggleBgm())}
      className={`text-sm ${muted ? "text-cream-faint opacity-50" : "text-cream-faint"} hover:text-cream`}
    >
      🎵
    </button>
  );
}

/** Streak chip for the result footer (shown when the day's activity landed). */
export function StreakChip() {
  const profile = useAppStore((s) => s.profile);
  return (
    <span className="border-2 border-ink bg-raised px-3 py-1 text-shu">
      🔥 {profile.streak.current}日
    </span>
  );
}

/** Shared result headline for result modals. */
export function ResultHeadline({ attempt }: { attempt: Attempt }) {
  if (!attempt.medal) return null;
  return (
    <>
      <div className="ippon-pop text-6xl font-black tracking-wider text-gold [text-shadow:5px_5px_0_var(--color-shu-dark),8px_8px_0_rgb(43_58_74/0.35)]">
        {RESULT_WORD[attempt.medal]}
      </div>
      <div className="mt-2 font-mono text-cream-dim">
        {attempt.keystrokes} キー
      </div>
    </>
  );
}
