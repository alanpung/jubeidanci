"use client";

import { useState, useEffect, useLayoutEffect, useMemo, useCallback, useRef } from "react";
import { Volume2, ChevronLeft, ChevronRight, Lightbulb } from "lucide-react";
import type { TranslationExercise } from "@/lib/content/types";
import { useExercise } from "@/hooks/use-exercise";
import { useAudio } from "@/hooks/use-audio";
import { useMobileKeyboardOpen } from "@/hooks/use-mobile-keyboard-open";
import { generateAlternativeTranslations } from "@/lib/similarity";
import {
  markTranslation,
  markTranslationSentence,
  type MarkingResult,
  type MarkingGrade,
  type SlotState,
} from "@/lib/marking";
import { ExerciseShell } from "./exercise-shell";
import { HoverableText } from "@/components/word/hoverable-text";
import { detectTextLanguage } from "@/lib/language-detector";
import {
  buildHighlightedRuns,
  findKeywordSpans,
  mergeKeywordSpans,
  needsContextualHints,
  type HighlightedRun,
  type HintGloss,
} from "@/lib/keyword-hints";
import { BUILTIN_WORD_DICT } from "./translation-word-dict";
import {
  POS_BADGE_STYLES,
  resolveGrammarTag,
} from "./translation-helpers";

// --- Grading presentation helpers -------------------------------------------
// These mirror the bands produced by `markTranslation` in lib/marking.ts, so the
// badge colour and the per-box colour can never disagree with the score.

const GRADE_BADGE: Record<MarkingGrade, string> = {
  perfect: "bg-emerald-500",
  good: "bg-sky-500",
  pass: "bg-amber-500",
  retry: "bg-rose-500",
};

const GRADE_TEXT: Record<MarkingGrade, string> = {
  perfect: "text-emerald-700",
  good: "text-sky-700",
  pass: "text-amber-700",
  retry: "text-rose-700",
};

/** Box + revealed-word colour per per-word slot state (4-colour feedback). */
const SLOT_BOX_CLASS: Record<SlotState, string> = {
  hit: "border-emerald-400 bg-emerald-50 text-emerald-700",
  moved: "border-amber-400 bg-amber-50 text-amber-700",
  typo: "border-orange-400 bg-orange-50 text-orange-700",
  miss: "border-rose-400 bg-rose-50 text-rose-700",
};

const SLOT_WORD_CLASS: Record<SlotState, string> = {
  hit: "text-emerald-700",
  moved: "text-amber-700",
  typo: "text-orange-700",
  miss: "text-rose-700",
};

function renderStars(stars: 0 | 1 | 2 | 3): string {
  return "★★★".slice(0, stars).padEnd(3, "☆");
}

interface Props {
  exercise: TranslationExercise;
  onResult: (
    correct: boolean,
    answer: string,
    score?: number,
    targetWords?: { word: string; used: boolean }[],
  ) => void;
  onContinue: () => void;
  onPrev: () => void;
  canGoPrev: boolean;
  exerciseIndex: number;
  totalExercises: number;
  direction: "forward" | "backward" | null;
  language: string;
  autoplayAudio?: boolean;
  /**
   * CEFR level of the unit (e.g. "C1"). At C1/C2 the exercise switches to
   * sentence mode: one full-width box, no per-word hints, and a meaning-based
   * grader — because an advanced translation has many acceptable wordings.
   */
  level?: string | null;
}

/** C1/C2 use sentence mode; A1–B2 keep the per-word boxes. */
function isSentenceModeLevel(level?: string | null): boolean {
  const l = (level ?? "").toUpperCase();
  return l === "C1" || l === "C2";
}

interface AnalyzedWord {
  word: string;
  ipa?: string;
  meaning?: string;
  pos?: string;
  grammarTag?: string;
}

interface SentenceAnalysisData {
  fullTranslation?: string;
  acceptableTranslations?: string[];
  words?: AnalyzedWord[];
  chunks?: { chunkLabel: string; words: AnalyzedWord[] }[];
}

