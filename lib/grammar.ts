/**
 * Lightweight English grammar checks for sentence-mode translation.
 *
 * The exercise tests two things: whether the learner used the lesson's target
 * vocabulary, and whether they can *construct* the sentence — agreement,
 * articles, tense. Meaning-coverage alone cannot see the second one:
 * "The study integrate quantitative data" and "The study integrates
 * quantitative data" cover the same content words and score the same.
 *
 * This module is a deterministic, offline set of high-precision checks. It is
 * deliberately NOT a parser: every rule below is a pattern that is almost
 * always a genuine error, so charging a small deduction for it is fair. The
 * real grammar judgement belongs to the model-based grader
 * (`/api/grade-writing`); this is the offline floor.
 *
 * Design note — why the subject–verb rule needs a lexicon
 * ------------------------------------------------------
 * A regex over "noun followed by word" cannot tell "the study integrate"
 * (an error) from "the framework lies" (correct) — both are a singular noun
 * followed by a bare-looking token. The rule therefore only fires when the
 * subject is a known singular countable noun AND the following token is a
 * known base-form verb. Everything else is left to the model.
 *
 * Every issue carries a learner-facing Chinese label plus a short English
 * example of the fix, so the result screen can show *what* was wrong rather
 * than just a number.
 */

export interface GrammarIssue {
  /** Stable id — used by the result screen for icon/colour. */
  id: string;
  /** Chinese label shown to the learner, e.g. "主谓不一致". */
  label: string;
  /** Short English hint, e.g. "study → studies". */
  detail?: string;
  /** Points removed for this issue (already capped by the caller). */
  points: number;
}

export const GRAMMAR_PENALTY_PER_ISSUE = 6;
export const GRAMMAR_CAP = 30;

/** Singular countable nouns that are common C1/C2 subjects. */
const SINGULAR_NOUNS = new Set([
  "study", "paper", "article", "author", "researcher", "scholar", "theorist",
  "approach", "framework", "model", "theory", "concept", "argument",
  "review", "analysis", "evidence", "finding", "result", "method", "process",
  "system", "structure", "function", "role", "effect", "factor", "trend",
  "pattern", "outcome", "issue", "perspective", "position", "practice",
  "condition", "feature", "aspect", "element", "component", "distinction",
  "correlation", "variable", "mechanism", "implication", "evaluation",
  "assessment", "interpretation", "explanation", "definition", "claim",
  "assumption", "hypothesis", "paradigm", "discipline", "field", "domain",
  "literature", "critique", "debate", "discourse", "narrative", "account",
  "proposal", "reform", "policy", "programme", "program", "intervention",
  "government", "institution", "organisation", "organization", "community",
  "society", "economy", "market", "industry", "technology", "medium",
  "conclusion", "premise", "thesis", "proposition", "statement", "question",
  "problem", "solution", "answer", "response", "commentary", "reading",
  "text", "passage", "sentence", "word", "phrase", "term", "notion",
  "idea", "view", "opinion", "belief", "value", "principle", "rule",
  "law", "norm", "standard", "criterion", "measure", "metric", "index",
  "ratio", "rate", "level", "degree", "extent", "scale", "range", "scope",
  "context", "setting", "environment", "situation", "case", "example",
  "instance", "sample", "group", "population", "individual", "person",
  "participant", "respondent", "subject", "object", "entity", "unit",
  "part", "whole", "side", "hand", "point", "line", "form", "kind", "type",
  "sort", "class", "category", "set", "series", "number", "amount", "quantity",
  "share", "portion", "section", "chapter", "volume", "edition", "version",
  "change", "shift", "move", "step", "stage", "phase", "period", "moment",
  "time", "day", "year", "decade", "century", "age", "era", "generation",
]);

