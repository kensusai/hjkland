/**
 * Home screen (design/mockups/rebrand-hjkland.html): passport HUD, guide board with
 * the day's greeting, and the world map of areas/lessons. All status is
 * derived from core (curriculum status, level, streak); this file renders it.
 */
import { useEffect, useState } from "react";
import { weakCommands } from "../core/analytics/weakness";
import { resolveDailyChallenge } from "../core/daily";
import {
  areaLessonStatuses,
  commandLabel,
  nextRecommendedLesson,
  unlockedCommands,
  type LessonStatus,
} from "../core/curriculum/curriculum";
import { areas } from "../core/curriculum/areas";
import { canGenerate, DRILL_SIZE } from "../core/generation/generate";
import type { CommandId } from "../core/ids";
import { localDateOf } from "../core/localDate";
import { streakAsOf } from "../core/progression/streak";
import type { DailyChallengeRecord } from "../core/ports";
import { levelProgress, xpFor } from "../core/progression/xp";
import { achievementDefs } from "../core/progression/achievements";
import { DIFFICULTIES, configFor } from "../core/difficulty";
import { beltForLevel } from "../core/progression/belt";
import { BackupPanel } from "./BackupPanel";
import { ImportButton } from "./ImportButton";
import { MascotSprite, SpeechBubble } from "./Mascot";
import { useAppStore } from "./storeContext";

