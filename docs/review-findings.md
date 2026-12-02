# コードレビュー指摘一覧

最終レビュー: 2026-12-01(全面再レビュー — 指摘 33〜71 を追記)/ 対象: `src/` 全体 + ビルド/CI 周辺。初回レビュー: 2026-07-21(指摘 1〜32)
最終消化: 2026-12-02(指摘 1〜71 は全件クローズ: 対応済み 70 / 見送り 1。設計 9 件はオーナー決定に基づいて実装)

機械チェック(2026-12-01): `npm run lint` / `npm run typecheck` ともにエラーなし。`npm run test` は 425 passed / 65 skipped(skip の扱いは指摘 48)。e2e は 3 本とも通過(ポート 5173 が別プロジェクトで使用中のため、別ポートで実行)。

## 1. 0キーのまま「やり直す」と旧セッションがリークし、クリア時の判定・記録が多重発火する

- 重大度: 高
- 種別: バグ
- 場所: src/ui/PracticePlayer.tsx:165-172(retry)、112-140(startExercise)
- 問題: `retry()` は `keystrokes() > 0` のときだけ `session.abandon()` する。0キーでやり直すと旧セッションは `playing` のままエンジン購読を残し、次のクリアで新旧両セッションの `onCleared` が発火して `onAttemptFinished` が2回(N回リトライで N+1 回)呼ばれる。
- 根拠: core/practice/session.ts:78-90 で購読解除は cleared/abandoned 遷移時のみ、vim/codeMirrorVimEngine.ts のリスナは Set 保持で `reset()` では消えないことを現物確認。結果: append-only の attempts が重複記録され R19 弱点分析が歪む、クリア音の二重再生、`evaluateAchievements` が同じ実績トーストを2回積む。XP は同一 `profileRef.current` 起点の last-write-wins で倍加しないことも確認済み。
- 提案: `startExercise()` 冒頭で `sessionRef.current?.state() === "playing"` なら必ず終了させる(0キー時は attempt を記録せず破棄する `dispose()` をセッションに追加するのが素直)。
- ステータス: 対応済み(startExercise が旧セッションを必ず abandon(0キーは記録せず破棄)。PracticePlayer.test.tsx で回帰テスト)

## 2. 難易度を切り替えるとベストメダルが降格しうる(R4 違反)

- 重大度: 高
- 種別: バグ
- 場所: src/core/practice/best.ts:18-25
- 問題: `improveBest` はキーストローク数のみで比較しメダルを無条件差し替えする。メダル閾値は難易度依存(medal.ts:36-39)のため、easy で金(par10 を13打)→ 後日 normal で銀(12打)のとき 12<13 で金が銀に置換される。
- 根拠: medal.ts の `configFor(difficulty)` 依存と、PracticePlayer.tsx:118-124 で UI の難易度設定がセッションに渡ることを現物確認。R4「メダルはベスト記録で上書きされる(下がらない)」と禁止事項「メダルを遡って不利に改変しない」に違反。best.ts 冒頭コメント「medal is a pure function of keystrokes for a fixed par」は難易度導入後は不成立。best.test.ts は同一難易度のケースのみ。
- 提案: メダルと keystrokes を独立に単調改善する(メダルは序位比較で良い方のみ採用、keystrokes は最小値)。難易度をまたぐ仕様を docs に追記しテストを追加。
- ステータス: 対応済み(improveBest をメダル/キーストロークの独立単調改善に変更し、R4 に難易度またぎを明文化)

## 3. デイリーの streak 記録が record.date 基準で R12 に違反

- 重大度: 中
- 種別: バグ
- 場所: src/core/daily.ts:52-54
- 問題: `applyDailyAttempt` が `recordActivity(profile.streak, record.date)` を呼ぶ。R12 は「活動が完了した瞬間のローカル日付」(23:59 開始→0:01 クリアは翌日の活動)と明記しており、`attempt.playedAt` の日付を使うべき。
- 根拠: domain.md R12 の文言と現物を突き合わせ。DailyScreen で record は画面マウント時の日付で凍結されるため、日付をまたいでクリアすると streak が前日付で記録され、前日が既にアクティブなら `alreadyActiveToday`(streak.ts:50-51)で今日のクリアが streak を一切進めない。ドリル側 applyProgress.ts は `localDateOf(completedAt)` で正しく、attempt ログ(session.test.ts は R12 準拠を検証)と食い違う。行内コメント「the challenge belongs to its date」は意図の痕跡だが R12 と矛盾。
- 提案: `localDateOf(attempt.playedAt)` を使う(record.date は R13/R15 のお題同一性・XP 判定にのみ使う)。意図的に「チャレンジの属する日」を採るなら R12 側に例外を明文化。
- ステータス: 対応済み(recordActivity に localDateOf(attempt.playedAt) を渡すよう修正。日跨ぎクリアのテストを追加)

## 4. 自動復元の「空」判定が粗く、ローカルの試行履歴を古いバックアップで全消去しうる

- 重大度: 中
- 種別: バグ
- 場所: src/ui/App.tsx:42-55(全置換の実体は src/storage/indexedDbProgressStore.ts:99-128)
- 問題: `looksEmpty = lessonClears が空 && xp === 初期値` だけで「ブラウザに消された」と判定し、`importJson`(全ストア clear → 置換)を実行する。放棄 attempt は XP を生まないため「未クリア・XP 0 のまま何度か遊んだ」状態は普通に起こり、その起動時に古い gist スナップショットが新しい attempts / dailyChallenges を黙って全置換する。`exportedAt` の新旧比較も無い。
- 根拠: App.tsx の判定式と importJson の clear→再投入を現物確認。PracticePlayer.tsx:169 の放棄 attempt 記録(medal null / XP なし)も確認。
- 提案: 空判定に attempts 件数を含める(`isEmpty()` を ProgressStore に追加)か、復元前に snapshot の `exportedAt` とローカル状態を比較して確認を挟む。
- ステータス: 対応済み(空判定に attempts 件数を追加。App.test.tsx で復元有無の両ケースを固定)

## 5. BackupPanel: バックアップ未存在時に `busy` が戻らず全ボタンが恒久 disabled になる

- 重大度: 中
- 種別: バグ
- 場所: src/ui/BackupPanel.tsx:53-74
- 問題: `restoreNow` は `pullBackup()` が null(gist 未作成)のとき `setStatus` して早期 return するが `setBusy(false)` を通らない。以後「今すぐバックアップ/復元/無効化」が再マウントまで全て押せなくなる。有効化直後に「復元」を押すと必ず踏む導線。
- 根拠: 現物で `if (!json) { setStatus(...); return; }` 経路に busy 解除が無いことを確認。直上の `backupNow`(38-51行)は `finally` で正しく戻しており書き分けの漏れ。
- 提案: `backupNow` と同様に `try/finally` で `setBusy(false)` する(成功経路は reload するので finally でも害なし)。
- ステータス: 対応済み(restoreNow を try/finally 化。BackupPanel.test.tsx で busy 解放を回帰テスト)

## 6. BossPanel が難易度を無視した閾値をハードコードし、メインゲージと表示が矛盾する

- 重大度: 中
- 種別: バグ
- 場所: src/ui/Boss.tsx:112-121, 130
- 問題: `silverLine = Math.ceil(par * 1.5)`、gold 判定 `keystrokes <= par` と normal 固定の式を直書きし、difficulty を受け取ってすらいない。難易度「やさしい」(goldFactor 1.4)では、メインゲージが金ゾーンを示す帯域で鬼が「フン、パーは守れなかったな(smug)」と言い、GOLD CHANCE ゲージも 0 になる。
- 根拠: Boss.tsx の式と core/difficulty.ts(easy: goldFactor 1.4 / silverFactor 2)、PracticePlayer.tsx:176-177 が `aids.goldFactor` を使うことを現物確認。
- 提案: 指摘7の `medalThresholds` を core に作り、BossPanel は difficulty(または閾値)を props で受け取る。
- ステータス: 対応済み(BossPanel が difficulty を受け取り core の medalThresholds を使用。Boss.test.tsx 追加)

## 7. メダル閾値の式(R3)が UI に重複実装されている(core 含め3箇所目)

- 重大度: 中
- 種別: 設計
- 場所: src/ui/PracticePlayer.tsx:176-177(ほか src/ui/Boss.tsx:113, 本家 src/core/practice/medal.ts:37-38)
- 問題: `Math.floor(par * goldFactor)` / `Math.ceil(par * silverFactor)` というゲージ・ゾーン判定の式が core の判定式そのものの再実装。閾値変更時に判定と表示が乖離するリスク。docs/frontend.md「閾値はすべて core の関数を呼ぶ」への違反で、出現3回=三度目の法則の抽出ライン。
- 根拠: medal.ts:37-38 と同一式であることを現物確認。core は事後判定 `judgeMedal` しか公開しておらず閾値を返す関数が無いため UI が式を写している。
- 提案: core/practice/medal.ts に `medalThresholds(par, difficulty): { goldMax, silverMax }` を追加し、`judgeMedal`・PracticePlayer・BossPanel の3者がそれを使う(指摘6と同時解消)。
- ステータス: 対応済み(core/practice/medal.ts に medalThresholds を新設し、judgeMedal・ゲージ・Boss の3者が共用)

## 8. gist API レスポンスが境界でパースされず `as` キャストで素通し

