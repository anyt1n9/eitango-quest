import type { Dispatch, SetStateAction } from "react";
import { useEffect, useMemo, useState } from "react";
import { GrammarTopic, Level, Word, WordUsage } from "../types";
import {
  loadGrammar, findTopic, topicsByLevel, searchTopics, verbsForFrames,
  GrammarProgress, isTopicCleared, levelProgress, nextTopics, sanitizeGrammarProgress, solvedCount,
  LEVEL_LABELS, LEVEL_ORDER
} from "../grammar";
import { loadUsage } from "../usage";
import { passages } from "../data/passages";
import { readStoredArray, readStoredObject, writeStored } from "../storage";
import {
  BookMarked, Search, Check, X, CircleCheck, Lightbulb,
  AlertTriangle, PencilLine, ChevronRight, Sparkles, RotateCcw
} from "lucide-react";
import BackButton from "./BackButton";
import { optionState, optionClass, OptionMark } from "./QuizParts";

/**
 * 文法ガイド。
 *
 * この教材は単語と訳の1対1の暗記に寄っていて、文法の解説がまったく無かった。
 * 単語を覚えても並べ方を知らなければ長文は読めないので、
 * 結局は文法の参考書を別に買う必要があった。
 *
 * 読むだけで終わらせないために、各項目に練習問題を付け、
 * 「全問正解したら仕上がり」として進捗を残す。
 * さらに、その文法の形をとる動詞を収録語から引いて並べ、覚えた単語と結び付ける。
 *
 * 練習問題を間違えたことも残す。以前は正解だけを数えていたので、
 * 間違えた項目は「まだ手を付けていない項目」と見分けが付かず、
 * 復習に戻る手がかりが残らなかった。
 */
interface Props {
  vocabulary: Word[];
  onBackToDashboard: () => void;
  /** 長文や辞書から特定の項目を開いて入ってきたとき */
  initialTopicId?: string | null;
  /** 開いている項目が変わったことを伝える（URLに反映する） */
  onOpenTopicChange?: (topicId: string | null) => void;
}

const STORAGE_KEY = "quest_grammar_progress";
const WRONG_KEY = "quest_grammar_wrong";

