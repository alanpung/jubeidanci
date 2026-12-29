import { describe, expect, test } from "bun:test";
import {
  markTranslation,
  markTranslationSentence,
  scoreToQuality,
  PASS_LINE,
  type MarkingResult,
} from "./marking";

// ---------------------------------------------------------------------------
// Table-driven test cases for the unified translation grader.
//
// To add a case: append an object to `markingCases`. When it fails, the error
// message prints the label, the input, the accepted answer, the expected vs
// actual score/stars/grade, and the full MarkingResult for debugging.
// ---------------------------------------------------------------------------

interface MarkingCase {
  label: string;
  input: string[];
  answers: string[];
  expected: {
    score?: number;
    stars?: 0 | 1 | 2 | 3;
    grade?: "perfect" | "good" | "pass" | "retry";
    passed?: boolean;
    /** exact slot states, length === answer words */
    slots?: ("hit" | "moved" | "typo" | "miss")[];
  };
}

const markingCases: MarkingCase[] = [
  {
    label: "perfect sentence → 100 / ★★★ / perfect",
    input: ["He", "decided", "to", "change", "jobs", "to", "develop", "his", "career"],
    answers: ["He decided to change jobs to develop his career."],
    expected: { score: 100, stars: 3, grade: "perfect", passed: true },
  },
  {
    label: "fully scrambled (9-word reverse) → 55 / ☆ / retry (displaced cap 45)",
    input: ["career", "his", "develop", "to", "jobs", "change", "to", "decided", "He"],
    answers: ["He decided to change jobs to develop his career."],
    expected: { score: 55, stars: 0, grade: "retry", passed: false },
  },
  {
    // A substitution (wrong word in place of a right one) must NOT be
    // double-counted as both a missing word and an extra word.
    label: "two substituted words → 76 / ★★ / good",
    input: ["He", "decided", "to", "change", "xxx", "to", "develop", "his", "zzz"],
    answers: ["He decided to change jobs to develop his career."],
    expected: { score: 76, stars: 2, grade: "good", passed: true },
  },
  {
    // Dropping one word must not cascade into spurious "displaced" penalties
    // for every word after the gap.
    label: "one omitted word → 88 / ★★ / good",
    input: ["He", "decided", "to", "change", "to", "develop", "his", "career"],
    answers: ["He decided to change jobs to develop his career."],
    expected: { score: 88, stars: 2, grade: "good", passed: true },
  },
  {
    label: "one spelling slip (decide → decided) → 97 / ★★★ / perfect",
    input: ["He", "decide", "to", "change", "jobs", "to", "develop", "his", "career"],
    answers: ["He decided to change jobs to develop his career."],
    expected: { score: 97, stars: 3, grade: "perfect", passed: true },
  },
  {
    label: "one adjacent swap → 84 / ★★ / good",
    input: ["He", "decided", "to", "change", "jobs", "to", "develop", "career", "his"],
    answers: ["He decided to change jobs to develop his career."],
    expected: { score: 84, stars: 2, grade: "good", passed: true },
  },
  {
    // Synonyms must count as a hit and must NOT be penalised by a whole-sentence
    // residual comparison.
    label: "synonym (hope → wish) → 100",
    input: ["I", "hope", "to", "see", "you", "soon"],
    answers: ["I wish to see you soon."],
    expected: { score: 100, stars: 3, grade: "perfect", passed: true },
  },
  {
    label: "empty input → 0 / ☆ / retry",
    input: ["", "", "", "", "", "", "", "", ""],
    answers: ["He decided to change jobs to develop his career."],
    expected: { score: 0, stars: 0, grade: "retry", passed: false },
  },
  {
    // Phrasal variants across alternative answers must both count as hits.
    label: "phrasal variant (get up ↔ wake up) → 100",
    input: ["I", "wake", "up", "at", "seven"],
    answers: ["I get up at seven.", "I wake up at seven."],
    expected: { score: 100, stars: 3, grade: "perfect", passed: true },
  },
  {
    label: "two insertion words (no omissions) → 76 / ★★ / good",
    input: ["He", "decided", "to", "change", "jobs", "to", "develop", "his", "career", "now", "daily"],
    answers: ["He decided to change jobs to develop his career."],
    expected: { score: 76, stars: 2, grade: "good", passed: true },
  },
];

function failMsg(c: MarkingCase, field: string, expected: unknown, actual: unknown, full: MarkingResult): string {
  return [
    "",
    `  Case:     "${c.label}"`,
    `  Input:    ${JSON.stringify(c.input)}`,
    `  Answer:   ${JSON.stringify(c.answers)}`,
    `  Field:    ${field}`,
    `  Expected: ${JSON.stringify(expected)}`,
    `  Actual:   ${JSON.stringify(actual)}`,
    `  Full:     ${JSON.stringify(full)}`,
    "",
  ].join("\n");
}