- 重大度: 中
- 種別: 設計
- 場所: src/backup/gistBackup.ts:86-90, 104-107
- 問題: `(await githubJson(...)) as { id: string }` / `as { files?: ... }`。外部データを境界でパースする原則(CLAUDE.md 型安全重視)に storage 層は従っているのに backup 層だけ素通し。
- 根拠: レスポンスに `id` が無い異常系でも例外にならず `gistId: undefined` が `JSON.stringify` で欠落 → `loadBackupConfig`(:32 の `typeof === "string"` 判定)は null 扱い → 次回 push が POST で新規 gist を作成し既存バックアップがサイレントに orphan 化する連鎖を現物確認。
- 提案: zod で `{ id: z.string() }` / files 形をパースし、不一致は Error として表面化させる。
- ステータス: 対応済み(zod の GistIdResponse / GistFilesResponse で境界パース。異常レスポンスのテスト追加)

## 9. exportJson が保存データを未検証のまま書き出し、破損が「復元時」まで潜伏する

- 重大度: 中
- 種別: バグ
- 場所: src/storage/indexedDbProgressStore.ts:79-97
- 問題: `loadProfile`/`loadAttempts` は zod パースするが、`exportJson` は `db.get`/`getAll` の生値をそのまま JSON 化する。DB に破損レコードがあると破損 JSON がバックアップされ続け、`importJson` は `ExportSchema.parse` で全体 reject するため、唯一の復旧経路が「復元しようとした瞬間」に初めて失敗する。
- 根拠: exportJson の実装(生値を直接 stringify)と importJson の全体パースを現物確認。store.ts の自動 push 経路も確認。
- 提案: export 時にも `ExportSchema`(または各スキーマ)を通し、破損をバックアップ時点で早期検出する。
- ステータス: 対応済み(exportJson が ExportSchema.parse を通してから書き出す。破損レコードで export が失敗するテスト追加)

## 10. openDB に blocked/blocking ハンドラが無く、将来の v2 移行時に複数タブで無限 LOADING

- 重大度: 中
- 種別: 設計
- 場所: src/storage/indexedDbProgressStore.ts:35-39
- 問題: `openDB` に `upgrade` しか渡していない。DB_VERSION を上げた版を新タブで開くと、旧バージョン接続を持つ別タブが生きている限り upgrade がブロックされ Promise が解決しない。App.tsx:37 は `await openStore()` で待つためエラー分岐にも入らず LOADING のまま止まる。
- 根拠: openDB 呼び出しに upgrade のみであることを現物確認。migrations.ts は将来のバージョン追加を明示的に前提とした構造。
- 提案: `blocking` で `db.close()`(+リロード誘導)、`blocked` でユーザー向けメッセージを出す処理を今のうちに追加する。
- ステータス: 対応済み(openDB に blocked / blocking ハンドラを追加(blocking で db.close))

## 11. 生成お題にパー下限の保証がない(1打で金のデイリーが出うる)

- 重大度: 中
- 種別: バグ
- 場所: src/core/generation/templates.ts:70-105 ほか各テンプレート / src/core/practice/exercise.ts:38-42
- 問題: domain.md 例外ケース「生成器はパーの下限(例: 3キー以上)を保証し」に対し、実装の保証は `par >= 1` と `initial ≠ target` のみ。`extraChar` で wordIndex=0・offset=0 なら solution=`["x"]` で par=1 になる。
- 根拠: extraChar の solution 構築(w×wordIndex + l×offset + x)と assertValidExercise の `par < 1` ガードを現物確認。medal.ts:16 の doc コメントは「generation guarantees par >= 3」と主張しており実装と不一致(指摘26と同根)。
- 提案: 生成器で par<3 ならリロール(seed 決定性は rng 継続利用で保てる)するか、下限を設けない判断を domain.md 側に反映する。
- ステータス: 対応済み(generateFromTemplate が par>=3 までリロール(seed 決定性維持)。年間スイープのテスト追加)

## 12. UI のテストが1本も無い(セッション配線という最もバグりやすい層が無防備)

- 重大度: 中
- 種別: リファクタ
- 場所: src/ui/ 全体
- 問題: core / storage / backup / vim にはテストがある一方、ui はコンポーネントテストが皆無。指摘1(セッションリーク)・5(busy 戻し漏れ)はいずれも Testing Library + フェイク engine/store で機械的に捕まえられる種類のバグ。
- 根拠: `src/ui/*.test.*` が0件であることを確認。スタックに Testing Library 採用済みなのに未使用。
- 提案: まず PracticePlayer(リトライ→クリアで onAttemptFinished が1回だけ発火)と BackupPanel(null 復元後にボタンが有効)の2本から。
- ステータス: 対応済み(Boss / PracticePlayer / BackupPanel / App の UI テストを新設。Testing Library 導入、vitest include に .tsx 追加)

## 13. クイズ BANK とレッスンラベルの一致がテストされていない

- 重大度: 中
- 種別: リファクタ
- 場所: src/core/quiz.ts:46-51 / src/core/quiz.test.ts
- 問題: doc コメントで「`command` は MUST equal a lesson's command label」と不変条件を宣言しているが検証テストがない。ラベルが変わると解放ゲーティング(`clearedLabels`)が静かに壊れる。
- 根拠: quiz.ts:45-48 の doc コメントと、quiz.test.ts に照合テストが無いことを現物確認。現時点では BANK 16件すべて一致(レビュー時に照合済み、現在のバグではない)。
- 提案: `BANK.every(item => lessonLabels.has(item.command))` を検証するテストを1本追加。
- ステータス: 対応済み(BANK 全件がレッスンラベルに一致することを検証するテストを追加)

## 14. gist 手動削除後、自動バックアップが PATCH 404 で恒久停止し自己回復しない

- 重大度: 低
- 種別: バグ
- 場所: src/backup/gistBackup.ts:62-69, 86-90
- 問題: 保存済み gist をユーザーが削除すると以後の PATCH は毎回 404。自動 push 経路は `console.warn` のみでバックアップが静かに止まり続ける。
- 根拠: `githubJson` は 404 を汎用エラーにするだけで、`pushBackup` に gistId を破棄して再作成するフォールバックが無いことを現物確認(63行目のコメントは 404 = gist gone を認識済み)。
- 提案: PATCH の 404 時は gistId をクリアして POST で再作成する。
- ステータス: 対応済み(PATCH 404 時は gistId を破棄して POST で再作成するフォールバックを追加)

## 15. gistId 未確定時、手動 push とデバウンス push の並走で gist が二重作成されうる

- 重大度: 低
- 種別: バグ
- 場所: src/backup/gistBackup.ts:78-90(呼び出し: src/ui/store.ts:57-66, src/ui/BackupPanel.tsx:42-43)
- 問題: `pushBackup` は開始時に `loadBackupConfig()` を読むだけなので、gistId が null の初回に2つの push が並走すると両方 POST し、private gist が2つできて後勝ちの config だけが残る。
- 根拠: pushBackup に直列化機構が無いこと、「今すぐバックアップ」と store の4秒デバウンス push が互いに直列化されていないことを現物確認。
- 提案: 進行中の push Promise をモジュール内で共有して直列化する。
- ステータス: 対応済み(pushBackup をモジュール内 promise チェーンで直列化。並走テストで POST 1回を固定)

## 16. ドリルで「クリア後にやり直す」と WANTED パネルが次の敵を「いまの相手」と表示する

- 重大度: 低
- 種別: バグ
- 場所: src/ui/DrillScreen.tsx:103, 133, 180-184
- 問題: `currentEnemy = bounty.findIndex(r => r === null)` だが、結果モーダルの「やり直す」は同じお題を再プレイする。bounty は既にメダルで埋まっているため、i 番を再戦中にハイライトと💡ヒントが i+1 番の敵を指す。
- 根拠: currentEnemy の算出と、retry がインデックス据え置きで startExercise することを現物確認。bounty を戻す処理は無い。
- 提案: sidePanel を関数形式にして PracticePlayer の実プレイ中インデックス基準で現在敵とヒントを決める。
- ステータス: 対応済み(sidePanel を関数形式にし、ライブな exercise 基準で現在敵とヒントを算出)

## 17. 「abandoned」表示系が全て到達不能なデッドコード+prop コメントが実挙動と不一致

- 重大度: 低
- 種別: リファクタ
- 場所: src/ui/PracticePlayer.tsx:74, 100, 224-227 / src/ui/DrillScreen.tsx:97, 148-175, 228-237
- 問題: `onAttemptFinished` は `session.onCleared` からしか呼ばれず、クリア済み attempt の medal は常に非 null(judgeMedal は最低 bronze)。よって `medal ?? "abandoned"` 分岐、abandoned スタイル、💨「逃げられた」表示は一度も出ない。prop の doc「cleared or abandoned via retry」も虚偽(abandon は store 直行)。
- 根拠: session.ts:53-70(medal null は abandoned のみで onCleared に流れない)と retry の `store.appendAttempt` 直呼びを現物確認。
- 提案: abandon も `onAttemptFinished` 経由に統一して💨表示を生かすか、デッドブランチと型から `"abandoned"` を削除しコメントを直す。
- ステータス: 対応済み(到達不能な abandoned 表示系と型を削除し、onAttemptFinished の doc コメントを実挙動に修正)

## 18. HomeScreen のエクスポートにエラーハンドリングが無い

