/**
 * Unified translation grading — demerit (扣分) model.
 *
 * Why this file exists
 * -------------------
 * The old `checkWordMatch` in `similarity.ts` produced *two* contradictory
 * numbers for the same answer: a bag-of-words `percentage` (ignore order) that
 * drove the "100% Correct" badge, and a position-aligned `matchedWordIndices`
 * that drove the per-word red/green. A fully-scrambled sentence could read
 * "100% Correct" while showing eight red boxes. This module replaces both with
 * a single, self-consistent grade:
 *
 *   - one `score` (0–100) for the whole sentence,
 *   - one `slots[]` array (one entry per answer word) that *derives* the
 *     per-word colour from the very same pass through the data, and
 *   - one `userTokens[]` array (one entry per learner word) for consumers
 *     that need to mark the learner's own text rather than answer boxes.
 *
 * So the badge and the boxes can never disagree again.
 *
 * The model borrows from familiar education rubrics (research in the plan doc):
 *   - 高考 English essay: per-dimension deductions with independent caps, and a
 *     fixed pass line (70%) rather than a curve.
 *   - SM-2 / Anki `Quality` 0–5: the score maps onto the existing SRS quality
 *     scale, so a shaky pass and a perfect run get different memory schedules.
 *
 * Reuses `normalize` (char normalisation) and `isEquivalentToken` (synonym /
 * same-inflection equivalence) — no new dependencies.
 */

import { normalize } from "@/lib/similarity";
import { isEquivalentToken } from "@/lib/synonyms";
import type { Quality } from "@/lib/srs";
import {
  checkTargetWords,
  countTargetsUsed,
  type TargetWordReport,
} from "@/lib/target-words";
import { checkGrammar, grammarPenalty, type GrammarIssue } from "@/lib/grammar";

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export type SlotState = "hit" | "moved" | "typo" | "miss";

/** State of a word the *learner* wrote (parallel to the input token array). */
export type UserTokenState = "hit" | "moved" | "typo" | "extra" | "blank";

export type MarkingGrade = "perfect" | "good" | "pass" | "retry";

export interface MarkingDeduction {
  kind: "missing" | "extra" | "displaced" | "typo";
  /** Chinese label for the result screen, e.g. "漏词". */
  label: string;
  count: number;
  /** Points actually removed (after the cap). */
  points: number;
}

export interface MarkingResult {
  /** Whole-sentence score, 0–100. */
  score: number;
  /** Per-answer-word state, length === number of answer words. */
  slots: SlotState[];
  /**
   * Per-learner-word state, length === number of input tokens. This is the
   * mirror image of `slots`: it says which words the learner actually wrote
   * are wrong, so consumers can highlight them in place (see
   * `lib/writing-errors.ts`). Derived from the same single pass as the score.
   */
  userTokens: { token: string; state: UserTokenState }[];
  /** 0–3 stars. */
  stars: 0 | 1 | 2 | 3;
  grade: MarkingGrade;
  /** Mastery label shown to the learner. */
  label: string;
  /** SM-2 quality, 1 (retry) … 5 (perfect). */
  quality: Quality;
  /** score >= PASS_LINE. */
  passed: boolean;
  /** Non-zero deductions, for the breakdown line. */
  deductions: MarkingDeduction[];
  /**
   * Sentence mode only: the target vocabulary from the exercise's `srsWords`
   * and whether the learner used each word. Absent for the strict per-word
   * grader, which has no notion of a target list.
   */
  targetWords?: TargetWordReport[];
  /**
   * Sentence mode only: grammar issues detected in the learner's sentence.
   * Absent (not empty) when the mode did not run the grammar checks.
   */
  grammarIssues?: GrammarIssue[];
}

// ---------------------------------------------------------------------------
// Tunable rules — everything that controls scoring lives here.
// ---------------------------------------------------------------------------

export const PASS_LINE = 70;

export const MARKING_RULES = {
  /** Omitted answer words (learner wrote fewer words than the target). */
  missing: { per: 12, cap: 36, label: "漏词" },
  /** Wrong / extra words written (substitutions + insertions). */
  extra: { per: 12, cap: 36, label: "错词" },
  /** Reordering — only charged when the sentence length matches exactly, so a
   *  missing/extra word can't cascade into spurious "displaced" penalties. */
  displaced: { per: 8, cap: 45, label: "词序错位" },
  /** Spelling / inflection slips (close-enough match, e.g. "decide"→"decided"). */
  typo: { per: 3, cap: 12, label: "拼写/形态" },
} as const;

