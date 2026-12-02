// @vitest-environment jsdom
/**
 * App boot recovery (ADR-0008): the cloud snapshot must only replace local
 * data when the local store is REALLY empty. A profile with no XP and no
 * lesson clears but with recorded attempts (an abandoned-only history) is
 * not empty — restoring over it would erase newer history with an older
 * backup.
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commandId, exerciseId } from "../core/ids";
import type { Attempt } from "../core/practice/attempt";
import type { ProgressStore } from "../core/ports";
import { localDate } from "../core/localDate";
import { initialProfile, type Profile } from "../core/profile";
import { App } from "./App";

const gist = vi.hoisted(() => ({
  pullBackup: vi.fn<() => Promise<string | null>>(),
}));

vi.mock("../backup/gistBackup", () => ({
  isBackupConfigured: () => true,
  pullBackup: gist.pullBackup,
  pushBackup: () => Promise.resolve(),
  loadBackupConfig: () => null,
  saveBackupConfig: () => {},
}));

beforeEach(() => {
  gist.pullBackup.mockReset();
  gist.pullBackup.mockResolvedValue('{"app":"hjkland"}');
});

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const abandonedAttempt: Attempt = {
  exerciseId: exerciseId("s1-l1-e1"),
  source: "lesson",
  playedAt: new Date("2026-07-21T12:00:00"),
  result: "abandoned",
  keystrokes: 4,
  medal: null,
  practicedCommands: [commandId("x")],
  durationMs: 3000,
};

function fakeStore(attempts: Attempt[], profile: Profile = initialProfile) {
  const importJson = vi.fn<(json: string) => Promise<void>>(() =>
    Promise.resolve(),
  );
  const store: ProgressStore = {
    loadProfile: () => Promise.resolve(profile),
    saveProfile: () => Promise.resolve(),
    appendAttempt: () => Promise.resolve(),
    loadAttempts: () => Promise.resolve(attempts),
    loadDailyChallenge: () => Promise.resolve(null),
    saveDailyChallenge: () => Promise.resolve(),
    exportJson: () => Promise.resolve("{}"),
    importJson,
  };
  return { store, importJson };
}

const clock = { now: () => new Date("2026-07-22T12:00:00") };

describe("App boot recovery", () => {
  it("does not overwrite an abandoned-only local history with the backup", async () => {
    const { store, importJson } = fakeStore([abandonedAttempt]);
    render(<App openStore={() => Promise.resolve(store)} clock={clock} />);
    await screen.findByText(/つぎのライド/);
    expect(importJson).not.toHaveBeenCalled();
  });

  it("still restores when the store is truly empty", async () => {
    const { store, importJson } = fakeStore([]);
    render(<App openStore={() => Promise.resolve(store)} clock={clock} />);
    await screen.findByText(/つぎのライド/);
    expect(importJson).toHaveBeenCalledTimes(1);
  });

  it("warns that auto backup is paused when the restore fails", async () => {
    // Booting blank after a failed restore is the dangerous state: the next
    // auto-push would replace the good snapshot with this empty progress.
    gist.pullBackup.mockRejectedValue(new Error("GitHub API エラー (500)"));
    const { store } = fakeStore([]);
    render(<App openStore={() => Promise.resolve(store)} clock={clock} />);
    await screen.findByText(/つぎのライド/);
    expect(screen.getByRole("alert").textContent).toMatch(
      /復元できませんでした.*GitHub API エラー \(500\)/,
    );
  });

  it("shows no warning after a successful restore", async () => {
    const { store } = fakeStore([]);
    render(<App openStore={() => Promise.resolve(store)} clock={clock} />);
    await screen.findByText(/つぎのライド/);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("home streak display", () => {
  const withStreak = (lastActive: string): Profile => ({
    ...initialProfile,
    xp: 50,
    streak: {
      current: 12,
      longest: 12,
      lastActiveDate: localDate(lastActive),
      freezes: 0,
    },
  });

  it("shows a live streak", async () => {
    const { store } = fakeStore([], withStreak("2026-07-21")); // yesterday
    render(<App openStore={() => Promise.resolve(store)} clock={clock} />);
    await screen.findByText(/12日連続来園/);
  });

  it("does not keep cheering a streak that already broke (R10)", async () => {
    const { store } = fakeStore([], withStreak("2026-07-01")); // 3 weeks ago
    render(<App openStore={() => Promise.resolve(store)} clock={clock} />);
    await screen.findByText(/つぎのライド/);
    expect(screen.queryByText(/12日連続来園/)).toBeNull();
  });
});

describe("boot failure", () => {
  it("offers the import right on the error screen", async () => {
    const { store, importJson } = fakeStore([]);
    const corrupt: ProgressStore = {
      ...store,
      loadProfile: () => Promise.reject(new Error("profile is corrupt")),
    };
    const { container } = render(
      <App openStore={() => Promise.resolve(corrupt)} clock={clock} />,
    );
    await screen.findByText(/読み込みに失敗しました/);
    expect(screen.getByText(/profile is corrupt/)).toBeDefined();
    expect(screen.getByRole("button", { name: "インポート" })).toBeDefined();

    const file = new File(['{"app":"hjkland"}'], "backup.json", {
      type: "application/json",
    });
    fireEvent.change(container.querySelector('input[type="file"]')!, {
      target: { files: [file] },
    });
    await waitFor(() =>
      expect(importJson).toHaveBeenCalledWith('{"app":"hjkland"}'),
    );
  });
});

describe("home entry points", () => {
  it("lets Enter start the recommended ride it advertises", async () => {
    const { store } = fakeStore([abandonedAttempt]);
    render(<App openStore={() => Promise.resolve(store)} clock={clock} />);
    const ride = await screen.findByRole("button", { name: /乗りにいく/ });
    expect(document.activeElement).toBe(ride);
  });

  it("names lesson nodes in Japanese for screen readers", async () => {
    const { store } = fakeStore([abandonedAttempt]);
    render(<App openStore={() => Promise.resolve(store)} clock={clock} />);
    await screen.findByText(/つぎのライド/);
    expect(
      screen.getAllByRole("button", { name: /おすすめの次/ }),
    ).toHaveLength(1);
    expect(
      screen.queryByRole("button", { name: /\((current|upcoming|cleared)\)/ }),
    ).toBeNull();
  });
});
