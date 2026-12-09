// Turn raw manual page text into readable steps for homeowners (no LLM required).

const WARN_RE = /\b(caution|warning|danger|do not|never|be sure|turn off|unplug|before servicing|high voltage|risk)\b/i;
const INSTR_RE = /\b(press|select|set|check|clean|replace|turn|open|close|use|operate|switch|remove batteries)\b/i;

export function digitRatio(text) {
  const chars = String(text || "").replace(/\s+/g, "");
  if (!chars.length) return 1;
  const digits = (chars.match(/\d/g) || []).length;
  return digits / chars.length;
}

export function isChartHeavy(text) {
  const t = String(text || "");
  if (digitRatio(t) > 0.28) return true;
  if (/\b(NC-\d+|OCTAVE BAND|CAPACITY CORRECTION|SOUND PRESSURE|dB re|MICRO BAR)\b/i.test(t)) return true;
  if ((t.match(/\b\d+(\.\d+)?\b/g) || []).length > 40 && t.split(/\n/).length < 25) return true;
  return false;
}

export function pageHeading(text) {
  const lines = String(text || "")
    .split(/\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  for (const line of lines.slice(0, 12)) {
    if (/^\d+$/.test(line)) continue;
    if (digitRatio(line) > 0.35) continue;
    if (line.length < 6) continue;
    if (/^[A-Z0-9][A-Z0-9\s\-./()]{5,80}$/.test(line) || /[A-Za-z]{4,}/.test(line)) {
      return line.replace(/\s+/g, " ").slice(0, 90);
    }
  }
  return "Related section";
}

/** Keep sentence-like lines; drop chart axes and model-number spam. */
export function proseLines(text, max = 6) {
  // Join broken PDF lines so "3-time flash" + "Cause: indoor fan motor" can be read together.
  const joined = String(text || "")
    .replace(/\r/g, "")
    .replace(/([a-z,])\n([a-z])/gi, "$1 $2")
    .replace(/\n{2,}/g, "\n");
  const lines = joined
    .split(/\n/)
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i];
    // Pull a short following line if this looks like a flash/fault label
    if (/\b\d+-time flash\b/i.test(line) && lines[i + 1] && lines[i + 1].length < 80) {
      line = `${line} — ${lines[i + 1]}`;
      if (lines[i + 2] && /thermistor|motor|wiring|signal|power|control/i.test(lines[i + 2])) {
        line += ` ${lines[i + 2]}`;
      }
    }
    if (line.length < 20) continue;
    if (digitRatio(line) > 0.35 && !/\bflash\b/i.test(line)) continue;
    if (/^(NC-\d+|BAND CENTER|Test conditions|Unit :|E1)$/i.test(line)) continue;
    if (!/[a-zA-Z]{4,}/.test(line)) continue;
    const words = line.split(" ").filter((w) => /[a-zA-Z]{3,}/.test(w));
    if (words.length < 3) continue;
    // Skip technician board-level replace instructions unless clearly a caution
    if (/\breplace the\b/i.test(line) && /\b(resistor|board|P\.C\.|compressor|inverter)\b/i.test(line)) continue;
    out.push(line);
    if (out.length >= max) break;
  }
  return out;
}

function tagForLine(line) {
  if (WARN_RE.test(line)) return "warning";
  if (INSTR_RE.test(line)) return "instruction";
  return "info";
}

/**
 * Build a homeowner-facing answer from retrieved pages without an LLM.
 * Returns null when pages are too noisy / unrelated to show.
 */
function extractFlashPatterns(text) {
  const t = String(text || "").replace(/\s+/g, " ");
  const out = [];
  const re = /(\d)-time flash\s*(?:Cause:)?\s*([^.]{0,120}?)(?=\d-time flash|Refer to|Start\b|$)/gi;
  let m;
  while ((m = re.exec(t))) {
    const cause = m[2].replace(/\s+/g, " ").trim().replace(/^[:\-\s]+/, "");
    if (!cause || cause.length < 8) continue;
    out.push(`${m[1]}-time flash — ${cause}`);
  }
  return out.slice(0, 8);
}

