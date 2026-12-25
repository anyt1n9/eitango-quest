import { describe, it, expect, vi, beforeEach, afterAll } from "vitest";
import {
  DRIVE_FILE_NAME, DRIVE_SCOPE, DriveError,
  findBackupFile, readBackupFile, writeBackupFile
} from "../src/driveBackup";
import { fetchRemote, pushToDrive } from "../src/driveSync";
import { BACKUP_KEYS } from "../src/backupKeys";
import { buildBackupPayload, isBackupPayload, isNewerBackup, payloadTime, applyBackupPayload, BACKUP_VERSION } from "../src/backupPayload";

/**
 * Googleドライブへの保存・読み出し。
 *
 * 学習記録の引っ越し先なので、ここが崩れると「別の端末で続きから」が
 * できなくなる。実際のドライブには繋がず、`fetch` を差し替えて
 *   - どのURLへ、どの権限で投げているか
 *   - 置き場所（appDataFolder）を間違えていないか
 *   - 壊れた中身・許可切れをどう扱うか
 * を固定する。通信の成否より、**取り違えて学習データを壊さないこと**が要点。
 */

/** localStorage の最小実装（node 環境には無い） */
class MemoryStorage {
  private map = new Map<string, string>();
  /** ここに入れたキーへの書き込みは、容量超過として失敗させる */
  full = new Set<string>();
  getItem(key: string) { return this.map.has(key) ? this.map.get(key)! : null; }
  setItem(key: string, value: string) {
    if (this.full.has(key)) {
      const e = new Error("QuotaExceededError");
      e.name = "QuotaExceededError";
      throw e;
    }
    this.map.set(key, String(value));
  }
  removeItem(key: string) { this.map.delete(key); }
  clear() { this.map.clear(); }
}
const store = new MemoryStorage();
(globalThis as any).localStorage = store;
afterAll(() => { delete (globalThis as any).localStorage; });
beforeEach(() => {
  store.clear();
  store.full.clear();
});

/** 呼ばれたURLと中身を控える fetch */
function stubFetch(handlers: ((url: string, init: any) => any | undefined)[]) {
  const calls: { url: string; init: any }[] = [];
  const impl = vi.fn(async (url: any, init: any) => {
    calls.push({ url: String(url), init });
    for (const h of handlers) {
      const r = h(String(url), init);
      if (r) return r;
    }
    return { ok: true, status: 200, json: async () => ({}) };
  });
  return { impl: impl as unknown as typeof fetch, calls };
}

const okJson = (body: unknown) => ({ ok: true, status: 200, json: async () => body });

describe("ドライブの置き場所と権限", () => {
  it("求める権限はアプリ専用フォルダだけ（ドライブ全体を読まない）", () => {
    expect(DRIVE_SCOPE).toBe("https://www.googleapis.com/auth/drive.appdata");
  });

  it("探すのは appDataFolder の中だけ", async () => {
    const { impl, calls } = stubFetch([(url) => url.includes("/drive/v3/files?") ? okJson({ files: [] }) : undefined]);
    await findBackupFile("tok", impl);
    const url = calls[0].url;
    expect(url).toContain("spaces=appDataFolder");
    expect(url).toContain(encodeURIComponent(DRIVE_FILE_NAME));
    expect(calls[0].init.headers.Authorization).toBe("Bearer tok");
  });

  it("初回の保存では appDataFolder に作る", async () => {
    const { impl, calls } = stubFetch([
      (url) => url.includes("/drive/v3/files?") ? okJson({ files: [] }) : undefined,
      (url) => url.includes("/upload/") ? okJson({ id: "f1", name: DRIVE_FILE_NAME }) : undefined
    ]);
    store.setItem("quest_stats", '{"score":10}');
    await pushToDrive("tok", impl);
    const upload = calls.find(c => c.url.includes("/upload/"))!;
    expect(upload.init.method).toBe("POST");
    expect(String(upload.init.body)).toContain('"parents":["appDataFolder"]');
    // 学習データがそのまま入っている
    expect(String(upload.init.body)).toContain('{\\"score\\":10}');
  });

  it("2回目からは同じファイルを上書きする（増やさない）", async () => {
    const { impl, calls } = stubFetch([
      (url) => url.includes("/drive/v3/files?") ? okJson({ files: [{ id: "f1", name: DRIVE_FILE_NAME }] }) : undefined,
      (url) => url.includes("/upload/") ? okJson({ id: "f1", name: DRIVE_FILE_NAME }) : undefined
    ]);
    await pushToDrive("tok", impl);
    const upload = calls.find(c => c.url.includes("/upload/"))!;
    expect(upload.init.method).toBe("PATCH");
    expect(upload.url).toContain("/files/f1");
    expect(String(upload.init.body)).not.toContain("parents");
  });

  it("保存したものは、そのまま学習データとして戻せる形になっている", async () => {
    const { impl } = stubFetch([
      (url) => url.includes("/drive/v3/files?") ? okJson({ files: [] }) : undefined,
      (url) => url.includes("/upload/") ? okJson({ id: "f1", name: DRIVE_FILE_NAME }) : undefined
    ]);
    for (const key of BACKUP_KEYS) store.setItem(key, `v-${key}`);
    const payload = await pushToDrive("tok", impl);
    expect(isBackupPayload(payload)).toBe(true);
    expect(Object.keys(payload.data).sort()).toEqual([...BACKUP_KEYS].sort());
  });
});

