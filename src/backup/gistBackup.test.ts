// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  findExistingBackup,
  loadBackupConfig,
  pullBackup,
  pushBackup,
  saveBackupConfig,
} from "./gistBackup";

beforeEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});
afterEach(() => localStorage.clear());

describe("gist backup config", () => {
  it("round-trips config and ignores tokenless entries", () => {
    saveBackupConfig({ token: "t", gistId: null, lastBackupAt: null });
    expect(loadBackupConfig()?.token).toBe("t");
    saveBackupConfig(null);
    expect(loadBackupConfig()).toBeNull();
  });
});

describe("pushBackup", () => {
  it("creates a gist on first push and stores the returned id", async () => {
    saveBackupConfig({ token: "tok", gistId: null, lastBackupAt: null });
    const fetchMock = vi
      .fn()
      .mockResolvedValue({ ok: true, json: async () => ({ id: "gist123" }) });
    vi.stubGlobal("fetch", fetchMock);

    const updated = await pushBackup('{"app":"hjkland"}');

    expect(updated?.gistId).toBe("gist123");
    expect(loadBackupConfig()?.gistId).toBe("gist123");
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://api.github.com/gists"); // POST to create
    expect(init.method).toBe("POST");
    expect(init.headers.Authorization).toBe("Bearer tok");
  });

  it("updates the existing gist with PATCH on later pushes", async () => {
    saveBackupConfig({ token: "tok", gistId: "g1", lastBackupAt: null });
    const fetchMock = vi
      .fn()
      .mockResolvedValue({ ok: true, json: async () => ({ id: "g1" }) });
    vi.stubGlobal("fetch", fetchMock);

    await pushBackup("{}");

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://api.github.com/gists/g1");
    expect(init.method).toBe("PATCH");
  });

  it("surfaces a readable error on a bad token", async () => {
    saveBackupConfig({ token: "bad", gistId: null, lastBackupAt: null });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: false, status: 401 }),
    );
    await expect(pushBackup("{}")).rejects.toThrow(/トークン/);
  });
});

describe("pushBackup resilience", () => {
  it("fails loudly when the API response has no id (config must not corrupt)", async () => {
    saveBackupConfig({ token: "tok", gistId: null, lastBackupAt: null });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) }),
    );
    await expect(pushBackup("{}")).rejects.toThrow();
    // A silently-undefined gistId would orphan the gist on the next push.
    expect(loadBackupConfig()?.gistId ?? null).toBeNull();
  });

  it("recreates the gist with POST when the stored one was deleted (PATCH 404)", async () => {
    saveBackupConfig({ token: "tok", gistId: "gone", lastBackupAt: null });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 404 })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ id: "fresh" }),
      });
    vi.stubGlobal("fetch", fetchMock);

    const updated = await pushBackup("{}");

    expect(updated?.gistId).toBe("fresh");
    expect(loadBackupConfig()?.gistId).toBe("fresh");
    const [url, init] = fetchMock.mock.calls[1]!;
    expect(url).toBe("https://api.github.com/gists");
    expect(init.method).toBe("POST");
  });

  it("serializes concurrent pushes so only one gist is ever created", async () => {
    saveBackupConfig({ token: "tok", gistId: null, lastBackupAt: null });
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ id: "only-one" }),
    });
    vi.stubGlobal("fetch", fetchMock);

    // Manual "今すぐバックアップ" racing the debounced auto-push.
    const [a, b] = await Promise.all([pushBackup("{}"), pushBackup("{}")]);

    expect(a?.gistId).toBe("only-one");
    expect(b?.gistId).toBe("only-one");
    const posts = fetchMock.mock.calls.filter(
      ([, init]) => (init as RequestInit).method === "POST",
    );
    expect(posts).toHaveLength(1); // the second push must PATCH, not POST
  });
});

describe("pullBackup", () => {
  it("returns the stored file content", async () => {
    saveBackupConfig({ token: "tok", gistId: "g1", lastBackupAt: null });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          files: { "hjkland-progress.json": { content: '{"restored":true}' } },
        }),
      }),
    );
    expect(await pullBackup()).toBe('{"restored":true}');
  });

  it("returns null when no gist is configured yet", async () => {
    saveBackupConfig({ token: "tok", gistId: null, lastBackupAt: null });
    expect(await pullBackup()).toBeNull();
  });

  it("fails loudly when the response is not gist-shaped", async () => {
    saveBackupConfig({ token: "tok", gistId: "g1", lastBackupAt: null });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: true, json: async () => "nonsense" }),
    );
    await expect(pullBackup()).rejects.toThrow();
  });
});

