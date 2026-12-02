/**
 * Drill screen: a session of generated exercises weighted toward weak
 * commands (R19, P6). Completing the session counts as the day's learning activity.
 */
import { useEffect, useRef, useState } from "react";
import { weakCommands } from "../core/analytics/weakness";
import {
  applyPracticeAttempt,
  recordLearningActivity,
} from "../core/applyProgress";
import { unlockedCommands } from "../core/curriculum/curriculum";
import { areas } from "../core/curriculum/areas";
import { generateDrill } from "../core/generation/generate";
import type { Exercise } from "../core/practice/exercise";
import {
  PracticePlayer,
  ResultFooter,
  RESULT_SHORT,
  ResultHeadline,
  StreakChip,
  type ExerciseResults,
  type FinishedInfo,
} from "./PracticePlayer";
import { errorMessage, LoadingScreen, MessageScreen } from "./ScreenStatus";
import { useAppStore } from "./storeContext";

type State =
  | { status: "loading" }
  | { status: "unavailable" }
  | { status: "error"; message: string }
  | { status: "ready"; exercises: Exercise[] };

export function DrillScreen() {
  const store = useAppStore((s) => s.store);
  const clock = useAppStore((s) => s.clock);
  const profile = useAppStore((s) => s.profile);
  const setProfile = useAppStore((s) => s.setProfile);
  const navigate = useAppStore((s) => s.navigate);
  const [state, setState] = useState<State>({ status: "loading" });
  const [lastXp, setLastXp] = useState(0);
  const profileRef = useRef(profile);
  profileRef.current = profile;

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const attempts = await store.loadAttempts(); // analytics path, not boot
        if (cancelled) return;
        const exercises = generateDrill({
          seed: clock.now().getTime().toString(),
          unlocked: unlockedCommands(profileRef.current, areas),
          weakCommands: weakCommands(attempts),
        });
        setState(
          exercises.length === 0
            ? { status: "unavailable" }
            : { status: "ready", exercises },
        );
      } catch (error) {
        if (!cancelled) {
          setState({ status: "error", message: errorMessage(error) });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [clock, store]);

  const goHome = () => navigate({ screen: "home" });
  if (state.status === "loading") return <LoadingScreen />;
  if (state.status === "unavailable") {
    return (
      <MessageScreen onHome={goHome}>
        ドリルは、もう少しレッスンを進めるとオープンする。
      </MessageScreen>
    );
  }
  if (state.status === "error") {
    return (
      <MessageScreen onHome={goHome} detail={state.message}>
        ドリルを読み込めませんでした。再読み込みしても直らないときは、エクスポート済みの
        JSON をインポートして復旧できます。
      </MessageScreen>
    );
  }

  const onAttemptFinished = (info: FinishedInfo) => {
    void store.appendAttempt(info.attempt);
    const practice = applyPracticeAttempt(profileRef.current, info.attempt);
    let next = practice.profile;
    if (info.isLastExercise) {
      next = recordLearningActivity(next, info.attempt.playedAt).profile;
    }
    if (next !== profileRef.current) setProfile(next);
    setLastXp(practice.xpGained);
  };

  return (
    <PracticePlayer
      exercises={state.exercises}
      source="drill"
      headerLeft={
        <>
          <button
            type="button"
            onClick={goHome}
            className="text-sm text-cream-faint hover:text-cream"
          >
            ← マップ
          </button>
          <span className="border-2 border-ink px-2 text-[0.625rem] tracking-widest text-shu">
            ドリル · {state.exercises.length}連続ライド
          </span>
        </>
      }
      sidePanel={({ exercise: playing, showHints, results }) => {
        // The player's LIVE exercise decides the highlight — "first ride
        // without a result" would point at the next one while a cleared
        // ride is being retried.
        const currentRide = state.exercises.indexOf(playing);
        return (
          <div className="pixel-panel p-4">
            <div className="mb-3 font-mono text-xs font-black tracking-[0.2em] text-shu">
              🎫 ライドチケット — {results.filter(Boolean).length}/
              {state.exercises.length} クリア
            </div>
            <div className="flex flex-col gap-2">
              {state.exercises.map((ex, i) => {
                const result = results[i];
                const isCurrent = i === currentRide;
                return (
                  <div
                    key={ex.id}
                    className={`flex items-center gap-3 border-2 px-3 py-1.5 font-mono text-sm ${
                      isCurrent
                        ? "border-shu bg-[#ffe9e4]"
                        : result
                          ? "border-ink opacity-60"
                          : "border-ink-bold opacity-40"
                    }`}
                  >
                    <span className="text-xl">{result ? "✅" : "🎫"}</span>
                    <span
                      className={`font-black ${isCurrent ? "text-shu-dark" : "text-cream-dim"} ${result ? "line-through" : ""}`}
                    >
                      {ex.practicedCommands.slice(0, 4).join(" ")}
                    </span>
                    {isCurrent && (
                      <span className="blink ml-auto text-[0.625rem] text-gold">
                        ◀ いまここ
                      </span>
                    )}
                    {result && (
                      <span className="ml-auto text-[0.625rem] font-black text-matcha">
                        {RESULT_SHORT[result]}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
            {showHints && playing.hint && (
              <p className="mt-3 border-t-2 border-ink pt-2 text-lg text-cream-dim">
                💡 {playing.hint}
              </p>
            )}
          </div>
        );
      }}
      onAttemptFinished={onAttemptFinished}
      renderResult={(info, controls, results) => (
        <DrillResult
          info={info}
          xpGained={lastXp}
          results={results}
          onRetry={controls.retry}
          onNext={info.isLastExercise ? goHome : controls.advance}
        />
      )}
    />
  );
}

function DrillResult({
  info,
  xpGained,
  results,
  onRetry,
  onNext,
}: {
  info: FinishedInfo;
  xpGained: number;
  results: ExerciseResults;
  onRetry: () => void;
  onNext: () => void;
}) {
  return (
    <>
      <ResultHeadline attempt={info.attempt} />
      {info.isLastExercise && (
        <>
          <div className="mt-3 font-mono font-black text-matcha">
            {results.length}連続ライド、完走!! 記録:
          </div>
          <div className="mt-2 flex justify-center gap-2 font-mono text-sm font-black">
            {/* The last ride's result modal only opens once every ride is
                cleared, so every entry has a result here. */}
            {results.map(
              (r, i) =>
                r && (
                  <span
                    key={i}
                    className="border-2 border-matcha-dim px-2 py-0.5 text-matcha"
                  >
                    {RESULT_SHORT[r]}
                  </span>
                ),
            )}
          </div>
        </>
      )}
      <ResultFooter
        xpGained={xpGained}
        primaryLabel={info.isLastExercise ? "パークへ ▶" : "次のライド ▶"}
        onPrimary={onNext}
        onRetry={onRetry}
        extraChips={info.isLastExercise ? <StreakChip /> : undefined}
      />
    </>
  );
}