describe("markTranslation", () => {
  for (const c of markingCases) {
    test(c.label, () => {
      const r = markTranslation(c.input, c.answers);
      const e = c.expected;

      if (e.score !== undefined && r.score !== e.score) {
        throw new Error(failMsg(c, "score", e.score, r.score, r));
      }
      if (e.stars !== undefined && r.stars !== e.stars) {
        throw new Error(failMsg(c, "stars", e.stars, r.stars, r));
      }
      if (e.grade !== undefined && r.grade !== e.grade) {
        throw new Error(failMsg(c, "grade", e.grade, r.grade, r));
      }
      if (e.passed !== undefined && r.passed !== e.passed) {
        throw new Error(failMsg(c, "passed", e.passed, r.passed, r));
      }
      if (e.slots !== undefined) {
        expect(r.slots, failMsg(c, "slots", e.slots, r.slots, r)).toEqual(e.slots);
      }

      // Invariant: slots always line up with the primary answer word count.
      const answerWords = c.answers[0].trim().split(/\s+/).filter(Boolean).length;
      expect(r.slots.length, `slots.length ${r.slots.length} != ${answerWords}`).toBe(answerWords);
      // Invariant: score stays within [0, 100].
      expect(r.score).toBeGreaterThanOrEqual(0);
      expect(r.score).toBeLessThanOrEqual(100);
    });
  }

  test("scoreToQuality maps bands onto SM-2 quality 0–5", () => {
    expect(scoreToQuality(100)).toBe(5);
    expect(scoreToQuality(90)).toBe(5);
    expect(scoreToQuality(89)).toBe(4);
    expect(scoreToQuality(75)).toBe(4);
    expect(scoreToQuality(74)).toBe(3);
    expect(scoreToQuality(PASS_LINE)).toBe(3);
    expect(scoreToQuality(PASS_LINE - 1)).toBe(1);
    expect(scoreToQuality(0)).toBe(1);
  });

  test("a fully correct answer yields no deductions", () => {
    const r = markTranslation(
      ["I", "wake", "up", "at", "seven"],
      ["I get up at seven.", "I wake up at seven."],
    );
    expect(r.deductions).toEqual([]);
    expect(r.score).toBe(100);
  });

  test("deductions report distinct kinds without double-counting substitutions", () => {
    const r = markTranslation(
      ["He", "decided", "to", "change", "xxx", "to", "develop", "his", "zzz"],
      ["He decided to change jobs to develop his career."],
    );
    // Only one "extra" deduction for the two wrong words — no "missing" line.
    expect(r.deductions).toHaveLength(1);
    expect(r.deductions[0].kind).toBe("extra");
    expect(r.deductions[0].count).toBe(2);
    expect(r.deductions[0].points).toBe(24);
  });
});

// ---------------------------------------------------------------------------
// Sentence-mode grader (C1 / C2)
//
// The exercise has two purposes: check the learner USED the target vocabulary
// (`srsWords`) and check they can CONSTRUCT the sentence (grammar). The rubric
// is three components — target words (50), meaning coverage (30), grammar (30).
// ---------------------------------------------------------------------------