export default function Grammar({
  vocabulary, onBackToDashboard, initialTopicId = null, onOpenTopicChange
}: Props) {
  const [openId, setOpenId] = useState<string | null>(initialTopicId);

  // 外（長文・辞書・URL）から指定が変わったら開き直す
  useEffect(() => {
    setOpenId(initialTopicId);
  }, [initialTopicId]);

  // 開いている項目をURLに反映する
  useEffect(() => {
    onOpenTopicChange?.(openId);
  }, [openId]);
  const [query, setQuery] = useState("");
  const [levelFilter, setLevelFilter] = useState<Level | "all">("all");
  // 形の合わない値（配列でない進捗など）は捨てる。そのまま使うと一覧を描くところで投げ、
  // 「文法」は URL を持つので読み直しても同じ画面で落ち続けた（#164）
  const [progress, setProgress] = useState<GrammarProgress>(() =>
    sanitizeGrammarProgress(readStoredObject<Record<string, unknown>>(STORAGE_KEY, {}))
  );
  // 練習問題を間違えた項目。仕上がった時点で外れる。
  // 文字でない ID と重複は捨てる（重複が残ると件数が増え、同じ key のボタンが並ぶ）
  const [wrongTopics, setWrongTopics] = useState<string[]>(() => [
    ...new Set(readStoredArray<unknown>(WRONG_KEY).filter((id): id is string => typeof id === "string"))
  ]);
  // 解説データは100KBを超え、使うのはこの画面だけなので必要になってから読む
  const [topics, setTopics] = useState<GrammarTopic[] | null>(null);

  useEffect(() => {
    let alive = true;
    loadGrammar().then(t => { if (alive) setTopics(t); });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    writeStored(STORAGE_KEY, progress);
  }, [progress]);

  useEffect(() => {
    writeStored(WRONG_KEY, wrongTopics);
  }, [wrongTopics]);

  // 仕上がった項目は復習の一覧から外す。
  // 読み込みに失敗したとき（loadGrammar は空を返す）に走らせると、どの項目も
  // 「見つからない」ので一覧が空になり、そのまま保存されて間違えた記録が消える
  useEffect(() => {
    if (!topics || topics.length === 0 || wrongTopics.length === 0) return;
    const stillWrong = wrongTopics.filter(id => {
      const t = findTopic(topics, id);
      return t ? !isTopicCleared(t, progress) : false;
    });
    if (stillWrong.length !== wrongTopics.length) setWrongTopics(stillWrong);
  }, [topics, progress, wrongTopics]);

  const filtered = useMemo(() => {
    if (!topics) return [];
    const byLevel = levelFilter === "all" ? topics : topics.filter(t => t.level === levelFilter);
    return searchTopics(byLevel, query);
  }, [topics, query, levelFilter]);

  const open = topics && openId ? findTopic(topics, openId) : undefined;
  const suggestions = useMemo(() => (topics ? nextTopics(topics, progress) : []), [topics, progress]);

  if (!topics) {
    return (
      <p className="text-sm text-gray-400 font-medium text-center py-16" id="grammar_loading">
        文法データを読み込んでいます…
      </p>
    );
  }

  // 収録の項目は必ずあるので、空は読み込みの失敗（loadGrammar が空を返す）。
  // 以前はそのまま目次を描き、「0 項目」「条件に合う項目が見つかりませんでした」と出ていた
  if (topics.length === 0) {
    return (
      <div className="flex flex-col items-center gap-3 px-6 py-16 text-center" id="grammar_load_failed">
        <p className="text-xs font-bold text-rose-700" id="grammar_load_error" role="alert">
          文法データを読み込めませんでした。<br />通信の状態を確かめて、もう一度お試しください。
        </p>
        {/* 単語データと同じく画面ごと開き直す（失敗した import() は同じ画面では取り直されない） */}
        <button
          type="button"
          id="btn_retry_grammar"
          onClick={() => window.location.reload()}
          className="min-h-11 px-5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold cursor-pointer transition"
        >
          もう一度読み込む
        </button>
        <button
          type="button"
          onClick={onBackToDashboard}
          className="min-h-11 px-5 text-xs font-bold text-gray-600 dark:text-slate-300 hover:text-indigo-600 cursor-pointer"
          id="btn_grammar_back"
        >
          戻る
        </button>
      </div>
    );
  }

  if (open) {
    return (
      <TopicDetail
        topic={open}
        vocabulary={vocabulary}
        progress={progress}
        setProgress={setProgress}
        onWrong={id => setWrongTopics(prev => (prev.includes(id) ? prev : [...prev, id]))}
        onBack={() => setOpenId(null)}
      />
    );
  }

  return (
    <div className="space-y-4" id="grammar_screen">
      <BackButton onClick={onBackToDashboard} id="btn_grammar_back" />

      <div className="glass-panel bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 rounded-2xl p-5 space-y-4 shadow-sm">
        <div className="flex items-start gap-2">
          <BookMarked className="w-5 h-5 text-indigo-600 dark:text-indigo-400 mt-0.5 shrink-0" />
          <div>
            <h2 className="text-lg font-bold text-gray-900 dark:text-slate-100">文法ガイド</h2>
            <p className="text-xs text-gray-500 dark:text-slate-400 leading-relaxed mt-1">
              中学から大学レベルまでの文法を {topics.length} 項目。
              説明・例文・よくある間違い・練習問題がそろっています。
              単語を覚えても並べ方を知らなければ長文は読めないので、ここで文の組み立てを確かめてください。
            </p>
          </div>
        </div>

        {/* 間違えた項目。単語の苦手リストにあたるもので、ここに残らないと
            「解いたが間違えた」項目が未着手と区別できない */}
        {wrongTopics.length > 0 && (
          <div
            className="bg-rose-50/60 dark:bg-rose-950/20 border border-rose-200/70 dark:border-rose-900 rounded-2xl p-3 space-y-1.5"
            data-testid="grammar_wrong_topics"
          >
            <div className="flex items-center gap-1.5">
              <RotateCcw className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" />
              <p className="text-xs font-bold text-rose-700 dark:text-rose-300">
                練習問題を間違えた項目（{wrongTopics.length}件）
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {wrongTopics.map(id => {
                const t = findTopic(topics, id);
                if (!t) return null;
                return (
                  <button
                    key={id}
                    onClick={() => setOpenId(id)}
                    id={`grammar_wrong_${id}`}
                    className="bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-800 rounded-lg px-2.5 py-1 text-xs font-bold text-rose-800 dark:text-rose-200 hover:bg-rose-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    {t.title}
                  </button>
                );
              })}
            </div>
            <p className="text-xs text-gray-500 dark:text-slate-400 font-medium">
              全問正解するとこの一覧から外れます。
            </p>
          </div>
        )}

        {/* 次に読むとよい項目 */}
        {suggestions.length > 0 && (
          <div className="bg-indigo-50/60 border border-indigo-200/70 rounded-2xl p-3 space-y-1.5">
            <div className="flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
              <p className="text-xs font-bold text-indigo-700">次に読むとよい項目</p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {suggestions.map(t => (
                <button
                  key={t.id}
                  onClick={() => setOpenId(t.id)}
                  className="bg-white dark:bg-slate-900 border border-indigo-200 rounded-lg px-2.5 py-1 text-xs font-bold text-indigo-800 hover:bg-indigo-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  {t.title}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="relative">
          <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="項目名・説明・例文で検索..."
            aria-label="文法項目を検索"
            className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-gray-200 dark:border-slate-700 bg-gray-50 dark:bg-slate-800 text-sm font-medium text-gray-900 dark:text-slate-100"
            id="grammar_search"
          />
        </div>

        <div className="flex flex-wrap gap-1.5">
          {(["all", ...LEVEL_ORDER] as const).map(l => {
            const p = l === "all" ? null : levelProgress(topics, l, progress);
            return (
              <button
                key={l}
                onClick={() => setLevelFilter(l)}
                className={`px-2.5 py-1 rounded-lg text-xs font-bold border transition cursor-pointer ${
                  levelFilter === l
                    ? "bg-indigo-600 text-white border-indigo-600"
                    : "bg-gray-50 dark:bg-slate-800 text-gray-600 dark:text-slate-300 border-gray-200 dark:border-slate-700 hover:bg-gray-100"
                }`}
              >
                {l === "all" ? "すべて" : LEVEL_LABELS[l]}
                {p && <span className="ml-1 tabular-nums opacity-70">{p.cleared}/{p.total}</span>}
              </button>
            );
          })}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="glass-panel bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 rounded-2xl p-8 text-center">
          <p className="text-sm font-bold text-gray-400">条件に合う項目が見つかりませんでした。</p>
        </div>
      ) : (
        <div className="space-y-4" data-testid="grammar_topic_list">
        {topicsByLevel(filtered).map(group => (
          // レベルの見出しもカードの中に入れる（カードの外に置くと、背景の海や写真の上に小さな文字が出る）
          <section key={group.level} className="glass-panel bg-white border border-gray-200 rounded-2xl overflow-hidden">
            <h3 className="text-sm font-bold text-gray-900 px-4 pt-3 pb-2 bg-slate-50 border-b border-gray-200">
              {LEVEL_LABELS[group.level]}
            </h3>
            <div className="divide-y divide-gray-200">
              {group.topics.map(t => {
                const cleared = isTopicCleared(t, progress);
                return (
                  <button
                    key={t.id}
                    onClick={() => setOpenId(t.id)}
                    id={`grammar_topic_${t.id}`}
                    className="w-full text-left px-4 py-3 hover:bg-gray-50 transition cursor-pointer flex items-start gap-3"
                  >
                    <span className="shrink-0 mt-0.5">
                      {cleared
                        ? <CircleCheck className="w-5 h-5 text-emerald-700" aria-label="仕上がり" />
                        : <span className="block w-5 h-5 rounded-full border-2 border-gray-300" />}
                    </span>
                    <span className="flex-1 min-w-0">
                      <span className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-bold text-gray-900">{t.title}</span>
                        <span className="text-xs text-gray-600 border border-gray-200 rounded-md px-1.5 py-0.5">
                          {t.category}
                        </span>
                        {wrongTopics.includes(t.id) && (
                          <span className="text-xs font-bold text-rose-800 bg-rose-50 border border-rose-200 rounded-md px-1.5 py-0.5">
                            要復習
                          </span>
                        )}
                      </span>
                      <span className="block text-sm text-gray-600 mt-1 leading-relaxed">
                        {t.summary}
                      </span>
                    </span>
                    <ChevronRight className="w-4 h-4 text-gray-500 shrink-0 mt-1" aria-hidden="true" />
                  </button>
                );
              })}
            </div>
          </section>
        ))}
        </div>
      )}
    </div>
  );
}

/** 1項目の詳細。説明 → 例文 → よくある間違い → 練習の順に並べる */
function TopicDetail({
  topic, vocabulary, progress, setProgress, onWrong, onBack
}: {
  topic: GrammarTopic;
  vocabulary: Word[];
  progress: GrammarProgress;
  setProgress: Dispatch<SetStateAction<GrammarProgress>>;
  onWrong: (topicId: string) => void;
  onBack: () => void;
}) {
  const [usage, setUsage] = useState<Record<string, WordUsage> | null>(null);
  const [answers, setAnswers] = useState<Record<number, number>>({});

  useEffect(() => {
    setAnswers({});
  }, [topic.id]);

  useEffect(() => {
    let alive = true;
    if (!topic.verbFrames) return;
    loadUsage().then(table => { if (alive) setUsage(table); });
    return () => { alive = false; };
  }, [topic.verbFrames]);

  const verbs = useMemo(
    () => (usage ? verbsForFrames(topic.verbFrames, usage, vocabulary) : []),
    [usage, topic.verbFrames, vocabulary]
  );

  // この文法が出てくる長文（印は scripts/tag_passage_grammar.ts が本文から機械的に付ける）
  const readings = useMemo(
    () => passages.filter(p => p.grammarFocus?.includes(topic.id)).slice(0, 5),
    [topic.id]
  );

  const answer = (qIndex: number, optionIndex: number) => {
    if (answers[qIndex] !== undefined) return;
    setAnswers(prev => ({ ...prev, [qIndex]: optionIndex }));
    if (optionIndex !== topic.questions[qIndex].correctIndex) {
      // 間違えたことを残す。正解だけを数えていたので、
      // 間違えた項目とまだ手を付けていない項目が見分けられなかった
      onWrong(topic.id);
      return;
    }
    setProgress(prev => {
      const done = prev[topic.id] || [];
      if (done.includes(qIndex)) return prev;
      return { ...prev, [topic.id]: [...done, qIndex] };
    });
  };

  const cleared = isTopicCleared(topic, progress);

  return (
    <div className="space-y-4" id="grammar_detail">
      <BackButton onClick={onBack} id="btn_grammar_detail_back" label="文法ガイドの一覧に戻る" />

      <div className="glass-panel bg-white border border-gray-200 rounded-2xl p-5 space-y-2">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-xs font-bold text-indigo-700 bg-indigo-50 border border-indigo-200 rounded px-1.5 py-0.5">
            {LEVEL_LABELS[topic.level]}
          </span>
          <span className="text-xs font-bold text-gray-400 dark:text-slate-500 border border-gray-200 dark:border-slate-700 rounded px-1.5 py-0.5">
            {topic.category}
          </span>
          {cleared && (
            <span className="text-xs font-bold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 rounded px-1.5 py-0.5">
              仕上がり
            </span>
          )}
        </div>
        <h2 className="text-xl font-bold text-gray-900 dark:text-slate-100">{topic.title}</h2>
        <p className="text-sm font-bold text-gray-600 dark:text-slate-300 leading-relaxed">{topic.summary}</p>
      </div>

      {/* 説明 */}
      <div className="glass-panel bg-white border border-gray-200 rounded-2xl p-5 space-y-4" data-testid="grammar_sections">
        {topic.sections.map((s, i) => (
          <div key={i} className="space-y-1">
            <h3 className="text-sm font-bold text-gray-900 dark:text-slate-100 flex items-start gap-1.5">
              <span className="text-gray-500 tabular-nums text-xs mt-0.5">{i + 1}.</span>
              {s.heading}
            </h3>
            <p className="text-sm text-gray-700 dark:text-slate-300 leading-relaxed pl-5">{s.body}</p>
          </div>
        ))}
      </div>

      {/* 例文 */}
      <div className="glass-panel bg-white border border-gray-200 rounded-2xl p-5 space-y-3" data-testid="grammar_examples">
        <div className="flex items-center gap-1.5">
          <Lightbulb className="w-4 h-4 text-gray-500" aria-hidden="true" />
          <h3 className="text-sm font-bold text-gray-900 dark:text-slate-100">例文</h3>
        </div>
        <ul className="space-y-2.5">
          {topic.examples.map((e, i) => (
            <li key={i} className="border-l-2 border-gray-300 pl-3 space-y-0.5">
              <p className="font-headword text-base text-gray-900 leading-snug" lang="en">{e.english}</p>
              <p className="text-xs font-medium text-gray-600 dark:text-slate-400">{e.japanese}</p>
              {e.note && (
                <p className="text-xs font-bold text-gray-700">→ {e.note}</p>
              )}
            </li>
          ))}
        </ul>
      </div>

      {/* この文法をとる動詞（収録語から引く） */}
      {verbs.length > 0 && (
        <div className="glass-panel bg-white border border-gray-200 rounded-2xl p-5 space-y-2" data-testid="grammar_verbs">
          <h3 className="text-sm font-bold text-gray-900">この形をとる動詞（収録語から）</h3>
          <p className="text-xs text-gray-500 dark:text-slate-400 leading-relaxed">
            英英辞典 WordNet が、実際にこの形で使われると記録している動詞です。
            覚えた単語がこの文法とどうつながるかを確かめてください。
          </p>
          <ul className="flex flex-wrap gap-1.5 pt-1">
            {verbs.map(w => (
              <li key={w.id} className="bg-slate-50 border border-gray-200 rounded-xl px-2.5 py-1">
                <span className="font-headword text-sm text-gray-900" lang="en">{w.word}</span>
                <span className="ml-1.5 text-xs text-gray-600">{w.translation}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* この文法が出てくる長文 */}
      {readings.length > 0 && (
        <div className="glass-panel bg-white border border-gray-200 rounded-2xl p-5 space-y-2" data-testid="grammar_readings">
          <h3 className="text-sm font-bold text-gray-900">この文法が出てくる長文</h3>
          <p className="text-xs text-gray-500 dark:text-slate-400 leading-relaxed">
            解説を読んだら、実際の英文の中で見つけてみてください。
            「長文ストーリー読破」から読めます。
          </p>
          <ul className="space-y-1.5 pt-1">
            {readings.map(p => (
              <li key={p.id} className="bg-slate-50 border border-gray-200 rounded-xl px-3 py-2">
                <span className="text-xs text-gray-600 mr-1.5">
                  {LEVEL_LABELS[p.level]}
                </span>
                <span className="text-xs font-bold text-gray-900 dark:text-slate-100">{p.title}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* よくある間違い */}
      <div className="glass-panel bg-white border border-gray-200 rounded-2xl p-5 space-y-3" data-testid="grammar_mistakes">
        <div className="flex items-center gap-1.5">
          <AlertTriangle className="w-4 h-4 text-gray-500" aria-hidden="true" />
          <h3 className="text-sm font-bold text-gray-900 dark:text-slate-100">よくある間違い</h3>
        </div>
        <ul className="space-y-3">
          {topic.mistakes.map((m, i) => (
            <li key={i} className="space-y-1">
              <p className="tabular-nums text-sm font-bold text-rose-700 dark:text-rose-400 flex items-start gap-1.5">
                <X className="w-3.5 h-3.5 mt-1 shrink-0" />
                <span className="line-through decoration-rose-400/60">{m.wrong}</span>
              </p>
              <p className="tabular-nums text-sm font-bold text-emerald-700 dark:text-emerald-400 flex items-start gap-1.5">
                <Check className="w-3.5 h-3.5 mt-1 shrink-0" />
                <span>{m.right}</span>
              </p>
              <p className="text-xs font-medium text-gray-600 dark:text-slate-400 pl-5">{m.why}</p>
            </li>
          ))}
        </ul>
      </div>

      {/* 練習問題 */}
      <div className="glass-panel bg-white border border-gray-200 rounded-2xl p-5 space-y-4" data-testid="grammar_questions">
        <div className="flex items-center gap-1.5">
          <PencilLine className="w-4 h-4 text-gray-500" aria-hidden="true" />
          <h3 className="text-sm font-bold text-gray-900 dark:text-slate-100">練習問題</h3>
          <span className="text-sm tabular-nums text-gray-600">
            {solvedCount(topic, progress)} / {topic.questions.length} 正解
          </span>
        </div>

        {topic.questions.map((q, qi) => {
          const picked = answers[qi];
          const answered = picked !== undefined;
          return (
            <div key={qi} className="space-y-2 pt-1" data-testid={`grammar_question_${qi}`}>
              <p className="tabular-nums text-sm font-bold text-gray-900 dark:text-slate-100 leading-snug">
                {qi + 1}. {q.question}
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {q.options.map((opt, oi) => {
                  // 出題画面と同じ見た目にする（答えたら正解を緑・自分の答えを赤。src/components/QuizParts.tsx）
                  const state = optionState(answered, oi === q.correctIndex, oi === picked);
                  return (
                    <button
                      key={oi}
                      onClick={() => answer(qi, oi)}
                      disabled={answered}
                      id={`grammar_q${qi}_opt${oi}`}
                      className={`${optionClass(state)} text-left min-h-12 text-sm`}
                    >
                      <span className="flex-1">{opt}</span>
                      <OptionMark state={state} />
                    </button>
                  );
                })}
              </div>
              {answered && (
                <p className="text-sm text-gray-700 bg-slate-50 border border-gray-200 rounded-xl px-3 py-2 leading-relaxed" role="status">
                  {picked === q.correctIndex ? "正解。" : `正解は「${q.options[q.correctIndex]}」。`}
                  {q.explanation}
                </p>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
