export function llmAvailable() {
  return Boolean(process.env.GEMINI_API_KEY?.trim());
}

function modelCandidates() {
  // New API keys are steered to 3.x flash-lite; older 2.5 flash ids often 404 for new users.
  const preferred = (process.env.GEMINI_MODEL || "gemini-3.5-flash-lite").trim();
  const extras = [
    "gemini-3.5-flash-lite",
    "gemini-3.1-flash-lite",
    "gemini-flash-lite-latest",
    "gemini-3.5-flash",
  ];
  return [...new Set([preferred, ...extras].filter(Boolean))];
}

async function sleep(ms) {
  await new Promise((r) => setTimeout(r, ms));
}

async function generateOnce({ key, modelName, prompt, timeoutMs = 20000 }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${encodeURIComponent(key)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.2,
          responseMimeType: "application/json",
        },
      }),
    });
    const body = await res.text().catch(() => "");
    if (!res.ok) {
      const err = new Error(`Gemini HTTP ${res.status}: ${body.slice(0, 280)}`);
      err.status = res.status;
      err.body = body;
      throw err;
    }
    const data = JSON.parse(body);
    const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text).join("") || "{}";
    const cleaned = text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
    return JSON.parse(cleaned);
  } catch (err) {
    if (err.name === "AbortError") {
      const timeoutErr = new Error(`Gemini timeout after ${timeoutMs}ms (${modelName})`);
      timeoutErr.status = 408;
      throw timeoutErr;
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export async function answerFromPages({ model, question, pages }) {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key) throw new Error("GEMINI_API_KEY not set");

  const context = pages.map((p) => `--- Page ${p.page} ---\n${p.text}`).join("\n\n");
  const prompt = `You help homeowners with appliance manuals. Answer ONLY from the manual pages below.

Appliance model: ${model}
Homeowner question: ${question}

Hard rules:
- Use ONLY these pages. Never invent parts, settings, codes, or steps.
- If the pages do not clearly answer the question, return status "not_found".
- If the fix needs a licensed tech (refrigerant/gas, compressor, electrical board, fuse, opening sealed panels, high voltage, replacing motors), return status "pro_only".
- For "pro_only", still explain what the symptom/code means, why it matters, and any safety note from the pages — no repair procedure.
- Ignore charts, NC curves, octave-band tables, capacity-correction graphs, wiring pin dumps, and raw number tables. Do not quote those as steps.
- Prefer remote-control, mode, temperature, filter, indicator-light, and reset guidance a homeowner can do safely.
- Focus tightly on the question. If they ask about a 3-time flash, do not list unrelated 1/2/6/7-time flashes.
- Be detailed when the manual has detail: explain what is happening, what to try, expected result, and when to stop/call a tech.
- Write clear homeowner language. One main action per step; put extra explanation in that step's "detail".
- Every step MUST include:
  - "text": clear action or note (1 sentence)
  - "detail": optional 1-2 sentences with context from the same page (what it means / what to expect). Omit if nothing useful.
  - "tag": "instruction" | "warning" | "info"
  - "page": page number from the source
  - "quote": 8+ consecutive words copied exactly from that page (enough to verify)
- Return 3 to 7 steps when the pages support it. Put warnings first when present.
- headline: short result title
- summary: 2-4 sentences covering cause/meaning + what to do next
- detail: optional longer plain-language explanation (2-5 sentences) using only page facts; omit if summary is enough

Return JSON only:
{"status":"found"|"not_found"|"pro_only","headline":"...","summary":"...","detail":"...","steps":[{"text":"...","detail":"...","tag":"instruction"|"warning"|"info","page":N,"quote":"..."}]}

Manual pages:
${context}`;

  const models = modelCandidates();
  let lastErr;
  for (const modelName of models) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const raw = await generateOnce({ key, modelName, prompt });
        raw._modelUsed = modelName;
        return raw;
      } catch (err) {
        lastErr = err;
        const status = err.status || 0;
        const retryable = status === 429 || status === 503 || status === 500 || status === 408;
        const unavailable = status === 404;
        if (unavailable) break;
        if (retryable && attempt < 1) {
          await sleep(500);
          continue;
        }
        if (retryable || unavailable) break;
        throw err;
      }
    }
  }
  throw lastErr || new Error("Gemini request failed");
}

async function generateJson(prompt) {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key) throw new Error("GEMINI_API_KEY not set");
  const models = modelCandidates();
  let lastErr;
  for (const modelName of models) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const raw = await generateOnce({ key, modelName, prompt });
        raw._modelUsed = modelName;
        return raw;
      } catch (err) {
        lastErr = err;
        const status = err.status || 0;
        const retryable = status === 429 || status === 503 || status === 500 || status === 408;
        const unavailable = status === 404;
        if (unavailable) break;
        if (retryable && attempt < 1) {
          await sleep(500);
          continue;
        }
        if (retryable || unavailable) break;
        throw err;
      }
    }
  }
  throw lastErr || new Error("Gemini request failed");
}

/**
 * When the linked manual has no matching answer, ask Gemini for cautious
 * general homeowner tips — clearly marked as NOT from the manual.
 */
export async function generalAdviceWhenMissing({ model, question }) {
  const prompt = `The homeowner's appliance manual did NOT contain an answer to their question.
Give careful GENERAL guidance only. This is NOT from their manual.

Appliance model (may be incomplete): ${model}
Question: ${question}

Hard rules:
- Do NOT repeat “not in the manual” in summary or steps — the app already shows that once.
- Prefer safe homeowner checks only: power, remote batteries, mode/temp settings, filters, clear airflow, outdoor unit obstructed, wait/reset, when to call a tech.
- NEVER give refrigerant/gas, compressor, board, fuse, wiring, motor replacement, or panel-opening repair steps.
- If the topic is clearly technician-only, status = "pro_only" with warnings only.
- Otherwise status = "general".
- Put a practical warning first only if safety matters (not a “not in manual” disclaimer).
- 2 to 5 short steps. Use tags warning|instruction|info. No page numbers.
- summary: 2-3 sentences of useful guidance (no disclaimer preamble).
- detail: optional extra explanation.

Return JSON only:
{"status":"general"|"pro_only","headline":"...","summary":"...","detail":"...","steps":[{"text":"...","detail":"...","tag":"warning"|"instruction"|"info"}]}`;

  return generateJson(prompt);
}
