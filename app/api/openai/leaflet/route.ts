import {withMembership} from '@/lib/membership/meter';
export const maxDuration = 150;
import { openaiFetch } from "@/app/lib/openaiClient";
import { NextResponse, after } from "next/server";
import {leafletIdentity,leafletIdentityMessages} from '@/app/lib/leaflet-identity';
import {v3Enabled,leafletFromResearch,leafletFromDocument,getMedicineResearch,usableProfile,documentFreshness,recheckVariantDocument} from '@/app/lib/medicine-research';
import {strengthKey} from '@/app/lib/variant-identity';
import {refreshAiConfig} from '@/app/lib/ai-config';
import {claudePreviewEnabled} from '@/app/lib/claude-preview';

const OPENAI_URL = "https://api.openai.com/v1/chat/completions";

async function generate(req: Request) {
  try {
    // Read request body (adds 'lang' support)
    const { originCountry, drugName, drugDosage, lang, selectedProduct } = await req.json();
    const identity=selectedProduct==null?undefined:leafletIdentity(selectedProduct,drugName,originCountry);
    if(selectedProduct!=null&&!identity)return NextResponse.json({error:'INVALID_SELECTED_PRODUCT'},{status:400});
    const language = (lang || "en").trim().toLowerCase();

    // ------------------ ORIGINAL PROMPTS (UNCHANGED) ------------------
    const system = `
You are a knowledgeable and factual medical assistant who writes concise, easy-to-read medicine leaflets for the general public and add indicative price, strength and legal classification.
Close with average selling price.
Return the result as plain JSON with just one key: "leaflet_text".
Do not invent data if unavailable; use "Not specified" instead.
`.trim();

    const user = `
Fetch the official medicine leaflet for ${drugName} sold in ${originCountry}.
`.trim();
    // ------------------------------------------------------------------

    // v3: write the leaflet from the research already saved for this medicine (Haiku, no web search).
    // Null means the saved information was deficient even after one targeted search: the original path below runs.
    let v3Text:string|null=null;
    // Load the per-step model settings before the v3 path; without this the leaflet step silently used the main model.
    await refreshAiConfig();
    // writtenInLanguage: the summary was written directly in the patient's language from the product's own official document, so no translation call follows.
    let writtenInLanguage=false;const started=Date.now();let freshnessIdentity:any=null;
    if(v3Enabled()&&process.env.ANTHROPIC_API_KEY&&typeof drugName==='string'&&typeof originCountry==='string'){
      // The Leaflet function sends a name (and perhaps a strength) but no chosen product. When that points to exactly
      // one variant in the variant list, the same document method is used; nothing is guessed when it does not.
      let documentIdentity:any=identity;
      if(!documentIdentity){
        try{
          const listed=await getMedicineResearch(drugName,originCountry,started+45_000,'variants');
          const typed=(String(drugDosage||'').match(/\d+(?:[.,]\d+)?\s*[a-zµμ%]+/gi)||[]).map(strengthKey);
          const usable=listed.profiles.filter(usableProfile);
          const fits=typed.length?usable.filter((p:any)=>p.apis.length===typed.length&&typed.every(t=>p.apis.some((a:any)=>strengthKey(a.strength)===t))):usable;
          console.info('[Leaflet variant]',{listed:usable.length,typedStrengths:typed.length,fits:fits.length});
          if(fits.length===1){const p:any=fits[0];documentIdentity={productName:p.product_name,country:originCountry,ingredients:p.apis.map((a:any)=>({name:a.name,strength:a.strength})),form:p.form,sources:p.sources};}
        }catch(e:any){console.error('[Leaflet variant failed]',String(e?.message||'').slice(0,160));}
      }
      if(documentIdentity){
        try{v3Text=await leafletFromDocument({identity:documentIdentity,lang:language,deadline:started+100_000});writtenInLanguage=!!v3Text;if(v3Text)freshnessIdentity=documentIdentity;}catch(e:any){console.error('[Leaflet document failed]',String(e?.message||'').slice(0,160));v3Text=null;}
      }
      // Only official documents (owner decision 2026-12-04): once the exact product is known, a summary is written
      // from its own official document or not at all. The search by name remains only when no exact product is known.
      if(!v3Text&&!documentIdentity){
        try{v3Text=await leafletFromResearch({drugName,country:originCountry,identityMessages:leafletIdentityMessages(identity,drugDosage),deadline:started+140_000});}catch(e:any){console.error('[Leaflet v3 failed]',String(e?.message||'').slice(0,160));v3Text=null;}
      }
    }
    // Haiku only (owner decision 2026-12-04): when the summary cannot be prepared from official sources there is
    // no fallback to a larger model; the patient is pointed to the official leaflet instead.
    if(!v3Text&&v3Enabled()&&process.env.ANTHROPIC_API_KEY&&claudePreviewEnabled()){
      console.info('[Leaflet unavailable]',{identity:!!identity,lang:language});
      return NextResponse.json({error:'LEAFLET_UNAVAILABLE'},{status:503,headers:{'Cache-Control':'no-store'}});
    }
    // First pass: generate leaflet as you did before
    const response = v3Text?null:await openaiFetch(OPENAI_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",

      },
      body: JSON.stringify({
        model: "gpt-4o",
        temperature: 0.2,
        seed: 12345,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
          ...leafletIdentityMessages(identity,drugDosage),
        ],
      }),
    });

    const data = response?await response.json():null;
    const raw = v3Text?JSON.stringify({leaflet_text:v3Text}):(data?.choices?.[0]?.message?.content ?? "{}");

    // Extract leaflet_text from the model's JSON (or fallback to raw)
    let leafletText = "No leaflet generated.";
    try {
      leafletText = JSON.parse(raw).leaflet_text ?? raw;
    } catch {
      leafletText = raw;
    }

    // ------------------ SECOND PASS (TRANSLATION) ------------------
    // Only translate when a non-English UI language is requested.
    // We keep section headings in ENGLISH so your frontend formatter can parse
    // sections and replace headings with localized labels.
    if (language !== "en" && !writtenInLanguage && leafletText && leafletText.trim().length > 0) {
      const translatorSystem = `
You are a precise medical translator. Translate the leaflet content into the target language while preserving structure and bullet points.
Do NOT change section headings — keep them in English so they remain detectable by the client formatter.
Keep list bullets using "-" or numbered lists. Do not add extra commentary.
Return JSON with exactly one top-level key: "leaflet_text".
`.trim();

      const translatorUser = `
Target language: ${language}

Translate ONLY the body prose of each section into the target language.
Keep section headings in ENGLISH (e.g., "Active Ingredients", "Uses", "Dosage", "Contraindications", "Warnings", "Precautions", "Side Effects", "Storage", "Legal Classification", "Average Selling Price", "Manufacturer", "Overview", "Description", "Interactions", "Mechanism of Action", "Note", "Disclaimer").

Source leaflet_text:
${leafletText}
`.trim();

      const translateResp = await openaiFetch(OPENAI_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",

        },
        body: JSON.stringify({
          model: "gpt-4o",
          temperature: 0.2,
          messages: [
            { role: "system", content: translatorSystem },
            { role: "user", content: translatorUser },
          ],
        }),
      });

      const tData = await translateResp.json();
      const tRaw = tData?.choices?.[0]?.message?.content ?? "{}";

      try {
        const parsed = JSON.parse(tRaw);
        if (parsed && typeof parsed.leaflet_text === "string") {
          leafletText = parsed.leaflet_text;
        } else {
          // Fallback: if the model returned plain text, use it
          leafletText = tRaw;
        }
      } catch {
        // If not valid JSON, still use the raw translated text
        leafletText = tRaw;
      }
    }
    // ----------------------------------------------------------------

    // "Information checked on": the date the official document was last opened and compared. When that is more than
    // two days old, the saved link is checked again after this response has been sent.
    let checkedAt:string|null=null;
    if(freshnessIdentity){
      try{
        const fresh=await documentFreshness(freshnessIdentity);checkedAt=fresh.checked;
        if(fresh.due)after(async()=>{try{await recheckVariantDocument(freshnessIdentity,Date.now()+60_000);}catch(e:any){console.warn('[Freshness check failed]',String(e?.message||'').slice(0,120));}});
      }catch{/* the leaflet is still returned without a check date */}
    }
    return NextResponse.json({
      leaflet: {
        checked_at: checkedAt,
        medicine_name: drugName,
        country: originCountry,
        dosage_hint: drugDosage || null,
        leaflet_text: (leafletText || "").trim(),
        lang: language,
      },
    });
  } catch (error: any) {
    console.error("Error generating leaflet:", error);
    return NextResponse.json(
      { error: "SERVER_ERROR", details: error.message },
      { status: 500 }
    );
  }
}

export const POST=withMembership(generate,'leaflet');
