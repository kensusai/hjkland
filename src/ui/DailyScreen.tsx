/**
 * Daily challenge screen (R13–R15): resolves today's frozen record (creating
 * and persisting it on first open), plays it via PracticePlayer, and settles
 * XP/streak through core's applyDailyAttempt.
 */
import { useEffect, useRef, useState } from "react";
import { applyDailyAttempt, resolveDailyChallenge } from "../core/daily";
import { localDateOf } from "../core/localDate";
import type { DailyChallengeRecord } from "../core/ports";
import {
  ResultHeadline,
  PracticePlayer,
  ResultFooter,
  type FinishedInfo,
} from "./PracticePlayer";
import { errorMessage, LoadingScreen, MessageScreen } from "./ScreenStatus";
import { useAppStore } from "./storeContext";

type State =
  | { status: "loading" }
  | { status: "unavailable" }
  | { status: "error"; message: string }
  | { status: "ready"; record: DailyChallengeRecord };

export function DailyScreen() {
  const store = useAppStore((s) => s.store);
  const clock = useAppStore((s) => s.clock);
  const profile = useAppStore((s) => s.profile);
  const setProfile = useAppStore((s) => s.setProfile);
  const navigate = useAppStore((s) => s.navigate);
  const [state, setState] = useState<State>({ status: "loading" });
  const [settled, setSettled] = useState<{ xpGained: number } | null>(null);
  const profileRef = useRef(profile);
  profileRef.current = profile;

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const today = localDateOf(clock.now());
        const existing = await store.loadDailyChallenge(today);
        const record = resolveDailyChallenge(
          existing,
          today,
          profileRef.current,
        );
        if (cancelled) return;
        if (!record) {
          setState({ status: "unavailable" });
          return;
        }
        if (!existing) await store.saveDailyChallenge(record); // freeze (R13)
        if (!cancelled) setState({ status: "ready", record });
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
        きょうのライドは、もう少しレッスンを進めるとオープンする。
      </MessageScreen>
    );
  }
  if (state.status === "error") {
    return (
      <MessageScreen onHome={goHome} detail={state.message}>
        きょうのライドを読み込めませんでした。再読み込みしても直らないときは、エクスポート済みの
        JSON をインポートして復旧できます。
      </MessageScreen>
    );
  }

  const record = state.record;

  const onAttemptFinished = (info: FinishedInfo) => {
    void store.appendAttempt(info.attempt);
    const outcome = applyDailyAttempt(profileRef.current, record, info.attempt);
    if (outcome.profile !== profileRef.current) {
      setProfile(outcome.profile);
      void store.saveDailyChallenge(outcome.record);
      setState({ status: "ready", record: outcome.record });
    }
    setSettled({ xpGained: outcome.xpGained });
  };

  return (
    <PracticePlayer
      exercises={[record.exercise]}
      source="daily"
      headerLeft={
        <>
          <button
            type="button"
            onClick={goHome}
            className="text-sm text-cream-faint hover:text-cream"
          >
            ← マップ
          </button>
          <span className="border-2 border-ink px-2 text-[0.625rem] tracking-widest text-gold">
            きょうのライド · {record.date}
          </span>
        </>
      }
      onAttemptFinished={onAttemptFinished}
      renderResult={(info, controls) => (
        <DailyResult
          info={info}
          xpGained={settled?.xpGained ?? 0}
          onRetry={controls.retry}
          onHome={goHome}
        />
      )}
    />
  );
}

function DailyResult({
  info,
  xpGained,
  onRetry,
  onHome,
}: {
  info: FinishedInfo;
  xpGained: number;
  onRetry: () => void;
  onHome: () => void;
}) {
  const profile = useAppStore((s) => s.profile);
  return (
    <>
      <ResultHeadline attempt={info.attempt} />
      <div className="mt-3 font-mono text-sm font-black text-matcha">
        今日のライド、完了!! 🔥{profile.streak.current}日
      </div>
      <p className="mt-2 text-lg text-cream-dim">
        自己ベスト:{" "}
        {profile.exerciseBests[info.attempt.exerciseId]?.keystrokes ?? "—"}{" "}
        キー。同じライドをより少ないキーでクリアすると「ベスト更新」だ。
      </p>
      <ResultFooter
        xpGained={xpGained}
        primaryLabel="パークへ ▶"
        onPrimary={onHome}
        onRetry={onRetry}
        retryLabel="ベスト更新を狙う"
      />
    </>
  );
}
