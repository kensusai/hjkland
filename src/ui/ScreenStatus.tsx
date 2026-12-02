/**
 * Full-screen states shared by the screens that load before they can show
 * anything (boot, daily, drill). Every non-loading state offers a way out —
 * a screen the player cannot leave is a bug, not a state.
 */
import type { ReactNode } from "react";

export function LoadingScreen() {
  return (
    <main className="flex min-h-screen items-center justify-center font-mono text-cream-faint">
      ローディング<span className="blink">▮</span>
    </main>
  );
}

/** A message with a single way back to the park (not available / failed). */
export function MessageScreen({
  children,
  detail,
  onHome,
}: {
  children: ReactNode;
  /** Technical reason, shown small under the message (load failures). */
  detail?: string;
  onHome: () => void;
}) {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-4 px-6 text-center">
      <p className="text-lg">{children}</p>
      {detail && (
        <p className="max-w-xl font-mono text-xs text-cream-faint">{detail}</p>
      )}
      <button
        type="button"
        className="btn-chunky border-b-[6px] border-shu-dark bg-shu px-8 py-3 font-black text-[#fff6ec]"
        onClick={onHome}
      >
        パークへ
      </button>
    </main>
  );
}

/** Message of an unknown thrown value, for the `detail` line. */
export const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);