describe("markTranslationSentence (C1/C2 sentence mode)", () => {
  const MODEL =
    "The study integrates quantitative, qualitative and ethnographic data through triangulation to enhance the validity of its conclusions.";
  const TARGETS = [
    "integrate",
    "quantitative",
    "qualitative",
    "ethnographic",
    "triangulation",
    "enhance",
    "validity",
    "conclusion",
  ];

  test("an exact answer scores 100 with no deductions", () => {
    const r = markTranslationSentence(MODEL, [MODEL], TARGETS);
    expect(r.score).toBe(100);
    expect(r.passed).toBe(true);
    expect(r.deductions).toEqual([]);
    expect(r.targetWords?.every((t) => t.used)).toBe(true);
    expect(r.grammarIssues).toEqual([]);
  });

  test("every target word is reported individually", () => {
    const r = markTranslationSentence(MODEL, [MODEL], TARGETS);
    expect(r.targetWords).toHaveLength(TARGETS.length);
    expect(r.targetWords?.map((t) => t.word)).toEqual(TARGETS);
  });

  test("an inflected form of a target word counts as used", () => {
    const r = markTranslationSentence(MODEL, [MODEL], TARGETS);
    // "integrate" is satisfied by "integrates", "conclusion" by "conclusions"
    const integrate = r.targetWords?.find((t) => t.word === "integrate");
    const conclusion = r.targetWords?.find((t) => t.word === "conclusion");
    expect(integrate?.used).toBe(true);
    expect(integrate?.matched).toBe("integrates");
    expect(conclusion?.used).toBe(true);
  });

  test("a misspelled target word is not counted as used, but is flagged as a typo", () => {
    const r = markTranslationSentence(
      "The study integrates quantitative, qualititive and ethnographic data through triangulation to enhance the validity of its conclusions.",
      [MODEL],
      TARGETS,
    );
    const qualitative = r.targetWords?.find((t) => t.word === "qualitative");
    expect(qualitative?.used).toBe(false);
    expect(qualitative?.typo).toBe("qualititive");
    expect(r.score).toBeLessThan(100);
    expect(r.passed).toBe(true);
  });

  test("dropping target words costs the vocabulary component", () => {
    const r = markTranslationSentence(
      "The study integrates quantitative and qualitative data.",
      [MODEL],
      TARGETS,
    );
    expect(r.passed).toBe(false);
    expect(r.targetWords?.filter((t) => t.used).length).toBeLessThan(4);
    const vocab = r.deductions.find((d) => d.label === "目标词汇");
    expect(vocab).toBeDefined();
    expect(vocab!.points).toBeGreaterThan(0);
  });

  test("correct target words but broken grammar loses grammar points", () => {
    const r = markTranslationSentence(
      "The study integrate quantitative, qualitative and ethnographic data through triangulation to enhance the validity of its conclusions.",
      [MODEL],
      TARGETS,
    );
    expect(r.grammarIssues?.some((g) => g.id === "subject-verb")).toBe(true);
    expect(r.score).toBeLessThan(100);
    // Still passes: the vocabulary and meaning are right, only agreement slipped.
    expect(r.passed).toBe(true);
  });

  test("an article error is detected", () => {
    const r = markTranslationSentence(
      "The study integrates a quantitative data through triangulation.",
      [MODEL],
      TARGETS,
    );
    expect(r.grammarIssues?.some((g) => g.id === "article-plural")).toBe(true);
  });

  test("a modal + to error is detected", () => {
    const r = markTranslationSentence(
      "The study can to integrate quantitative data.",
      [MODEL],
      TARGETS,
    );
    expect(r.grammarIssues?.some((g) => g.id === "modal-to")).toBe(true);
  });

  test("a faithful paraphrase still passes", () => {
    const r = markTranslationSentence(
      "The study combines quantitative, qualitative and ethnographic data through triangulation to improve the validity of its conclusions.",
      [MODEL],
      TARGETS,
    );
    expect(r.passed).toBe(true);
    expect(r.score).toBeGreaterThanOrEqual(75);
  });

  test("a fronted adverbial is not penalised", () => {
    const r = markTranslationSentence(
      "Through triangulation, the study integrates quantitative, qualitative and ethnographic data to enhance the validity of its conclusions.",
      [MODEL],
      TARGETS,
    );
    expect(r.passed).toBe(true);
    expect(r.score).toBeGreaterThanOrEqual(90);
  });

  test("an unrelated sentence scores near zero", () => {
    const r = markTranslationSentence(
      "The weather in Beijing is very nice today and I like it.",
      [MODEL],
      TARGETS,
    );
    expect(r.passed).toBe(false);
    expect(r.score).toBeLessThan(50);
    expect(r.targetWords?.every((t) => !t.used)).toBe(true);
  });

  test("empty input scores 0 and fails", () => {
    const r = markTranslationSentence("", [MODEL], TARGETS);
    expect(r.score).toBe(0);
    expect(r.passed).toBe(false);
    expect(r.slots).toEqual([]);
  });

  test("sentence mode never emits per-word slots", () => {
    const r = markTranslationSentence(MODEL, [MODEL], TARGETS);
    expect(r.slots).toEqual([]);
  });

  test("picks the best-matching accepted answer", () => {
    const r = markTranslationSentence(
      "Pluralism recognises irreducible conflicts between values.",
      [
        "The weather is nice today.",
        "Pluralism acknowledges irreducible conflicts between values.",
      ],
      ["pluralism", "irreducible", "conflict", "value"],
    );
    expect(r.passed).toBe(true);
  });

  test("without a target list the meaning and grammar components still work", () => {
    const good = markTranslationSentence(
      "Liberty is the absence of arbitrary interference.",
      ["Liberty is absence of arbitrary interference."],
    );
    expect(good.passed).toBe(true);
    const bad = markTranslationSentence(
      "The government passed a new tax law last week.",
      ["Liberty is absence of arbitrary interference."],
    );
    expect(bad.passed).toBe(false);
  });
});
