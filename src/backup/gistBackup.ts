/**
 * Optional progress backup to a private GitHub Gist (ADR-0008). The app stays
 * backendless (ADR-0001): this talks straight to the GitHub API from the
 * browser. It exists because browsers (Safari/iOS ITP especially) purge
 * IndexedDB after ~7 days of no visits, silently resetting progress.
 *
 * The token is a GitHub PAT with ONLY the `gist` scope, stored in
 * localStorage on the owner's own machine — never committed, never sent
 * anywhere but api.github.com. Single-user, opt-in.
 */
import { z } from "zod";

const CONFIG_KEY = "hjkland-backup";
const GIST_FILENAME = "hjkland-progress.json";
const API = "https://api.github.com/gists";

// Parse, don't cast: an id-less "success" response would otherwise store
// gistId: undefined and silently orphan the existing backup on the next push.
const GistIdResponse = z.object({ id: z.string() });
const GistFilesResponse = z.object({
  files: z
    .record(
      z.string(),
      z
        .object({
          content: z.string().optional(),
          // GitHub cuts `content` off for large files and flags it here; the
          // whole file is then only available from raw_url.
          truncated: z.boolean().optional(),
          raw_url: z.string().url().optional(),
        })
        .optional(),
    )
    .optional(),
});

const GistListResponse = z.array(
  z.object({
    id: z.string(),
    updated_at: z.string().optional(),
    files: z.record(z.string(), z.unknown()).optional(),
  }),
);
/** GitHub's page-size ceiling; one page is searched (see findExistingBackup). */
const GIST_LIST_PAGE_SIZE = 100;

class GitHubApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export interface BackupConfig {
  token: string;
  /** null until the first push creates the gist. */
  gistId: string | null;
  lastBackupAt: string | null;
}

export function loadBackupConfig(): BackupConfig | null {
  if (typeof localStorage === "undefined") return null;
  const raw = localStorage.getItem(CONFIG_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<BackupConfig>;
    if (typeof parsed.token !== "string" || parsed.token.length === 0)
      return null;
    return {
      token: parsed.token,
      gistId: typeof parsed.gistId === "string" ? parsed.gistId : null,
      lastBackupAt:
        typeof parsed.lastBackupAt === "string" ? parsed.lastBackupAt : null,
    };
  } catch {
    return null;
  }
}

export function saveBackupConfig(config: BackupConfig | null): void {
  if (typeof localStorage === "undefined") return;
  if (config === null) localStorage.removeItem(CONFIG_KEY);
  else localStorage.setItem(CONFIG_KEY, JSON.stringify(config));
}

export const isBackupConfigured = (): boolean => loadBackupConfig() !== null;

async function githubJson(
  url: string,
  token: string,
  init?: RequestInit,
): Promise<unknown> {
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
    },
  });
  if (!res.ok) {
    // 401 = bad token, 404 = gist gone/no access — surface a readable message.
    throw new GitHubApiError(
      res.status,
      res.status === 401
        ? "GitHub トークンが無効です(gist 権限を確認)"
        : `GitHub API エラー (${res.status})`,
    );
  }
  return res.json();
}

// Pushes run strictly one after another: two in-flight pushes before the
// first gist exists would both POST and create duplicate gists (the manual
// button racing the debounced auto-push).
let pushChain: Promise<unknown> = Promise.resolve();

/**
 * Push the export JSON to the gist (creating it on first call). Concurrent
 * calls are serialized. Returns the config in force afterwards: normally the
 * updated one (gistId + timestamp); if the settings were changed while the
 * request was out, whatever the owner set (null = disabled) — never the
 * stale snapshot the push started from.
 * @throws Error on network/auth failure.
 */
export function pushBackup(json: string): Promise<BackupConfig | null> {
  const run = pushChain.then(
    () => doPush(json),
    () => doPush(json), // a failed predecessor must not fail this push
  );
  pushChain = run.catch(() => undefined);
  return run;
}

/** The export is pretty-printed for humans; the gist copy drops the
 * whitespace so it stays well under the API's inline-content limit. */
function compact(json: string): string {
  try {
    return JSON.stringify(JSON.parse(json));
  } catch {
    return json; // not ours to reject here — the restore path validates
  }
}

async function doPush(json: string): Promise<BackupConfig | null> {
  const config = loadBackupConfig();
  if (!config) throw new Error("バックアップが設定されていません");
  const body = JSON.stringify({
    description: "hjkland progress backup",
    public: false,
    files: { [GIST_FILENAME]: { content: compact(json) } },
  });
  let data: unknown;
  if (config.gistId) {
    try {
      data = await githubJson(`${API}/${config.gistId}`, config.token, {
        method: "PATCH",
        body,
      });
    } catch (error) {
      // 404 = the gist was deleted by hand. Recreate instead of failing
      // every auto-push forever (the backup would silently stop otherwise).
      if (!(error instanceof GitHubApiError && error.status === 404)) {
        throw error;
      }
      data = await githubJson(API, config.token, { method: "POST", body });
    }
  } else {
    data = await githubJson(API, config.token, { method: "POST", body });
  }
  // The owner may have disabled the backup or swapped the token while the
  // request was out. Writing our snapshot back would undo that (a disabled
  // backup would come back to life on the next reload).
  const current = loadBackupConfig();
  if (!current || current.token !== config.token) return current;
  const updated: BackupConfig = {
    ...current,
    gistId: GistIdResponse.parse(data).id,
    lastBackupAt: new Date().toISOString(),
  };
  saveBackupConfig(updated);
  return updated;
}

/**
 * Look for a backup gist this account already owns and return its id, or null
 * when there is none. Called when a token is (re)entered: the gist id lives in
 * localStorage, which the browser purges together with IndexedDB — without
 * this lookup a re-enabled backup could never reach the old snapshot and the
 * next push would start a second, empty gist.
 *
 * Only the first page (the account's 100 most recent gists) is searched, to
 * keep enabling a single request; with several matches the most recently
 * updated wins.
 * @throws Error on network/auth failure — callers must not enable the backup
 * then, or the next push would create a duplicate gist.
 */
export async function findExistingBackup(
  token: string,
): Promise<string | null> {
  const gists = GistListResponse.parse(
    await githubJson(`${API}?per_page=${GIST_LIST_PAGE_SIZE}`, token),
  );
  let newest: { id: string; updatedAt: string } | null = null;
  for (const gist of gists) {
    if (!gist.files || !(GIST_FILENAME in gist.files)) continue;
    const updatedAt = gist.updated_at ?? "";
    // ISO-8601 UTC timestamps order correctly as plain strings.
    if (!newest || updatedAt > newest.updatedAt) {
      newest = { id: gist.id, updatedAt };
    }
  }
  return newest?.id ?? null;
}

/** Fetch the backed-up export JSON, or null if none exists. @throws on error. */
export async function pullBackup(): Promise<string | null> {
  const config = loadBackupConfig();
  if (!config?.gistId) return null;
  const data = GistFilesResponse.parse(
    await githubJson(`${API}/${config.gistId}`, config.token),
  );
  const file = data.files?.[GIST_FILENAME];
  if (!file?.truncated) return file?.content ?? null;
  if (!file.raw_url) {
    throw new Error("バックアップが大きすぎて取得できませんでした");
  }
  // No Authorization header: the token goes to api.github.com only, and a
  // gist's raw URL is readable by anyone holding it.
  const raw = await fetch(file.raw_url);
  if (!raw.ok)
    throw new GitHubApiError(raw.status, `GitHub API エラー (${raw.status})`);
  return raw.text();
}
