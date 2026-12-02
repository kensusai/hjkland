/**
 * Root component: boots persistence, builds the app store, then routes between
 * the five screens (home, lesson, daily, drill, quiz). Boot state is a
 * discriminated union (docs/frontend.md) — no boolean soup.
 */
import { useEffect, useState } from "react";
import type { Clock, ProgressStore } from "../core/ports";
import { initialProfile } from "../core/profile";
import { isBackupConfigured, pullBackup } from "../backup/gistBackup";
import { ImportButton } from "./ImportButton";
import { errorMessage, LoadingScreen } from "./ScreenStatus";
import { createAppStore, type AppStore, type BackupSync } from "./store";
import { StoreProvider, useAppStore } from "./storeContext";
import { AchievementToast } from "./AchievementToast";
import { BackupSuspendedNotice, SaveFailedNotice } from "./Notices";
import { DailyScreen } from "./DailyScreen";
import { DrillScreen } from "./DrillScreen";
import { HomeScreen } from "./HomeScreen";
import { QuizScreen } from "./QuizScreen";
import { LessonScreen } from "./LessonScreen";

type BootState =
  | { status: "loading" }
  | { status: "ready"; appStore: AppStore }
  // store is null when the database itself could not be opened: nothing can
  // be imported into it then.
  | { status: "error"; message: string; store: ProgressStore | null };

export function App({
  openStore,
  clock,
}: {
  openStore: () => Promise<ProgressStore>;
  clock: Clock;
}) {
  const [boot, setBoot] = useState<BootState>({ status: "loading" });

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      let store: ProgressStore | null = null;
      try {
        store = await openStore();
        let profile = await store.loadProfile();
        // Recovery: if local storage is empty (e.g. the browser purged
        // IndexedDB after inactivity) but a cloud backup is configured, pull
        // it back before showing a fresh start (ADR-0008).
        // "Empty" must include the attempt log: an abandoned-only history
        // has no XP and no clears but is still newer than any snapshot —
        // wiping it would lose data. loadAttempts stays off the normal boot
        // path (only runs when the profile already looks blank).
        const looksEmpty =
          Object.keys(profile.lessonClears).length === 0 &&
          profile.xp === initialProfile.xp &&
          (await store.loadAttempts()).length === 0;
        let backupSync: BackupSync = { status: "active" };
        if (looksEmpty && isBackupConfigured()) {
          try {
            const json = await pullBackup();
            if (json) {
              await store.importJson(json);
              profile = await store.loadProfile();
            }
          } catch (error) {
            // Boot blank, but never let that blank progress be auto-pushed
            // over the snapshot we just failed to read.
            console.warn("[backup] restore failed:", error);
            backupSync = { status: "suspended", reason: errorMessage(error) };
          }
        }
        if (cancelled) return;
        const appStore = createAppStore(store, clock, profile, backupSync);
        // Deep link from the daily reminder: ?mode=quiz opens the phone quiz.
        const params = new URLSearchParams(window.location.search);
        if (params.get("mode") === "quiz") {
          appStore.getState().navigate({ screen: "quiz" });
        }
        setBoot({ status: "ready", appStore });
      } catch (error) {
        if (!cancelled) {
          setBoot({ status: "error", message: errorMessage(error), store });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [openStore, clock]);

  switch (boot.status) {
    case "loading":
      return <LoadingScreen />;
    case "error":
      return <BootErrorScreen message={boot.message} store={boot.store} />;
    case "ready":
      return (
        <StoreProvider store={boot.appStore}>
          <SaveFailedNotice />
          <BackupSuspendedNotice />
          <Router />
          <AchievementToast />
        </StoreProvider>
      );
  }
}

/**
 * Boot failed: the stored progress could not be read. The recovery actions
 * live here because no other screen is reachable from this state.
 */
function BootErrorScreen({
  message,
  store,
}: {
  message: string;
  store: ProgressStore | null;
}) {
  const [status, setStatus] = useState<string | null>(null);
  const restoreFromCloud = async (target: ProgressStore) => {
    setStatus("クラウドから復元しています…");
    try {
      const json = await pullBackup();
      if (!json) {
        setStatus("クラウドにバックアップがありません。");
        return;
      }
      await target.importJson(json);
      window.location.reload();
    } catch (error) {
      setStatus(`復元に失敗しました: ${errorMessage(error)}`);
    }
  };
  const buttonClass =
    "btn-chunky border-2 border-b-4 border-ink-bold bg-raised px-5 py-2 font-extrabold text-cream";
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-4 px-6 text-center">
      <p className="text-xl font-black text-shu-dark">
        進捗データの読み込みに失敗しました。
      </p>
      <p className="max-w-xl font-mono text-xs text-cream-faint">{message}</p>
      <p className="max-w-xl text-lg text-cream-dim">
        再読み込みしても直らないときは、バックアップから復旧できます(いまの保存データは置き換わります)。
      </p>
      <div className="flex flex-wrap justify-center gap-3">
        <button
          type="button"
          className={buttonClass}
          onClick={() => window.location.reload()}
        >
          再読み込み
        </button>
        {store && <ImportButton store={store} className={buttonClass} />}
        {store && isBackupConfigured() && (
          <button
            type="button"
            className={buttonClass}
            onClick={() => void restoreFromCloud(store)}
          >
            クラウドから復元
          </button>
        )}
      </div>
      {status && (
        <p role="status" className="text-lg text-cream-dim">
          {status}
        </p>
      )}
    </main>
  );
}

function Router() {
  const route = useAppStore((s) => s.route);
  switch (route.screen) {
    case "home":
      return <HomeScreen />;
    case "lesson":
      return (
        <LessonScreen
          key={`${route.areaIndex}-${route.lessonIndex}`}
          areaIndex={route.areaIndex}
          lessonIndex={route.lessonIndex}
        />
      );
    case "daily":
      return <DailyScreen />;
    case "drill":
      return <DrillScreen />;
    case "quiz":
      return <QuizScreen />;
  }
}
