export const maxDuration = 60;
import { claudeTranslate } from "@/app/lib/claude-preview";
// app/api/translate-json/route.ts
import { NextRequest, NextResponse } from "next/server";
import {helperAccess} from '@/lib/membership/helper-access';

// Translation runs on Claude Haiku at medium effort (owner decision, 5 December 2026). The wording below is unchanged.

// Map short codes to full, unambiguous language names
const LANGUAGE_NAME: Record<string, string> = {
  en: "English",
  it: "Italian",
  fr: "French",
  de: "German",
  es: "Spanish",
  pt: "Portuguese",
  nl: "Dutch",
  af: "Afrikaans",
  ru: "Russian",
  pl: "Polish",
  tr: "Turkish",
  el: "Greek",
  sv: "Swedish",
  no: "Norwegian",
  da: "Danish",
  fi: "Finnish",
  cs: "Czech",
  hu: "Hungarian",
  ro: "Romanian",
  he: "Hebrew",
  ar: "Arabic",
  zh: "Chinese (Simplified)",
  hi: "Hindi",
  ja: "Japanese",
  ko: "Korean",
};

export async function POST(req: NextRequest) {
  const denied=await helperAccess(req);if(denied)return denied;
  try {
    const { data, lang } = await req.json();

    if (!data || typeof data !== "object") {
      return NextResponse.json({ error: "Missing or invalid 'data' object" }, { status: 400 });
    }
    if (!lang || typeof lang !== "string" || lang.length>80) {
      return NextResponse.json({ error: "Missing 'lang' string" }, { status: 400 });
    }

    const targetLanguage =
      LANGUAGE_NAME[lang.toLowerCase()] || // map codes like "it" → "Italian"
      lang; // allow full names already

    const jsonStr = JSON.stringify(data);
    if(jsonStr.length>64000)return NextResponse.json({error:'TRANSLATION_INPUT_TOO_LARGE'},{status:400});

    const limited=await helperAccess(req,jsonStr.length);if(limited)return limited;

    const system =
      "You translate JSON VALUES but must preserve all KEYS exactly as they are. " +
      "Return ONLY valid JSON (no code fences, no explanations). " +
      "Rules: (1) Keep keys unchanged. (2) Translate every string value into the target language. " +
      "(3) Preserve ALL HTML tags and Markdown in values. (4) Preserve units, numbers, and symbols. " +
      "(5) Never add/remove/reorder fields. (6) If a value contains JSON or HTML, keep its structure intact.";

    const user =
      `Target language: ${targetLanguage}\n` +
      "Task: Translate every STRING VALUE in the following JSON object into the target language. " +
      "Keep KEYS as-is. Keep HTML/Markdown intact. Return ONLY JSON.\n\n" +
      jsonStr;

    let content: string = (await claudeTranslate(system,user,Date.now()+55_000,24000)).trim();
    if(!content)return NextResponse.json({ error: 'TRANSLATION_UNAVAILABLE' }, { status: 503 });

    // Strip any accidental code fences
    content = content.replace(/^```(?:json)?\s*/i, "").replace(/```$/i, "").trim();

    let parsed: any;
    try {
      parsed = JSON.parse(content);
    } catch {
      const start = content.indexOf("{");
      const end = content.lastIndexOf("}");
      if (start !== -1 && end > start) {
        const candidate = content.slice(start, end + 1);
        parsed = JSON.parse(candidate);
      } else {
        throw new Error("Model did not return valid JSON.");
      }
    }

    return NextResponse.json({ result: parsed });
  } catch (err: any) {
    return NextResponse.json(
      { error: 'TRANSLATION_UNAVAILABLE' },
      { status: 500 }
    );
  }
}