- 重大度: 低
- 種別: バグ
- 場所: src/ui/HomeScreen.tsx:478-488
- 問題: `exportProgress` は async だが try/catch が無く、`store.exportJson()` 失敗時は未処理 rejection でユーザーへのフィードバックがゼロ。
- 根拠: 現物確認。同ファイルの `importProgress` は alert で通知しており非対称。
- 提案: catch して alert か status 表示(インポートと同型)にする。
- ステータス: 対応済み(exportProgress に try/catch + alert(インポートと同型のフィードバック))

## 19. UI が VimEngine ポートではなく具象 CodeMirrorVimEngine 型に依存し、`view: EditorView` まで見えている

- 重大度: 低
- 種別: 設計
- 場所: src/ui/PracticePlayer.tsx:29-32, 134, 139, 154 / src/vim/codeMirrorVimEngine.ts:33-51 / src/core/ports.ts:20-37
- 問題: UI が使う `focus()/blur()/destroy()` は VimEngine ポートに無く具象インターフェース経由。現状 CodeMirror の生 API は呼んでいない(規約の字義は満たす)が、`view: EditorView` が UI に露出しており将来の直接依存の入口になる。
- 根拠: PracticePlayer の engine.focus/blur/destroy 使用と ports.ts の VimEngine 定義(reset/currentBuffer/currentMode/onKeystroke/onBufferChange のみ)を現物確認。
- 提案: focus/blur/destroy を ports.ts の VimEngine(または ui 向けサブポート)へ昇格し、`view` はテスト専用型に隔離する。
- ステータス: 対応済み(src/vim に ui 向けの MountedVimEngine を新設し createVimEngine の戻り値に。view / sendKey 等は CodeMirrorVimEngine(テスト・リプレイ専用)に隔離。core ポートは不変)

## 20. LocalDate の検証が正規表現のみで暦上あり得ない日付を通し、パターンが core と storage で重複

- 重大度: 低
- 種別: バグ
- 場所: src/core/localDate.ts:10-18 / src/storage/schema.ts:18
- 問題: `^\d{4}-\d{2}-\d{2}$` のみの検証のため `"2026-13-40"` が `localDate()` も storage 境界(zod)も通過し、`daysBetween` の `Date.parse` が NaN を返す。NaN が `recordActivity` に流れると gap 比較が全て false になり無警告で reset 扱いになる。同一パターンが2箇所に重複。
- 根拠: 両ファイルの正規表現が同一であること、daysBetween → recordActivity の経路を現物確認。import JSON は手編集されうる外部入力。
- 提案: パターンを core から export して共有し、パース→再フォーマット一致の round-trip 検証を足す。
- ステータス: 対応済み(core に isLocalDate(UTC round-trip 検証)を追加し、localDate() と storage 境界(zod refine)で共用)

## 21. フリーズ補充が「7日連続アクティブ」の字義と乖離(消費した当日に補充が発生しうる)

- 重大度: 低
- 種別: 設計
- 場所: src/core/progression/streak.ts:74-78
- 問題: 補充判定が `current % 7 === 0` で、フリーズ消費で飛んだ日を含む通算 `current` を数える。P3「7日連続アクティブごとに1個補充」の字義だと、消費した当日に補充が発生して実質タダになるケースがある(current=6 で1日サボり→翌日クリアで current=7、消費した1個が即返る)。なお `current > 0 &&` は常に真で冗長。
- 根拠: recordActivity の freeze 消費時も `current+1` して同じ式で補充することを現物確認。streak.test.ts は連続日のみでこの経路を検証していない。
- 提案: 意図的(Duolingo 風)なら P3 側に追記。字義通りにするなら「最後の補充/リセット以降の連続アクティブ日数」を別カウントする。
- ステータス: 対応済み(現状の挙動を仕様として採用。P3 を「ストリークが7の倍数に達するたび」に改め、フリーズ消費をまたぐ補充のテストを追加、冗長な `current > 0` を削除)

## 22. `daily-` プレフィックスによる暗黙結合

- 重大度: 低
- 種別: 設計
- 場所: src/core/progression/achievements.ts:78-79 / src/core/generation/generate.ts:47-49
- 問題: `daily-debut` 実績が `id.startsWith("daily-")` という文字列規約で判定され、ID 生成規約(`daily-${date}`)と暗黙に結合している。共有定数もテストもなく、どちらかを変えるともう片方が静かに壊れる。
- 根拠: 両箇所の文字列リテラルをレビューで照合済み。
- 提案: `DAILY_ID_PREFIX` を generation 側で export して両者が参照する。
- ステータス: 対応済み(DAILY_ID_PREFIX を generation 側で export し、生成と実績判定が共用)

## 23. `medalTrendByDay` が `localDateOf` を再実装

- 重大度: 低
- 種別: リファクタ
- 場所: src/core/analytics/weakness.ts:53-56
- 問題: y/m/d の padStart 整形が localDate.ts の `localDateOf` と完全重複。`TrendPoint.date` も裸の `string`(branded 型原則に反する)。
- 根拠: 両実装を読み比べて同一であることを現物確認。
- 提案: `localDateOf(attempt.playedAt)` を呼び、`TrendPoint.date` を `LocalDate` に。
- ステータス: 対応済み(localDateOf を使用し、TrendPoint.date を LocalDate に変更)

## 24. デッドコード・未使用エクスポート(`allExercises` ほか)

- 重大度: 低
- 種別: リファクタ
- 場所: src/core/curriculum/curriculum.ts:96-99 ほか
- 問題: `allExercises` はプロダクション・テストどちらからも参照ゼロ。doc コメント「R6 guard」も実体(単なる flatten)と不一致。`canGenerate`・`medalTrendByDay`・`isLessonPlayable` はテストからのみ参照。`MAX_FREEZES` / `FREEZE_REPLENISH_EVERY` / `DIFFICULTY_CONFIG` は外部利用のない export。
- 根拠: src 全体 grep で `allExercises` の参照が定義のみであることを確認。
- 提案: `allExercises` は削除(履歴は VCS が覚えている)。残りは export を外すか利用予定をコメントで示す。
- ステータス: 対応済み(allExercises を削除。内部専用の定数を非公開化し、テスト専用 API に利用予定コメントを付与)

## 25. `generateDrill` が `generateOne` を再利用していない

- 重大度: 低
- 種別: リファクタ
- 場所: src/core/generation/generate.ts:100-105(重複元: 24-35)
- 問題: 「template.generate → solution 付与 → assertValidExercise」の同一処理が2箇所にある。
- 根拠: レビューエージェントが両箇所を読み比べて確認。
- 提案: `generateDrill` の map 内で `generateOne` 相当を呼ぶ形に寄せる(テンプレート選択部だけ分離)。
- ステータス: 対応済み(generateOne / generateDrill が generateFromTemplate を共用)

## 26. 実装と食い違う古いコメント群

- 重大度: 低
- 種別: リファクタ
- 場所: src/core/curriculum/stages.ts:6 / src/core/curriculum/curriculum.test.ts:37 / src/core/generation/generate.test.ts:59 / src/core/practice/medal.ts:15-16
- 問題: 順に — 「see stages.test.ts」(存在しない。実体は src/vim/stageContent.test.ts)/「Stage 2 has no lessons yet」(現在10レッスンある)/「only the f-jump template qualifies」(`snipe` も該当)/「generation guarantees par >= 3 … enforced here as a guard」(実ガードは par >= 1。指摘11と同根)。
- 根拠: medal.ts は現物確認済み。他3件はレビューエージェントが現物照合済み。
- 提案: 各コメントを現状に合わせて修正(挙動変更なしのコミットで)。
- ステータス: 対応済み(stages.ts / curriculum.test.ts / generate.test.ts / medal.ts の4箇所のコメントを現状に一致させた)

## 27. 「帯 (Belt)」が用語集に無い概念+`beltForLevel` にテストがない

- 重大度: 低
- 種別: 設計
- 場所: src/core/progression/belt.ts:2
- 問題: ヘッダが「docs/domain.md: レベル→帯」と参照するが、domain.md に「帯 / Belt」は存在しない。CLAUDE.md「用語集に無い概念を導入する時は用語集を先に更新する」に反する。`beltForLevel` は `THRESHOLDS[i]!` の非 null 断言を含むがテストがない。
- 根拠: `grep -i 'belt\|帯' docs/domain.md` が0件であることを確認。
- 提案: 用語集に「帯 `Belt`」を追加し、境界値テスト(1,2,3,14,15)を1本足す。
- ステータス: 対応済み(domain.md 用語集に「帯 Belt」を追加し、belt.test.ts で境界値を検証)

## 28. VimEngine ポート契約にイベント順序の規定がない

- 重大度: 低
- 種別: 設計
- 場所: src/core/ports.ts:27-36 / src/core/practice/session.ts:72-85
- 問題: クリアを起こしたキーについて `onKeystroke` が `onBufferChange` より先に発火する保証を契約に書いていない。逆順の実装だと keystrokes=0 のまま `judgeMedal` に達し RangeError で落ちる(medal.ts:31)。
- 根拠: 現実装(capture フェーズの keydown で先にカウント)では発現しないが、差し替え可能なポート(ADR-0003)の暗黙前提になっていることを確認。
- 提案: ports.ts の doc コメントに順序保証を1行明記する。
- ステータス: 対応済み(ports.ts の onBufferChange doc に onKeystroke 先行の順序契約を明記)

## 29. 生成ドリルのベスト記録が Profile に無限蓄積