// ---------------------------------------------------------------------------
// Writing-specific rules — same four categories as the translation grader, but
// much lighter. Free writing rewards meaning + correct English, so a content
// gap or a rephrasing costs only a little, not the harsh translation weights.
// ---------------------------------------------------------------------------

export interface DeductionRules {
  missing: { per: number; cap: number; label: string };
  extra: { per: number; cap: number; label: string };
  displaced: { per: number; cap: number; label: string };
  typo: { per: number; cap: number; label: string };
}

export const WRITING_RULES: DeductionRules = {
  /** Content not covered — judged against the faithful `core`, NOT the padded model essay. */
  missing: { per: 3, cap: 15, label: "内容缺失" },
  /**
   * Free-choice words the answer doesn't have (rephrasing / elaboration).
   * Intentionally ZERO for open writing: the task *encourages* the learner to
   * add their own words to reach 80-100, so elaboration must never be penalised.
   */
  extra: { per: 0, cap: 0, label: "多余表达" },
  /** Word-order scramble (only charged when sentence length matches exactly). */
  displaced: { per: 1, cap: 5, label: "词序错乱" },
  /** Spelling / morphology slips. */
  typo: { per: 2, cap: 8, label: "拼写/形态" },
};

/**
 * Apply a rule set to the aligned counts, producing the final score and the
 * deduction breakdown. Shared by both graders so the substitution/omission/
 * insertion logic lives in exactly one place.
 *
 *   substitution = min(miss, extra)  → one wrong word swapped in
 *   omission      = miss − substitution → answer word simply absent
 *   insertion     = extra − substitution → a word the answer doesn't have
 * "错词" charges substitution + insertion; "漏词" charges omission only.
 */
function applyDeductions(
  a: ReturnType<typeof alignTokens>,
  rules: DeductionRules,
): { score: number; deductions: MarkingDeduction[] } {
  const substitution = Math.min(a.missCount, a.extraCount);
  const omission = a.missCount - substitution;
  const insertion = a.extraCount - substitution;

  const A = Math.min(rules.missing.cap, omission * rules.missing.per);
  const B = Math.min(rules.extra.cap, (substitution + insertion) * rules.extra.per);
  const C = Math.min(rules.displaced.cap, a.displacedCount * rules.displaced.per);
  const D = Math.min(rules.typo.cap, a.typoCount * rules.typo.per);

  const score = Math.max(0, 100 - (A + B + C + D));

  const deductions: MarkingDeduction[] = [];
  if (A > 0) deductions.push({ kind: "missing", label: rules.missing.label, count: omission, points: A });
  if (B > 0) deductions.push({ kind: "extra", label: rules.extra.label, count: substitution + insertion, points: B });
  if (C > 0) deductions.push({ kind: "displaced", label: rules.displaced.label, count: a.displacedCount, points: C });
  if (D > 0) deductions.push({ kind: "typo", label: rules.typo.label, count: a.typoCount, points: D });

  return { score, deductions };
}

// ---------------------------------------------------------------------------
// Tokenisation + character-level similarity helpers
// ---------------------------------------------------------------------------

function tokenize(s: string): string[] {
  return s
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

/** Classic Levenshtein edit distance over normalised strings. */
function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  let prev = new Array<number>(n + 1);
  let curr = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    [prev, curr] = [curr, prev];
  }
  return prev[n];
}

/**
 * Normalised character similarity in [0,1]. Uses `normalize` so case,
 * diacritics, punctuation and ß/ss are ignored — the same normalisation the
 * rest of the app uses for word matching.
 */
function charSim(aRaw: string, bRaw: string): number {
  const a = normalize(aRaw);
  const b = normalize(bRaw);
  if (a === b) return 1;
  if (!a || !b) return 0;
  const dist = levenshtein(a, b);
  const maxLen = Math.max(a.length, b.length);
  return maxLen === 0 ? 1 : 1 - dist / maxLen;
}

// ---------------------------------------------------------------------------
// Score → grade / stars / quality / label
// ---------------------------------------------------------------------------

