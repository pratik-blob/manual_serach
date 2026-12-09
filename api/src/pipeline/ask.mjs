import { proOnlyGate } from "./gate.mjs";
import { buildIndex, search, isVagueQuery } from "./retrieve.mjs";
import { verifyCitation } from "./verify.mjs";
import { answerFromPages, generalAdviceWhenMissing, llmAvailable } from "./llm.mjs";
import { shapeRetrievalAnswer, isChartHeavy } from "./shape.mjs";

export function pagesForManual(db, manualId) {
  return db.prepare("SELECT page, text FROM chunks WHERE manual_id = ? ORDER BY page").all(manualId);
}

const indexCache = new Map();
const INDEX_CACHE_MAX = 30;

function manualIndex(db, manualId) {
  const hit = indexCache.get(manualId);
  if (hit) return hit;
  const pages = db.prepare("SELECT page, text, embedding FROM chunks WHERE manual_id = ? ORDER BY page")
    .all(manualId)
    .map((r) => {
      let embedding = null;
      try { embedding = r.embedding ? JSON.parse(r.embedding) : null; } catch {}
      return { page: r.page, text: r.text, embedding };
    });
  const entry = { pages, index: buildIndex(pages) };
  indexCache.set(manualId, entry);
  if (indexCache.size > INDEX_CACHE_MAX) indexCache.delete(indexCache.keys().next().value);
  return entry;
}

function tagFromText(text) {
  if (/caution|warning|do not|turn off|unplug|never|not from|manual did not/i.test(text)) return "warning";
  if (/press|select|set|check|clean|turn|use|operate|replace batteries|wait/i.test(text)) return "instruction";
  return "info";
}

function normalizeGeneralSteps(rawSteps = []) {
  return (rawSteps || [])
    .map((st) => {
      const text = String(st.text || "").trim();
      if (!text) return null;
      const tag = ["warning", "instruction", "info"].includes(st.tag) ? st.tag : tagFromText(text);
      const detail = String(st.detail || "").trim() || undefined;
      return { text, detail, tag, page: null, fromManual: false };
    })
    .filter(Boolean)
    .slice(0, 6);
}

async function notInManualWithOptionalGemini({ model, question, manualId, reason }) {
  const base = {
    status: "not_found",
    headline: "Not in this manual",
    summary: reason,
    message: reason,
    model,
    manualId,
    fromManual: false,
  };

  if (!llmAvailable()) return base;

  try {
    const raw = await generalAdviceWhenMissing({ model, question });
    const disclaimerRe = /not (found )?in (this|your|the) (linked )?manual|not verified against|general AI suggestions? only|rather than exact model/i;
    const steps = normalizeGeneralSteps(raw.steps)
      .filter((s) => !disclaimerRe.test(s.text) && !(s.detail && disclaimerRe.test(s.detail)));
    let summary = String(raw.summary || reason).trim();
    // Keep the "not in manual" idea once in the UI banner; strip it from the body copy.
    summary = summary
      .replace(/^[^.]*(linked manual did not cover|manual did not cover|not found in (this|your) manual)[^.]*\.\s*/i, "")
      .trim() || reason;
    const status = raw.status === "pro_only" ? "pro_only" : "not_found";
    return {
      status,
      headline: raw.headline || (status === "pro_only" ? "Needs a technician — not in this manual" : "Not in this manual"),
      summary,
      detail: String(raw.detail || "").trim() || undefined,
      message: reason,
      steps: steps.slice(0, 6),
      model,
      manualId,
      fromManual: false,
      generalAdvice: true,
      llm: true,
      modelUsed: raw._modelUsed,
      warning: "Not from your manual — general AI tips only.",
    };
  } catch (err) {
    console.warn("[ask] general Gemini advice failed:", err.message);
    return { ...base, llmError: err.message };
  }
}