/** Base-form verbs (infinitive / plural agreement) that are common in C1/C2. */
const BASE_VERBS = new Set([
  "integrate", "suggest", "argue", "show", "reveal", "examine", "fail",
  "make", "provide", "require", "remain", "reflect", "involve", "raise",
  "offer", "present", "use", "include", "contain", "depend", "lie", "hold",
  "apply", "build", "depict", "explore", "compare", "assume", "claim",
  "note", "state", "mean", "exist", "occur", "follow", "become", "seem",
  "allow", "enable", "ensure", "reduce", "improve", "increase", "decrease",
  "enhance", "affect", "shape", "drive", "lead", "rely", "belong", "consist",
  "differ", "vary", "emerge", "persist", "underline", "undermine",
  "oversimplify", "recognise", "recognize", "acknowledge", "highlight",
  "illustrate", "demonstrate", "indicate", "imply", "entail", "constitute",
  "represent", "convey", "express", "describe", "define", "identify",
  "establish", "determine", "assess", "evaluate", "analyse", "analyze",
  "interpret", "explain", "justify", "support", "oppose", "challenge",
  "criticise", "criticize", "defend", "promote", "prevent", "produce",
  "create", "develop", "maintain", "preserve", "transform", "change",
  "operate", "function", "serve", "play", "take", "give", "get", "put",
  "set", "keep", "leave", "find", "think", "know", "say", "tell", "ask",
  "work", "help", "start", "stop", "continue", "begin", "end", "try",
  "need", "want", "like", "love", "hate", "prefer", "choose", "decide",
  "plan", "hope", "wish", "expect", "intend", "propose", "recommend",
  "demand", "risk", "threaten", "promise",
]);

/** 3rd-person singular forms, used to spot "studies integrate"-style errors. */
const THIRD_PERSON = new Set([
  "integrates", "suggests", "argues", "shows", "reveals", "examines",
  "fails", "makes", "provides", "requires", "remains", "reflects",
  "involves", "raises", "offers", "presents", "uses", "includes",
  "contains", "depends", "lies", "holds", "applies", "builds", "depicts",
  "explores", "compares", "assumes", "claims", "notes", "states", "means",
  "exists", "occurs", "follows", "becomes", "seems", "allows", "enables",
  "ensures", "reduces", "improves", "increases", "decreases", "enhances",
  "affects", "shapes", "drives", "leads", "relies", "belongs", "consists",
  "differs", "varies", "emerges", "persists", "underlines", "undermines",
  "oversimplifies", "recognises", "acknowledges", "highlights",
  "illustrates", "demonstrates", "indicates", "implies", "entails",
  "constitutes", "represents", "conveys", "expresses", "describes",
  "defines", "identifies", "establishes", "determines", "assesses",
  "evaluates", "analyses", "analyzes", "interprets", "explains",
  "justifies", "supports", "opposes", "challenges", "criticises",
  "defends", "promotes", "prevents", "produces", "creates", "develops",
  "maintains", "preserves", "transforms", "operates", "functions",
  "serves", "plays", "takes", "gives", "gets", "puts", "sets", "keeps",
  "leaves", "finds", "thinks", "knows", "says", "tells", "asks", "works",
  "helps", "starts", "stops", "continues", "begins", "ends", "tries",
  "needs", "wants", "likes", "loves", "hates", "prefers", "chooses",
  "decides", "plans", "hopes", "wishes", "expects", "intends", "proposes",
  "recommends", "demands", "risks", "threatens", "promises",
]);

/** Plural subjects that take a plural verb despite not ending in -s. */
const PLURAL_SUBJECTS = new Set([
  "data", "people", "children", "men", "women", "critics", "researchers",
  "studies", "findings", "results", "methods", "variables", "effects",
  "implications", "mechanisms", "approaches", "authors", "participants",
  "respondents", "scholars", "theorists", "practitioners",
]);

/** Words that end in -s but are not plural nouns. */
const S_WORDS_NOT_PLURAL = new Set([
  "this", "that", "is", "was", "has", "does", "us", "yes", "his", "its",
  "thus", "plus", "less", "across", "always", "perhaps", "sometimes",
  "towards", "afterwards", "besides", "whereas", "nevertheless",
  "notwithstanding", "nonetheless", "thesis", "analysis", "basis", "crisis",
  "emphasis", "hypothesis", "synthesis", "phenomenon", "status", "corpus",
  "genus", "opus", "series", "species", "means", "news", "physics",
  "economics", "politics", "ethics", "mathematics", "linguistics",
  "statistics", "dynamics", "logistics", "genetics", "semantics",
  "aesthetics", "robotics", "proceedings", "works", "grounds", "regards",
  "thanks", "outskirts", "premises", "belongings", "surroundings",
]);

const MODALS = new Set([
  "can", "could", "may", "might", "must", "shall", "should", "will", "would",
]);