describe("ドライブから取ってくる", () => {
  it("入っていなければ null（＝復元するものが無い）", async () => {
    const { impl } = stubFetch([(url) => url.includes("/drive/v3/files?") ? okJson({ files: [] }) : undefined]);
    expect(await fetchRemote("tok", impl)).toBeNull();
  });

  it("中身と保存時刻を返す", async () => {
    const payload = { app: "eitango-quest", version: 1, exportedAt: "2026-09-01T00:00:00.000Z", data: { quest_stats: "{}" } };
    const { impl } = stubFetch([
      (url) => url.includes("/drive/v3/files?") ? okJson({ files: [{ id: "f1", name: DRIVE_FILE_NAME }] }) : undefined,
      (url) => url.includes("alt=media") ? okJson(payload) : undefined
    ]);
    const remote = await fetchRemote("tok", impl);
    expect(remote!.fileId).toBe("f1");
    expect(remote!.savedAt).toBe(Date.parse("2026-09-01T00:00:00.000Z"));
    expect(remote!.payload).toEqual(payload);
  });

  it("形が違うものは中身として受け取らない（学習データを壊さない）", async () => {
    const broken_list: unknown[] = [
      { note: "別のアプリのファイル" }, { data: [1, 2, 3] }, { data: { quest_stats: 42 } }, null,
      // 名札（app）と版（version）が無いもの。形だけ見ていたときは素通りし、
      // 載っているキーだけが空文字で黙って上書きされていた
      { data: {} },
      { data: { quest_srs: "" } },
      { data: { quest_stats: "{}" } },
      { app: "other-app", version: 1, data: { quest_srs: "" } },
      { app: "eitango-quest", data: { quest_srs: "" } },
      { app: "eitango-quest", version: "1", data: { quest_srs: "" } }
    ];
    for (const broken of broken_list) {
      const { impl } = stubFetch([
        (url) => url.includes("/drive/v3/files?") ? okJson({ files: [{ id: "f1", name: DRIVE_FILE_NAME }] }) : undefined,
        (url) => url.includes("alt=media") ? okJson(broken) : undefined
      ]);
      const remote = await fetchRemote("tok", impl);
      expect(remote!.payload, JSON.stringify(broken)).toBeNull();
      expect(remote!.savedAt).toBe(0);
    }
  });

  it("新しい版のアプリが保存したものは、中身として受け取らず、その旨を返す", async () => {
    // 古い版の端末で「ドライブから復元」すると、読めない形のまま書き戻していた
    const newer = { app: "eitango-quest", version: BACKUP_VERSION + 1, exportedAt: "2026-09-01T00:00:00.000Z", data: { quest_srs: "{}" } };
    const { impl } = stubFetch([
      (url) => url.includes("/drive/v3/files?") ? okJson({ files: [{ id: "f1", name: DRIVE_FILE_NAME }] }) : undefined,
      (url) => url.includes("alt=media") ? okJson(newer) : undefined
    ]);
    const remote = await fetchRemote("tok", impl);
    expect(remote!.payload).toBeNull();
    expect(remote!.newer).toBe(true);
  });

  it("JSON として読めない中身（空・途中で切れている）は、投げずに中身無しとして返す（#161）", async () => {
    // 以前は SyntaxError をそのまま投げ、「ドライブから復元」に
    // 「Unexpected end of JSON input」という英語の文が出ていた
    const { impl } = stubFetch([
      (url) => url.includes("/drive/v3/files?") ? okJson({ files: [{ id: "f1", name: DRIVE_FILE_NAME }] }) : undefined,
      (url) => url.includes("alt=media")
        ? { ok: true, status: 200, json: async () => { throw new SyntaxError("Unexpected end of JSON input"); } }
        : undefined
    ]);
    const remote = await fetchRemote("tok", impl);
    expect(remote!.payload).toBeNull();
    expect(remote!.newer).toBe(false);
    expect(remote!.savedAt).toBe(0);
  });

  it("本文を読んでいる途中の通信の失敗は、壊れたバックアップと取り違えずに投げる", async () => {
    // 取り違えると、ドライブの無事なバックアップを「保存し直して」と案内し、上書きさせてしまう
    const { impl } = stubFetch([
      (url) => url.includes("/drive/v3/files?") ? okJson({ files: [{ id: "f1", name: DRIVE_FILE_NAME }] }) : undefined,
      (url) => url.includes("alt=media")
        ? { ok: true, status: 200, json: async () => { throw new TypeError("network error"); } }
        : undefined
    ]);
    await expect(fetchRemote("tok", impl)).rejects.toThrow(TypeError);
  });

  it("壊れたものは「新しい版」と取り違えない", async () => {
    const { impl } = stubFetch([
      (url) => url.includes("/drive/v3/files?") ? okJson({ files: [{ id: "f1", name: DRIVE_FILE_NAME }] }) : undefined,
      (url) => url.includes("alt=media") ? okJson({ note: "別のアプリのファイル" }) : undefined
    ]);
    expect((await fetchRemote("tok", impl))!.newer).toBe(false);
  });

  it("許可が切れていれば、それと分かる形で失敗する", async () => {
    for (const status of [401, 403]) {
      const { impl } = stubFetch([() => ({ ok: false, status, json: async () => ({}) })]);
      const err = await findBackupFile("tok", impl).catch(e => e);
      expect(err).toBeInstanceOf(DriveError);
      expect((err as DriveError).needsSignIn).toBe(true);
    }
  });

  /**
   * Drive API は利用回数の上限や容量切れでも 403 を返す。403 をまとめて「ログインし直して」と
   * 案内していたので、ログインを繰り返しても直らず原因が分からなかった（issue #115）
   */
  it("403 は理由を読み、許可の問題だけをログインし直しにする", async () => {
    const fail = (reason: string) => () => ({
      ok: false, status: 403,
      json: async () => ({ error: { code: 403, errors: [{ reason }] } })
    });
    const cases: [string, boolean, RegExp][] = [
      ["insufficientPermissions", true, /もう一度ログイン/],
      // 一覧に無い許可系の理由も、これまでどおりログインし直しを案内する
      ["appNotAuthorizedToFile", true, /もう一度ログイン/],
      ["storageQuotaExceeded", false, /空き容量が足りません/],
      ["userRateLimitExceeded", false, /少し時間をおいて/],
      ["rateLimitExceeded", false, /少し時間をおいて/]
    ];
    for (const [reason, signIn, message] of cases) {
      const { impl } = stubFetch([fail(reason)]);
      const err = await findBackupFile("tok", impl).catch(e => e) as DriveError;
      expect(err.reason, reason).toBe(reason);
      expect(err.needsSignIn, reason).toBe(signIn);
      expect(err.userMessage, reason).toMatch(message);
    }
  });

  it("本文が JSON でない 403 は、これまでどおり許可の問題として扱う", async () => {
    const { impl } = stubFetch([() => ({ ok: false, status: 403, json: async () => { throw new SyntaxError("not json"); } })]);
    const err = await findBackupFile("tok", impl).catch(e => e) as DriveError;
    expect(err.needsSignIn).toBe(true);
  });

  it("通信そのものの失敗は、ログインし直しとは区別する", async () => {
    const { impl } = stubFetch([() => ({ ok: false, status: 500, json: async () => ({}) })]);
    const err = await readBackupFile("tok", "f1", impl).catch(e => e);
    expect(err).toBeInstanceOf(DriveError);
    expect((err as DriveError).needsSignIn).toBe(false);
    // 利用者に「Drive API 500」をそのまま見せない
    expect((err as DriveError).userMessage).toMatch(/一時的な問題/);
  });
});