export async function askAboutManual(db, { model, question, manualId, useLlm = true }) {
  const gate = proOnlyGate(question);
  const { pages, index } = manualIndex(db, manualId);
  if (!pages.length) {
    return notInManualWithOptionalGemini({
      model,
      question,
      manualId,
      reason: "This appliance does not have searchable manual pages yet. Upload a PDF or pick a model with a linked manual.",
    });
  }

  if (isVagueQuery(question) && !gate.blocked) {
    return {
      status: "not_found",
      headline: "Need a bit more detail",
      message: "Tell us what you see or hear — for example “indoor light blinks 3 times”, “not cooling”, or “remote not responding”.",
      summary: "Tell us what you see or hear — for example “indoor light blinks 3 times”, “not cooling”, or “remote not responding”.",
      model,
      manualId,
    };
  }

  const hits = search(index, question, 8);
  const hitPages = hits
    .map((h) => {
      const p = pages.find((x) => x.page === h.page);
      return { page: h.page, score: h.score, text: p?.text || "", matched: h.matched, of: h.of };
    })
    .filter((p) => p.text && !isChartHeavy(p.text));

  if (gate.blocked) {
    const cautionHits = search(index, "before servicing turn off remote breaker unplug", 5)
      .map((h) => {
        const p = pages.find((x) => x.page === h.page);
        return { page: h.page, score: h.score, text: p?.text || "" };
      })
      .filter((p) => p.text && !isChartHeavy(p.text));
    const safe = shapeRetrievalAnswer("before servicing turn off breaker", cautionHits);
    const cautionSteps = (safe?.steps || [])
      .filter((s) => s.tag === "warning" || /turn off|breaker|unplug|remote|before servicing/i.test(s.text))
      .slice(0, 2)
      .map((s) => ({ ...s, tag: "warning" }));
    return {
      status: "pro_only",
      safety: "pro_only",
      headline: "This needs a licensed technician",
      message: "This topic involves parts or work that should only be done by a trained technician. No repair steps are shown.",
      summary: "This topic involves parts or work that should only be done by a trained technician. No repair steps are shown.",
      gateTerm: gate.gateTerm,
      model,
      steps: cautionSteps,
      referencePages: cautionHits.map((p) => p.page).slice(0, 3),
      citations: cautionSteps.map((s) => ({ page: s.page, quote: s.quote })),
      fromManual: true,
    };
  }

  if (!hitPages.length) {
    return notInManualWithOptionalGemini({
      model,
      question,
      manualId,
      reason: "We could not find clear instructions in this manual that match your question.",
    });
  }

  // Prefer Gemini when configured; fall back to shaped retrieval if it fails.
  if (useLlm && llmAvailable()) {
    try {
      const llmPages = hitPages.slice(0, 6).map(({ page, text }) => ({ page, text: text.slice(0, 4000) }));
      const raw = await answerFromPages({ model, question, pages: llmPages });

      if (raw.status === "not_found") {
        return notInManualWithOptionalGemini({
          model,
          question,
          manualId,
          reason: "The linked manual pages do not clearly answer this question.",
        });
      }

      const steps = [];
      let droppedUnverified = 0;
      for (const st of raw.steps || []) {
        const v = verifyCitation(pages, st.page, st.quote);
        if (v.ok) {
          const tag = ["warning", "instruction", "info"].includes(st.tag)
            ? st.tag
            : tagFromText(st.text);
          const detail = String(st.detail || "").trim();
          steps.push({
            text: String(st.text || "").trim(),
            detail: detail || undefined,
            page: st.page,
            quote: st.quote,
            tag,
            verified: v,
            fromManual: true,
          });
        } else droppedUnverified++;
      }

      const answerDetail = String(raw.detail || "").trim() || undefined;

      if ((raw.status === "found" || raw.status === "pro_only") && steps.length === 0) {
        const shaped = shapeRetrievalAnswer(question, hitPages);
        if (shaped) {
          return {
            ...shaped,
            status: raw.status === "pro_only" ? "pro_only" : shaped.status,
            headline: raw.headline || shaped.headline,
            summary: raw.summary || shaped.summary,
            detail: answerDetail || shaped.detail,
            message: raw.status === "pro_only"
              ? (raw.summary || "This needs a licensed technician. No repair steps are shown.")
              : shaped.message,
            model,
            manualId,
            droppedUnverified,
            llm: "unverified_fallback",
            modelUsed: raw._modelUsed,
            fromManual: true,
          };
        }
        if (raw.status === "pro_only") {
          return {
            status: "pro_only",
            headline: raw.headline || "This needs a licensed technician",
            summary: raw.summary,
            detail: answerDetail,
            message: raw.summary || "No repair steps are shown for safety.",
            steps: [],
            model,
            manualId,
            llm: true,
            modelUsed: raw._modelUsed,
            fromManual: true,
          };
        }
        return notInManualWithOptionalGemini({
          model,
          question,
          manualId,
          reason: "A possible manual answer could not be verified against the pages, so it was not shown as manual guidance.",
        });
      }

      return {
        status: raw.status || "found",
        headline: raw.headline,
        summary: raw.summary,
        detail: answerDetail,
        message: raw.status === "pro_only" ? (raw.summary || "No repair steps are shown for safety.") : undefined,
        steps,
        droppedUnverified,
        model,
        manualId,
        pagesRead: hitPages.map((p) => p.page),
        llm: true,
        modelUsed: raw._modelUsed,
        fromManual: true,
      };
    } catch (err) {
      console.warn("[ask] Gemini failed, using retrieval shape:", err.message);
      const shaped = shapeRetrievalAnswer(question, hitPages);
      if (shaped) return { ...shaped, model, manualId, llmError: err.message, fromManual: true };
      return notInManualWithOptionalGemini({
        model,
        question,
        manualId,
        reason: "We could not build a verified answer from the manual pages for this question.",
      });
    }
  }

  const shaped = shapeRetrievalAnswer(question, hitPages);
  if (!shaped) {
    return notInManualWithOptionalGemini({
      model,
      question,
      manualId,
      reason: "Matching pages look like charts or tables, not clear instructions we can show from the manual.",
    });
  }

  return { ...shaped, model, manualId, fromManual: true };
}