export function scoreToQuality(score: number): Quality {
  if (score >= 90) return 5;
  if (score >= 75) return 4;
  if (score >= PASS_LINE) return 3;
  // Below the pass line we map to quality 1 (incorrect, but the learner
  // recognised it once shown the answer) rather than 0/2, which keeps the SRS
  // from treating a near-miss as a total blackout.
  return 1;
}

function deriveBand(score: number): {
  stars: 0 | 1 | 2 | 3;
  grade: MarkingGrade;
  label: string;
  quality: Quality;
  passed: boolean;
} {
  if (score >= 90) {
    return { stars: 3, grade: "perfect", label: "完美掌握", quality: 5, passed: true };
  }
  if (score >= 75) {
    return { stars: 2, grade: "good", label: "记得但不牢", quality: 4, passed: true };
  }
  if (score >= PASS_LINE) {
    return { stars: 1, grade: "pass", label: "勉强通过", quality: 3, passed: true };
  }
  return { stars: 0, grade: "retry", label: "需要重练", quality: 1, passed: false };
}

// ---------------------------------------------------------------------------
// Core grader
// ---------------------------------------------------------------------------

/**
 * Grade a learner's translation against one or more acceptable full sentences.
 *
 * Algorithm (single pass, one source of truth):
 *   1. For each answer word, find an unconsumed user word that is equivalent
 *      (synonym or same inflection) → HIT; record its position.
 *   2. Else find an unconsumed user word with normalised char similarity ≥ 0.6
 *      → TYPO (spelling / inflection slip).
 *   3. Else → MISS (the answer word is missing).
 *   4. Any unconsumed, non-blank user word → EXTRA (a wrong word).
 *   5. Every HIT whose position differs from its answer position → DISPLACED
 *      (counts once for the word-order penalty).
 *
 * Deductions are summed with independent caps; the score is 100 − Σ, clamped
 * to [0,100].
 */
/**
 * Align the learner's tokens against the accepted answer(s).
 *
 * Single source of truth shared by both `markTranslation` (strict, for
 * translation drills) and `markWriting` (open, grammar-only). Returns the
 * per-word states and the raw counts so each grader can apply its own
 * deduction policy without re-walking the tokens.
 */
