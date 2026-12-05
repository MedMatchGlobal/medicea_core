export const maxDuration = 60;
import { claudeTranslate } from "@/app/lib/claude-preview";
// app/api/translate/route.ts
import { NextRequest, NextResponse } from "next/server";
import {helperAccess} from '@/lib/membership/helper-access';

// Translation runs on Claude Haiku at medium effort (owner decision, 5 December 2026). The wording below is unchanged.

/**
 * POST body: { text: string, target: string }
 * Returns: { result: string }
 *
 * Preserves formatting (HTML/Markdown, bullet points, line breaks).
 */
export async function POST(req: NextRequest) {
  const denied=await helperAccess(req);if(denied)return denied;
  try {
    const { text, target } = await req.json();

    if (!text || typeof text !== "string" || text.length>4000) {
      return NextResponse.json({ error: "Missing 'text' string" }, { status: 400 });
    }
    if (!target || typeof target !== "string" || target.length>80) {
      return NextResponse.json({ error: "Missing 'target' string" }, { status: 400 });
    }

    const limited=await helperAccess(req,text.length);if(limited)return limited;

    const system =
      "You are a precise technical translator. Preserve all HTML/Markdown, bullets, line breaks, punctuation, numbers, and units. Do not add commentary—return translated text only.";

    const prompt = `Translate the following text into ${target}. Keep any HTML/Markdown exactly as-is.\n\n${text}`;

    const translated=(await claudeTranslate(system,prompt,Date.now()+50_000)).trim();
    if(!translated)return NextResponse.json({ error: 'TRANSLATION_UNAVAILABLE' }, { status: 503 });

    return NextResponse.json({ result: translated });
  } catch (err: any) {
    return NextResponse.json(
      { error: 'TRANSLATION_UNAVAILABLE' },
      { status: 500 }
    );
  }
}
