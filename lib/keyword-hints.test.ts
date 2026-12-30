import { describe, expect, test } from "bun:test";
import {
  buildGlossFragments,
  buildHighlightedRuns,
  findKeywordSpans,
  mergeKeywordSpans,
  needsContextualHints,
  type HintGloss,
} from "./keyword-hints";

describe("buildGlossFragments", () => {
  test("drops dictionary POS prefixes and 的/地 suffixes", () => {
    const frags = buildGlossFragments([
      { word: "triangulation", gloss: "n. 三角测量" },
      { word: "empirical", gloss: "a. 经验的" },
    ]);
    expect(frags).toContain("三角测量");
    expect(frags).toContain("经验");
    expect(frags.some((f) => f.includes("n."))).toBe(false);
  });

  test("longest fragments come first", () => {
    const frags = buildGlossFragments([
      { word: "x", gloss: "三角测量法" },
      { word: "y", gloss: "三角" },
    ]);
    expect(frags.indexOf("三角测量法")).toBeLessThan(frags.indexOf("三角"));
  });
});

describe("findKeywordSpans", () => {
  test("finds a keyword in the Chinese sentence", () => {
    const spans = findKeywordSpans("该研究通过三角测量法整合了数据。", [
      { word: "triangulation", gloss: "三角测量法" },
    ]);
    expect(spans).toEqual([[5, 10]]);
  });

  test("keeps an exact target gloss even when it is a common Chinese word", () => {
    const sentence = "这篇论文的核心论点建立在对现有文献批判性重构的基础之上，而非简单的综述。";
    const spans = findKeywordSpans(sentence, [
      { word: "existing", gloss: "a. 存在的, 目前的, 现存的, 现有的" },
      { word: "simple", gloss: "a. 简单的, 普通的, 朴素的" },
    ]);

    expect(spans.map(([start, end]) => sentence.slice(start, end))).toEqual([
      "现有",
      "简单的",
    ]);
  });

  test("merges overlapping candidates instead of double-highlighting", () => {
    const spans = findKeywordSpans("三角测量法很有效。", [
      { word: "a", gloss: "三角测量法" },
      { word: "b", gloss: "三角" },
    ]);
    // "三角测量法" wins; "三角" must not be highlighted a second time.
    expect(spans).toEqual([[0, 5]]);
  });

  test("returns nothing when no gloss occurs", () => {
    expect(
      findKeywordSpans("完全无关的句子。", [{ word: "x", gloss: "三角测量" }]),
    ).toEqual([]);
  });

  test("combines dictionary matches with contextual matches", () => {
    expect(mergeKeywordSpans([[10, 12], [0, 2]], [[1, 4], [6, 8]])).toEqual([
      [0, 4],
      [6, 8],
      [10, 12],
    ]);
  });

  test("requests contextual matches when dictionary coverage is partial", () => {
    expect(needsContextualHints([[0, 2], [4, 6]], 9)).toBe(true);
    expect(needsContextualHints([[0, 2], [4, 6]], 2)).toBe(false);
  });
});

describe("buildHighlightedRuns", () => {
  test("splits the sentence around the span", () => {
    const sentence = "该研究通过三角测量法整合了数据。";
    const runs = buildHighlightedRuns(sentence, [[5, 10]]);
    expect(runs).toEqual([
      { text: "该研究通过", hit: false },
      { text: "三角测量法", hit: true },
      { text: "整合了数据。", hit: false },
    ]);
    expect(runs.map((r) => r.text).join("")).toBe(sentence);
  });

  test("no spans yields one plain run", () => {
    expect(buildHighlightedRuns("句子。", [])).toEqual([
      { text: "句子。", hit: false },
    ]);
  });
});
