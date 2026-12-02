/**
 * App store (zustand): the single Profile shared across screens, plus
 * navigation. Persistence and all rule math stay in core/storage; this store
 * only holds the current Profile in memory and forwards saves. Screens read
 * the profile and dispatch intents — they never compute rules (docs/frontend.md).
 */
import { create } from "zustand";
import { DIFFICULTIES, type Difficulty } from "../core/difficulty";
import { isBackupConfigured, pushBackup } from "../backup/gistBackup";
import type { Clock, ProgressStore } from "../core/ports";
import type { Profile } from "../core/profile";
import { errorMessage } from "./ScreenStatus";
import {
  evaluateAchievements,
  type AchievementDef,
} from "../core/progression/achievements";

export type Route =
  | { screen: "home" }
  | { screen: "lesson"; areaIndex: number; lessonIndex: number }
  | { screen: "daily" }
  | { screen: "drill" }
  | { screen: "quiz" };

const DIFFICULTY_KEY = "hjkland-difficulty";
function loadDifficulty(): Difficulty {
  const v =
    typeof localStorage !== "undefined"
      ? localStorage.getItem(DIFFICULTY_KEY)
      : null;
  // Parse against core's list so a new difficulty is recognized here too.
  return DIFFICULTIES.find((d) => d === v) ?? "normal";
}

/**
 * Whether the debounced auto-push may run (ADR-0008). Suspended when the
 * boot-time restore failed: local progress is blank at that point, and
 * pushing it would overwrite the good cloud snapshot with nothing.
 */
export type BackupSync =
  { status: "active" } | { status: "suspended"; reason: string };

interface AppState {
  /**
   * The progress store screens write through. Its writes never reject: a
   * failure lands in `saveFailure` instead (see reportingWrites).
   */
  store: ProgressStore;
  /**
   * Message of the first write that failed, or null while every save has
   * succeeded. Once set, what is on screen is no longer what is on disk —
   * only a reload gets back in sync, so it is never cleared.
   */
  saveFailure: string | null;
  clock: Clock;
  profile: Profile;
  backupSync: BackupSync;
  /**
   * Lift the suspension — only after the owner chose which side wins (a
   * manual backup of the current progress; a manual restore reloads instead).
   */
  resumeBackupSync: () => void;
  route: Route;
  difficulty: Difficulty;
  setDifficulty: (d: Difficulty) => void;
  /** Achievements unlocked by the latest profile change, for the toast. */
  unlockedToast: AchievementDef[];
  /**
   * Replace the profile, run achievement evaluation (R18) and persist the
   * result (fire-and-forget save; a failure shows up in `saveFailure`).
   */
  setProfile: (profile: Profile) => void;
  dismissToast: () => void;
  navigate: (route: Route) => void;
}

/**
 * Debounced cloud backup (ADR-0008): after progress changes settle, push the
 * whole export to the configured gist. Best-effort — failures are logged, not
 * surfaced (the local save already succeeded).
 */
let backupTimer: ReturnType<typeof setTimeout> | undefined;
function scheduleBackup(store: ProgressStore) {
  if (!isBackupConfigured()) return;
  clearTimeout(backupTimer);
  backupTimer = setTimeout(() => {
    void store
      .exportJson()
      .then((json) => pushBackup(json))
      .catch((error) => console.warn("[backup] push failed:", error));
  }, 4000);
}

/**
 * Wrap the store so a failed write is reported instead of rejected. Screens
 * fire writes without awaiting (the UI must not wait on IndexedDB), so a
 * rejection would only ever reach the console while the screen keeps showing
 * progress that was never saved (domain.md 禁止事項: 進捗を警告なしに失わない).
 * Reads and import/export keep rejecting — their callers show the error.
 */
function reportingWrites(
  store: ProgressStore,
  onFailure: (message: string) => void,
): ProgressStore {
  const report = (error: unknown) => {
    console.error("[storage] save failed:", error);
    onFailure(errorMessage(error));
  };
  return {
    loadProfile: () => store.loadProfile(),
    loadAttempts: () => store.loadAttempts(),
    loadDailyChallenge: (date) => store.loadDailyChallenge(date),
    exportJson: () => store.exportJson(),
    importJson: (json) => store.importJson(json),
    saveProfile: (profile) => store.saveProfile(profile).catch(report),
    appendAttempt: (attempt) => store.appendAttempt(attempt).catch(report),
    saveDailyChallenge: (record) =>
      store.saveDailyChallenge(record).catch(report),
  };
}

export function createAppStore(
  store: ProgressStore,
  clock: Clock,
  profile: Profile,
  backupSync: BackupSync = { status: "active" },
) {
  return create<AppState>((set, get) => ({
    store: reportingWrites(store, (message) =>
      // Keep the first failure: it is the one that started the divergence.
      set((state) => ({ saveFailure: state.saveFailure ?? message })),
    ),
    saveFailure: null,
    clock,
    profile,
    backupSync,
    resumeBackupSync: () => set({ backupSync: { status: "active" } }),
    route: { screen: "home" },
    difficulty: loadDifficulty(),
    setDifficulty: (difficulty) => {
      localStorage.setItem(DIFFICULTY_KEY, difficulty);
      set({ difficulty });
    },
    unlockedToast: [],
    setProfile: (profile) => {
      const { profile: withAchievements, newlyUnlocked } = evaluateAchievements(
        profile,
        get().clock.now(),
      );
      set((state) => ({
        profile: withAchievements,
        unlockedToast: newlyUnlocked.length
          ? [...state.unlockedToast, ...newlyUnlocked]
          : state.unlockedToast,
      }));
      void get().store.saveProfile(withAchievements);
      if (get().backupSync.status === "active") scheduleBackup(get().store);
    },
    dismissToast: () => set({ unlockedToast: [] }),
    navigate: (route) => set({ route }),
  }));
}

export type AppStore = ReturnType<typeof createAppStore>;