function alignTokens(
  userTokensRaw: string[],
  acceptedAnswers: string[],
): {
  userTokens: string[];
  userState: UserTokenState[];
  reportUserTokens: () => { token: string; state: UserTokenState }[];
  slots: SlotState[];
  primaryTokens: string[];
  missCount: number;
  extraCount: number;
  typoCount: number;
  displacedCount: number;
  movedCount: number;
  hitCount: number;
  userProvided: boolean;
} {
  const userTokens = userTokensRaw.map((t) => t.trim());

  // Mirror image of `slots`: one state per word the learner actually wrote.
  // It starts as "extra" (i.e. unaccounted for) and is upgraded to
  // hit / moved / typo by the same single pass that computes the score, so
  // the highlighted words can never disagree with the deduction breakdown.
  const userState: UserTokenState[] = userTokens.map((t) =>
    normalize(t) ? "extra" : "blank",
  );
  const reportUserTokens = () =>
    userTokens.map((token, i) => ({ token, state: userState[i] }));

  const primary = acceptedAnswers[0] ?? "";
  const primaryTokens = tokenize(primary);

  // Answer words at the same length as the primary contribute alternative
  // acceptable tokens per slot (so phrasal variants like "wake up" ≈ "get up"
  // still count as a hit even though they aren't in the synonym dictionary).
  const sameLenAnswers = acceptedAnswers
    .map(tokenize)
    .filter((toks) => toks.length === primaryTokens.length);

  const acceptableAt = (i: number): string[] => {
    const set = new Set<string>();
    for (const toks of sameLenAnswers) {
      if (toks[i]) set.add(toks[i]);
    }
    return Array.from(set);
  };

  const usedUser = new Array<boolean>(userTokens.length).fill(false);
  const slots: SlotState[] = [];

  // Reordering is only a genuine error when the sentence length matches
  // exactly. If lengths differ, any "shift" is caused by an omission or
  // insertion, not a scramble — so we must not charge displaced penalties then.
  const userNonBlank = userTokens.filter((t) => normalize(t)).length;
  const countsEqual = userNonBlank === primaryTokens.length;

  let hitCount = 0;
  let movedCount = 0;
  let typoCount = 0;
  let missCount = 0;
  let displacedCount = 0;

  for (let i = 0; i < primaryTokens.length; i++) {
    const ansTok = primaryTokens[i];
    const acceptable = acceptableAt(i);

    // 1. HIT — equivalent token among unused user words.
    let hitJ = -1;
    for (let j = 0; j < userTokens.length; j++) {
      if (usedUser[j]) continue;
      const u = userTokens[j];
      const matches =
        isEquivalentToken(u, ansTok) ||
        acceptable.some((a) => isEquivalentToken(u, a));
      if (matches) {
        hitJ = j;
        break;
      }
    }
    if (hitJ >= 0) {
      usedUser[hitJ] = true;
      userState[hitJ] = hitJ === i ? "hit" : "moved";
      if (hitJ === i) {
        slots.push("hit");
        hitCount++;
      } else {
        // Word is present but at a different position. Only flag it as a
        // reordering error when the sentence length matches exactly; otherwise
        // the shift is just a side-effect of an omission/insertion, so colour
        // it green (hit) and charge no displaced penalty.
        movedCount++;
        if (countsEqual) {
          slots.push("moved");
          displacedCount++;
        } else {
          slots.push("hit");
        }
      }
      continue;
    }

    // 2. TYPO — close-enough word among unused user words. A pure morphology
    //    slip (e.g. "decide"→"decided") falls through to here via charSim and is
    //    counted as a spelling/形态 error, matching the `typo` label.
    let typoJ = -1;
    for (let j = 0; j < userTokens.length; j++) {
      if (usedUser[j]) continue;
      const u = userTokens[j];
      const sim = Math.max(
        charSim(u, ansTok),
        ...acceptable.map((a) => charSim(u, a)),
      );
      if (sim >= 0.6) {
        typoJ = j;
        break;
      }
    }
    if (typoJ >= 0) {
      usedUser[typoJ] = true;
      userState[typoJ] = "typo";
      slots.push("typo");
      typoCount++;
      continue;
    }

    // 3. MISS — the answer word is not present in the user's input.
    slots.push("miss");
    missCount++;
  }

  // 4. EXTRA — words still unaccounted for (blank boxes do not count).
  let extraCount = 0;
  for (let j = 0; j < userTokens.length; j++) {
    if (userState[j] === "extra") extraCount++;
  }

  const userProvided = userTokens.some((t) => normalize(t));

  return {
    userTokens,
    userState,
    reportUserTokens,
    slots,
    primaryTokens,
    missCount,
    extraCount,
    typoCount,
    displacedCount,
    movedCount,
    hitCount,
    userProvided,
  };
}

/**
 * Grade a learner's translation against one or more acceptable full sentences.
 *
 * Strict, position-aware model for translation drills: missing words, wrong
 * words, displaced words and spelling slips all cost points. This is what the
 * Translation exercise uses.
 */
export function markTranslation(
  userTokensRaw: string[],
  acceptedAnswers: string[],
): MarkingResult {
  const a = alignTokens(userTokensRaw, acceptedAnswers);

  if (a.primaryTokens.length === 0) {
    return {
      score: 0,
      slots: [],
      userTokens: a.reportUserTokens(),
      ...deriveBand(0),
      deductions: [],
    };
  }

  // Degenerate case: the learner wrote nothing at all → total fail.
  if (!a.userProvided) {
    return {
      score: 0,
      slots: a.primaryTokens.map(() => "miss" as SlotState),
      userTokens: a.reportUserTokens(),
      ...deriveBand(0),
      deductions: [],
    };
  }

  // Deductions (independent caps). To avoid double-counting a *substitution*
  // (a wrong word written where a right word should be), split the unmatched
  // answer words (misses) and unmatched user words (extras) into:
  //   - substitution = min(miss, extra)  → one wrong word swapped in
  //   - omission      = miss - substitution → answer word simply absent
  //   - insertion     = extra - substitution → a word the answer doesn't have
  // "错词" charges substitution + insertion; "漏词" charges omission only.
  const substitution = Math.min(a.missCount, a.extraCount);
  const omission = a.missCount - substitution;
  const insertion = a.extraCount - substitution;

  const { score, deductions } = applyDeductions(a, MARKING_RULES);

  return {
    score,
    slots: a.slots,
    userTokens: a.reportUserTokens(),
    ...deriveBand(score),
    deductions,
  };
}