describe("ファイルとドライブで同じものを扱う", () => {
  it("書き出しの中身は、どちらの経路でも同じ", () => {
    for (const key of BACKUP_KEYS) store.setItem(key, `v-${key}`);
    const a = buildBackupPayload(new Date("2026-09-01T00:00:00Z"));
    const b = buildBackupPayload(new Date("2026-09-01T00:00:00Z"));
    expect(a).toEqual(b);
    expect(payloadTime(a)).toBe(Date.parse("2026-09-01T00:00:00Z"));
  });

  it("戻すと、保存していた値がそのまま入る", () => {
    for (const key of BACKUP_KEYS) store.setItem(key, `v-${key}`);
    const payload = buildBackupPayload();
    store.clear();
    const { failed } = applyBackupPayload(payload);
    expect(failed).toEqual([]);
    for (const key of BACKUP_KEYS) expect(store.getItem(key)).toBe(`v-${key}`);
  });

  it("保存されていなかったキーは、空文字で上書きしない", () => {
    store.setItem("quest_stats", '{"score":1}');
    const payload = buildBackupPayload();      // 他のキーは null
    store.setItem("quest_srs", "{}");          // 戻す前に別の端末で増えた分
    applyBackupPayload(payload);
    expect(store.getItem("quest_srs")).toBe("{}");
  });

  it("途中で容量が尽きたら、書き込む前の状態へ戻す（新旧を混ぜない）", () => {
    // キーを1件ずつ上書きするので、途中で失敗すると
    // それまでのキーはバックアップの内容・以降のキーは元の内容、という混ざった状態が残っていた
    for (const key of BACKUP_KEYS) store.setItem(key, `backup-${key}`);
    const payload = buildBackupPayload();
    store.clear();
    const [first, second, third] = BACKUP_KEYS;
    store.setItem(first, "old-first");     // 元の端末にあった値
    // second は元の端末に無かった（null）
    store.setItem(third, "old-third");
    store.full.add(BACKUP_KEYS[BACKUP_KEYS.length - 1]);  // 最後のキーで容量が尽きる

    const result = applyBackupPayload(payload);
    expect(result.failed).toEqual([BACKUP_KEYS[BACKUP_KEYS.length - 1]]);
    expect(result.notRestored).toEqual([]);
    expect(store.getItem(first)).toBe("old-first");
    expect(store.getItem(second), "元に無かったキーが残っている").toBeNull();
    expect(store.getItem(third)).toBe("old-third");
  });

  it("戻しきれなかったキーは、それと分かるように返す", () => {
    for (const key of BACKUP_KEYS) store.setItem(key, `backup-${key}`);
    const payload = buildBackupPayload();
    store.clear();
    const [first] = BACKUP_KEYS;
    store.setItem(first, "old-first");
    const last = BACKUP_KEYS[BACKUP_KEYS.length - 1];
    store.full.add(last);
    // 書き戻しの途中で first にも書けなくなる（戻すときにだけ失敗する）
    const realSet = store.setItem.bind(store);
    let writes = 0;
    store.setItem = (key: string, value: string) => {
      writes++;
      if (key === first && writes > BACKUP_KEYS.length) throw new Error("QuotaExceededError");
      realSet(key, value);
    };
    try {
      const result = applyBackupPayload(payload);
      expect(result.failed).toEqual([last]);
      expect(result.notRestored).toEqual([first]);
    } finally {
      store.setItem = realSet;
    }
  });

  it("時刻が読めないバックアップは 0 として扱う（新旧を偽らない）", () => {
    expect(payloadTime({ app: "x", version: 1, exportedAt: "", data: {} })).toBe(0);
    expect(payloadTime({ app: "x", version: 1, exportedAt: "きのう", data: {} })).toBe(0);
  });
});