const DETERMINERS_PLURAL = new Set([
  "these", "those", "many", "several", "few", "both", "various", "numerous",
]);
const DETERMINERS_SINGULAR = new Set([
  "this", "that", "each", "every", "another",
]);

/** Adjective suffixes — used to avoid flagging "both timely and rigorous". */
const ADJECTIVE_SUFFIXES = [
  "al", "ic", "ive", "ous", "ful", "less", "able", "ible", "ly", "ant",
  "ent", "ary", "ory", "ish", "like", "ed", "ing",
];

/** Short adjectives that don't carry a recognisable suffix. */
const SHORT_ADJECTIVES = new Set([
  "big", "small", "new", "old", "good", "bad", "high", "low", "long", "short",
  "wide", "narrow", "deep", "fast", "slow", "hard", "soft", "hot", "cold",
  "warm", "cool", "dark", "light", "young", "late", "early", "full", "empty",
  "rich", "poor", "strong", "weak", "real", "true", "false", "free", "open",
  "close", "clear", "main", "key", "major", "minor", "prime", "raw", "whole",
  "same", "other", "own", "such", "few", "many", "more", "most", "less",
  "large", "great", "little", "single", "double", "private", "public",
  "global", "local", "national", "social", "human", "natural", "cultural",
  "political", "economic", "legal", "moral", "physical", "mental", "digital",
  "basic", "simple", "common", "general", "specific", "particular", "recent",
  "current", "modern", "ancient", "traditional", "critical", "central",
  "primary", "secondary", "final", "initial", "total", "overall", "direct",
  "indirect", "positive", "negative", "neutral", "complex", "diverse",
  "various", "numerous", "significant", "important", "relevant", "useful",
  "essential", "necessary", "possible", "impossible", "likely", "unlikely",
  "similar", "different", "distinct", "separate", "independent", "external",
  "internal", "formal", "informal", "verbal", "written", "spoken", "visual",
  "academic", "scientific", "theoretical", "empirical", "practical", "ethical",
]);

function looksAdjective(w: string): boolean {
  if (SHORT_ADJECTIVES.has(w)) return true;
  return ADJECTIVE_SUFFIXES.some(
    (s) => w.endsWith(s) && w.length > s.length + 2,
  );
}

const VOWELS = "aeiou";

function tokenize(s: string): string[] {
  return s.trim().split(/\s+/).filter(Boolean);
}