/**
 * Open writing grader — content + grammar, but deliberately lenient.
 *
 * Unlike `markTranslation` (a strict word-for-word drill), free writing rewards
 * communication. This grader therefore reuses the same four deduction
 * categories as the translation grader — missing content, extra rephrasing,
 * word-order and spelling/morphology slips — but with much smaller `per`/cap
 * weights (see `WRITING_RULES`). A learner who covers the model answer's
 * meaning in correct English still scores well; one who ignores the topic or
 * makes many grammar errors loses points proportionally rather than all at
 * once.
 *
 * The returned `userTokens` remaps free-choice words ("extra") to "hit" so the
 * client highlighter only paints genuine grammar errors red, never legitimate
 * synonyms or rephrasings.
 */
export function markWriting(
  userTokensRaw: string[],
  acceptedAnswers: string[],
): MarkingResult {
  const a = alignTokens(userTokensRaw, acceptedAnswers);

  if (a.primaryTokens.length === 0) {
    return {
      score: 0,
      slots: [],
      userTokens: a.reportUserTokens(),
      ...deriveBand(0),
      deductions: [],
    };
  }

  if (!a.userProvided) {
    return {
      score: 0,
      slots: a.primaryTokens.map(() => "miss" as SlotState),
      userTokens: a.reportUserTokens(),
      ...deriveBand(0),
      deductions: [],
    };
  }

  // Content + grammar, but with much lighter weights than the strict
  // translation grader. See `WRITING_RULES` for the per/cap values.
  const { score, deductions } = applyDeductions(a, WRITING_RULES);

  // Free writing: only genuine grammar/spelling slips are painted red. Rephrased
  // words ("extra") and reordered words ("moved") are neutralised to "hit" so
  // the highlighter never flags legitimate rephrasing as an error — the score
  // still reflects those lightly via the deduction breakdown.
  const userTokens = a.reportUserTokens().map((u) => ({
    token: u.token,
    state:
      u.state === "extra" || u.state === "moved"
        ? ("hit" as UserTokenState)
        : u.state,
  }));

  return {
    score,
    slots: a.slots,
    userTokens,
    ...deriveBand(score),
    deductions,
  };
}

// ---------------------------------------------------------------------------
// Sentence-mode translation grading (C1 / C2)
// ---------------------------------------------------------------------------
//
// The exercise has two explicit purposes:
//
//   1. Check the learner's VOCABULARY — did they actually use the words the
//      lesson is teaching? Those words are the exercise's `srsWords` list.
//   2. Check the learner's GRAMMAR — can they build a sentence that carries
//      the meaning, with agreement, articles and tense intact?
//
// So the rubric is three independent components, each with its own cap:
//
//   - target words : share of `srsWords` the learner expressed (any inflection,
//                    synonym, or close spelling). This is the dominant term —
//                    the vocabulary is the point of the exercise.
//   - meaning      : share of the model answer's CONTENT words the learner
//                    covered, order-independent. Catches "used the words but
//                    said something else".
//   - grammar      : high-precision agreement / article / modal checks from
//                    `lib/grammar.ts`. Catches "right words, broken sentence".
//
// Word order is no longer charged separately: at C1/C2 a fronted adverbial is
// a stylistic choice, and the grammar component already covers the structural
// errors that matter. "Extra" words stay free — that is what a paraphrase is
// made of.

export const SENTENCE_RULES = {
  /** Target vocabulary from `srsWords` — the exercise's primary objective. */
  targetWords: { cap: 50, label: "目标词汇" },
  /** Meaning coverage over the model answer's content words. */
  meaning: { cap: 30, label: "句意覆盖" },
  /** Grammar: agreement, articles, modals — see `lib/grammar.ts`. */
  grammar: { cap: 30, label: "语法" },
} as const;

/**
 * Function words that carry no topic meaning. Coverage is measured over the
 * *content* words only — otherwise any English sentence would "cover" a third
 * of the model just by containing "the", "of" and "to", and an unrelated
 * answer would score like a partial paraphrase.
 */
