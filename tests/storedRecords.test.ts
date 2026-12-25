import { describe, it, expect } from "vitest";
import { sanitizeDailyLog, sanitizeEquipped, sanitizeRanking, sanitizeStats } from "../src/storedRecords";
import type { UserStats } from "../src/types";

/**
 * 保存されていたランキング・学習ログの読み込み（#151・#152）。
 * 読み込み（readStoredArray / readStoredObject）は配列・オブジェクトであることしか見ず、
 * バックアップの復元も値が文字列かしか見ないので、形の合わない要素がそのまま画面に届いていた。
 */
describe("sanitizeRanking", () => {
  it("null・id の無いもの・点数が数でないものを捨て、残りはそのまま", () => {
    const me = { id: "me", name: "あなた", score: 10, avatar: "M", isMe: true };
    const rival = { id: "r1", name: "R", score: 20, avatar: "R" };
    expect(sanitizeRanking([null, me, "x", { name: "no id", score: 1 }, { id: "nan", score: NaN }, { id: "s", score: "9" }, rival]))
      .toEqual([me, rival]);
  });

  it("名前や絵が欠けていても、空の文字にして残す（描くときに落ちない）", () => {
    expect(sanitizeRanking([{ id: "r", score: 5 }])).toEqual([{ id: "r", name: "", score: 5, avatar: "" }]);
  });

  it("isMe は true のときだけ付ける", () => {
    expect(sanitizeRanking([{ id: "r", name: "R", score: 1, avatar: "", isMe: "yes" }])[0]).not.toHaveProperty("isMe");
  });

  it("配列でなければ空", () => {
    expect(sanitizeRanking({ id: "me" })).toEqual([]);
    expect(sanitizeRanking(null)).toEqual([]);
  });
});

describe("sanitizeDailyLog", () => {
  it("null の日・count が数でない日を捨て、正解数が欠けていれば 0 にする", () => {
    expect(sanitizeDailyLog({
      "2026-11-01": null,
      "2026-11-02": { count: "3" },
      "2026-11-03": { count: Infinity },
      "2026-11-04": { count: 5, correct: 4 },
      "2026-11-05": { count: 2 }
    })).toEqual({ "2026-11-04": { count: 5, correct: 4 }, "2026-11-05": { count: 2, correct: 0 } });
  });

  it("オブジェクトでなければ空", () => {
    expect(sanitizeDailyLog(null)).toEqual({});
    expect(sanitizeDailyLog([{ count: 1 }])).toEqual({});
  });
});

/**
 * 保存されていた記録（quest_stats）と装備（quest_equipped）の読み込み（#160）。
 * `{"score":null}`（JSON に NaN を書くと null になる）や文字でない装備で、「記録」の画面が落ちていた。
 */
const DEFAULTS: UserStats = {
  score: 0, currentStreak: 0, lastLoginDate: null, completedQuestions: 0, correctAnswers: 0, unlockedLevels: ["junior"]
};

describe("sanitizeStats", () => {
  it("正しい記録はそのまま", () => {
    const ok: UserStats = {
      score: 1200, currentStreak: 3, lastLoginDate: "2026-12-24", completedQuestions: 40, correctAnswers: 31,
      unlockedLevels: ["junior", "senior"]
    };
    expect(sanitizeStats(ok, DEFAULTS)).toEqual(ok);
  });

  it("null・NaN・負の数・数でない値は 0 にし、数字だけの文字列は数として読む（点数を失わない）", () => {
    expect(sanitizeStats({
      score: null, currentStreak: -2, completedQuestions: "40", correctAnswers: { n: 1 }, lastLoginDate: 20261224
    }, DEFAULTS)).toEqual({
      score: 0, currentStreak: 0, lastLoginDate: null, completedQuestions: 40, correctAnswers: 0, unlockedLevels: ["junior"]
    });
    expect(sanitizeStats({ score: "abc", completedQuestions: "" }, DEFAULTS)).toMatchObject({ score: 0, completedQuestions: 0 });
    expect(sanitizeStats({ score: 12.7 }, DEFAULTS).score).toBe(12);
  });

  it("欠けた項目は初期値で補い、知らないレベルは落とす", () => {
    expect(sanitizeStats({ score: 5, unlockedLevels: ["senior", "expert", null] }, DEFAULTS))
      .toEqual({ ...DEFAULTS, score: 5, unlockedLevels: ["senior"] });
    expect(sanitizeStats({ unlockedLevels: "junior" }, DEFAULTS).unlockedLevels).toEqual(["junior"]);
  });

  it("オブジェクトでなければ初期値", () => {
    expect(sanitizeStats(null, DEFAULTS)).toEqual(DEFAULTS);
    expect(sanitizeStats([1, 2], DEFAULTS)).toEqual(DEFAULTS);
  });
});

describe("sanitizeEquipped", () => {
  it("文字のアバター・称号だけを残す", () => {
    expect(sanitizeEquipped({ avatar: "🐬", title: "海の探検家" })).toEqual({ avatar: "🐬", title: "海の探検家" });
    expect(sanitizeEquipped({ avatar: { a: 1 }, title: 3 })).toEqual({});
    expect(sanitizeEquipped({ avatar: "", title: "称号" })).toEqual({ title: "称号" });
    expect(sanitizeEquipped(null)).toEqual({});
    expect(sanitizeEquipped(["🐬"])).toEqual({});
  });
});
