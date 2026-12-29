/**
 * Target-word (SRS vocabulary) matching.
 *
 * The C1/C2 translation exercises carry an explicit `srsWords` list — the
 * vocabulary the lesson is actually teaching ("integrate", "triangulation",
 * "validity" …). The grader must check that the learner *used those words*,
 * not just that the sentence covers the model's ideas.
 *
 * A naive string comparison fails here because the lesson stores base forms
 * ("integrate", "conceptual") while the sentence needs inflected ones
 * ("integrates", "conceptually"). This module therefore matches
 * inflection-tolerantly:
 *
 *   - exact / normalised equality, or
 *   - synonym equivalence via the shared synonym table, or
 *   - same stem after stripping a regular inflection suffix
 *     (plural -s, -es, -ies; verb -ed/-ing; adverb -ly; -al/-ally …), or
 *   - a close-enough character similarity for spelling variants
 *     ("operationalisation" ↔ "operationalization").
 *
 * Everything is pure and dependency-free so it can be unit-tested in
 * isolation from the grader.
 */

import { normalize } from "@/lib/similarity";
import { isEquivalentToken } from "@/lib/synonyms";

/** Strips punctuation and lowercases — the token form used for comparison. */
export function normalizeToken(raw: string): string {
  return normalize(raw).replace(/[^a-z0-9'-]/g, "").replace(/^['-]+|['-]+$/g, "");
}

/**
 * Candidate stems for a token, longest first. Covers the regular English
 * inflection families that matter for academic prose; irregular forms
 * ("child"/"children") are left to the synonym table and the similarity floor.
 */
function stems(token: string): string[] {
  const t = token;
  const out: string[] = [];

  const push = (s: string) => {
    if (s.length >= 3 && !out.includes(s)) out.push(s);
  };

  push(t);

  // Plural / 3rd-person singular
  if (t.endsWith("ies") && t.length > 4) push(t.slice(0, -3) + "y");
  if (t.endsWith("es") && t.length > 3) push(t.slice(0, -2));
  if (t.endsWith("s") && !t.endsWith("ss") && t.length > 3) push(t.slice(0, -1));

  // Past / progressive
  if (t.endsWith("ied") && t.length > 4) push(t.slice(0, -3) + "y");
  if (t.endsWith("ed") && t.length > 3) {
    push(t.slice(0, -2));
    push(t.slice(0, -1)); // "integrated" -> "integrate"
  }
  if (t.endsWith("ing") && t.length > 4) {
    push(t.slice(0, -3));
    push(t.slice(0, -3) + "e"); // "integrating" -> "integrate"
  }

  // Adverb / adjective derivation
  if (t.endsWith("ally") && t.length > 6) push(t.slice(0, -4));
  if (t.endsWith("ly") && t.length > 4) push(t.slice(0, -2));
  if (t.endsWith("ically") && t.length > 8) push(t.slice(0, -6));

  // Noun derivation ("integrate" → "integration", "construct" → "construction").
  // -tion/-sion are the most productive academic suffixes; stripping them and
  // the preceding vowel catches integrate/integration without conflating
  // unrelated stems.
  if (t.endsWith("ation") && t.length > 6) {
    push(t.slice(0, -5)); // integrate
    push(t.slice(0, -5) + "e");
  }
  if (t.endsWith("tion") && t.length > 5) {
    push(t.slice(0, -4));
    push(t.slice(0, -4) + "e");
  }
  if (t.endsWith("sion") && t.length > 5) {
    push(t.slice(0, -4));
    push(t.slice(0, -4) + "e");
  }
  if (t.endsWith("ment") && t.length > 5) push(t.slice(0, -4));
  if (t.endsWith("ness") && t.length > 5) push(t.slice(0, -4));

  // -ic / -ical adjectives: "ethnographic" → "ethnograph" so it can meet
  // "ethnography"; the y/i alternation is handled by comparing the stem after
  // dropping a trailing y.
  if (t.endsWith("ical") && t.length > 6) push(t.slice(0, -4));
  if (t.endsWith("ic") && t.length > 4) push(t.slice(0, -2));

  // A silent -e hides the shared stem: "integrate" → "integrat" meets the
  // stem stripped from "integration". Drop the -e for long stems only, so
  // short words ("make"/"making") don't over-match.
  if (t.endsWith("e") && t.length >= 6) push(t.slice(0, -1));

  return out;
}

/** Levenshtein distance, capped early for speed. */
function editDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (Math.abs(m - n) > 3) return 99;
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
 * Does the learner token express the target word?
 *
 * @param userToken  a word the learner actually wrote
 * @param target     an entry from the exercise's `srsWords`
 */
export function matchesTargetWord(userToken: string, target: string): boolean {
  const u = normalizeToken(userToken);
  const t = normalizeToken(target);
  if (!u || !t) return false;

  if (u === t) return true;
  if (isEquivalentToken(u, t)) return true;

  // Shared stem: "integrate" ↔ "integrates" ↔ "integrating", "conceptual" ↔
  // "conceptually", "integration" ↔ "integrate". Require a reasonably long
  // stem so short words ("the" vs "they") never collapse into each other.
  //
  // The stems must be *derived* (at least one side actually stripped a
  // suffix) — otherwise a bare common prefix ("quantitative" / "qualitative"
  // share "quali") would wrongly match.
  const uStems = stems(u);
  const tStems = stems(t);
  for (const us of uStems) {
    for (const ts of tStems) {
      const derived = us !== u || ts !== t;
      if (!derived) continue;
      if (us.length < 4 || ts.length < 4) continue;
      // Compare the longest common prefix after normalising a trailing y → i
      // and dropping a trailing silent e. This lets "ethnograph" meet
      // "ethnographi" and "integrat" meet "integrate".
      const norm = (x: string) => x.replace(/y$/, "i").replace(/e$/, "");
      const a1 = norm(us);
      const b1 = norm(ts);
      const n = Math.min(a1.length, b1.length);
      let k = 0;
      while (k < n && a1[k] === b1[k]) k++;
      if (k === n && k >= 4) return true;
    }
  }

  // A misspelling does NOT count as "used": it must be flagged for the
  // vocabulary check (the learner has to spell the target word). `isTargetTypo`
  // handles that case; here we only accept variants that are *not* typos.
  // British/American -ise/-ize spellings and -our/-or variants are legitimate
  // variants, not slips.
  const ise = (s: string) => s.replace(/iz(e|ed|es|ing|ation)/g, "is$1");
  if (ise(u) === ise(t)) return true;
  if (u.replace(/our/g, "or") === t.replace(/our/g, "or")) return true;

  // Anything else one edit away is a misspelling, not a variant — leave it to
  // `isTargetTypo` so it can be flagged as "attempted but misspelled".
  return false;
}

/**
 * Is `userToken` a spelling slip of `target`? Used to flag a target word that
 * the learner attempted but misspelled — it should not count as "used".
 *
 * Only fires for targets of 6+ characters and a small edit distance, so short
 * words ("data", "bias") never trigger it.
 */
export function isTargetTypo(userToken: string, target: string): boolean {
  const u = normalizeToken(userToken);
  const t = normalizeToken(target);
  if (!u || !t) return false;
  if (u === t) return false;
  if (t.length < 6) return false;
  const d = editDistance(u, t);
  return d > 0 && d <= (t.length >= 10 ? 2 : 1);
}

/** Find the learner token that best expresses `target`, or undefined. */
export function findTargetToken(
  userTokens: string[],
  target: string,
): string | undefined {
  return userTokens.find((tok) => matchesTargetWord(tok, target));
}

/**
 * Find the learner token that matches `target`, preferring the closest
 * spelling. Without this, "qualitative" would match the learner's
 * "quantitative" (same prefix family) instead of the correctly-spelled
 * "qualitative" later in the sentence.
 */
function findBestTargetToken(
  userTokens: string[],
  target: string,
): string | undefined {
  const t = normalizeToken(target);
  let best: string | undefined;
  let bestDist = Infinity;
  for (const tok of userTokens) {
    if (!matchesTargetWord(tok, target)) continue;
    const d = editDistance(normalizeToken(tok), t);
    if (d < bestDist) {
      bestDist = d;
      best = tok;
    }
  }
  return best;
}

export interface TargetWordReport {
  /** The vocabulary item the lesson is teaching (base form, as authored). */
  word: string;
  /** Did the learner use it (any inflection)? */
  used: boolean;
  /** The learner token that matched, when used. */
  matched?: string;
  /** When the learner attempted the word but misspelled it. */
  typo?: string;
}

/**
 * Check a list of target words against the learner's tokens.
 * Order of the input targets is preserved so the UI checklist is stable.
 */
export function checkTargetWords(
  userTokens: string[],
  targets: string[],
): TargetWordReport[] {
  return targets.map((word) => {
    const matched = findBestTargetToken(userTokens, word);
    if (matched) return { word, used: true, matched };
    // Prefer the closest typo candidate, so "qualititive" is reported rather
    // than the correctly-spelled "quantitative" (which is one edit away from
    // "qualitative" and appears earlier in the sentence).
    const t = normalizeToken(word);
    let typo: string | undefined;
    let bestDist = Infinity;
    for (const tok of userTokens) {
      if (!isTargetTypo(tok, word)) continue;
      const d = editDistance(normalizeToken(tok), t);
      if (d < bestDist) {
        bestDist = d;
        typo = tok;
      }
    }
    return typo ? { word, used: false, typo } : { word, used: false };
  });
}

/** Count of distinct targets the learner expressed. */
export function countTargetsUsed(reports: TargetWordReport[]): number {
  return reports.filter((r) => r.used).length;
}
