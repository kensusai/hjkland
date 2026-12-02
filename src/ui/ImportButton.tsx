/**
 * Import progress from an exported JSON file (UC6): replaces everything in
 * the store, then reboots the app on the imported data. A real <button>
 * drives the hidden file input so the action is reachable by keyboard.
 */
import { useRef } from "react";
import type { ProgressStore } from "../core/ports";
import { errorMessage } from "./ScreenStatus";

export function ImportButton({
  store,
  confirmMessage,
  className,
}: {
  store: ProgressStore;
  /** Asked before replacing existing progress; omit when there is nothing
   * loadable to lose (boot error screen). */
  confirmMessage?: string;
  className: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);

  const onFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const input = event.target;
    const file = input.files?.[0];
    if (!file) return;
    if (confirmMessage && !window.confirm(confirmMessage)) {
      input.value = "";
      return;
    }
    try {
      await store.importJson(await file.text());
      window.location.reload(); // reboot on the imported profile
    } catch (error) {
      window.alert(
        `インポートに失敗しました(データは変更されていません): ${errorMessage(error)}`,
      );
      input.value = "";
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        className={className}
      >
        インポート
      </button>
      <input
        ref={inputRef}
        type="file"
        accept="application/json"
        className="hidden"
        tabIndex={-1}
        aria-hidden="true"
        onChange={onFile}
      />
    </>
  );
}