export function shapeRetrievalAnswer(question, hitPages) {
  const usable = hitPages
    .filter((p) => !isChartHeavy(p.text))
    .map((p) => {
      const lines = proseLines(p.text, 8);
      return { ...p, heading: pageHeading(p.text), lines };
    })
    .filter((p) => p.lines.length > 0);

  if (!usable.length) return null;

  const q = String(question || "").toLowerCase();
  const wantsFlash = /(blink|flash)/.test(q);
  const qTerms = q.split(/[^a-z0-9]+/).filter((t) => t.length > 2 && !["the", "and", "for", "what", "does", "mean", "how"].includes(t));

  function lineScore(line) {
    const l = line.toLowerCase();
    let s = 0;
    for (const t of qTerms) if (l.includes(t)) s += 2;
    if (wantsFlash && /\b\d+-time flash\b/i.test(line)) s += 8;
    if (wantsFlash && /\bflash\b/i.test(line)) s += 3;
    if (/setting range|press operate|select heat|econo cool/i.test(line)) s += 5;
    if (/NOTE \d|illustrated at the right|check table/i.test(line)) s -= 2;
    return s;
  }

  const steps = [];
  if (wantsFlash) {
    const wantN = (q.match(/\b([1-9])\b/) || [])[1];
    for (const p of usable) {
      for (const line of extractFlashPatterns(p.text)) {
        // Skip empty timing-only rows when a real cause exists elsewhere
        if (/flash —\s*\d/i.test(line) && !/trouble|thermistor|motor|wiring|signal|power|control|abnormal/i.test(line)) continue;
        let score = 18;
        if (wantN && new RegExp(`^${wantN}-time flash`, "i").test(line)) score += 10;
        if (/trouble|thermistor|motor|wiring|signal/i.test(line)) score += 6;
        steps.push({
          text: line,
          page: p.page,
          quote: line.slice(0, 180),
          tag: "info",
          section: p.heading,
          _score: score,
        });
      }
    }
  }
  for (const p of usable.slice(0, 5)) {
    const ranked = [...p.lines].sort((a, b) => lineScore(b) - lineScore(a));
    for (const line of ranked.slice(0, 2)) {
      if (lineScore(line) < 1 && qTerms.length) continue;
      steps.push({
        text: line,
        page: p.page,
        quote: line.slice(0, 180),
        tag: tagForLine(line),
        section: p.heading,
        _score: lineScore(line),
      });
    }
  }
  steps.sort((a, b) => (b._score || 0) - (a._score || 0));

  // Deduplicate near-identical steps
  const seen = new Set();
  let unique = [];
  for (const s of steps) {
    const key = s.text.toLowerCase().slice(0, 60);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(s);
  }

  // If user named an N-time flash, keep that match + nearby homeowner guidance only.
  if (wantsFlash) {
    const wantN = (q.match(/\b([1-9])\s*-?\s*time|\bblinks?\s+([1-9])\b|\b([1-9])\s+times?\b/) || [])
      .slice(1)
      .find(Boolean);
    if (wantN) {
      const focused = unique.filter((s) => new RegExp(`\\b${wantN}-time flash\\b`, "i").test(s.text));
      const extras = unique.filter((s) =>
        !/\b\d+-time flash\b/i.test(s.text) &&
        s.tag === "warning" &&
        /turn off|unplug|breaker|before servicing|caution|warning/i.test(s.text)
      );
      if (focused.length) unique = [...focused, ...extras].slice(0, 3);
    }
  }

  if (!unique.length) return null;

  let headline = "What the manual says";
  if (wantsFlash) {
    const wantN = (q.match(/\b([1-9])\s*-?\s*time|\bblinks?\s+([1-9])\b|\b([1-9])\s+times?\b/) || [])
      .slice(1)
      .find(Boolean);
    headline = wantN ? `${wantN}-time flash meaning` : "About the flashing light";
  } else if (/heat/.test(q)) headline = "About heat mode";
  else if (/filter|clean/.test(q)) headline = "About cleaning / filters";
  else if (/remote/.test(q)) headline = "About the remote";
  else if (/leak|drain|water/.test(q)) headline = "About water or drain issues";

  const cleaned = unique.map(({ _score, ...rest }) => rest).slice(0, 5);
  if (!cleaned.length) return null;

  return {
    status: "found",
    headline,
    summary: "These points are taken from matching pages in your manual. Open a page tag to read the source.",
    steps: cleaned,
    pagesRead: usable.map((p) => p.page),
  };
}
