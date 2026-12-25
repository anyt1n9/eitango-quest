import type { Level, RankingUser, UserStats } from "./types";

// 起動時に読むので、ここでは型以外を import しない（storedWords.ts と同じ）

/** 学習カレンダー用の日別の記録（日付 → 解答数・正解数） */
export type DailyLog = Record<string, { count: number; correct: number }>;

const isFiniteNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/**
 * 保存されていたランキング（quest_ranking_score）から、使える形の人だけを残す。
 *
 * 読み込み（readStoredArray）は「配列であること」しか見ず、バックアップの復元（isBackupPayload）も
 * 値が文字列かしか見ないので、`[null, {...}]` のような値がそのまま入りうる（復元・手での編集）。
 * そのまま使っていたときは、日付が変わった起動でライバルの成長（growRivals）が `null.isMe` で投げ、
 * 成長した日付を残す前に落ちるので、読み直しても同じ所で落ち続けてアプリに入れなくなった（#151）。
 */
export function sanitizeRanking(raw: unknown): RankingUser[] {
  if (!Array.isArray(raw)) return [];
  const out: RankingUser[] = [];
  for (const v of raw) {
    if (!v || typeof v !== "object") continue;
    const u = v as Partial<Record<keyof RankingUser, unknown>>;
    if (typeof u.id !== "string" || !isFiniteNumber(u.score)) continue;
    out.push({
      id: u.id,
      name: typeof u.name === "string" ? u.name : "",
      score: u.score,
      avatar: typeof u.avatar === "string" ? u.avatar : "",
      ...(u.isMe === true ? { isMe: true } : {})
    });
  }
  return out;
}

/**
 * 保存されていた学習ログ（quest_daily_log）から、使える形の日だけを残す。
 *
 * 日の値が null や数でない count のままだと、「記録」の学習カレンダーが描くときに投げ、
 * 「記録」は URL を持つので読み直しても同じ画面で落ち続けた（#152。バックアップの復元・手での編集で入りうる）。
 */
export function sanitizeDailyLog(raw: unknown): DailyLog {
  const log: DailyLog = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return log;
  for (const [date, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!v || typeof v !== "object") continue;
    const e = v as { count?: unknown; correct?: unknown };
    if (!isFiniteNumber(e.count)) continue;
    log[date] = { count: e.count, correct: isFiniteNumber(e.correct) ? e.correct : 0 };
  }
  return log;
}

/** 回数・点数として使える数（0以上の整数）。数字だけの文字列も数として読む（手での編集で入りうる） */
function toCount(v: unknown): number {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  return isFiniteNumber(n) && n >= 0 ? Math.floor(n) : 0;
}

const LEVELS: readonly Level[] = ["junior", "senior", "senior2", "senior3", "advanced"];

/**
 * 保存されていた記録（quest_stats）を、画面が使える形にする。欠けた項目・形の合わない項目は defaults で補う。
 *
 * 読み込み（readStoredObject）はオブジェクトであることしか見ないので、`{"score":null}` がそのまま届き
 * （JSON に NaN を書くと null になる）、「記録」の画面が `null.toLocaleString()` で落ちた。
 * 「記録」は URL を持つので、読み直しても同じ画面で落ち続けた（#160。バックアップの復元・手での編集で入りうる）。
 */
export function sanitizeStats(raw: unknown, defaults: UserStats): UserStats {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return defaults;
  const s = raw as Partial<Record<keyof UserStats, unknown>>;
  const levels = Array.isArray(s.unlockedLevels)
    ? s.unlockedLevels.filter((l): l is Level => LEVELS.includes(l as Level))
    : [];
  return {
    score: "score" in s ? toCount(s.score) : defaults.score,
    currentStreak: "currentStreak" in s ? toCount(s.currentStreak) : defaults.currentStreak,
    lastLoginDate: typeof s.lastLoginDate === "string" ? s.lastLoginDate : defaults.lastLoginDate,
    completedQuestions: "completedQuestions" in s ? toCount(s.completedQuestions) : defaults.completedQuestions,
    correctAnswers: "correctAnswers" in s ? toCount(s.correctAnswers) : defaults.correctAnswers,
    unlockedLevels: levels.length > 0 ? levels : defaults.unlockedLevels
  };
}

/** ガチャで身に着けたもの（アバター・称号）。どちらも画面にそのまま描く文字 */
export interface Equipped {
  avatar?: string;
  title?: string;
}

/**
 * 保存されていた装備（quest_equipped）から、文字の項目だけを残す。
 * 文字でない値（オブジェクトなど）をそのまま描くと、「記録」のランキングが
 * "Objects are not valid as a React child" で落ちた（#160）。
 */
export function sanitizeEquipped(raw: unknown): Equipped {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const e = raw as Record<string, unknown>;
  return {
    ...(typeof e.avatar === "string" && e.avatar !== "" ? { avatar: e.avatar } : {}),
    ...(typeof e.title === "string" && e.title !== "" ? { title: e.title } : {})
  };
}
