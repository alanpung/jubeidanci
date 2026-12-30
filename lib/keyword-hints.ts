/**
 * Keyword highlighting for the C1/C2 sentence-mode 提示 button.
 *
 * In sentence mode the learner sees a whole Chinese sentence and has to
 * translate it into English. There are no per-word boxes to hang a gloss on,
 * so the hint works the other way round: it marks the *Chinese* words that
 * carry the lesson's target vocabulary, so the learner knows which ideas the
 * English sentence has to express.
 *
 * The target vocabulary (`srsWords`) is stored in English — it is what the
 * grader checks in the learner's answer — while the sentence is Chinese. This
 * module is the bridge: given the Chinese sentence and a list of Chinese
 * glosses for those targets (e.g. "triangulation" → "三角测量"), it returns
 * the character spans of the sentence that should be highlighted.
 *
 * Everything here is pure string work so it can be unit-tested without a DOM.
 */

/** One run of the sentence; `hit` marks a keyword span to highlight. */
export interface HighlightedRun {
  text: string;
  hit: boolean;
}

/** A Chinese gloss that should be looked for in the sentence. */
export interface HintGloss {
  /** The target word the gloss belongs to (English, as authored). */
  word: string;
  /** Chinese rendering(s) of that word, e.g. "三角测量". */
  gloss: string;
}

const CJK = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;

/**
 * Fragments that match far too much of a C1/C2 sentence to be a useful hint.
 * They come from dictionary glosses of grammatical words ("methodological" →
 * "方法的", "sufficient" → "充分的") and would light up ordinary words like
 * 方法 or 充分 instead of the vocabulary the lesson is teaching.
 */
const STOP_FRAGMENTS = new Set([
  "方法", "理论", "使用", "进行", "具有", "成为", "产生", "出现", "存在",
  "显示", "表示", "说明", "认为", "可以", "能够", "需要", "通过", "关于",
  "对于", "根据", "按照", "因为", "所以", "但是", "然而", "而且", "并且",
  "或者", "如果", "虽然", "以及", "同时", "之后", "之前", "之间", "其中",
  "这种", "这些", "那些", "一个", "一种", "一些", "什么", "如何", "为什么",
  "充分", "重要", "不同", "相同", "主要", "基本", "一般", "非常",
  "十分", "完全", "特别", "尤其", "已经", "正在", "将会", "可能", "必须",
  "应该", "不能", "没有", "不是", "就是", "还是", "只是", "不仅", "而且",
  "问题", "情况", "过程", "结果", "方面", "方式", "程度", "范围", "作用",
  "意义", "价值", "特点", "特征", "性质", "状态", "关系", "结构", "内容",
  "形式", "部分", "整体", "系统", "社会", "历史", "文化", "研究", "分析",
]);

/** Split a gloss into the chunks worth searching for. */
function glossParts(gloss: string): string[] {
  return gloss
    .split(/[，,、;；/|（）()【】\[\]「」\s]+/)
    .map((s) => s.replace(/^(?:n|v|vt|vi|adj|adv|a|prep|conj|pron|num|aux)\.\s*/i, "").trim())
    .filter((s) => s.length >= 2 && CJK.test(s));
}

/** Drop the trailing 的/地/得 that dictionary glosses carry for adjectives. */
function stripSuffix(part: string): string {
  const s = part.replace(/[的地得]+$/u, "");
  return s.length >= 2 ? s : part;
}

/**
 * Build the flat list of searchable Chinese fragments from the target-word
 * glosses, longest first so "三角测量法" wins over "三角测量".
 */
export function buildGlossFragments(glosses: HintGloss[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const push = (s: string) => {
    if (s.length >= 2 && CJK.test(s) && !STOP_FRAGMENTS.has(s) && !seen.has(s)) {
      seen.add(s);
      out.push(s);
    }
  };
  for (const g of glosses) {
    for (const part of glossParts(g.gloss)) {
      push(part);
      push(stripSuffix(part));
    }
  }
  return out.sort((a, b) => b.length - a.length);
}

/**
 * Find the character spans in `sentence` that should be highlighted.
 * Overlapping matches are merged; the returned spans are sorted and
 * non-overlapping.
 */
export function findKeywordSpans(sentence: string, glosses: HintGloss[]): Array<[number, number]> {
  if (!sentence || glosses.length === 0) return [];
  const fragments = buildGlossFragments(glosses);
  if (fragments.length === 0) return [];

  const taken = new Array<boolean>(sentence.length).fill(false);
  const spans: Array<[number, number]> = [];

  for (const frag of fragments) {
    let from = 0;
    for (;;) {
      const idx = sentence.indexOf(frag, from);
      if (idx === -1) break;
      const end = idx + frag.length;
      // Skip a match that would overlap something already highlighted.
      let clash = false;
      for (let i = idx; i < end; i++) {
        if (taken[i]) {
          clash = true;
          break;
        }
      }
      if (!clash) {
        for (let i = idx; i < end; i++) taken[i] = true;
        spans.push([idx, end]);
      }
      from = idx + frag.length;
    }
  }

  spans.sort((a, b) => a[0] - b[0]);
  return spans;
}

/** Combine dictionary and contextual matches without producing overlapping runs. */
export function mergeKeywordSpans(
  ...groups: Array<Array<[number, number]>>
): Array<[number, number]> {
  const sorted = groups.flat().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged: Array<[number, number]> = [];
  for (const [start, end] of sorted) {
    const previous = merged[merged.length - 1];
    if (previous && start < previous[1]) {
      previous[1] = Math.max(previous[1], end);
    } else {
      merged.push([start, end]);
    }
  }
  return merged;
}

export function needsContextualHints(
  spans: Array<[number, number]>,
  targetWordCount: number,
): boolean {
  return spans.length < targetWordCount;
}

/** Turn spans into render-ready runs (alternating plain / highlighted text). */
export function buildHighlightedRuns(
  sentence: string,
  spans: Array<[number, number]>,
): HighlightedRun[] {
  if (!sentence) return [];
  if (spans.length === 0) return [{ text: sentence, hit: false }];

  const runs: HighlightedRun[] = [];
  let cursor = 0;
  for (const [start, end] of spans) {
    if (start > cursor) runs.push({ text: sentence.slice(cursor, start), hit: false });
    runs.push({ text: sentence.slice(start, end), hit: true });
    cursor = end;
  }
  if (cursor < sentence.length) runs.push({ text: sentence.slice(cursor), hit: false });
  return runs;
}