- 重大度: 低
- 種別: 設計
- 場所: src/core/applyProgress.ts:34-38 / src/core/generation/generate.ts:101
- 問題: ドリルの exercise ID は `drill-${seed}-${i}` でセッション毎に新規のため、`exerciseBests` に二度と参照されないエントリが毎セッション最大5件増え続け、`saveProfile` が全量書き込みのため肥大する(非有界データの蓄積)。
- 根拠: seed が UI からタイムスタンプで渡る設計と、再挑戦で同 ID になる経路が無いことをレビューエージェントが確認。
- 提案: source=drill の生成お題はベスト記録の保存対象から外す(XP の firstClear 判定は残せる)か、意図的なら doc に明記。
- ステータス: 見送り(意図的な保持として採用。XP 二重付与防止(R16)と金カウント実績の原資を兼ねるため残し、増加量と見直し条件を docs/database.md 削除方針と profile.ts に明記)

## 30. replayable() の「j×n ≡ (n+1)G」等価性は「行頭が非空白」前提で、コメントの主張より狭い

- 重大度: 低
- 種別: バグ
- 場所: src/vim/generatedContent.test.ts:22-32
- 問題: `nG` は行の先頭非空白に着地し `j` はカラムを保持する。現状の CODE_LINES / WORDS にインデント行が無いため一致するが、テンプレートが字下げ行を生成し始めた瞬間、検証リプレイが実プレイと乖離する。コメントは無条件に "yields the same buffer" と主張している。
- 根拠: templates.ts:38-63 の生成素材にインデント行が無いことをレビューエージェントが確認。
- 提案: 前提(生成行はインデント無し)をコメントに明記するか、debug-sweep が既にやっている `{col}|` 方式の verifySolution に寄せる。
- ステータス: 対応済み(前提(生成行はインデント無し)をコメントに明記し、不変条件テストで強制)

## 31. PURE_MODIFIERS がロック系・IME 系キーを除外していない

- 重大度: 低
- 種別: バグ
- 場所: src/vim/codeMirrorVimEngine.ts:23-30
- 問題: CapsLock は除外済みだが `NumLock` / `ScrollLock` は押すだけでキーストローク数(R2 スコア)が増える。日本語 IME 有効時の `Process` キーも同様に1打ごとに水増しカウントされる。
- 根拠: PURE_MODIFIERS の Set(Shift/Control/Alt/Meta/CapsLock/Fn のみ)を現物確認。
- 提案: `NumLock` / `ScrollLock` / `Process` / `Dead` を Set に追加する。
- ステータス: 対応済み(NumLock / ScrollLock / Process / Dead を PURE_MODIFIERS に追加。DOM 経路のテスト追加)

## 32. importJson の schemaVersion 不一致と runMigrations の欠番エラーにテストが無い

- 重大度: 低
- 種別: リファクタ
- 場所: src/storage/indexedDbProgressStore.ts:103-109 / src/storage/migrations.ts:41
- 問題: 既存テストは「app 不一致」「非 JSON」のみ。`schemaVersion: 2` の snapshot 拒否と、migration 欠番時の throw は未検証。将来のバージョン追加時に最初に踏む経路。
- 根拠: indexedDbProgressStore.test.ts:122-128 のケース一覧をレビューエージェントが確認。
- 提案: `schemaVersion: 2` の reject と `runMigrations` 欠番 throw のケースを各1本追加。
- ステータス: 対応済み(schemaVersion 不一致の reject と runMigrations 欠番 throw のテストを追加)

---

## 指摘ゼロだった観点(確認済み)

- **core 純粋性**(禁止 import・`Date.now()`・`Math.random()`・ブラウザ API): 違反ゼロ(grep で機械確認)。
- **ui からの vim ライブラリ直接 import**: ゼロ(`@replit/codemirror-vim` / `@codemirror/*` の grep 0件)。
- **any・型キャスト・抑制コメント**: backup 層の `as` キャスト(指摘8)を除きゼロ。ID は branded 型、ユニオンは網羅的 switch + assertNever。
- **R1〜R19 のテスト対応**: 全ルールに対応テストあり(ただし指摘2・3のとおり「テストはあるが仕様の穴を突いていない」箇所あり)。
- **GitHub トークンのログ出力・URL 混入**: ゼロ(Authorization ヘッダのみ)。localStorage 平文保存は ADR-0008 で明示的に受容済み。
- **importJson の原子性**: 問題なし(パース→単一トランザクションで clear→再投入、失敗時は全戻し)。
- **キーストロークの二重カウント**: なし(DOM 経路と sendKey 経路の排他が doc とテストで担保)。
- **stale closure / useEffect クリーンアップ漏れ**: 指摘1以外ゼロ(profileRef パターンで統一、非同期 effect は cancelled フラグ持ち)。
- **ホットパスの性能問題**(N+1・非有界ロード・ループ内再計算): 実行時はゼロ(指摘29は保存データ蓄積の話)。

---

# 再レビュー 2026-12-01(指摘 33〜71)

対象: `src/` 全体 + ビルド/CI 周辺(`e2e/`、`.github/workflows/`、`eslint.config.js`、`vite.config.ts`、`package.json`)。指摘 1〜32 の対応後に入った変更(hjkland リブランド、エリア 2〜8 のコンテンツ、gist バックアップ、クイズ、BGM)を含む。根拠欄の「再現」は scratchpad の使い捨てテストでの確認、「現物確認」はコードを読んでの確認。

## 33. 自動復元が失敗したまま遊ぶと、空の進捗で正常なバックアップを上書きする

- 重大度: 高
- 種別: バグ
- 場所: src/ui/App.tsx:50-60 / src/ui/store.ts:57-66, 96 / src/backup/gistBackup.ts:114-147
- 問題: 起動時の自動復元が失敗(オフライン・API エラー・importJson の parse 失敗)しても `console.warn` だけで空プロフィールのまま起動する。その後の最初の `setProfile` から 4 秒後に、同じ gist へ無条件で PATCH される。
- 根拠: App.tsx の catch が warn のみで続行すること、`scheduleBackup` が `isBackupConfigured()` しか見ないこと、`doPush` にリモートとの新旧比較が無いことを現物確認。旧版は gist のリビジョン履歴から手動でしか戻せない。domain.md 禁止事項「進捗データを警告なしに破壊しない」に抵触。
- 提案: 復元に失敗した起動では自動 push を止め、画面に「復元できていません」を出す。加えて push 前に attempts 件数などを比べ、縮む場合は確認を挟む。
- ステータス: 対応済み(復元に失敗した起動では自動 push を停止して警告を表示。手動バックアップは確認後のみ上書きし、成功で再開。store / App / BackupPanel にテスト追加。push 前の新旧比較は未実装)

## 34. localStorage が消えると、アプリ内から gist のバックアップを復元できない

- 重大度: 高
- 種別: 設計
- 場所: src/backup/gistBackup.ts:42-65, 150-157 / src/ui/BackupPanel.tsx:22-30 / src/ui/App.tsx:50
- 問題: トークンと gistId は localStorage にしか無い。再有効化は `gistId: null` で保存するので「復元」は「まだバックアップがありません」になり、「今すぐバックアップ」は POST で新しい gist を作る。既存 gist を探す・gistId を入力する経路が無い。
- 根拠: enable() が `gistId: null` 固定、pullBackup が `!config?.gistId` で null を返すこと、`src/` に gist 一覧取得や gistId 入力が無いことを現物確認。ADR-0008 が想定する Safari ITP の削除は localStorage も対象のはずで、その場合 ADR の主目的(自動復元)と「複数端末間の緩い移行」がどちらも成立しない(ITP の削除範囲は実機未確認)。
- 提案: 有効化時に `GET /gists` で `hjkland-progress.json` を持つ gist を探して gistId を復元する(または gistId 入力欄を設ける)。ローカルが空で gist が見つかったら復元を提案する。
- ステータス: 対応済み(有効化時に findExistingBackup で既存 gist を検出して gistId を復元し、進捗が空なら復元を提案。検索失敗時は有効化しない。実 GitHub API では未検証(モックのみ))

## 35. クイズに「正解が複数ある」問題が出て、正しい答えが誤答扱いになる

- 重大度: 中
- 種別: バグ
- 場所: src/core/quiz.ts:71-184(BANK)、234-239(誤答選択肢の選び方)、14(コメント)
- 問題: 誤答選択肢を同カテゴリの他コマンドから無条件に 3 つ選ぶため、表示された変化を同じく起こすコマンドが不正解として並ぶ。例: `ab▮cd`→`abc▮d` は `h l` が正解だが `e` `$` でも同じ、`j k` 問は `G` でも同じ、`diw daw` 問は `de` でも同じ。
- 根拠: BANK の before/after を `nvim --headless -u NONE` で実行し、16 問中 9 問で別ラベルも同じ結果になることをレビューエージェントが確認。選択肢の選び方と「Every bank item is verified so its change maps to exactly one command」というコメントは現物確認。quiz.test.ts は「correct が 1 個」しか見ていない。
- 提案: BANK の題材を一意になるよう直す(カーソルを単語の途中に置く等)か、各問に「出してはいけない選択肢」を持たせる。一意性を検証するテストを追加。
- ステータス: 対応済み(h l / j k / w / b / e / f t / dw de / diw daw の 8 問を一意になる題材に差し替え。src/vim/quizBank.test.ts が全問を実エンジンで再生し「正解が成立する・同カテゴリの他ラベルでは成立しない」を検証)

## 36. サボった後もストリークが古い値のまま表示される(R10)

