// @vitest-environment jsdom
/**
 * BackupPanel button-state wiring. gistBackup is mocked — what these tests
 * pin is that `busy` always returns to false, whatever path an action takes
 * (a stuck busy permanently disables all three buttons).
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ProgressStore } from "../core/ports";
import { initialProfile } from "../core/profile";
import { createAppStore, type BackupSync } from "./store";
import { StoreProvider } from "./storeContext";
import { BackupPanel } from "./BackupPanel";

const gist = vi.hoisted(() => ({
  pullBackup: vi.fn<() => Promise<string | null>>(),
  pushBackup: vi.fn<(json: string) => Promise<unknown>>(),
  findExistingBackup: vi.fn<(token: string) => Promise<string | null>>(),
  saveBackupConfig: vi.fn<(config: unknown) => void>(),
  // false = the panel starts on the "paste a token" form
  configured: true,
}));

vi.mock("../backup/gistBackup", () => ({
  loadBackupConfig: () =>
    gist.configured ? { token: "tok", gistId: null, lastBackupAt: null } : null,
  saveBackupConfig: gist.saveBackupConfig,
  findExistingBackup: gist.findExistingBackup,
  isBackupConfigured: () => true,
  pushBackup: gist.pushBackup,
  pullBackup: gist.pullBackup,
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  gist.pushBackup.mockReset();
  gist.findExistingBackup.mockReset();
  gist.saveBackupConfig.mockReset();
  gist.configured = true;
  importJson.mockClear();
  localStorage.clear();
});

const importJson = vi.fn<(json: string) => Promise<void>>(() =>
  Promise.resolve(),
);

function renderPanel(backupSync?: BackupSync) {
  const progressStore = {
    loadProfile: () => Promise.resolve(initialProfile),
    saveProfile: () => Promise.resolve(),
    appendAttempt: () => Promise.resolve(),
    loadAttempts: () => Promise.resolve([]),
    loadDailyChallenge: () => Promise.resolve(null),
    saveDailyChallenge: () => Promise.resolve(),
    exportJson: () => Promise.resolve("{}"),
    importJson,
  } satisfies ProgressStore;
  const clock = { now: () => new Date("2026-07-22T12:00:00") };
  const appStore = createAppStore(
    progressStore,
    clock,
    initialProfile,
    backupSync,
  );
  render(
    <StoreProvider store={appStore}>
      <BackupPanel />
    </StoreProvider>,
  );
  return appStore;
}

describe("BackupPanel", () => {
  it("re-enables the buttons after 復元 finds no backup yet (busy regression)", async () => {
    gist.pullBackup.mockResolvedValue(null); // gist not created yet
    vi.spyOn(window, "confirm").mockReturnValue(true);
    renderPanel();

    fireEvent.click(screen.getByRole("button", { name: "復元" }));

    await screen.findByText("まだバックアップがありません。");
    await waitFor(() => {
      for (const name of ["今すぐバックアップ", "復元", "無効化"]) {
        expect(
          screen.getByRole("button", { name }),
          `button ${name} should be enabled again`,
        ).not.toHaveProperty("disabled", true);
      }
    });
  });

  describe("while auto backup is suspended by a failed restore", () => {
    const suspended: BackupSync = { status: "suspended", reason: "offline" };

    it("does not overwrite the cloud copy unless the owner confirms", () => {
      vi.spyOn(window, "confirm").mockReturnValue(false);
      const appStore = renderPanel(suspended);

      fireEvent.click(
        screen.getByRole("button", { name: "今すぐバックアップ" }),
      );

      expect(gist.pushBackup).not.toHaveBeenCalled();
      expect(appStore.getState().backupSync.status).toBe("suspended");
    });

    it("resumes auto backup after a confirmed manual backup", async () => {
      vi.spyOn(window, "confirm").mockReturnValue(true);
      gist.pushBackup.mockResolvedValue({
        token: "tok",
        gistId: "g1",
        lastBackupAt: "2026-12-01T03:00:00.000Z",
      });
      const appStore = renderPanel(suspended);

      fireEvent.click(
        screen.getByRole("button", { name: "今すぐバックアップ" }),
      );

      await screen.findByText("バックアップしました ✓");
      expect(appStore.getState().backupSync.status).toBe("active");
    });
  });

  describe("enabling with a token", () => {
    const enableWith = (token: string) => {
      gist.configured = false;
      renderPanel();
      fireEvent.change(screen.getByPlaceholderText(/GitHub トークン/), {
        target: { value: token },
      });
      fireEvent.click(screen.getByRole("button", { name: "有効にする" }));
    };

    it("reconnects to the backup gist the account already has", async () => {
      gist.findExistingBackup.mockResolvedValue("g-old");
      vi.spyOn(window, "confirm").mockReturnValue(false); // decline the restore
      enableWith("tok");

      await screen.findByText(/既存のバックアップが見つかりました/);
      expect(gist.saveBackupConfig).toHaveBeenCalledWith({
        token: "tok",
        gistId: "g-old",
        lastBackupAt: null,
      });
      expect(importJson).not.toHaveBeenCalled();
    });

    it("offers to restore the found backup onto a blank profile", async () => {
      gist.findExistingBackup.mockResolvedValue("g-old");
      gist.pullBackup.mockResolvedValue('{"app":"hjkland"}');
      vi.spyOn(window, "confirm").mockReturnValue(true);
      enableWith("tok");

      await waitFor(() =>
        expect(importJson).toHaveBeenCalledWith('{"app":"hjkland"}'),
      );
    });

    it("starts fresh when the account has no backup yet", async () => {
      gist.findExistingBackup.mockResolvedValue(null);
      enableWith("tok");

      await screen.findByText(/初回保存を/);
      expect(gist.saveBackupConfig).toHaveBeenCalledWith({
        token: "tok",
        gistId: null,
        lastBackupAt: null,
      });
    });

    it("stays disabled when the lookup fails, so no duplicate gist is made", async () => {
      gist.findExistingBackup.mockRejectedValue(
        new Error("GitHub トークンが無効です(gist 権限を確認)"),
      );
      enableWith("bad");

      await screen.findByText(/トークンが無効/);
      expect(gist.saveBackupConfig).not.toHaveBeenCalled();
      expect(screen.getByRole("button", { name: "有効にする" })).toBeDefined();
    });
  });
});
