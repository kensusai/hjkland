/**
 * App-wide warning bars, rendered above every screen. Both mean "what you see
 * may not be what is stored", so they stay until the page is reloaded.
 */
import type { ReactNode } from "react";
import { useAppStore } from "./storeContext";

function NoticeBar({
  children,
  reloadLabel,
}: {
  children: ReactNode;
  reloadLabel: string;
}) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2 border-b-4 border-shu-dark bg-shu px-4 py-3 text-lg font-bold text-[#fff6ec]"
    >
      <span>{children}</span>
      <button
        type="button"
        onClick={() => window.location.reload()}
        className="btn-chunky border-2 border-b-4 border-ink-bold bg-raised px-4 py-1 font-extrabold text-cream"
      >
        {reloadLabel}
      </button>
    </div>
  );
}

/**
 * Shown while auto backup is suspended after a failed boot restore. Reloading
 * retries the restore; backing up by hand (BackupPanel) keeps what is here.
 */
export function BackupSuspendedNotice() {
  const backupSync = useAppStore((s) => s.backupSync);
  if (backupSync.status !== "suspended") return null;
  return (
    <NoticeBar reloadLabel="再読み込みしてもう一度復元">
      クラウドのバックアップを復元できませんでした({backupSync.reason}
      )。上書きを防ぐため、自動バックアップを止めています。
    </NoticeBar>
  );
}

/**
 * Shown once any progress write failed (storage full, connection closed by
 * another tab upgrading the database). Play since then is not on disk.
 */
export function SaveFailedNotice() {
  const saveFailure = useAppStore((s) => s.saveFailure);
  if (saveFailure === null) return null;
  return (
    <NoticeBar reloadLabel="再読み込み">
      進捗を保存できませんでした({saveFailure}
      )。このまま続けても記録は残りません。再読み込みしてください。
    </NoticeBar>
  );
}
