# フロントエンド実装ルール — hjkland

最終更新: 2026-07-11(M5 で作成)

## 画面設計(デザインソースとの対応)

| 画面   | デザインソース(正)                             | 実装                                                                               |
| ------ | ---------------------------------------------- | ---------------------------------------------------------------------------------- |
| 演習   | `design/mockups/rebrand-hjkland-practice.html` | `src/ui/PracticePlayer.tsx`(レッスン / デイリー / ドリルの各 `*Screen.tsx` が使う) |
| ホーム | `design/mockups/rebrand-hjkland.html`          | `src/ui/HomeScreen.tsx`                                                            |
| クイズ | (モックなし。スマホ向けの縦長レイアウト)       | `src/ui/QuizScreen.tsx`                                                            |

- デザイントークンは `src/ui/index.css` の `@theme`(Tailwind v4)に定義。**モック HTML の `:root` と同期を保つ**(色・フォントを変えるときは両方更新)。
- Figma を使う場合の手順は `design/mockups/README.md`。
- **プレイテスト反映(2026-07-11 第1回。文言は現在の hjkland 版)**: ①お題タイトルをヘッダーからエディタ上部のバナーへ(大型化)+「ゴールと同じ形にすればクリア。お手本以内ならパーフェクトライド!」の指示を明示 ②デイリー/ドリルにも案内係ヤンクのひとこと(生成テンプレートの hint)を表示(難易度「むずい」では非表示) ③ホームに空のシーンを実装 ④演出追加: キーカウンタのポップ、クリア時のゴールドフラッシュ、8bit 効果音(WebAudio 合成・🔊/🔇トグルは localStorage) ⑤ステージ1を全レッスン3〜4問に増量。
- **モックとの既知の差分**: 結果モーダルに「もう一回乗る」を追加(実用上必要だった)。

## 画面遷移図

```mermaid
flowchart LR
    Boot[起動: プロファイル読込] --> Home[ホーム]
    Boot -->|読込失敗| BootError[起動エラー: 再読み込み / インポート / クラウド復元]
    Boot -->|?mode=quiz| Quiz[クイズ]
    Home --> Lesson[レッスン]
    Home --> Daily[きょうのライド]
    Home --> Drill[ドリル]
    Lesson & Daily & Drill -->|クリア| Result[結果モーダル]
    Result -->|次のライド / もう一回乗る| Lesson
    Result -->|パークへ| Home
    Lesson & Daily & Drill -->|← マップ(途中なら放棄として記録)| Home
    Quiz --> Home
```

## 共通コンポーネント

- `PracticePlayer`(`src/ui/PracticePlayer.tsx`): 演習面の共有コンポーネント(エディタ+バトルストリップ+キーログ+結果モーダル枠)。レッスン/デイリー/ドリルの3画面目で三度目の法則により抽出。**注意**: 親から渡すコールバックは ref 経由で保持される(毎レンダー新しい関数でもセッションが再スタートしない)。
- CSS 共通クラス(`.pixel-panel` `.btn-chunky` `.blink` `.ippon-pop`)は `index.css` の `@layer components` に定義済み。新規コンポーネントを作る前にここを確認。

## state 管理方針

- **永続状態(Profile)**: core の型のままアプリのストア(zustand)が保持し、変更は core の適用関数(`applyPracticeAttempt` 等)→ `setProfile`(実績判定 → 保存 → 自動バックアップ予約)の一方向。
- **画面状態**: 各画面の `useState`。判別可能ユニオンでモデル化(例: `BootState = loading | ready | error`)。boolean の組み合わせ禁止。
- **zustand**: M6 で導入済み(`src/ui/store.ts` + `storeContext.tsx`)。Profile とルーティング(home / lesson / daily / drill / quiz)を全画面で共有。ロジックは持たず、core の適用関数の結果を保持して保存するだけ。
- **サーバー状態**: 存在しない(ADR-0001)。TanStack Query 等は不要。

## ディレクトリ構成

- `src/ui/` 直下に画面(`*Screen.tsx`)と `App.tsx`。画面内の部品は同ファイルの小さな関数コンポーネント → 肥大したら `src/ui/<画面名>/` に分割。
- フックが必要になったら `src/ui/hooks/`。

