# CI — hjkland

最終更新: 2026-07-11

## CI 基盤の選定と理由

**GitHub Actions**。リポジトリのホスト(GitHub)に合わせる原則どおり。デプロイ先(GitHub Pages)・通知スケジューラ(ADR-0004 の cron)と同じ基盤に揃い、管理対象が増えない。`docs/tech-stack.md` にも記録済み。

## パイプライン構成

ワークフロー: `.github/workflows/ci.yml`(2ジョブ)。

- `check`: 下表の lint→format→型→テスト→ビルド。
- `smoke`: 実ブラウザの E2E スモーク(`npm run e2e` = Playwright)。起動→レッスン1クリア→解放→永続化を検証し、キーストローク計測(R2)の厳密なカウントもここで固定する。`e2e/content.spec.ts` は手作りお題の全模範解答と生成ドリル 100 問を実キーで再生し、「目標に到達する・エンジンが数えた打数がお手本と一致する」を検証する(jsdom で再生できない j/k・検索・R を含むお題はここでしか証明できない)。ユニットテストだけでは DOM 経路のバグを見逃した実績があるため(M5/M7)。ブラウザは actions/cache でキャッシュ。失敗時は trace を artifact に保存。

| 順序 | ステップ   | コマンド               | 落ちる条件                                           |
| ---- | ---------- | ---------------------- | ---------------------------------------------------- |
| 1    | lint       | `npm run lint`         | ESLint エラー(core 純粋性違反 = ADR-0005 を含む)     |
| 2    | format     | `npm run format:check` | Prettier 未適用のファイルがある                      |
| 3    | 型チェック | `npm run typecheck`    | `tsc --noEmit`(strict)のエラー                       |
| 4    | テスト     | `npm test`             | Vitest の失敗                                        |
| 5    | ビルド     | `npm run build`        | 型エラーまたは Vite ビルド失敗                       |
| 6    | e2e        | `npm run e2e`          | Playwright スペックの失敗(UI 文言変更の掃き漏らし等) |

ローカルの `npm run check` は 1〜6 をすべて連結して実行する(CI では 1〜5 が `check` ジョブ、6 が `smoke` ジョブとして並列に走る)。e2e を check に含めるのは、UI 文言のリネームで e2e セレクタだけ古いまま CI が落ちた実績があるため(2026-08-01)。初回のみ `npx playwright install chromium` が必要。

- **トリガー**: `main` への push とすべての pull request。タグトリガーは未使用。デプロイは CI 成功後に `deploy.yml` が行う(後述)。
- **原則**: CI のコマンドはローカルと完全に同一(`npm run check` = 上記1〜6の連結)。CI 専用の隠しロジックを作らない。
- **concurrency**: 同一ブランチ/PR の古い実行は新しい push でキャンセル(無料枠の節約)。

## 実行環境

- ランナー: `ubuntu-latest`。
- Node.js: `.node-version`(リポジトリルート)を唯一の正とし、`actions/setup-node` が同ファイルを読む。ローカルは mise が同ファイルを解決する。マトリクスは組まない(実行環境はブラウザであり、Node はビルドツールの動作要件でしかないため単一バージョンで十分)。
- npm: CI で `npm@11` をインストールしてローカルと同じメジャーに揃える(「CI はローカルと同一」原則)。
- **既知の罠(2026-07-11 に2回発生)**: Vite(rolldown)の wasm フォールバック `@rolldown/binding-wasm32-wasi` → `@napi-rs/wasm-runtime` が `@emnapi/core` / `@emnapi/runtime` を peer 要求するが、macOS での `npm install` はこの optional サブツリーの実体を lockfile に記録しないことがあり、CI(Linux)の `npm ci` だけが「Missing: @emnapi/core」で落ちる。対策として両パッケージを devDependencies に明示ピン留めして root エントリを lockfile に固定している。**依存を追加・更新したら push 前にローカルで `npm ci` を実行し、CI が落ちたらこの項を思い出すこと。** なお `overrides` での固定は npm ci が EUSAGE で壊れるため使わない。

## キャッシュ戦略

- `actions/setup-node` の `cache: npm`(npm キャッシュを `package-lock.json` のハッシュをキーに保存・復元)。
- 無効化条件: `package-lock.json` の変更で自動的にキーが変わる。手動無効化が必要になったら Actions の Caches 画面から削除。

## シークレット管理

- **この CI パイプラインはシークレットを一切使わない**(`permissions: contents: read` のみ)。
- 使っているシークレットは通知ワークフロー(`notify.yml`、ADR-0004)の `NTFY_TOPIC` のみ。GitHub Secrets に置き、ワークフローファイル・ログに平文を書かない(ntfy トピック名は事実上の認証情報として扱う)。
- リポジトリに `.env`・認証情報をコミットしない(CLAUDE.md 禁止事項)。アプリ用のシークレットはリポジトリに存在しない: 任意のクラウドバックアップ(ADR-0008)のトークンはオーナーのブラウザの localStorage にだけあり、ビルドにも CI にも渡らない。

## ブランチ保護

リポジトリを GitHub に作成したら `main` に設定する(個人開発でも「壊れた main」を防ぐ価値がある):

- 必須ステータスチェック: `check`(smoke も追加してよいが、まずは check のみ必須)
- 直 push は許可(1人開発のため PR 必須にはしない。エージェントの変更をレビューしたくなったら PR 必須に切り替える)

## デプロイトリガー(CD への接続点)

- `main` への push で CI が**成功したら**、`deploy.yml`(`workflow_run`)がそのコミットをビルドして GitHub Pages へ公開(https://kensusai.github.io/hjkland/)。lint・テスト・e2e のどれかが落ちた push は公開されない。Pages への書き込み権限は deploy ジョブだけが持つ。詳細は `docs/infrastructure.md`。
- 通知 cron は `notify.yml`(毎日 11:00 UTC)。Secret `NTFY_TOPIC` 未設定なら何もしない。CI/デプロイ/通知は役割ごとに別ワークフロー。

## 失敗時の運用

- 落ちたら直すまでマージ/次の作業に進まない(チェックを通すためのテスト・lint 無効化は禁止事項)。
- フレーキーテスト: 発見したら即座に `it.skip` + Issue 化ではなく、その場で原因(時刻・乱数への暗黙依存が典型)を直す。core は Clock / RandomSource ポート経由のため、原理的にフレーキーの主因が入り込まない設計。
- 再実行: インフラ起因(ランナー障害・npm レジストリ不調)が明らかな場合のみ Actions の Re-run で対応。

## ローカルでの実行

```sh
npm run check   # CI と同じ全チェック(lint → format → 型 → テスト → ビルド → e2e)
npm run format  # Prettier 一括適用(format:check が落ちたとき)
```

新しいチェックを CI に足すときは、まずローカルの `check` スクリプトに入れて通ることを確認してから ci.yml に追加する。