function bare(token: string): string {
  return token.toLowerCase().replace(/[^a-z'-]/g, "");
}

function looksPlural(w: string): boolean {
  if (S_WORDS_NOT_PLURAL.has(w)) return false;
  if (PLURAL_SUBJECTS.has(w)) return true;
  if (w.length < 3) return false;
  if (w.endsWith("ies")) return true;
  if (
    w.endsWith("ses") ||
    w.endsWith("xes") ||
    w.endsWith("zes") ||
    w.endsWith("ches") ||
    w.endsWith("shes")
  ) {
    return true;
  }
  return w.endsWith("s") && !w.endsWith("ss");
}

/** 3rd-person singular form of a base verb, for the hint string. */
function thirdPerson(verb: string): string {
  if (verb === "be") return "is";
  if (verb === "have") return "has";
  if (verb === "do") return "does";
  if (verb === "go") return "goes";
  if (/[^aeiou]y$/.test(verb)) return verb.slice(0, -1) + "ies";
  if (/(s|x|z|ch|sh)$/.test(verb)) return verb + "es";
  return verb + "s";
}

function isVowelStart(w: string): boolean {
  return VOWELS.includes(w[0] ?? "");
}

/**
 * Run the checks. Returns issues in a stable order; the caller caps the total.
 */
export function checkGrammar(text: string): GrammarIssue[] {
  const issues: GrammarIssue[] = [];
  const tokens = tokenize(text).map(bare);
  if (tokens.length < 2) return issues;

  const push = (id: string, label: string, detail?: string) => {
    if (!issues.some((i) => i.id === id)) {
      issues.push({ id, label, detail, points: GRAMMAR_PENALTY_PER_ISSUE });
    }
  };

  for (let i = 0; i < tokens.length; i++) {
    const w = tokens[i];
    const next = tokens[i + 1];
    const prev = tokens[i - 1];

    // --- 1. "a/an" before a vowel sound, and "an" before a consonant -------
    if ((w === "a" || w === "an") && next) {
      if (w === "a" && isVowelStart(next)) {
        push("article-a-an", "冠词 a/an 误用", `a ${next} → an ${next}`);
      }
      if (
        w === "an" &&
        !isVowelStart(next) &&
        next !== "hour" &&
        next !== "honest"
      ) {
        push("article-an-a", "冠词 a/an 误用", `an ${next} → a ${next}`);
      }
    }

    // --- 2. determiner + plural noun: "a studies", "a quantitative data" ---
    // A singular determiner can never modify a plural noun. Adjectives may sit
    // in between, so look past up to two adjective-looking tokens.
    if (["a", "an", "this", "that", "one", "each", "every"].includes(w)) {
      let k = i + 1;
      let skipped = 0;
      while (
        tokens[k] &&
        looksAdjective(tokens[k]) &&
        !looksPlural(tokens[k]) &&
        skipped < 2
      ) {
        k++;
        skipped++;
      }
      if (tokens[k] && looksPlural(tokens[k])) {
        push("article-plural", "冠词与名词数不一致", `${w} … ${tokens[k]}`);
      }
    }

    // --- 3. determiner / noun number agreement ----------------------------
    if (DETERMINERS_SINGULAR.has(w) && next && looksPlural(next)) {
      push("determiner-plural", "限定词与名词数不一致", `${w} ${next}`);
    }
    if (
      DETERMINERS_PLURAL.has(w) &&
      next &&
      !looksPlural(next) &&
      !S_WORDS_NOT_PLURAL.has(next) &&
      !looksAdjective(next) &&
      next.length > 2 &&
      (SINGULAR_NOUNS.has(next) ||
        next.endsWith("tion") ||
        next.endsWith("ment"))
    ) {
      push("determiner-singular", "限定词与名词数不一致", `${w} ${next}`);
    }

    // --- 4. subject–verb agreement: singular subject + base-form verb ------
    // Fires only when the subject is a *known* singular noun and the verb is a
    // *known* base form, so legitimate academic prose ("the framework lies")
    // is never flagged.
    if (next && SINGULAR_NOUNS.has(w) && BASE_VERBS.has(next) && !MODALS.has(next)) {
      const prevIsDeterminer =
        !prev ||
        [
          "the", "a", "an", "this", "that", "its", "their", "our", "his",
          "her", "my", "each", "every",
        ].includes(prev);
      if (prevIsDeterminer) {
        push(
          "subject-verb",
          "主谓不一致",
          `${w} ${next} → ${w} ${thirdPerson(next)}`,
        );
      }
    }

    // --- 5. plural subject + 3rd-person singular verb ----------------------
    // Only when the plural noun is the *head* of a noun phrase: it must be
    // preceded by a determiner or start the sentence, not by a numeral or a
    // preposition ("between these two theoretical paradigms" is not a subject).
    if (
      next &&
      looksPlural(w) &&
      THIRD_PERSON.has(next) &&
      !["is", "was", "has", "does"].includes(next) &&
      (!prev ||
        ["the", "these", "those", "many", "several", "few", "both", "all",
         "some", "any", "no", "most", "other", "such", "their", "our", "its",
         "his", "her", "my", "your"].includes(prev))
    ) {
      push("subject-verb-plural", "主谓不一致", `${w} ${next}`);
    }

    // --- 6. modal + to ("can to go") and double modal ("will can") ---------
    if (MODALS.has(w) && next === "to") {
      push("modal-to", "情态动词后误用 to", `${w} to`);
    }
    if (MODALS.has(w) && next && MODALS.has(next)) {
      push("double-modal", "情态动词连用", `${w} ${next}`);
    }

    // --- 7. missing determiner at the start of a sentence ------------------
    // "Study shows…" — a bare singular countable noun opening the sentence.
    if (
      i === 0 &&
      SINGULAR_NOUNS.has(w) &&
      next &&
      (THIRD_PERSON.has(next) || next === "is" || next === "was")
    ) {
      push("missing-determiner", "缺少冠词", `${w} → The ${w}`);
    }
  }

  return issues;
}

/** Total deduction for a set of issues, capped. */
export function grammarPenalty(issues: GrammarIssue[]): number {
  return Math.min(GRAMMAR_CAP, issues.length * GRAMMAR_PENALTY_PER_ISSUE);
}