## UI 実装ルール

- Tailwind ユーティリティ + `@layer components` の共通クラス。インラインの複雑な style 属性は動的値(ゲージ幅等)のみに限定。
- **ロジックを書かない**: 評価判定・ゲージの閾値・XP 計算はすべて core の関数を呼ぶ。UI 側で式を再実装しない(レビュー観点)。
- vim ライブラリは `VimEngine` ポート経由のみ(ADR-0003)。CodeMirror の API・CSS クラスへの依存は `index.css` の `.editor-host` 配下と `src/vim/` に閉じる。
- 文言のトーンは遊園地モチーフ(案内係ヤンク=元気、システム文言=簡潔)。評価は言葉だけで見せる: パーフェクトライド!! / ナイスライド! / 完走(コード上の名前は gold / silver / bronze のまま)。飾りの英語ラベルは使わずカタカナにする(ゴール、インプット、リワード)。
- 説明文は `text-lg` 以上。`text-base` はこのプロジェクトでは色に解決されるので使わない(`index.css` の注記)。
- 読み込んでから表示する画面は、読み込み失敗を状態に持ち(`{ status: "error" }`)、必ず「パークへ」で戻れるようにする(`src/ui/ScreenStatus.tsx`)。出口の無い画面を作らない。

## フォーム設計 / エラーメッセージ

- フォームは当面エクスポート/インポート(M8)のみ。バリデーションは storage 境界(zod)が行い、UI は結果を表示する。
- エラー文言は「何が起きたか+次に取れる行動」をセットで(例: 読み込み失敗 → インポートでの復旧を案内)。
- 保存の失敗は黙って捨てない: 画面は書き込みを待たずに進む(`void store.xxx()`)ため、アプリのストア(`src/ui/store.ts`)が書き込みの失敗を捕まえて `saveFailure` に保持し、全画面の上部に「保存できませんでした。再読み込みしてください」を出す(`src/ui/Notices.tsx`)。画面側で個別に catch しない。

## ローディング表示

- 起動は `LOADING▮`(点滅カーソル)のみ。プロファイル1件読むだけなので一瞬(スケルトン不要)。レイアウトシフトを作らない。

## アクセシビリティ

- モーダルは `role="dialog"` + `aria-modal` + 開時フォーカス移動(実装済み)。ボタンはすべて `<button type="button">`。
- 画面の完了条件: キーボードのみで一周できること(演習はそもそもキーボード専用。モーダルは Enter で次へ)。
- コントラスト: トークンの cream 系 on 墨色は AA を満たす。新色追加時は確認する。

## レスポンシブ対応

- **デスクトップ専用**(1440px 基準、最小 1100px 程度まで崩れないこと)。モバイル対応はスコープ外(project-overview.md)。

## パフォーマンス

- 目標: キー入力への反応が体感即時(16ms)。キーストロークごとの再レンダーは HUD 数値程度に留め、エディタ本体は CodeMirror が直接描画(React を通さない)。
- **計測結果(2026-07-11、本番 GitHub Pages・headless Chromium・高速回線)**: 実行は `node e2e/perf-probe.mjs`。
  - 初回ロード: TTFB 227ms / FCP 528ms / LCP 560ms / 操作可能 554ms(目標 LCP 2.5s に対し4倍以上の余裕)
  - 再訪(Service Worker キャッシュ): リロード→操作可能 **60ms**(「再訪時は即表示」達成)
  - タイピング連打: 52キーで long task(>50ms)ゼロ(キー入力16ms要件達成)
  - バンドル: 単一チャンク 840KB(gzip 265KB)+ CSS 5.6KB gzip
- **見直し条件(この数値を切ったら対処)**: 実回線での cold LCP が 1.5s を超える、または gzip バンドルが 400KB を超えたら、Motion・分析系の遅延ロードでコード分割する。それまでは分割しない(計測なしに最適化しない)。
- **弱点分析のスケール**: ホーム訪問時の attempts 全件読込+分析は 20,000件(数年分)で parse 24ms + 集計 7ms。ホームの体感が落ちるか 10万件を超えたら、直近N件のカーソル読みに切り替える。