describe("writeBackupFile の中身", () => {
  it("multipart の境界と本文の順序が壊れていない", async () => {
    const { impl, calls } = stubFetch([(url) => url.includes("/upload/") ? okJson({ id: "f1", name: DRIVE_FILE_NAME }) : undefined]);
    await writeBackupFile("tok", { hello: "world" }, null, impl);
    const body = String(calls[0].init.body);
    const boundary = calls[0].init.headers["Content-Type"].split("boundary=")[1];
    expect(body.startsWith(`--${boundary}\r\n`)).toBe(true);
    expect(body.endsWith(`--${boundary}--`)).toBe(true);
    // メタデータ → 中身 の順
    expect(body.indexOf('"name"')).toBeLessThan(body.indexOf('"hello"'));
  });
});

/**
 * 復元してよいファイルかどうかの見分け。
 *
 * 書き戻しは載っているキーだけを触るので、無関係なJSONを通すと
 * 「一部だけ空文字で消える」形になる。画面には「復元しました」と出るため、
 * 利用者は学習の記録が消えたことに気づけない。
 * 名札（app）と版（version）は書き出し側が必ず入れているので、必ず見る。
 */
describe("復元してよいファイルかどうか", () => {
  it("自分で書き出したものは通る", () => {
    for (const key of BACKUP_KEYS) store.setItem(key, "v");
    expect(isBackupPayload(buildBackupPayload())).toBe(true);
  });

  it("名札が無い・違うものは通さない", () => {
    const data = { quest_srs: "{}" };
    expect(isBackupPayload({ data })).toBe(false);
    expect(isBackupPayload({ version: 1, data })).toBe(false);
    expect(isBackupPayload({ app: "other-app", version: 1, data })).toBe(false);
  });

  it("版が数でなければ通さない", () => {
    const data = { quest_srs: "{}" };
    expect(isBackupPayload({ app: "eitango-quest", version: "1", data })).toBe(false);
    expect(isBackupPayload({ app: "eitango-quest", data })).toBe(false);
  });

  it("この版が読める版だけを通す（新しすぎる・0・小数は通さない）", () => {
    const data = { quest_srs: "{}" };
    expect(isBackupPayload({ app: "eitango-quest", version: BACKUP_VERSION, data })).toBe(true);
    for (const version of [BACKUP_VERSION + 1, 0, -1, 1.5, Number.NaN, Infinity]) {
      expect(isBackupPayload({ app: "eitango-quest", version, data }), String(version)).toBe(false);
    }
  });

  it("新しい版のものだけを「新しい版」と見分ける（アプリの更新を促すため）", () => {
    const data = { quest_srs: "{}" };
    expect(isNewerBackup({ app: "eitango-quest", version: BACKUP_VERSION + 1, data })).toBe(true);
    expect(isNewerBackup({ app: "eitango-quest", version: BACKUP_VERSION, data })).toBe(false);
    expect(isNewerBackup({ app: "eitango-quest", version: 0, data })).toBe(false);
    expect(isNewerBackup({ app: "other-app", version: BACKUP_VERSION + 1, data })).toBe(false);
    expect(isNewerBackup(null)).toBe(false);
  });

  it("中身が空でも、名札が無ければ通さない", () => {
    expect(isBackupPayload({ data: {} })).toBe(false);
  });

  it("通さなかったものは、学習データに触れない", () => {
    store.setItem("quest_srs", '{"j1":{"box":3}}');
    const fake = { data: { quest_srs: "" } };
    expect(isBackupPayload(fake)).toBe(false);
    // 画面側は isBackupPayload を通らなければ applyBackupPayload を呼ばない。
    // 仮に呼んでしまったら上書きされることを、ここで見せておく
    expect(store.getItem("quest_srs")).toBe('{"j1":{"box":3}}');
  });
});
