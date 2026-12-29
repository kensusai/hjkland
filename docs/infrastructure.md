# インフラ構築 — hjkland

最終更新: 2026-12-29(通知 cron を廃止)

バックエンドレス SPA(ADR-0001)のため、インフラは静的配信だけ。IaC に相当するものはすべて `.github/workflows/` の YAML で、リポジトリと同じ場所で管理される。

## 構成

| 要素                 | 実体                                                 | 定義                           |
| -------------------- | ---------------------------------------------------- | ------------------------------ |
| 静的ホスティング     | GitHub Pages(`https://kensusai.github.io/hjkland/`)  | `.github/workflows/deploy.yml` |
| CDN/TLS              | GitHub Pages 付属(https 強制)                        | —                              |
| オフラインキャッシュ | Service Worker(vite-plugin-pwa, precache 全アセット) | `vite.config.ts`               |

## デプロイ

- `main` への push で CI が成功すると、Deploy ワークフローがそのコミットをビルド(`BASE_PATH=/hjkland/`)→ Pages へ公開(CI が落ちた push は公開されない)。手動再デプロイは workflow_dispatch。
- Pages は `build_type=workflow`(ブランチ配信ではなくアーティファクト配信)。
- ロールバック: 過去のコミットを revert して push(デプロイは常に main の内容)。

## セットアップ手順(新しい環境で再現する場合)

```sh
gh api -X POST repos/<owner>/hjkland/pages -f build_type=workflow  # Pages 有効化
```

## 費用

すべて無料枠(GitHub Free の公開リポジトリ: Pages・Actions 無制限)。