- 重大度: 中
- 種別: バグ
- 場所: src/core/progression/streak.ts(該当関数なし)/ src/ui/HomeScreen.tsx:133-141, 186-190 / src/ui/PracticePlayer.tsx:564-571
- 問題: リセットとフリーズ消費は次の活動時の `recordActivity` でしか起きない。UI は保存値 `profile.streak.current` をそのまま出すので、1 か月放置しても「12日連続来園、いい流れ!!」と表示される。
- 根拠: `lastActiveDate` の参照が streak.ts と storage/schema.ts だけであることを現物確認。`current: 12, lastActiveDate: 2026-07-01, freezes: 0`、時計 2026-07-22 で HomeScreen を描画して再現。
- 提案: core に「今日時点の有効ストリーク」を返す純関数(フリーズ在庫を考慮)を追加し、Home とストリーク表示はそれを使う。R10 のテストを足す。
- ステータス: 対応済み(core に streakAsOf(state, today) を追加し、ホームの連続来園・フリーズ表示・案内係のセリフがそれを使う。streak.test.ts と App.test.tsx にテスト追加。クリア直後に出る表示は保存値のままで正しいため変更なし)

## 37. 保存の失敗が画面に一切出ない

- 重大度: 中
- 種別: バグ
- 場所: src/ui/store.ts:95 / src/ui/LessonScreen.tsx:57 / src/ui/DailyScreen.tsx:78, 82 / src/ui/DrillScreen.tsx:88 / src/ui/PracticePlayer.tsx:134 / src/storage/indexedDbProgressStore.ts:47-52
- 問題: 書き込みはすべて `void store.xxx()` で catch が無い。失敗しても画面はメモリ上の進捗を表示し続け、リロードで消える。
- 根拠: 上記呼び出しを現物確認。storage 側の `blocking()` は `db.close()` し「次の store 呼び出しが loudly に失敗する」とコメントしているが、UI は握りつぶす。容量超過も同じ経路。domain.md 禁止事項「進捗データを警告なしに破壊しない」に抵触。
- 提案: `setProfile` と `appendAttempt` の失敗を捕まえ、store に保存失敗状態を持たせて再読み込みを促す表示を出す。
- ステータス: 対応済み(アプリのストアが書き込み 3 種(saveProfile / appendAttempt / saveDailyChallenge)の失敗を捕まえて saveFailure に保持し、画面上部に再読み込みを促す警告を表示。store.test.ts と Notices.test.tsx を追加)

## 38. 時計が巻き戻ると負の durationMs が保存され、以後ドリルが開けなくなる

- 重大度: 中
- 種別: バグ
- 場所: src/core/practice/session.ts:67-69 / src/storage/indexedDbProgressStore.ts:70-79
- 問題: `playedAt - firstKeystrokeAt` をそのまま返すため、最初のキーとクリアの間に時計が戻ると負値になる。`appendAttempt` は無検証で書き、`loadAttempts` は全行を parse する(`durationMs` は nonnegative)ので、1 行でも不正だと毎回 throw する。
- 根拠: フェイク Clock で `durationMs: -4000` を再現、`AttemptSchema.safeParse` が false。DrillScreen.tsx:43-59 と HomeScreen.tsx:40-54 の async に catch が無く、ドリルはローディングのまま、ホームの弱点表示も失敗することを現物確認。
- 提案: `Math.max(0, …)` でクランプし、時計巻き戻りのテストを追加。
- ステータス: 対応済み(session.ts で durationMs を 0 以上にクランプ。クリア・放棄の両経路を時計巻き戻りのテストで固定。既に保存済みの不正レコードの読み飛ばしは未対応)

## 39. デイリー/ドリルの読み込みに失敗すると「ローディング」から出られない

- 重大度: 中
- 種別: バグ
- 場所: src/ui/DailyScreen.tsx:34-51 / src/ui/DrillScreen.tsx:43-63 / src/ui/HomeScreen.tsx:40-54
- 問題: effect 内の async に try/catch が無く、状態に error が無い。ローディング画面には戻るボタンも無いので、リロード以外に抜けられない。Home では `daily` が null のままになり、デイリーとドリルの入口が黙って消える。
- 根拠: 3 箇所の effect を現物確認。`loadDailyChallenge` / `loadAttempts` は parse 失敗や DB クローズで reject する(指摘 38 が具体的な発火経路)。
- 提案: 状態に `{ status: "error" }` を足し、「パークへ」ボタン付きのエラー表示にする。
- ステータス: 対応済み(デイリー/ドリルに error 状態と「パークへ」付きの表示を追加(ScreenStatus.tsx)。ホームは読み込み失敗を警告表示。DrillScreen.test.tsx で回帰テスト)

## 40. モード表示(NORMAL / INSERT)が常に 1 キー遅れ、やり直し後も戻らない

- 重大度: 中
- 種別: バグ
- 場所: src/ui/PracticePlayer.tsx:176-181 / src/vim/codeMirrorVimEngine.ts(keydown の capture 段階で onKeystroke を発火)
- 問題: `onKeystroke` は vim がキーを処理する前に発火するので、その中の `setMode(engine.currentMode())` は 1 キー前のモードを読む。`i` を押しても次のキーまで NORMAL のまま。`startExercise` も表示を戻さない。
- 根拠: 実エンジンで [開始, i, Escape, l] と送るとラベルは `NORMAL, NORMAL, INSERT, NORMAL`。insert 中に「もう一回乗る」を押した後も `INSERT` のまま(2 つのレビューエージェントが独立に再現)。`setMode` の呼び出しが 180 行目だけであることを現物確認。
- 提案: `MountedVimEngine` にモード変更の購読を足し、UI はそれを反映する。
- ステータス: 対応済み(MountedVimEngine に onModeChange を追加し、PracticePlayer はそれを購読。reset で normal に戻る通知も出す。エンジンと PracticePlayer のテスト追加)

## 41. 難易度「むずい」でもドリルのヒントが表示される

- 重大度: 中
- 種別: バグ
- 場所: src/ui/DrillScreen.tsx:122, 168-172
- 問題: `sidePanel` が `showHints` を受け取らず、`playing.hint` を無条件に表示する。レッスンとデイリーは `showHints` を守っている。
- 根拠: sidePanel の引数が `{ exercise: playing }` のみであることを現物確認。`hjkland-difficulty=hard` で DrillScreen を描画するとヒントが表示された(core/difficulty.ts の hard は `showHints: false`)。
- 提案: `({ exercise, showHints })` を受けて `showHints && playing.hint` にする。
- ステータス: 対応済み(ドリルの sidePanel が showHints を受け取り、むずいではヒントを出さない。DrillScreen.test.tsx 追加)

## 42. 「重複した行を消せ」で、消してもクリアにならない重複行が約 11% 出る

- 重大度: 中
- 種別: バグ
- 場所: src/core/generation/templates.ts:107-124
- 問題: 行を重複ありで引くため、お手本側にも元から隣接する同じ行が残ることがある。プレイヤーには重複ペアが 2 組見え、片方を消してもクリアしない(「ドリルは vim に正直に」の方針に反する)。
- 根拠: `Array.from(..., () => codeLine(rng))` が独立抽選であることを現物確認。par≥3 の 2000 件を生成し、該当 216 件(例: `A A B B C` → 目標 `A A B C`)。
- 提案: 行を重複なしで選ぶ(シャッフルして先頭 n 件)。
- ステータス: 対応済み(重複行ドリルの行を pickDistinct で重複なしに選ぶ。300 シードで「目標に隣接重複が残らない」テスト追加)

## 43. 英数・かな・AltGr などのキーが 1 打として数えられる(R2)

- 重大度: 中
- 種別: バグ
- 場所: src/vim/codeMirrorVimEngine.ts:25-36(PURE_MODIFIERS)と keydown ハンドラ
- 問題: 除外集合に `Eisu` `KanaMode` `AltGraph` `Unidentified` などが無く、`event.isComposing` も見ていない。JIS 配列で IME を切るために英数キーを押すと打数が増え、評価が落ちうる。
- 根拠: 除外集合の中身を現物確認。これらの `key` と `isComposing: true` の keydown がすべて `onKeystroke` に届くことを再現。実キーボードがこの `key` 値を出すことは実機未確認。
- 提案: 除外集合に IME・言語切替系と `AltGraph` を足し、`event.isComposing` も除外する。
- ステータス: 対応済み(英数・かな・変換・AltGr・Unidentified などを打数から除外し、isComposing の keydown も除外。DOM 経路のテスト追加。実キーボードでの確認は未実施)

## 44. バックアップの無効化や再設定が、実行中の push に巻き戻される

- 重大度: 中
- 種別: バグ
- 場所: src/backup/gistBackup.ts:114-147
- 問題: `doPush` は開始時に読んだ config を、通信完了後に `{...config}` で書き戻す。自動 push の通信中に「無効化」を押すと、トークンが localStorage に復活し、リロード後にバックアップが有効へ戻る。
- 根拠: doPush の冒頭 load と末尾 save を現物確認。fetch を保留 → `saveBackupConfig(null)` → 解放で、`loadBackupConfig()` がトークン入りの設定を返すことを再現。
- 提案: 書き戻し直前に config を読み直し、null またはトークンが違えば保存しない。
- ステータス: 対応済み(doPush が書き戻し直前に設定を読み直し、無効化・トークン変更後は保存しない。保留 fetch で再現するテスト追加)

## 45. バックアップが 1MB を超えると復元できなくなる(未確認の前提あり)