export function HomeScreen() {
  const profile = useAppStore((s) => s.profile);
  const navigate = useAppStore((s) => s.navigate);
  const store = useAppStore((s) => s.store);
  const setProfile = useAppStore((s) => s.setProfile);
  const difficulty = useAppStore((s) => s.difficulty);
  const setDifficulty = useAppStore((s) => s.setDifficulty);
  const clock = useAppStore((s) => s.clock);
  // What the streak is worth today, not what was stored at the last
  // activity — skipped days since then may already have broken it (R10).
  const streak = streakAsOf(profile.streak, localDateOf(clock.now()));
  const { level, intoLevel, neededForNext } = levelProgress(profile.xp);
  const belt = beltForLevel(level);

  // Today's quest and weak commands load after mount — never on the boot
  // path (docs/database.md パフォーマンス方針). Both render progressively.
  const [daily, setDaily] = useState<DailyChallengeRecord | null>(null);
  const [weak, setWeak] = useState<CommandId[]>([]);
  const [loadFailed, setLoadFailed] = useState(false);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const today = localDateOf(clock.now());
        const existing = await store.loadDailyChallenge(today);
        const record = resolveDailyChallenge(existing, today, profile);
        if (!cancelled) setDaily(record);
        const attempts = await store.loadAttempts();
        if (!cancelled) setWeak(weakCommands(attempts));
      } catch (error) {
        // The map below stays usable; say why the daily/weak-spot parts are
        // missing instead of letting them silently not appear.
        console.error("[home] daily/attempt load failed:", error);
        if (!cancelled) setLoadFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
    // Load once per visit; profile changes while on screen don't re-resolve.
  }, [clock, store]);

  // The recommended next lesson (R7), for the CTA.
  const next = nextRecommendedLesson(profile, areas);
  // Drills need at least one usable template (R6) — not "a daily exists".
  const canDrill = canGenerate(unlockedCommands(profile, areas));

  return (
    <div className="mx-auto flex min-h-screen max-w-[1440px] flex-col">
      <header className="flex items-center justify-between border-b-3 border-ink bg-white/40 px-12 py-4">
        <div className="flex items-center gap-3 font-mono text-xl font-black tracking-widest">
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-shu text-lg shadow-[3px_3px_0_rgb(43_58_74/0.35)]">
            🎈
          </span>
          HJKLAND<span className="blink text-matcha-dim">▮</span>
        </div>
        <div className="flex items-center gap-4 font-mono">
          <div className="flex items-center gap-3 border-3 border-ink bg-raised px-4 py-2 shadow-[3px_3px_0_rgb(43_58_74/0.35)]">
            <span className="text-xl">🎟</span>
            <div>
              <div className="text-[0.625rem] tracking-widest text-cream-faint">
                パスポート
              </div>
              <b className="text-sm">{belt}</b>
            </div>
            <div>
              <div className="text-[0.625rem] tracking-widest text-cream-faint">
                Lv.{level}
              </div>
              <div className="flex gap-0.5">
                {Array.from({ length: 10 }, (_, i) => (
                  <span
                    key={i}
                    className={`h-2.5 w-2.5 border ${
                      i < Math.round((intoLevel / neededForNext) * 10)
                        ? "border-[#223c0d] bg-matcha"
                        : "border-ink-bold bg-[#0d0b07]"
                    }`}
                  />
                ))}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1 border-3 border-ink bg-raised px-2 py-2 shadow-[3px_3px_0_rgb(43_58_74/0.35)]">
            <span className="mr-1 text-[0.625rem] tracking-widest text-cream-faint">
              難易度
            </span>
            {DIFFICULTIES.map((d) => (
              <button
                key={d}
                type="button"
                aria-pressed={d === difficulty}
                onClick={() => setDifficulty(d)}
                className={`px-2 py-0.5 text-xs font-black ${
                  d === difficulty
                    ? "bg-shu text-[#fff6ec]"
                    : "text-cream-faint hover:text-cream"
                }`}
              >
                {configFor(d).label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2 border-3 border-ink bg-raised px-4 py-2 shadow-[3px_3px_0_rgb(43_58_74/0.35)]">
            <span className="text-xl">🔥</span>
            <div>
              <div className="text-[0.625rem] tracking-widest text-cream-faint">
                連続来園
              </div>
              <span className="text-xl font-black text-gold">
                {streak.current}
              </span>
              <span className="text-[0.6875rem]"> 日</span>
              {streak.freezes > 0 && (
                <span className="ml-1 text-[0.6875rem] text-freeze">
                  ❄×{streak.freezes}
                </span>
              )}
            </div>
          </div>
        </div>
      </header>

      <main className="flex flex-col gap-6 px-12 py-6">
        {/* Guide board: ヤンク's greeting and the day's main call to action */}
        <section className="pixel-panel scene-sky relative flex items-end gap-6 overflow-hidden p-8 pb-10">
          <span
            aria-hidden="true"
            className="scene-star"
            style={{ top: 22, left: "12%" }}
          />
          <span
            aria-hidden="true"
            className="scene-star"
            style={{ top: 48, left: "30%" }}
          />
          <span
            aria-hidden="true"
            className="scene-star"
            style={{ top: 18, left: "55%" }}
          />
          <span
            aria-hidden="true"
            className="scene-star"
            style={{ top: 60, left: "72%" }}
          />
          <span
            aria-hidden="true"
            className="scene-star"
            style={{ top: 34, left: "88%" }}
          />
          <div aria-hidden="true" className="scene-moon" />
          <div aria-hidden="true" className="scene-mountains" />
          <div aria-hidden="true" className="scene-ground" />
          <div className="relative flex flex-none flex-col items-center">
            <MascotSprite mood="hype" size={140} />
            <div className="mt-2 font-mono text-[0.625rem] tracking-[0.2em] text-cream-faint">
              案内係 ヤンク
            </div>
          </div>
          <div className="relative flex-1">
            <SpeechBubble>
              {streak.current > 0 ? (
                <>
                  {streak.current}日連続来園、いい流れ!!{" "}
                  <span className="text-shu-dark">今日はどれに乗る?</span>
                </>
              ) : (
                <>
                  ようこそ!!{" "}
                  <span className="text-shu-dark">
                    今日はどのアトラクションから乗る?
                  </span>
                </>
              )}
            </SpeechBubble>
            {daily ? (
              <>
                <div className="mb-1 font-mono text-xs font-black tracking-[0.3em] text-gold">
                  ▶ きょうのライド — {daily.date}
                </div>
                <h1 className="mb-3 text-3xl font-black [text-shadow:3px_3px_0_rgb(255_255_255/0.85)]">
                  {daily.exercise.title}
                </h1>
                <div className="mb-4 flex gap-2 font-mono text-xs font-extrabold">
                  <span className="border-2 border-ink bg-white/55 px-3 py-0.5">
                    お手本 {daily.exercise.par} キー
                  </span>
                  <span
                    className={`border-2 border-ink bg-white/55 px-3 py-0.5 ${daily.xpGranted ? "text-matcha" : "text-gold"}`}
                  >
                    {daily.xpGranted
                      ? "本日クリア済 ✓"
                      : `リワード +${xpFor({ kind: "dailyFirstClear", medal: "bronze" })}XP〜`}
                  </span>
                </div>
                <div className="flex items-center gap-4">
                  {daily.xpGranted && next ? (
                    <>
                      {/* 今日のノルマは済み → 主役は次のレッスン(playtest feedback) */}
                      <button
                        type="button"
                        onClick={() =>
                          navigate({
                            screen: "lesson",
                            areaIndex: next.areaIndex,
                            lessonIndex: next.lessonIndex,
                          })
                        }
                        className="btn-chunky inline-flex items-center gap-3 border-b-8 border-shu-dark bg-shu px-11 py-4 text-xl font-black tracking-widest text-[#fff6ec]"
                      >
                        次のレッスン: {commandLabel(next.lesson.title)}
                      </button>
                      <button
                        type="button"
                        onClick={() => navigate({ screen: "daily" })}
                        className="btn-chunky border-2 border-b-[6px] border-ink-bold bg-raised px-6 py-3 text-left font-mono text-xs font-extrabold text-cream-dim"
                      >
                        今日のライドにもう一度
                        <span className="block text-[0.625rem] font-normal text-cream-faint">
                          自己ベスト{" "}
                          {profile.exerciseBests[daily.exercise.id]
                            ?.keystrokes ?? "—"}{" "}
                          キーをもっと少なく = ベスト更新
                        </span>
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => navigate({ screen: "daily" })}
                        className="btn-chunky inline-flex items-center gap-3 border-b-8 border-shu-dark bg-shu px-11 py-4 text-xl font-black tracking-widest text-[#fff6ec]"
                      >
                        {daily.xpGranted ? "もう一度挑む" : "挑戦する"}
                      </button>
                      {next && (
                        <button
                          type="button"
                          onClick={() =>
                            navigate({
                              screen: "lesson",
                              areaIndex: next.areaIndex,
                              lessonIndex: next.lessonIndex,
                            })
                          }
                          className="btn-chunky border-2 border-b-[6px] border-ink-bold bg-raised px-6 py-3 font-mono text-sm font-extrabold text-cream-dim"
                        >
                          レッスンへ: {commandLabel(next.lesson.title)}
                        </button>
                      )}
                    </>
                  )}
                </div>
              </>
            ) : next ? (
              <>
                <div className="mb-1 font-mono text-xs font-black tracking-[0.3em] text-matcha">
                  ▶ つぎのライド — おすすめのレッスン
                </div>
                <h1 className="mb-4 text-3xl font-black [text-shadow:3px_3px_0_rgb(255_255_255/0.85)]">
                  {next.lesson.title}
                </h1>
                <button
                  type="button"
                  // Focused on arrival so the Enter keycap below is true.
                  autoFocus
                  onClick={() =>
                    navigate({
                      screen: "lesson",
                      areaIndex: next.areaIndex,
                      lessonIndex: next.lessonIndex,
                    })
                  }
                  className="btn-chunky inline-flex items-center gap-3 border-b-8 border-shu-dark bg-shu px-11 py-4 text-xl font-black tracking-widest text-[#fff6ec]"
                >
                  乗りにいく 🎢
                  <span className="bg-white/55 px-2 font-mono text-xs text-cream">
                    Enter
                  </span>
                </button>
              </>
            ) : (
              <p className="text-xl font-black text-matcha-dim">
                全アトラクション制覇!! 新エリアは近日オープン。
              </p>
            )}
          </div>
        </section>

        {loadFailed && (
          <p role="alert" className="pixel-panel p-4 text-lg text-shu-dark">
            きょうのライドと弱点の記録を読み込めませんでした。再読み込みしても直らないときは、ページ下のインポートで復旧できます。
          </p>
        )}

        {/* Weak-command drill */}
        {canDrill && (
          <section className="pixel-panel flex items-center gap-6 p-6">
            <div className="font-mono text-sm font-black tracking-[0.15em]">
              🎯 {DRILL_SIZE}連続ライド — 弱点ドリル
            </div>
            <div className="flex flex-1 flex-wrap gap-2">
              {weak.length > 0 ? (
                weak.slice(0, 5).map((command) => (
                  <span
                    key={command}
                    className="border-2 border-shu-dark bg-[#ffe9e4] px-3 py-1 font-mono text-sm font-black text-shu-dark"
                  >
                    {command}
                  </span>
                ))
              ) : (
                <span className="font-mono text-xs text-cream-faint">
                  いまのところ苦手なし。この調子!
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => navigate({ screen: "drill" })}
              className="btn-chunky rounded-full border-2 border-b-[6px] border-matcha-dim bg-matcha px-8 py-3 font-black tracking-widest text-[#10321b]"
            >
              まわりにいく({DRILL_SIZE}問)
            </button>
          </section>
        )}

        {/* World map */}
        <section className="pixel-panel p-8">
          <div className="mb-5 flex items-baseline gap-3 font-mono text-lg font-black tracking-widest">
            パークマップ
            <span className="text-xs font-normal text-cream-faint">
              — アトラクションを制覇して園内をまわろう
            </span>
            <span className="ml-auto flex items-center gap-3 text-xs font-normal text-cream-dim">
              <span>
                <span className="font-black text-matcha">✓</span> クリア済み
              </span>
              <span>
                <span className="font-black text-gold">▶</span>{" "}
                おすすめの次レッスン
              </span>
              <span>
                <span className="font-black">?</span>{" "}
                未クリア(どれでも挑戦できる)
              </span>
            </span>
          </div>
          <div className="flex flex-col gap-5">
            {areas.map((area, areaIndex) => {
              const statuses = areaLessonStatuses(profile, areas, areaIndex);
              const empty = area.lessons.length === 0;
              return (
                <div
                  key={area.id}
                  className={`flex items-center gap-4 ${empty ? "opacity-50" : ""}`}
                >
                  <div
                    className={`w-[190px] flex-none border-3 px-2 py-2 text-center font-mono text-sm font-black shadow-[3px_3px_0_rgb(43_58_74/0.35)] ${
                      statuses.every((s) => s === "cleared") && !empty
                        ? "border-matcha-dim text-matcha"
                        : "border-ink"
                    } bg-raised`}
                  >
                    {area.name.split(" — ")[0]}
                    <span className="block text-xs font-normal text-cream-dim">
                      {area.name.split(" — ")[1]}
                    </span>
                  </div>
                  {empty ? (
                    <span className="font-mono text-xs text-cream-faint">
                      🚧 近日オープン
                    </span>
                  ) : (
                    <div className="flex flex-wrap items-center gap-y-3">
                      {area.lessons.map((lesson, lessonIndex) => (
                        <LessonNode
                          key={lesson.id}
                          label={commandLabel(lesson.title)}
                          isBoss={lesson.boss ?? false}
                          status={statuses[lessonIndex] ?? "upcoming"}
                          isLast={lessonIndex === area.lessons.length - 1}
                          onClick={() =>
                            navigate({
                              screen: "lesson",
                              areaIndex,
                              lessonIndex,
                            })
                          }
                        />
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        {/* Achievements */}
        <section className="pixel-panel p-8">
          <div className="mb-5 flex items-baseline gap-3 font-mono text-lg font-black tracking-widest">
            スタンプ帳
            <span className="text-xs font-normal text-cream-faint">
              — 実績 {Object.keys(profile.achievements).length}/
              {achievementDefs.length}
            </span>
          </div>
          <div className="grid grid-cols-4 gap-4">
            {achievementDefs.map((def) => {
              const unlocked = profile.achievements[def.id] !== undefined;
              return (
                <div
                  key={def.id}
                  className="flex flex-col items-center gap-2 p-3 text-center"
                  title={def.description}
                >
                  <span
                    className={`grid aspect-square w-16 place-items-center rounded-full border-[3px] text-3xl ${
                      unlocked
                        ? "-rotate-6 border-shu bg-white/55"
                        : "border-dashed border-ink-bold opacity-40"
                    }`}
                  >
                    {unlocked ? def.icon : "❓"}
                  </span>
                  <div className={unlocked ? "" : "opacity-45"}>
                    <div className="text-sm font-black">{def.name}</div>
                    <div className="text-xs text-cream-faint">
                      {def.description}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        <BackupPanel />

        {/* Data footer (UC6) */}
        <footer className="flex items-center justify-end gap-3 pb-4 font-mono text-xs text-cream-faint">
          <span>
            進捗はこのブラウザに保存
            {profile.lastExportAt
              ? ` · 最終エクスポート ${profile.lastExportAt.toLocaleDateString("ja-JP")}`
              : " · まだエクスポートしていない"}
          </span>
          <button
            type="button"
            onClick={exportProgress}
            className="btn-chunky border-2 border-b-4 border-ink-bold bg-raised px-4 py-1.5 font-extrabold text-cream-dim"
          >
            エクスポート
          </button>
          <ImportButton
            store={store}
            confirmMessage="現在の進捗をインポート内容で全置換します。よろしいですか?(現在のデータは事前にエクスポートしておくことを推奨)"
            className="btn-chunky border-2 border-b-4 border-ink-bold bg-raised px-4 py-1.5 font-extrabold text-cream-dim"
          />
        </footer>
      </main>
    </div>
  );

  async function exportProgress() {
    let json: string;
    try {
      json = await store.exportJson();
    } catch (error) {
      // Same feedback shape as the import path — a silent rejection would
      // leave the user thinking the download just didn't start.
      window.alert(
        `エクスポートに失敗しました: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return;
    }
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `hjkland-${localDateOf(clock.now())}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
    setProfile({ ...profile, lastExportAt: clock.now() });
  }
}

function LessonNode({
  label,
  status,
  isBoss,
  isLast,
  onClick,
}: {
  label: string;
  status: LessonStatus;
  isBoss: boolean;
  isLast: boolean;
  onClick: () => void;
}) {
  const base =
    "flex h-11 w-11 flex-none items-center justify-center font-mono text-sm font-black border-3 shadow-[3px_3px_0_rgb(43_58_74/0.35)]";
  const statusLabel =
    status === "cleared"
      ? "クリア済み"
      : status === "current"
        ? "おすすめの次"
        : "未クリア(いつでも挑戦できる)";
  const style =
    status === "cleared"
      ? "border-matcha bg-matcha-dim text-matcha"
      : status === "current"
        ? "border-gold bg-[#0d0b07] text-gold blink"
        : "border-ink-bold border-dashed text-cream-faint shadow-none";
  return (
    <>
      <span className="flex flex-col items-center gap-1">
        <button
          type="button"
          onClick={onClick}
          title={`${label} — ${statusLabel}`}
          aria-label={`${label} — ${statusLabel}`}
          className={`${base} ${style} cursor-pointer ${status === "upcoming" ? "hover:border-cream-faint hover:text-cream" : ""}`}
        >
          {status === "cleared"
            ? "✓"
            : isBoss
              ? "🎢"
              : status === "current"
                ? "▶"
                : "?"}
        </button>
        <span
          className={`max-w-24 truncate font-mono text-sm font-bold ${
            status === "current"
              ? "font-black text-gold"
              : status === "cleared"
                ? "text-matcha"
                : "text-cream-dim"
          }`}
        >
          {label}
        </span>
      </span>
      {!isLast && (
        <span
          className={`mb-5 h-1.5 w-5 flex-none self-center ${
            status === "cleared"
              ? "[background:repeating-linear-gradient(90deg,var(--color-matcha)_0_6px,transparent_6px_11px)]"
              : "[background:repeating-linear-gradient(90deg,var(--color-ink-bold)_0_6px,transparent_6px_11px)]"
          }`}
        />
      )}
    </>
  );
}