const STOPWORDS = new Set([
  "a", "an", "the", "of", "to", "in", "on", "at", "by", "for", "with", "from",
  "as", "and", "or", "but", "nor", "so", "yet", "that", "this", "these",
  "those", "it", "its", "is", "are", "was", "were", "be", "been", "being",
  "am", "do", "does", "did", "has", "have", "had", "will", "would", "shall",
  "should", "can", "could", "may", "might", "must", "not", "no", "than",
  "then", "there", "their", "they", "them", "he", "she", "his", "her", "him",
  "we", "our", "us", "you", "your", "i", "my", "me", "which", "who", "whom",
  "whose", "what", "when", "where", "why", "how", "if", "into", "onto", "upon",
  "about", "over", "under", "between", "through", "during", "before", "after",
  "above", "below", "up", "down", "out", "off", "again", "further", "once",
  "here", "all", "any", "both", "each", "few", "more", "most", "other", "some",
  "such", "only", "own", "same", "too", "very", "just", "also", "while",
  "because", "although", "though", "since", "until", "unless", "whether",
  "either", "neither", "per", "via", "etc",
]);

function isContentWord(token: string): boolean {
  const n = normalize(token).replace(/[^a-z0-9'-]/g, "");
  return n.length > 1 && !STOPWORDS.has(n);
}

/**
 * Grade a full typed sentence against one or more acceptable model answers.
 *
 * `targetWords` is the exercise's `srsWords` list — the vocabulary the lesson
 * is teaching. When provided, the grade is dominated by whether the learner
 * actually used those words; when omitted (e.g. an exercise with no
 * vocabulary list) the meaning + grammar components still work.
 *
 * Returns the same `MarkingResult` shape as `markTranslation` so the exercise
 * UI, the lesson pipeline and the SRS quality mapping all keep working
 * unchanged. `slots` is empty (there are no per-word boxes in sentence mode);
 * `userTokens` carries the learner's own tokens with their states so a
 * highlighter can still mark typos.
 */
export function markTranslationSentence(
  userText: string,
  acceptedAnswers: string[],
  targetWords: string[] = [],
): MarkingResult {
  const userTokens = tokenize(userText);

  // Nothing typed at all → total fail.
  if (userTokens.length === 0) {
    return {
      score: 0,
      slots: [],
      userTokens: [],
      ...deriveBand(0),
      deductions: [],
      targetWords: checkTargetWords([], targetWords),
      grammarIssues: [],
    };
  }

  // Grade against the best of the accepted answers — a paraphrase may match
  // one alternative far better than the primary, and the learner should get
  // credit for whichever is closest.
  let best: MarkingResult | null = null;
  for (const answer of acceptedAnswers) {
    const candidate = gradeSentenceAgainst(userTokens, answer, targetWords, userText);
    if (!best || candidate.score > best.score) best = candidate;
  }
  if (!best) {
    return {
      score: 0,
      slots: [],
      userTokens: userTokens.map((token) => ({
        token,
        state: "blank" as UserTokenState,
      })),
      ...deriveBand(0),
      deductions: [],
      targetWords: checkTargetWords(userTokens, targetWords),
      grammarIssues: [],
    };
  }
  return best;
}

/** Grade one learner sentence against a single model answer. */
function gradeSentenceAgainst(
  userTokens: string[],
  modelAnswer: string,
  targetWords: string[],
  originalText: string,
): MarkingResult {
  const modelTokens = tokenize(modelAnswer);

  // --- 1. Target vocabulary ------------------------------------------------
  // The exercise's `srsWords` list is the primary objective: did the learner
  // use the words the lesson is teaching? Matching is inflection-tolerant
  // (see lib/target-words.ts) so "integrate" is satisfied by "integrates".
  //
  // When the exercise has no target list, the vocabulary component is not
  // scored and its 50 points are redistributed to meaning (→65) + grammar
  // (→35), so the total still adds up to 100.
  const targets = checkTargetWords(userTokens, targetWords);
  const targetCount = targets.length;
  const usedCount = countTargetsUsed(targets);
  const hasTargets = targetCount > 0;
  const targetPenalty = hasTargets
    ? Math.round((1 - usedCount / targetCount) * SENTENCE_RULES.targetWords.cap)
    : 0;

  // --- 2. Meaning coverage -------------------------------------------------
  // Re-use the shared alignment to find which model words are covered. We only
  // read the aggregate counts; the per-slot states are irrelevant here.
  const a = alignTokens(userTokens, [modelAnswer]);

  // Coverage is measured over the model's CONTENT words only. Function words
  // ("the", "of", "to", …) are shared by almost every English sentence, so
  // counting them would let an unrelated answer look like a partial paraphrase.
  const contentModelTokens = modelTokens.filter(isContentWord);
  const modelCount = Math.max(1, contentModelTokens.length);

  // How many of those content words did the learner express? We count the
  // covered ones by re-checking each model content token against the learner's
  // tokens with the same synonym/lemma-aware equivalence the aligner uses, so
  // the number is independent of position and of any extra paraphrase words.
  let covered = 0;
  const usedUserForCoverage = new Array<boolean>(userTokens.length).fill(false);
  for (const modelTok of contentModelTokens) {
    for (let j = 0; j < userTokens.length; j++) {
      if (usedUserForCoverage[j]) continue;
      const u = userTokens[j];
      const equivalent = isEquivalentToken(u, modelTok);
      const closeEnough = charSim(u, modelTok) >= 0.72;
      if (equivalent || closeEnough) {
        usedUserForCoverage[j] = true;
        covered++;
        break;
      }
    }
  }
  const coverage = Math.min(1, covered / modelCount);

  // Coverage curve: a small proportional gap is free (a faithful paraphrase
  // routinely swaps a couple of words for synonyms), and the penalty grows
  // with the missing fraction so half the ideas missing fails.
  const FREE_MISSING_RATIO = 0.1;
  const missingCount = Math.max(0, modelCount - covered);
  const freeWords = Math.max(1, Math.round(modelCount * FREE_MISSING_RATIO));
  const chargeableMissing = Math.max(0, missingCount - freeWords);
  const chargeableShare = chargeableMissing / Math.max(1, modelCount);
  const meaningCap = hasTargets
    ? SENTENCE_RULES.meaning.cap
    : SENTENCE_RULES.meaning.cap + SENTENCE_RULES.targetWords.cap;
  const meaningPenalty = Math.min(
    meaningCap,
    Math.round(Math.pow(chargeableShare, 1.5) * meaningCap * 2.2),
  );

  // --- 3. Grammar ----------------------------------------------------------
  // Run on the raw sentence (not the token-joined one) so punctuation is
  // preserved. `userText` is the original string passed to the grader.
  const grammarIssues = checkGrammar(originalText);
  const grammarDeduction = hasTargets
    ? grammarPenalty(grammarIssues)
    : Math.min(
        SENTENCE_RULES.grammar.cap + SENTENCE_RULES.targetWords.cap,
        grammarPenalty(grammarIssues) *
          ((SENTENCE_RULES.grammar.cap + SENTENCE_RULES.targetWords.cap) /
            SENTENCE_RULES.grammar.cap),
      );

  // --- 4. Score + breakdown ------------------------------------------------
  const score = Math.max(
    0,
    100 - (targetPenalty + meaningPenalty + grammarDeduction),
  );

  const deductions: MarkingDeduction[] = [];
  if (targetPenalty > 0) {
    deductions.push({
      kind: "missing",
      label: SENTENCE_RULES.targetWords.label,
      count: targetCount - usedCount,
      points: targetPenalty,
    });
  }
  if (meaningPenalty > 0) {
    deductions.push({
      kind: "missing",
      label: SENTENCE_RULES.meaning.label,
      count: missingCount,
      points: meaningPenalty,
    });
  }
  for (const issue of grammarIssues) {
    deductions.push({
      kind: "extra",
      label: issue.label,
      count: 1,
      points: issue.points,
    });
  }

  // Sentence mode has no per-word boxes, so `slots` stays empty. The learner's
  // own tokens keep their states so a highlighter can still mark typos, while
  // "extra" words (legitimate paraphrase) are neutralised to "hit" — they are
  // never an error in this mode.
  const userTokensReported = a.reportUserTokens().map((u) => ({
    token: u.token,
    state:
      u.state === "extra" || u.state === "moved"
        ? ("hit" as UserTokenState)
        : u.state,
  }));

  return {
    score,
    slots: [],
    userTokens: userTokensReported,
    ...deriveBand(score),
    deductions,
    targetWords: targets,
    grammarIssues,
  };
}