- 重大度: 中
- 種別: バグ
- 場所: src/backup/gistBackup.ts:20-24, 150-157 / src/storage/indexedDbProgressStore.ts(exportJson の整形出力)
- 問題: Gist API は大きいファイルの `content` を切り詰めて `truncated: true` を返すが、`GistFilesResponse` は `truncated` も `raw_url` も見ない。切れた文字列が `importJson` の `JSON.parse` で落ち、起動時なら指摘 33 の上書きに繋がる。
- 根拠: スキーマが `content` しか読まないことを現物確認。1MB という閾値は GitHub REST ドキュメントの記憶に基づき、実 API では未確認。到達は約 4,000 試行という概算(1 試行およそ 250 バイトの整形 JSON)。
- 提案: `truncated` なら `raw_url` から取得する(少なくとも明示エラーにする)。バックアップ用は整形なしにする。
- ステータス: 対応済み(pullBackup が truncated を見て raw_url から全文取得、無ければ明示エラー。push は整形なしの JSON を送る。実 GitHub API では未検証(モックのみ))

## 46. 解放コマンド 13 個がどのお題にもタグ付けされず、弱点判定に乗らない(R19)

- 重大度: 中
- 種別: バグ
- 場所: src/core/curriculum/areas.ts(レッスン s1-l2-hl, s1-l3-jk, s1-l7-0dollar, s1-l8-ft, s1-l10-insert, s1-l11-o, s2-l1-dw, s2-l2-dline, s2-l3-diw, s2-l5-quotes, s2-l6-paren, s4-l2-two, s4-l4-add)
- 問題: `h` `k` `0` `t` `a` `O` `de` `d0` `daw` `di"` `di(` `"bp` `"adp` は模範解答では使われているのに `practicedCommands` に現れない。手作りお題の試行からは弱点として検出されない。`"adp` は実在しないコマンド列(実体は `"add` + `"ap`)。
- 根拠: 全 320 お題をレビューエージェントが走査(`h` `k` は生成テンプレート経由でのみタグが付く)。個別レッスンの現物確認は未実施。
- 提案: 各お題のタグを解答に合わせる。「レッスンが解放するコマンドは、そのレッスンのどれかのお題でタグ付けされる」テストを追加。
- ステータス: 対応済み(16 レッスン 38 お題のタグを解答に合わせて修正。実在しない "adp を unlocks から削除。「解放コマンドは自レッスンでタグ付けされる」テスト追加)

## 47. 「← マップ」で離脱した途中放棄が記録されない

- 重大度: 中
- 種別: 設計
- 場所: src/ui/PracticePlayer.tsx:172-187
- 問題: アンマウント時はエンジン破棄だけで、プレイ中セッションを `abandon()` しない。やり直し経由の放棄だけが記録され、domain.md 例外ケース「放棄は記録、弱点分析の入力」と食い違う。
- 根拠: クリーンアップが `offKeys(); engine.destroy()` のみであることを現物確認。2 キー押してから unmount すると `appendAttempt` は 0 回。
- 提案: 選択肢は ①アンマウント時に 1 キー以上なら放棄として記録する ②「画面を離れた場合は記録しない」と domain.md に明記する。
- ステータス: 対応済み(オーナー決定: 記録する。PracticePlayer のアンマウント時に 1 キー以上なら放棄として記録。domain.md 例外ケースに明記、テスト追加)

## 48. スキップ 65 件の代替検証は CI で走らず、お手本数の検査まで一緒に落ちている

- 重大度: 中
- 種別: リファクタ
- 場所: src/vim/areaContent.test.ts:27-58 / e2e/drive-content.mjs / .github/workflows/ci.yml
- 問題: j/k・検索・R などを含む 65/320 お題が `it.skip`。代替の `drive-content.mjs` は手動専用で、CI も `npm run check` も呼ばない。お手本数と解答長の一致はブラウザ不要の算術なのに同じ `it` の中でスキップされる。
- 根拠: skip 条件と par 検査が同じ `it` にあることを現物確認。`npx vitest run --reporter=verbose` でスキップ 65 件が全部このファイル。一時サーバーに対して `drive-content.mjs` を実行すると 320 件すべて通過(現時点の内容は正しい)。
- 提案: お手本数の算術チェックを別の `it` に出して常時実行する。`drive-content` を Playwright spec にして CI に入れる。
- ステータス: 対応済み(お手本数の算術チェックを常時実行の it に分離。drive-content を e2e/content.spec.ts にして npm run e2e / CI に組み込み、エンジンが数えた打数とお手本の一致、生成ドリル 100 問も検証)

## 49. reset() のたびに Y のキーマップが 1 件ずつ増え、コメントも事実と逆

- 重大度: 中
- 種別: バグ
- 場所: src/vim/codeMirrorVimEngine.ts(ヘッダ 9-10 行目、reset 内の `Vim.map("Y", …)`)
- 問題: `Vim.resetVimGlobalState_()` はキーマップを消さないので再 `Vim.map` は不要なうえ、毎回ライブラリのグローバルなキーマップ配列に積まれる(キー照合はこの配列を走査する)。「Y remap lives in that global state」「レジスタは reset を生き残る」というコメントはどちらも誤り。
- 根拠: reset 内の `Vim.map` を現物確認。`reset()` 50 回後に `Vim.unmap("Y","normal")` が 50 回成功することを再現。ライブラリの `resetVimGlobalState` がキーマップに触れずレジスタを作り直すことをレビューエージェントが dist で確認。
- 提案: `reset()` 内の `Vim.map` を削除し、コメント 2 箇所を直す。
- ステータス: 対応済み(reset() 内の Vim.map を削除し、コメント 2 箇所を事実に合わせた。reset を重ねてもマッピングが増えないテスト追加)

## 50. ドキュメントが現在のコードと矛盾している

- 重大度: 中
- 種別: リファクタ
- 場所: docs/architecture.md:84 ほか / docs/ci.md:47 ほか / docs/frontend.md:9-15, 49 / docs/database.md / docs/vim-coverage.md:7, 13, 106 / docs/monitoring.md:21 / src/main.tsx:8-9
- 問題: architecture.md は「外部通信はゼロ」と書き `src/backup/` が構成に無い。ci.md は「外部通信ゼロ」「デプロイは今後追加」と書くが deploy.yml / notify.yml は既にある。frontend.md は存在しない `PracticeScreen.tsx`・師範・「一本!!/技あり/有効」など旧記述のまま。vim-coverage.md は存在しない `e2e/drive-m5.mjs` を参照。main.tsx のコメント「main が vim/storage を配線」は実態(vim は PracticePlayer、backup は App/store が直接 import)と違う。
- 根拠: 各行を grep で現物確認(`rg "外部通信" docs`、`rg "PracticeScreen|師範|一本" docs/frontend.md`、`rg "drive-m5" docs`)。database.md の記述(zod `.brand()`、`fixtures/`)はレビューエージェントの確認のみ。
- 提案: 各ドキュメントを現状に合わせて更新する(backup の位置づけは architecture.md の構成図と依存ルールに追加)。
- ステータス: 対応済み(architecture / ci / infrastructure / frontend / database / vim-coverage / monitoring / tech-stack と main.tsx・ports.ts のコメントを現状に合わせて更新)

## 51. キー入力 0 でバッファが目標に一致すると、セッションが無言で固まる

- 重大度: 低
- 種別: バグ
- 場所: src/core/practice/session.ts:78-85
- 問題: `state = "cleared"` と購読解除の後に `judgeMedal(par, 0)` が RangeError を投げる。リスナーは呼ばれず、結果ダイアログも出ない。
- 根拠: 状態変更が判定より先であることを現物確認。フェイクエンジンと実エンジンの `view.dispatch` の両方で再現(state は `cleared`、リスナー未発火)。実ブラウザでの発火経路(マウスでの切り取り・ドラッグ)は未確認。
- 提案: 0 打の一致は判定しないか、1 打として扱う。
- ステータス: 対応済み(打数 0 の一致は 1 打として評価し、結果が出ずに止まらないようにした。session.test.ts 追加、domain.md 例外ケースに明記)

## 52. 実績「シーズンパス級」がレベル 5 で解除されるが、レベル 5 のパスポートはマンスリーパス

- 重大度: 低
- 種別: 設計
- 場所: src/core/progression/achievements.ts:84-88 / src/core/progression/belt.ts:7-17
- 問題: 実績名と、同じレベルで表示されるパスポート名が食い違う(シーズンパスはレベル 7-8)。
- 根拠: 両ファイルを現物確認。
- 提案: 名称を「マンスリーパス級」にするか、条件をレベル 7 にする。
- ステータス: 対応済み(オーナー決定: 実績名を「マンスリーパス級」に変更。条件と ID は不変。レベル 5 のパスポート名と一致するテスト追加)

## 53. レベル曲線が P2 の式と 1 段ずれている

- 重大度: 低
- 種別: 設計
- 場所: src/core/progression/xp.ts:34-43 / docs/domain.md P2
- 問題: P2 は「レベル N に必要な累積 XP = 100×N×(N+1)/2」(レベル 2 = 300)。コードとテストは `100×(N-1)×N/2`(レベル 2 = 100)。
- 根拠: 両方を現物確認。
- 提案: どちらかに合わせる。現挙動を正とするなら P2 の文言を直す。
- ステータス: 対応済み(オーナー決定: コードを正とし、P2 の式を 100×(N−1)×N/2 に修正)

## 54. 末尾が Esc の模範解答は、お手本の手数どおりに打てない

- 重大度: 低
- 種別: 設計
- 場所: src/core/curriculum/solutions.ts(末尾 `<Esc>` は 45 件)/ src/core/generation/templates.ts:416-424
- 問題: R1 により最後の文字を打った瞬間にクリアするため、実際の最短はお手本より 1 少なく、答え合わせに出る最後の Esc は押せない。
- 根拠: レビューエージェントの集計。45 件の内訳(Esc で初めてバッファが変わる矩形挿入などは対象外)は未確認。
- 提案: お手本から末尾 Esc を除くか、「ノーマルモードに戻ってクリア」とするかを決める。
- ステータス: 対応済み(オーナー決定: 末尾 Esc を除く。手作り 45 件の解答とお手本数を −1、写経テンプレートも末尾 Esc なしに。全件を実ブラウザで再生して確認。P4 に明記)

## 55. 弱点判定が、試行 3〜4 回のとき厳しすぎる(P5)

- 重大度: 低
- 種別: 設計
- 場所: src/core/analytics/weakness.ts:14-36
- 問題: 「ナイス以上が 2 回以下」を件数固定で見るため、3 回中 2 回ナイス以上でも弱点になる。P5 の文面どおりではある。
- 根拠: `good <= GOOD_THRESHOLD` と `MIN_ATTEMPTS = 3` を現物確認。
- 提案: 割合で判定するか、5 回たまるまで判定しない。現状維持なら見送り。
- ステータス: 対応済み(オーナー決定: 試行 5 回未満は判定しない。P5 の文言とテストを更新)

## 56. 起動エラー画面が行き止まりで、文言も古い

- 重大度: 低
- 種別: バグ
- 場所: src/ui/App.tsx:89-98
- 問題: 「インポートで復旧できます(M8 で追加予定)」と表示するが、インポートは実装済みで HomeScreen のフッターにしか無く、エラー画面からは届かない。
- 根拠: App.tsx の文言と、インポート UI が HomeScreen.tsx:470-478 のみであることを現物確認。
- 提案: エラー画面にインポート(とクラウド復元)ボタンを置き、古い文言を消す。
- ステータス: 対応済み(起動エラー画面に再読み込み・インポート・クラウド復元を配置し、古い文言を削除。App.test.tsx 追加)

## 57. 「乗りにいく 🎢 Enter」の Enter が効かない

- 重大度: 低
- 種別: バグ
- 場所: src/ui/HomeScreen.tsx:285-300
- 問題: Enter のキーキャップを表示しているが、Home に keydown ハンドラも autoFocus も無い。
- 根拠: `rg "onKeyDown|keydown|autoFocus" src/ui/HomeScreen.tsx` が 0 件。
- 提案: ボタンに `autoFocus` を付けるか、キーキャップを消す。
- ステータス: 対応済み(「乗りにいく」ボタンに autoFocus を付け、表示どおり Enter で開始できるようにした。App.test.tsx 追加)

## 58. 画面の説明文がルールと食い違う(2 箇所)

- 重大度: 低
- 種別: バグ
- 場所: src/ui/PracticePlayer.tsx:339 / src/ui/Mascot.tsx:158 / src/ui/DailyScreen.tsx:63 / src/ui/DrillScreen.tsx:75
- 問題: ①「GOAL と同じ形にすればパーフェクトライド!」— 一致で得られるのはクリアで、パーフェクトはお手本以内が条件(R3)。②「最初のレッスンをクリアするとオープン」— 生成テンプレートは複数コマンドを要求し、実際は 4 レッスン目で初めて生成可能になる。
- 根拠: 文言を現物確認。②は 1 レッスンずつクリアして `canGenerate` を呼ぶと 4 で true になることをレビューエージェントが確認。
- 提案: ①「GOAL と同じ形にすればクリア。お手本以内でパーフェクトライド!」など。②「もう少しレッスンを進めるとオープン」にし、Home の表示判定を core の `canGenerate` に置き換える。
- ステータス: 対応済み(「ゴールと同じ形にすればクリア。お手本以内ならパーフェクトライド!」「もう少しレッスンを進めるとオープン」に修正。ホームのドリル入口は canGenerate で判定)

## 59. キーボード操作・読み上げの不備

- 重大度: 低
- 種別: バグ
- 場所: src/ui/HomeScreen.tsx:470-478, 561, 113 / src/ui/PracticePlayer.tsx:406-416 / src/ui/BackupPanel.tsx:126 / src/ui/AchievementToast.tsx:23
- 問題: インポートは `<input type="file" className="hidden">` を label で包んでいるだけでフォーカスできない。マップの aria-label が英語の内部値(cleared/current/upcoming)を読む。結果ダイアログにフォーカストラップが無い。トークン入力にラベルが無い。難易度ボタンに `aria-pressed` が無い。トーストに `role="status"` が無い。
- 根拠: インポートの hidden input を現物確認。他はレビューエージェントの確認。
- 提案: インポートは `sr-only` + focus-visible か button から `input.click()`。他は属性の追加。
- ステータス: 対応済み(インポートを button 化(ImportButton.tsx)、マップの aria-label を日本語に、結果ダイアログに Tab のフォーカストラップ、トークン入力にラベル、難易度に aria-pressed、トーストに role=status)

## 60. 旧ブランドの表現・英語ラベル・小さい説明文が残っている

- 重大度: 低
- 種別: 設計
- 場所: src/ui/Boss.tsx:138-141 / src/ui/LessonScreen.tsx:165 / src/ui/DrillScreen.tsx:142, 148, 169 / src/ui/HomeScreen.tsx:215, 323, 567 / src/ui/PracticePlayer.tsx:338, 371, 381 / src/ui/QuizScreen.tsx:117, 123, 127, 167 / src/ui/DailyScreen.tsx:137
- 問題: 「👹 ボスライド」「ボスライド制覇」、ドリルの敵メタファー(👾 / 💥)、英語ラベル `REWARD` `GOAL` `INPUT` `BEFORE` `AFTER`、説明文の `text-xs` / `text-sm`(方針は text-lg 以上)。`text-base` の使用は 0 件。
- 根拠: レビューエージェントの列挙。`GOAL` を含む文言(PracticePlayer.tsx:338)とヒントの `text-sm`(DrillScreen.tsx:169)は現物確認。
- 提案: どこまで遊園地の言葉に寄せるかを決めてから一括で直す。
- ステータス: 対応済み(オーナー決定: 全部直す。ボスライド→メインアトラクション(👹→🎢)、ドリルの 👾/💥→🎫/✅、GOAL/INPUT/REWARD/BEFORE/AFTER→ゴール/インプット/リワード/ビフォー/アフター、説明文を text-lg に。鬼のスプライト絵とゲージの黒背景は未変更)

## 61. ドリルの結果を 2 か所で持ち、やり直すと「記録」が下がって見える

- 重大度: 低
- 種別: 設計
- 場所: src/ui/DrillScreen.tsx:39, 98-101 / src/ui/PracticePlayer.tsx:112, 149
- 問題: 同じ「何問目がどの評価か」を DrillScreen の `bounty` と PracticePlayer の `results` が別々に持つ。どちらも最新値で上書きするので、パーフェクトの後にやり直して完走だと表示が下がる。
- 根拠: DrillScreen の `setBounty` が最新の medal で上書きすることを現物確認。
- 提案: PracticePlayer の results を渡して一本化し、表示をベスト保持にするかを決める。
- ステータス: 対応済み(オーナー決定: 一本化してベスト表示。PracticePlayer の results を唯一の持ち場所にして sidePanel / renderResult に渡し、やり直しで下がらないようにした。テスト追加)

## 62. core にあるべき導出と定数が UI に書かれている

- 重大度: 低
- 種別: リファクタ
- 場所: src/ui/HomeScreen.tsx:57-70, 215, 233, 270, 314, 337, 379, 381, 599 / src/ui/DrillScreen.tsx:118, 213 / src/ui/LessonScreen.tsx:86-87 / src/ui/store.ts:25-31
- 問題: ①「おすすめの次レッスン」の探索(R7)を UI がループで行う。②XP 量 `+15XP〜` とドリル問数 `5` の直書き(core の値の写し)。③`title.split(" — ")[0]` が 6 箇所(core/quiz.ts に同じ処理の `commandLabel` がある)。④`loadDifficulty` が `"easy" || "hard"` を直書きし、難易度を追加しても黙って normal に落ちる。
- 根拠: HomeScreen.tsx:57-70 のループ、DrillScreen.tsx:118 の「5連続ライド」、store.ts:25-31 を現物確認。
- 提案: core に `nextRecommendedLesson` を置き、定数は core から export、`commandLabel` と `DIFFICULTIES` を使う。
- ステータス: 対応済み(core に nextRecommendedLesson / DRILL_SIZE を追加し commandLabel を curriculum へ移動。ホームの XP 表示は xpFor、loadDifficulty は DIFFICULTIES を使用)

## 63. デッドコードと動かなくなったスクリプト

- 重大度: 低
- 種別: リファクタ
- 場所: e2e/drive-m6.mjs / e2e/drive-m7.mjs / e2e/make-icons.mjs / src/ui/QuizScreen.tsx:23-26, 67-75 / src/ui/DrillScreen.tsx:224-231 / src/ui/Mascot.tsx:8 / src/storage/indexedDbProgressStore.ts(close)
- 問題: drive-m6/m7 は「次のお題」「たたかう」など現 UI に無い文言を待つので動かない(それでも monitoring.md:21 と generatedContent.test.ts:30 が検証手段として挙げている)。make-icons は旧テーマのアイコンを生成する。UI 側は到達不能な分岐(クイズの空分岐、ドリルの 💨 分岐)、未使用の `mood="stern"`、未使用 export(`RESULT_WORD` `BossSprite` `MascotMood`)、呼ばれない `close()`。
- 根拠: `rg "次のお題|たたかう" e2e src/ui` が e2e のみヒット、`rg stern src/ui` が Mascot.tsx 内のみであることを現物確認。到達不能の判定はレビューエージェントの確認。
- 提案: 削除する(drive-m6/m7 の参照は `drive-content` に付け替える)。
- ステータス: 対応済み(drive-m6 / drive-m7 / make-icons を削除、クイズの空分岐と不要な ref、ドリルの 💨 分岐、Mascot の stern、未使用 export、store の close() を削除)

## 64. verify-live.mjs がリポジトリ直下に `undefined/` フォルダを作る

- 重大度: 低
- 種別: バグ
- 場所: e2e/verify-live.mjs:29
- 問題: `process.env.SHOTS_DIR + "/live-home.png"` にフォールバックが無く、未設定だと `undefined/live-home.png` に保存する。
- 根拠: 該当行を現物確認。未追跡の `undefined/` が `git status` に出ている。
- 提案: 既定の保存先を与え、`undefined/` を削除する。
- ステータス: 対応済み(verify-live.mjs の保存先に既定値を与え、undefined/ を削除)

## 65. lint の core 純粋性ルールに穴がある

- 重大度: 低
- 種別: リファクタ
- 場所: eslint.config.js:46, 53-89
- 問題: 禁止パターンが `(vim|storage|ui)` だけで、`../backup/` と `../main` が通る。`new Date()` `navigator` `sessionStorage` も通る。現状 core に違反は無い。
- 根拠: 正規表現を現物確認。`eslint --stdin --stdin-filename src/core/zz.ts` に `../backup/x` の import を流して exit 0(`../vim/x` と `Date.now()` はエラー)。
- 提案: 「`../` で core の外へ出る import 全部」を禁止する形にする。
- ステータス: 対応済み(core からの import 禁止に backup / main を追加、navigator / sessionStorage を禁止グローバルに追加。new Date() は Clock の実装で必要なため対象外)

## 66. import しているパッケージが未宣言で、宣言しているパッケージが未使用

- 重大度: 低
- 種別: リファクタ
- 場所: package.json / src/vim/codeMirrorVimEngine.ts:12-14
- 問題: `@codemirror/commands` `@codemirror/state` `@codemirror/view` を直接 import しているが dependencies に無い(`codemirror` 経由の巻き上げで解決している)。`codemirror` 自体は `src/` のどこからも import されていない。
- 根拠: package.json の dependencies と import 行、`rg 'from "codemirror"' src` が 0 件であることを現物確認。
- 提案: 直接 import している 3 つを宣言し、`codemirror` を外す。
- ステータス: 対応済み(@codemirror/commands / state / view を dependencies に宣言し、未使用の codemirror を削除(npm 経由で lock 更新))

## 67. デプロイが CI を待たずに公開する

- 重大度: 低
- 種別: 設計
- 場所: .github/workflows/deploy.yml:5-17
- 問題: main への push で CI と並列に公開するので、テストや e2e が落ちても本番に出る。`pages: write` と `id-token: write` がワークフロー全体に付き、build ジョブにも及ぶ。
- 根拠: トリガーと permissions を現物確認。
- 提案: CI 成功後に限定する(`workflow_run`)か現状維持かを決める。権限は deploy ジョブに移す。
- ステータス: 対応済み(オーナー決定: CI 成功後だけ公開。deploy.yml を workflow_run 起動にし、Pages 権限を deploy ジョブに限定。ワークフローは実行未確認)

## 68. e2e と playwright.config.ts が型チェックの対象外

- 重大度: 低
- 種別: リファクタ
- 場所: tsconfig.json(include は `src` と `vite.config.ts` のみ)/ e2e/*.spec.ts:7-10
- 問題: 3 つの spec が `lib.mjs` の import に `@ts-ignore` と eslint-disable を付けている(型安全方針の「抑制しない」に反する)。
- 根拠: tsconfig の include と 3 ファイルの抑制コメントを現物確認。
- 提案: `lib.mjs` を `.ts` にするか型宣言を置き、e2e を include に足す。
- ステータス: 対応済み(e2e ヘルパーを lib.ts に型付けし @ts-ignore を削除、tsconfig の include に e2e と playwright.config.ts を追加)

## 69. リスクの高い経路にテストが無い

- 重大度: 低
- 種別: リファクタ
- 場所: src/ui/LessonScreen.tsx / src/ui/DailyScreen.tsx / src/ui/DrillScreen.tsx / src/ui/store.ts / src/core/progression/achievements.test.ts / src/core/generation/generate.test.ts / src/vim/areaContent.test.ts:74-84
- 問題: 各画面の `onAttemptFinished`(XP 一度きり、最終問題でのストリーク)、store の `setProfile`、デイリーの日次レコード凍結に vitest が無い。実績 golds-10 / stage1-master / level-5 / streak-30、`canGenerate` の true 側にもテストが無い。R6 テストはタグしか見ず、`x` を常時免除している(免除を外しても違反 0 件)。
- 根拠: `x` の免除を現物確認。他はレビューエージェントの確認。
- 提案: 画面ごとに配線テストを 1 本ずつ、実績と `canGenerate` の不足ケースを追加、`x` の免除を削除。
- ステータス: 対応済み(レッスン / デイリーの配線テスト(screenWiring.test.tsx)、store / Notices / Drill のテスト、実績 4 種と canGenerate のテストを追加。R6 テストの x 免除を削除)

## 70. 実装と食い違う古いコメント

- 重大度: 低
- 種別: リファクタ
- 場所: src/core/curriculum/curriculum.ts:4-5 / src/core/curriculum/areas.ts:3-4 / src/core/analytics/weakness.ts:19 / vite.config.ts:33-34 / src/vim/areaContent.test.ts:3 / src/ui/App.tsx:2-3
- 問題: 「lessons … gate the next (R7)」は現行 R7(順序は推奨のみ)と矛盾。「Area 1 is fully authored; later areas are stubs」は全 8 エリア実装済みの現状と矛盾。`weakCommands` は「most to least attempted」ではなく初出順。「UI テストが来たら jsdom に切替」は既に来ている。
- 根拠: curriculum.ts、areas.ts、weakness.ts、vite.config.ts の各コメントとコードを現物確認。
- 提案: コメントを現状に合わせる。
- ステータス: 対応済み(curriculum.ts / areas.ts / weakness.ts / vite.config.ts / areaContent.test.ts / App.tsx のコメントを現状に合わせた)

## 71. BGM の先行予約が再生を続けるほど増えていく

- 重大度: 低
- 種別: リファクタ
- 場所: src/ui/sound.ts:162-169
- 問題: タイマー周期が `loopDur - 0.25 秒` で次ループの開始は `+loopDur` なので、先行予約が毎ループ 0.25 秒ずつ伸びる。停止すれば消えるので実害は小さい。
- 根拠: 該当コードを現物確認。増え方はコードからの計算で、実測していない。
- 提案: `(nextLoop - context.currentTime - 余裕)` から次のタイマーを決める。
- ステータス: 対応済み(次ループの予約タイマーをオーディオ時計から計算し、先行予約が増えないようにした。実測はしていない)

## 再レビューで指摘ゼロだった観点(2026-12-01)

- **コンテンツの構造**: エリア / レッスン / お題 ID の重複なし、開始と目標が同じお題なし、お手本数と解答長は 320 件すべて一致。解放順の違反なし。
- **生成テンプレート**: `requires` はすべてカリキュラムで解放される。お手本数の下限 3 が効いている(3000 シードのドリルと 1100 日分のデイリーで例外 0 件)。
- **日付とストリークの計算**: `localDateOf` / `daysBetween` は夏時間に影響されない。同日重複、時計の巻き戻り、P10 の部分消費、初回の空状態は実装とテストが一致。
- **スコアと XP**: 閾値は `medalThresholds` に一本化。R4 の独立改善、R15 / R16 の二重付与防止、デイリーの R12 / R13 / R14 は問題なし。
- **core 純粋性と型**: core から外部への import・`Date.now()`・`Math.random()` なし。`any` と抑制コメントは `src/` に無い(e2e の 3 件は指摘 68)。ユニオンの switch は網羅的。
- **ui とエンジンの境界**: ui から `@codemirror/*` / `@replit/codemirror-vim` の import なし。エンジンは `createVimEngine` / `MountedVimEngine` 経由のみ。
- **トークンと通信**: 送信先は `api.github.com` のみ、ログに出ない。Service Worker は同一オリジンの静的ファイルだけを扱う。CI は `contents: read` のみ。
- **保存の整合性**: IndexedDB の upgrade、`importJson` の単一トランザクション全置換、読み込み時の zod パース、push 同士の直列化、PATCH 404 時の再作成。
- **セッション配線**: やり直し / 次へ / StrictMode の二重マウントで旧セッションは必ず終了。XP 二重付与や古いスナップショットからの保存は見つからず。
- **通常キーの打数**: 二重計上なし。キー→バッファ変更の順序契約、凍結中の編集遮断は機能している。