describe("findExistingBackup", () => {
  const listing = (gists: unknown) =>
    vi.fn().mockResolvedValue({ ok: true, json: async () => gists });

  it("returns the id of the gist holding the backup file", async () => {
    const fetchMock = listing([
      { id: "other", files: { "notes.md": {} } },
      { id: "mine", files: { "hjkland-progress.json": {} } },
    ]);
    vi.stubGlobal("fetch", fetchMock);

    expect(await findExistingBackup("tok")).toBe("mine");
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://api.github.com/gists?per_page=100");
    expect(init.headers.Authorization).toBe("Bearer tok");
  });

  it("prefers the most recently updated backup when several exist", async () => {
    vi.stubGlobal(
      "fetch",
      listing([
        {
          id: "old",
          updated_at: "2026-07-01T00:00:00Z",
          files: { "hjkland-progress.json": {} },
        },
        {
          id: "new",
          updated_at: "2026-11-30T00:00:00Z",
          files: { "hjkland-progress.json": {} },
        },
      ]),
    );
    expect(await findExistingBackup("tok")).toBe("new");
  });

  it("returns null when the account has no backup gist", async () => {
    vi.stubGlobal("fetch", listing([{ id: "x", files: { "a.txt": {} } }]));
    expect(await findExistingBackup("tok")).toBeNull();
  });

  it("throws on a bad token so the caller does not enable the backup", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: false, status: 401 }),
    );
    await expect(findExistingBackup("bad")).rejects.toThrow(/トークンが無効/);
  });
});

describe("pushBackup vs. settings changed mid-flight", () => {
  /** A fetch that stays pending until the test releases it. */
  const heldFetch = () => {
    let release: () => void = () => {};
    const fetchMock = vi.fn(
      () =>
        new Promise((resolve) => {
          release = () =>
            resolve({ ok: true, json: async () => ({ id: "g1" }) });
        }),
    );
    vi.stubGlobal("fetch", fetchMock);
    return { release: () => release() };
  };

  it("does not bring the backup back after it was disabled during a push", async () => {
    saveBackupConfig({ token: "tok", gistId: "g1", lastBackupAt: null });
    const held = heldFetch();
    const push = pushBackup("{}");
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
    saveBackupConfig(null); // owner presses 無効化 while the request is out
    held.release();
    await push;
    expect(loadBackupConfig()).toBeNull();
  });

  it("does not overwrite a token that was replaced during a push", async () => {
    saveBackupConfig({ token: "old", gistId: "g1", lastBackupAt: null });
    const held = heldFetch();
    const push = pushBackup("{}");
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
    saveBackupConfig({ token: "new", gistId: null, lastBackupAt: null });
    held.release();
    await push;
    expect(loadBackupConfig()).toMatchObject({ token: "new", gistId: null });
  });
});

describe("pullBackup with a large backup", () => {
  it("follows raw_url when GitHub truncates the inline content", async () => {
    saveBackupConfig({ token: "tok", gistId: "g1", lastBackupAt: null });
    const full = JSON.stringify({ app: "hjkland", big: "x".repeat(50) });
    const fetchMock = vi.fn(async (url: string) =>
      url === "https://gist.githubusercontent.com/raw/abc"
        ? { ok: true, text: async () => full }
        : {
            ok: true,
            json: async () => ({
              files: {
                "hjkland-progress.json": {
                  content: full.slice(0, 20), // cut off by the API
                  truncated: true,
                  raw_url: "https://gist.githubusercontent.com/raw/abc",
                },
              },
            }),
          },
    );
    vi.stubGlobal("fetch", fetchMock);

    expect(await pullBackup()).toBe(full);
  });

  it("fails loudly instead of returning cut-off JSON when no raw_url is given", async () => {
    saveBackupConfig({ token: "tok", gistId: "g1", lastBackupAt: null });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          files: {
            "hjkland-progress.json": { content: '{"app":"hj', truncated: true },
          },
        }),
      }),
    );
    await expect(pullBackup()).rejects.toThrow(/大きすぎ/);
  });
});