export function Translation({
  exercise,
  onResult,
  onContinue,
  onPrev,
  canGoPrev,
  exerciseIndex,
  totalExercises,
  direction,
  language,
  autoplayAudio = true,
  level,
}: Props) {
  const sentenceMode = isSentenceModeLevel(level);
  // The target vocabulary for this exercise — the words the lesson is teaching.
  // In sentence mode the grader checks these explicitly.
  const targetWords = useMemo(() => {
    const raw = exercise.srsWords;
    const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
    return list.map((w) => w.toLowerCase().trim()).filter(Boolean);
  }, [exercise.srsWords]);
  const [analysis, setAnalysis] = useState<SentenceAnalysisData | null>(null);
  const [submitted, setSubmitted] = useState(false);
  // Pre-submit hint toggle: reveals the Chinese gloss under every word box so
  // the learner can check a word's meaning while still typing the answer.
  // In sentence mode (C1/C2) the same button highlights the Chinese keywords
  // in the prompt instead — see `sentenceHighlights` below.
  const [showHints, setShowHints] = useState(false);
  // Sentence mode: Chinese glosses for the target vocabulary, fetched lazily
  // the first time the learner presses 提示. Keyed by the target word so the
  // list stays stable while the request is in flight.
  const [hintGlosses, setHintGlosses] = useState<HintGloss[] | null>(null);
  // Sentence mode: the sentence split into plain / highlighted runs.
  const [sentenceHighlights, setSentenceHighlights] = useState<HighlightedRun[] | null>(null);
  // Sentence mode: true while the target-word glosses are being looked up,
  // so the button can show a spinner instead of appearing to do nothing.
  const [hintLoading, setHintLoading] = useState(false);
  // One entry per answer word; the user fills in each box.
  const [userInputs, setUserInputs] = useState<string[]>([]);
  // Sentence mode (C1/C2): the whole translation typed in one box.
  const [sentenceInput, setSentenceInput] = useState("");
  const [marking, setMarking] = useState<MarkingResult | null>(null);
  const isKeyboardOpen = useMobileKeyboardOpen();
  const promptRef = useRef<HTMLDivElement>(null);
  // Refs to each per-word box so Space can move focus to the next one.
  const inputRefs = useRef<(HTMLInputElement | null)[]>([]);
  const sentenceInputRef = useRef<HTMLTextAreaElement>(null);
  // Auto-grow: the sentence-mode box is a textarea that grows to fit its
  // content, so a long translation wraps onto a second line instead of
  // scrolling horizontally out of view.
  useLayoutEffect(() => {
    const el = sentenceInputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [sentenceInput]);

  useEffect(() => {
    setSubmitted(false);
    setShowHints(false);
    setUserInputs(
      exercise.answer.trim().split(/\s+/).filter(Boolean).map(() => ""),
    );
    setSentenceInput("");
    setMarking(null);
    // A new exercise has new target words, so the cached glosses (and the
    // spans derived from them) no longer apply.
    setHintGlosses(null);
    setSentenceHighlights(null);
  }, [exercise.sentence, exercise.answer]);

  useEffect(() => {
    if (!isKeyboardOpen || !promptRef.current) return;
    const id = requestAnimationFrame(() => {
      promptRef.current?.scrollIntoView({ block: "start", behavior: "smooth" });
    });
    return () => cancelAnimationFrame(id);
  }, [isKeyboardOpen]);

  const rawAnswerTokens = useMemo(() => {
    return exercise.answer.trim().split(/\s+/).filter(Boolean);
  }, [exercise.answer]);

  const allAnswers = useMemo(() => {
    const fromProps = exercise.acceptAlso || [];
    const fromApi = analysis?.acceptableTranslations || [];
    return generateAlternativeTranslations(exercise.answer, [
      ...fromProps,
      ...fromApi,
    ]);
  }, [exercise.answer, exercise.acceptAlso, analysis?.acceptableTranslations]);

  const { status } = useExercise();
  const { play, stop, prefetch } = useAudio();

  // Sentence mode 提示: the target vocabulary is stored in English while the
  // prompt is Chinese, so pressing 提示 looks each target word up once to get
  // its Chinese gloss, then highlights the matching words in the sentence.
  // Fetching happens on demand (not on mount) because most learners never
  // press 提示 and each lookup can hit the dictionary or an AI provider.
  useEffect(() => {
    if (!sentenceMode || !showHints) return;
    if (hintGlosses !== null || targetWords.length === 0) return;
    let cancelled = false;
    setHintLoading(true);
    (async () => {
      try {
        const results = await Promise.all(
          targetWords.map(async (word) => {
            try {
              const res = await fetch(
                `/api/word/lookup?word=${encodeURIComponent(word)}&language=en`,
              );
              if (!res.ok) return { word, gloss: "" };
              const json = (await res.json()) as {
                translation?: string;
                definitionZh?: string | null;
              };
              // Prefer the Chinese definition; fall back to `translation`,
              // which for an English word is the Chinese gloss in this app.
              const gloss = (json.definitionZh || json.translation || "").trim();
              return { word, gloss };
            } catch {
              return { word, gloss: "" };
            }
          }),
        );
        if (!cancelled) setHintGlosses(results.filter((r) => r.gloss));
      } catch {
        if (!cancelled) setHintGlosses([]);
      } finally {
        if (!cancelled) setHintLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [sentenceMode, showHints, hintGlosses, targetWords]);

  // Recompute the highlighted runs whenever the sentence, the glosses or the
  // toggle change. Kept as derived state rather than a render-time split so
  // the plain sentence path stays a single cheap `<HoverableText>`.
  useEffect(() => {
    if (!sentenceMode || !showHints) {
      setSentenceHighlights(null);
      return;
    }
    if (!hintGlosses) return;
    const spans = findKeywordSpans(exercise.sentence, hintGlosses);
    if (!needsContextualHints(spans, targetWords.length)) {
      setSentenceHighlights(buildHighlightedRuns(exercise.sentence, spans));
      return;
    }

    let cancelled = false;
    setSentenceHighlights(buildHighlightedRuns(exercise.sentence, []));
    setHintLoading(true);
    (async () => {
      try {
        const res = await fetch("/api/translation-hints", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            sentence: exercise.sentence,
            answer: exercise.answer,
            targetWords,
          }),
        });
        if (!res.ok) {
          throw new Error(`Contextual hint lookup failed (${res.status})`);
        }
        const json = (await res.json()) as {
          matches?: Array<{ word: string; phrase: string }>;
        };
        if (cancelled) return;
        const contextualGlosses = (json.matches ?? []).map(({ word, phrase }) => ({
          word,
          gloss: phrase,
        }));
        const contextualSpans = findKeywordSpans(exercise.sentence, contextualGlosses);
        setSentenceHighlights(
          buildHighlightedRuns(
            exercise.sentence,
            mergeKeywordSpans(spans, contextualSpans),
          ),
        );
      } catch (error) {
        if (!cancelled) {
          console.error("Failed to load contextual translation hints", error);
          setSentenceHighlights(buildHighlightedRuns(exercise.sentence, spans));
        }
      } finally {
        if (!cancelled) setHintLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    sentenceMode,
    showHints,
    hintGlosses,
    exercise.sentence,
    exercise.answer,
    targetWords,
  ]);

  const sentenceLang = useMemo(
    () => detectTextLanguage(exercise.sentence, { targetLanguage: language }),
    [exercise.sentence, language],
  );

  useEffect(() => {
    let isMounted = true;
    async function fetchAnalysis() {
      try {
        const res = await fetch("/api/analyze-sentence", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            sentence: exercise.answer,
            targetLanguage: "en",
          }),
        });
        if (res.ok) {
          const json = await res.json();
          if (isMounted) setAnalysis(json);
        }
      } catch (err) {
        console.error("Failed to fetch sentence analysis", err);
      }
    }
    fetchAnalysis();
    return () => {
      isMounted = false;
    };
  }, [exercise.answer]);

  const analyzedWordList = useMemo<AnalyzedWord[]>(() => {
    return rawAnswerTokens.map((token: string) => {
      const clean = token
        .toLowerCase()
        .replace(/^[.,!?;:"'()[\]{}]+|[.,!?;:"'()[\]{}]+$/g, "");
      const dict = BUILTIN_WORD_DICT[clean];
      const apiWord = analysis?.chunks
        ?.flatMap((c) => c.words)
        ?.find(
          (w) =>
            w.word
              .toLowerCase()
              .replace(/^[.,!?;:"'()[\]{}]+|[.,!?;:"'()[\]{}]+$/g, "") === clean,
        );
      let gTag =
        apiWord?.pos && POS_BADGE_STYLES[apiWord.pos]
          ? apiWord.pos
          : dict?.grammarTag || resolveGrammarTag(clean, apiWord?.pos);
      let meaning = "";
      if (dict?.meaning && /[\u4e00-\u9fa5]/.test(dict.meaning)) {
        meaning = dict.meaning;
      } else if (apiWord?.meaning && /[\u4e00-\u9fa5]/.test(apiWord.meaning)) {
        meaning = apiWord.meaning;
      }
      const ipa = dict?.ipa || apiWord?.ipa || "";
      return { word: token, ipa, meaning, pos: gTag, grammarTag: gTag };
    });
  }, [rawAnswerTokens, analysis]);

  const orderedAnswers = useMemo(() => {
    const primary = allAnswers[0] || exercise.answer;
    const matched = allAnswers.find((a) => a.toLowerCase() === primary.toLowerCase());
    if (!matched) return allAnswers;
    return [matched, ...allAnswers.filter((a) => a.toLowerCase() !== primary.toLowerCase())];
  }, [allAnswers, exercise.answer]);

  // Each input box is sized to the length of the word it expects, so short
  // words get a narrow box and long words a wide one. Measured in "ch"
  // (width of the "0" glyph) so it scales with the responsive font size.
  const boxWidths = useMemo(() => {
    return analyzedWordList.map((item) => {
      const cleanLen = item.word
        .replace(/^[.,!?;:"'()[\]{}]+|[.,!?;:"'()[\]{}]+$/g, "")
        .length;
      return Math.max(4, Math.min(20, cleanLen * 0.85 + 2.6));
    });
  }, [analyzedWordList]);

  // Exact pixel width of every answer word, measured with the real rendered
  // font. The "ch" estimate above is only a fallback: `ch` is the width of the
  // "0" glyph, and in Geist that is noticeably narrower than an average
  // lowercase letter, so long words used to overflow their box and lose the
  // last character. Measuring the actual glyphs guarantees the word always
  // fits with room to spare.
  const [measuredWidths, setMeasuredWidths] = useState<number[]>([]);
  const measureRef = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const probe = measureRef.current;
    if (!probe) return;
    const measure = () => {
      const widths = analyzedWordList.map((item) => {
        probe.textContent = item.word;
        return probe.offsetWidth;
      });
      setMeasuredWidths((prev) =>
        prev.length === widths.length && prev.every((w, i) => w === widths[i])
          ? prev
          : widths
      );
    };
    measure();
    // Webfonts land after the first paint — re-measure once they are ready.
    if (typeof document !== "undefined" && document.fonts?.ready) {
      document.fonts.ready.then(measure).catch(() => {});
    }
  }, [analyzedWordList]);

  useEffect(() => {
    const toFetch = [exercise.sentence, ...allAnswers].filter(Boolean);
    prefetch(toFetch, language);
  }, [exercise.sentence, allAnswers, language, prefetch]);

  useEffect(() => {
    if (!autoplayAudio) return;
    if (exercise.noAudio?.includes("sentence")) return stop;
    play(exercise.sentence, sentenceLang);
    return () => {
      stop();
    };
  }, [exercise.sentence, sentenceLang, autoplayAudio, play, stop, exercise.noAudio]);

  const setWordInput = useCallback((idx: number, val: string) => {
    setUserInputs((prev) => {
      const next = [...prev];
      next[idx] = val;
      return next;
    });
  }, []);

  // Move focus to a given word box (used by Space navigation).
  const focusBox = useCallback((idx: number) => {
    inputRefs.current[idx]?.focus();
  }, []);

  const handleSubmit = useCallback(() => {
    if (submitted) return;
    if (sentenceMode) {
      const typed = sentenceInput.trim();
      const result = markTranslationSentence(typed, allAnswers, targetWords);
      setMarking(result);
      setSubmitted(true);
      // Drop focus so the global "Enter advances" handler (which ignores
      // events coming from an input) can pick up the next Enter.
      sentenceInputRef.current?.blur();
      onResult(
        result.passed,
        typed || exercise.answer,
        result.score,
        result.targetWords?.map((t) => ({ word: t.word, used: t.used })),
      );
      if (!exercise.noAudio?.includes("answer")) {
        play(exercise.answer, "en");
      }
      return;
    }
    const joined = userInputs.join(" ").trim();
    const result = markTranslation(userInputs, allAnswers);
    setMarking(result);
    setSubmitted(true);
    onResult(result.passed, joined || exercise.answer, result.score);
    if (!exercise.noAudio?.includes("answer")) {
      play(exercise.answer, "en");
    }
  }, [
    submitted,
    sentenceMode,
    sentenceInput,
    targetWords,
    userInputs,
    allAnswers,
    onResult,
    exercise.answer,
    exercise.noAudio,
    play,
  ]);

  // First press submits (reveals per-box colour feedback); second press advances.
  const goNext = useCallback(() => {
    if (!submitted) {
      handleSubmit();
      return;
    }
    onContinue();
  }, [submitted, handleSubmit, onContinue]);

  // Swipe-left mirrors the Enter key: first swipe submits, second advances.
  const handleSwipeLeft = useCallback(() => {
    if (!submitted) {
      handleSubmit();
    } else {
      goNext();
    }
  }, [submitted, handleSubmit, goNext]);

  const goPrev = useCallback(() => {
    if (canGoPrev) onPrev();
  }, [canGoPrev, onPrev]);

  // After answer is checked, Enter advances to the next question (same as next arrow).
  useEffect(() => {
    if (!submitted) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Enter") return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      e.preventDefault();
      goNext();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [submitted, goNext]);

  // ArrowUp mirrors ArrowLeft (previous question) and ArrowDown mirrors
  // ArrowRight (submit / next question) when focus is not inside a word box.
  // While typing, the per-box onKeyDown below handles Up/Down instead.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        target?.isContentEditable === true
      ) {
        return;
      }
      e.preventDefault();
      if (e.key === "ArrowUp") {
        goPrev();
      } else {
        handleSwipeLeft();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [goPrev, handleSwipeLeft]);

  const animClass =
    direction === "backward" ? "animate-slide-in-left" : "animate-slide-in-right";

  const slots: SlotState[] = marking?.slots ?? [];

  return (
    <ExerciseShell
      status={status}
      onCheck={() => {}}
      onContinue={onContinue}
      canCheck={false}
      hideCheck
      hideContinue
      freeNav
      onSwipeLeft={handleSwipeLeft}
      onSwipeRight={goPrev}
    >
      <div
        className={`w-full max-w-5xl mx-auto flex flex-col items-center ${
          isKeyboardOpen ? "py-1" : "py-2 sm:py-4"
        }`}
      >
        {!isKeyboardOpen && (
          <div className="mb-3 text-xs font-bold text-lingo-text-light">
            Question {exerciseIndex + 1} / {totalExercises}
          </div>
        )}

        <div
          ref={promptRef}
          className={`flex flex-col items-center text-center px-2 ${
            isKeyboardOpen ? "mt-0 mb-2" : "mt-2 mb-4"
          }`}
        >
          <h1
            className={`font-black text-gray-800 tracking-normal select-none ${
              isKeyboardOpen
                ? "text-lg sm:text-xl leading-snug"
                : "text-2xl sm:text-3xl md:text-4xl"
            }`}
          >
            {sentenceMode && showHints && sentenceHighlights ? (
              sentenceHighlights.map((run, i) =>
                run.hit ? (
                  <mark
                    key={i}
                    className="rounded-md bg-amber-200/80 px-0.5 text-amber-950 underline decoration-amber-500/60 decoration-2 underline-offset-4"
                  >
                    <HoverableText
                      text={run.text}
                      language={sentenceLang}
                      as="span"
                    />
                  </mark>
                ) : (
                  <HoverableText
                    key={i}
                    text={run.text}
                    language={sentenceLang}
                    as="span"
                  />
                ),
              )
            ) : (
              <HoverableText text={exercise.sentence} language={sentenceLang} />
            )}
          </h1>
        </div>

        <div
          className={`flex w-full max-w-5xl items-center justify-between gap-2 px-1 ${
            isKeyboardOpen ? "mb-2" : "mb-6"
          }`}
        >
          <button
            type="button"
            onClick={goPrev}
            disabled={!canGoPrev}
            aria-label="上一题"
            className="flex shrink-0 items-center justify-center rounded-full border-2 border-lingo-border bg-white h-11 w-11 sm:h-12 sm:w-12 text-lingo-text shadow-sm transition-all hover:border-lingo-blue hover:text-lingo-blue active:translate-y-0.5 disabled:opacity-30 disabled:hover:border-lingo-border disabled:hover:text-lingo-text"
          >
            <ChevronLeft className="h-6 w-6 sm:h-7 sm:w-7 stroke-[3]" />
          </button>

          <div className="flex items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                play(exercise.sentence, sentenceLang);
              }}
              className="inline-flex h-10 items-center gap-1.5 rounded-full bg-lingo-blue px-3.5 text-white border-b-2 border-lingo-blue-dark hover:bg-lingo-blue/90 active:border-b-0 active:mt-0.5 transition-all text-xs font-bold shadow-sm"
              aria-label="播放中文音频"
              title="中文音频"
            >
              <Volume2 className="h-4 w-4" />
              中文
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                play(exercise.answer, "en");
              }}
              className="inline-flex h-10 items-center gap-1.5 rounded-full bg-lingo-blue px-3.5 text-white border-b-2 border-lingo-blue-dark hover:bg-lingo-blue/90 active:border-b-0 active:mt-0.5 transition-all text-xs font-bold shadow-sm"
              aria-label="播放英文音频"
              title="英文音频"
            >
              <Volume2 className="h-4 w-4" />
              English
            </button>
            {/* Hint toggle. In A1–B2 it reveals the Chinese gloss under every
                word box; in sentence mode (C1/C2) there are no boxes, so it
                highlights the Chinese keywords in the prompt instead. */}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setShowHints((v) => !v);
              }}
              aria-pressed={showHints}
              aria-label={showHints ? "隐藏提示" : "显示提示"}
              title={showHints ? "隐藏提示" : "显示提示"}
              className={`inline-flex h-10 items-center gap-1.5 rounded-full px-3.5 text-xs font-bold shadow-sm border-b-2 transition-all active:border-b-0 active:mt-0.5 ${
                showHints
                  ? "bg-amber-400 text-amber-900 border-amber-500 hover:bg-amber-400/90"
                  : "bg-white text-amber-500 border-2 border-amber-300 hover:bg-amber-50"
              }`}
            >
              <Lightbulb
                className={`h-4 w-4 ${hintLoading ? "animate-pulse" : ""}`}
                fill={showHints ? "currentColor" : "none"}
              />
              提示
            </button>
          </div>

          <button
            type="button"
            onClick={goNext}
            aria-label="下一题"
            className="flex shrink-0 items-center justify-center rounded-full border-2 border-lingo-green bg-lingo-green h-11 w-11 sm:h-12 sm:w-12 text-white shadow-[0_4px_0_0] shadow-[#4a9e02] transition-all hover:bg-[#4a9e02] active:translate-y-0.5 active:shadow-none"
          >
            <ChevronRight className="h-6 w-6 sm:h-7 sm:w-7 stroke-[3]" />
          </button>
        </div>

        {/* Result strip: score · stars · mastery label · deduction breakdown */}
        <div
          className={`w-full max-w-4xl mx-auto px-1 ${
            isKeyboardOpen ? "mb-2" : "mb-4"
          }`}
        >
          {!submitted ? (
            <p className="text-center text-[11px] font-medium text-lingo-text-light">
              {sentenceMode
                ? "Type the whole sentence, then press Enter to check · 满分 100，70 分及格"
                : "Type each word, then press Enter to check · 满分 100，60 分及格"}
            </p>
          ) : marking ? (
            <div className={`flex flex-col items-center gap-1.5 ${animClass}`}>
              <div className="flex items-center justify-center gap-2">
                <span
                  className={`rounded-full px-3 py-1 text-sm font-black tabular-nums text-white shadow-sm ${
                    GRADE_BADGE[marking.grade]
                  }`}
                >
                  {marking.score} 分
                </span>
                <span
                  className="text-amber-500 text-base leading-none tracking-tight"
                  aria-label={`${marking.stars} / 3 stars`}
                >
                  {renderStars(marking.stars)}
                </span>
                <span
                  className={`text-xs font-bold ${GRADE_TEXT[marking.grade]}`}
                >
                  {marking.label}
                </span>
              </div>
              {marking.deductions.length > 0 && (
                <div className="flex flex-wrap items-center justify-center gap-1.5">
                  {marking.deductions.map((d, i) => (
                    <span
                      key={i}
                      className="rounded-md bg-rose-50 px-2 py-0.5 text-[10px] sm:text-[11px] font-semibold text-rose-600 border border-rose-200"
                    >
                      {d.label} ×{d.count}（−{d.points}）
                    </span>
                  ))}
                </div>
              )}
              {!isKeyboardOpen && (
                <span className="text-[11px] font-medium text-lingo-text-light">
                  Press Enter or → for next
                </span>
              )}
            </div>
          ) : null}
        </div>

        {/* Sentence mode (C1/C2): one full-width box for the whole English
            sentence — no word boxes, no POS tags, no hints. The grader is
            meaning-based, so any faithful wording passes. */}
        {sentenceMode && (
          <div
            className={`w-full max-w-4xl mx-auto px-1 ${
              isKeyboardOpen ? "mb-2" : "mb-4"
            }`}
          >
            <textarea
              ref={sentenceInputRef}
              value={sentenceInput}
              disabled={submitted}
              rows={1}
              onChange={(e) => setSentenceInput(e.target.value.replace(/\n/g, " "))}
              onKeyDown={(e) => {
                // Enter checks the answer; Shift+Enter is ignored so the
                // answer stays a single paragraph (wrapping is automatic).
                if (e.key === "Enter") {
                  e.preventDefault();
                  if (!submitted) handleSubmit();
                }
              }}
              onFocus={() => {
                requestAnimationFrame(() => {
                  promptRef.current?.scrollIntoView({
                    block: "start",
                    behavior: "instant" as ScrollBehavior,
                  });
                });
              }}
              placeholder="Type your English translation…"
              autoFocus={!submitted}
              enterKeyHint="done"
              inputMode="text"
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="sentences"
              spellCheck={false}
              className={`w-full resize-none overflow-hidden rounded-2xl border-2 bg-white px-4 py-3.5 text-base sm:text-xl font-semibold leading-relaxed text-lingo-text shadow-sm outline-none transition-all placeholder:text-lingo-text-light/50 disabled:opacity-80 ${
                submitted
                  ? marking && marking.passed
                    ? "border-emerald-400 bg-emerald-50"
                    : "border-rose-400 bg-rose-50"
                  : "border-lingo-border focus:border-lingo-blue focus:shadow-[0_0_0_3px_rgba(28,176,246,0.15)]"
              }`}
              aria-label="Type your English translation"
            />

            {/* After submitting: target-word checklist, model answer, and the
                grammar issues the sentence triggered. */}
            {submitted && (
              <div className="mt-3 space-y-2">
                {marking?.targetWords && marking.targetWords.length > 0 && (
                  <div className="rounded-2xl border-2 border-sky-200 bg-sky-50/60 p-3 sm:p-4">
                    <span className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-sky-700">
                      目标词汇 · {marking.targetWords.filter((t) => t.used).length}/
                      {marking.targetWords.length} 已使用
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {marking.targetWords.map((t) => (
                        <span
                          key={t.word}
                          className={`rounded-full border px-2.5 py-0.5 text-[11px] sm:text-xs font-semibold ${
                            t.used
                              ? "border-emerald-300 bg-emerald-100 text-emerald-800"
                              : t.typo
                                ? "border-amber-300 bg-amber-100 text-amber-800"
                                : "border-rose-300 bg-rose-100 text-rose-800"
                          }`}
                          title={
                            t.used
                              ? `已使用：${t.matched ?? t.word}`
                              : t.typo
                                ? `拼写错误：${t.typo}`
                                : "未使用"
                          }
                        >
                          {t.used ? "✓ " : t.typo ? "✗ " : "✗ "}
                          {t.word}
                          {t.typo && (
                            <span className="ml-1 font-normal opacity-70">
                              ({t.typo})
                            </span>
                          )}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {marking?.grammarIssues && marking.grammarIssues.length > 0 && (
                  <div className="rounded-2xl border-2 border-rose-200 bg-rose-50/60 p-3 sm:p-4">
                    <span className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-rose-700">
                      语法问题
                    </span>
                    <ul className="space-y-1">
                      {marking.grammarIssues.map((g) => (
                        <li
                          key={g.id}
                          className="text-xs sm:text-sm font-medium text-rose-900"
                        >
                          <span className="font-bold">{g.label}</span>
                          {g.detail && (
                            <span className="ml-1.5 text-rose-700">
                              {g.detail}
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="rounded-2xl border-2 border-emerald-200 bg-emerald-50/60 p-3 sm:p-4">
                  <span className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-emerald-700">
                    Model answer
                  </span>
                  <p className="text-sm sm:text-lg font-semibold leading-relaxed text-emerald-900">
                    {exercise.answer}
                  </p>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Compact per-word boxes. One input per answer word, sized to the
            length of the word it expects (short word → narrow box, long word
            → wide box), laid out in a single wrapping row (1–2 rows). The POS
            tag is always visible above the box as a hint; Space jumps to the
            next box, Enter checks. After submitting, each box turns green
            (matched) or red (not matched) and the correct word, Chinese
            meaning and IPA are revealed beneath it. */}
        {!sentenceMode && (
        <div
          className={`w-full max-w-4xl mx-auto px-1 ${
            isKeyboardOpen ? "mb-2" : "mb-4"
          }`}
        >
          {/* Desktop: the answer row is rendered ~25% larger so the words are
              easy to read and type on a big screen (16px -> 20px for the
              input, 14px -> 18px for the revealed word). Mobile keeps its
              current, more compact sizes.
              The vertical gap between wrapped rows is tighter on mobile
              (gap-y-3 -> gap-y-1.5) so more of the sentence fits on a phone. */}
          <div
            className="relative flex flex-wrap items-start justify-center gap-x-1.5 gap-y-1.5 sm:gap-x-2 sm:gap-y-3"
          >
            {/* Off-screen probe used to measure the true pixel width of each
                answer word in the real font. Same classes as the inputs so the
                measurement matches exactly. */}
            <span
              ref={measureRef}
              aria-hidden="true"
              className="pointer-events-none invisible absolute whitespace-nowrap text-sm sm:text-xl font-semibold"
            />
            {analyzedWordList.map((item, idx) => {
              const boxState: SlotState | null = submitted ? slots[idx] ?? null : null;
              const lastBox = idx === analyzedWordList.length - 1;
              const posStyle = item.grammarTag
                ? POS_BADGE_STYLES[item.grammarTag]
                : null;
              return (
                <div
                  key={idx}
                  className="flex flex-col items-center"
                  style={{ minWidth: "3rem" }}
                  title={
                    [item.meaning, item.ipa, item.grammarTag]
                      .filter(Boolean)
                      .join("  ·  ") || undefined
                  }
                >
                  {/* POS tag — always visible, coloured from the start so the
                      part-of-speech hint reads at a glance while answering. */}
                  {item.grammarTag ? (
                    <span
                      className={`mb-1 whitespace-nowrap rounded-full border px-1.5 py-0.5 text-[9px] sm:text-[12px] font-bold tracking-wide ${
                        posStyle
                          ? `${posStyle.bg} ${posStyle.text} ${posStyle.border}`
                          : "bg-gray-100 text-gray-500 border-gray-200"
                      }`}
                    >
                      {item.grammarTag}
                    </span>
                  ) : (
                    <span className="mb-1 h-[1.35rem]" aria-hidden="true" />
                  )}

                  <input
                    ref={(el) => {
                      inputRefs.current[idx] = el;
                    }}
                    type="text"
                    value={userInputs[idx] ?? ""}
                    disabled={submitted}
                    onChange={(e) => setWordInput(idx, e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        handleSubmit();
                      } else if (e.code === "Space") {
                        // Space moves to the next word instead of typing a space.
                        e.preventDefault();
                        if (!lastBox) focusBox(idx + 1);
                        else handleSubmit();
                      } else if (
                        e.key === "ArrowRight" ||
                        e.key === "ArrowDown"
                      ) {
                        // Right/Down arrow jumps to the next word's box (not the
                        // next question) — unless this is already the last box.
                        e.preventDefault();
                        if (!lastBox) focusBox(idx + 1);
                      } else if (
                        e.key === "ArrowLeft" ||
                        e.key === "ArrowUp"
                      ) {
                        // Left/Up arrow jumps to the previous word's box.
                        e.preventDefault();
                        if (idx > 0) focusBox(idx - 1);
                      }
                    }}
                    onFocus={() => {
                      requestAnimationFrame(() => {
                        promptRef.current?.scrollIntoView({
                          block: "start",
                          behavior: "instant" as ScrollBehavior,
                        });
                      });
                    }}
                    placeholder="…"
                    autoFocus={!submitted && idx === 0}
                    enterKeyHint="done"
                    inputMode="text"
                    style={{
                      // Real measured width of the word + room for the box's own
                      // padding (8px) and border (4px), plus a little breathing
                      // space so the word never touches the box edge.
                      width:
                        measuredWidths[idx] > 0
                          ? `${Math.max(48, measuredWidths[idx] + 16)}px`
                          : `${boxWidths[idx]}ch`,
                      minWidth: "3rem",
                    }}
                    className={`rounded-lg border-2 bg-white px-1 py-1.5 text-center text-sm sm:text-xl font-semibold text-lingo-text shadow-sm outline-none transition-all placeholder:text-lingo-text-light/50 ${
                      boxState
                        ? SLOT_BOX_CLASS[boxState]
                        : "border-lingo-border focus:border-lingo-blue focus:shadow-[0_0_0_3px_rgba(28,176,246,0.15)]"
                    }`}
                    aria-label={`Word ${idx + 1}`}
                  />

                  {submitted ? (
                    <div className="mt-1 flex flex-col items-center leading-tight">
                      <span
                        className={`text-xs sm:text-lg font-serif font-bold tracking-tight ${
                          boxState ? SLOT_WORD_CLASS[boxState] : "text-lingo-text"
                        }`}
                      >
                        {item.word}
                      </span>
                      {item.meaning && (
                        <span className="text-[10px] sm:text-[14px] font-semibold text-gray-800 whitespace-nowrap">
                          {item.meaning}
                        </span>
                      )}
                      {item.ipa && (
                        <span className="text-[9px] sm:text-[13px] font-mono text-gray-500 whitespace-nowrap">
                          {item.ipa}
                        </span>
                      )}
                    </div>
                  ) : showHints ? (
                    // Pre-submit hint: the Chinese gloss only. The English word
                    // and the IPA stay hidden so the answer is not given away.
                    // min-h matches the placeholder below, so toggling the hint
                    // never changes the height of the row (no layout shift).
                    <div className="mt-1 flex min-h-[2.1rem] sm:min-h-[3.6rem] flex-col items-center justify-center leading-tight">
                      {item.meaning && (
                        <span className="text-[10px] sm:text-[14px] font-semibold text-lingo-blue whitespace-nowrap">
                          {item.meaning}
                        </span>
                      )}
                    </div>
                  ) : (
                    // Reserves the height the revealed word + meaning + IPA
                    // will occupy once the answer is checked, so the layout
                    // does not jump. Taller on desktop, where the revealed
                    // text is rendered larger.
                    <span className="mt-1 h-[2.1rem] sm:h-[3.6rem]" aria-hidden="true" />
                  )}
                </div>
              );
            })}
          </div>
        </div>
        )}

        {/* Alternative acceptable answers, shown after submitting. Sentence
            mode already shows the model answer above and grades on meaning,
            so the generated synonym list would just be noise there. */}
        {!sentenceMode && submitted && orderedAnswers.length > 1 && (
          <div className={`w-full max-w-4xl mx-auto px-1 ${animClass}`}>
            <div className="mx-auto w-full max-w-2xl p-3 sm:p-4 bg-blue-50/40 border-2 border-blue-200 rounded-2xl shadow-sm space-y-1">
              <span className="block text-xs font-bold text-blue-700 uppercase tracking-wider">
                ALTERNATIVE ANSWERS:
              </span>
              {orderedAnswers.slice(1).map((alt, aIdx) => (
                <div key={aIdx} className="text-sm sm:text-xl font-bold text-blue-700">
                  {alt}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </ExerciseShell>
  );
}
