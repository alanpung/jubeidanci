import { generateObject } from "ai";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getModel } from "@/lib/ai/models";
import { getBundledWords } from "@/lib/words";

const wordsSchema = z.array(z.string().min(1).max(120)).min(1).max(40);
const requestSchema = z.object({
  sentence: z.string().min(1).max(500),
  answer: z.string().min(1).max(2000),
  targetWords: z.array(z.string().min(1).max(120)).min(1).max(40),
});

const responseSchema = z.object({
  matches: z.array(
    z.object({
      word: z.string(),
      phrase: z.string(),
    }),
  ),
});

export async function GET(request: NextRequest) {
  const parsed = wordsSchema.safeParse(request.nextUrl.searchParams.getAll("word"));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid translation hint words" }, { status: 400 });
  }

  const words = await getBundledWords("en");
  const dictionary = new Map(
    words.map((entry) => [entry.word.toLowerCase(), entry.definition_zh ?? ""]),
  );
  const glosses = parsed.data.flatMap((word) => {
    const gloss = dictionary.get(word.toLowerCase())?.trim();
    return gloss ? [{ word, gloss }] : [];
  });
  return NextResponse.json({ glosses });
}

export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid translation hint request" }, { status: 400 });
  }

  const { sentence, answer, targetWords } = parsed.data;
  try {
    const { object } = await generateObject({
      model: getModel("gemini-3.5-flash"),
      schema: responseSchema,
      prompt: `Match the English target vocabulary to exact Chinese phrases in the source sentence.

Return one match only when the phrase expresses that target word in this sentence's context. Each phrase must be copied verbatim from the source sentence; do not invent or paraphrase Chinese text. Omit targets that have no clear corresponding phrase. Do not return general function words.

Chinese source sentence: ${sentence}
Reference English translation: ${answer}
Target vocabulary: ${JSON.stringify(targetWords)}`,
    });

    const allowedWords = new Set(targetWords.map((word) => word.toLowerCase()));
    const matches = object.matches.filter(
      ({ word, phrase }) =>
        allowedWords.has(word.toLowerCase()) &&
        phrase.length >= 2 &&
        sentence.includes(phrase),
    );
    return NextResponse.json({ matches });
  } catch (error) {
    console.error("Failed to generate contextual translation hints:", error);
    return NextResponse.json(
      { error: "Contextual translation hints are unavailable" },
      { status: 503 },
    );
  }
}
