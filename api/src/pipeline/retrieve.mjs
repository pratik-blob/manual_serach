// Hybrid retrieval: BM25 keyword + optional cosine over stored embeddings.
// Without embeddings, BM25 + synonyms still runs (efficient local default).

const STOP = new Set([
  "the", "a", "an", "and", "or", "of", "to", "in", "on", "is", "it", "my", "i", "do", "does",
  "how", "what", "why", "when", "where", "which", "should", "can", "for", "with", "be", "this",
  "that", "at", "from", "by", "as", "if", "not", "no", "me", "we", "you", "its", "are", "was",
  "there", "so", "but", "about", "use", "using", "get", "into", "up", "out", "any", "some",
]);

const SYNONYMS = {
  blink: "flash", blinks: "flash", blinking: "flash", flashing: "flash", flashes: "flash",
  flashed: "flash", light: "lamp", lights: "lamp", led: "lamp", times: "time",
  remote: "remote", controller: "remote", aircon: "air", conditioner: "air", ac: "air",
  econo: "econo", economy: "econo", leaking: "drain", voltage: "power", volt: "power",
  supply: "power",
};

export function tokenize(text) {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter(Boolean)
    .map((t) => SYNONYMS[t] ?? t)
    .filter((t) => !STOP.has(t));
}

export function buildIndex(pages) {
  const docs = pages.map((p) => {
    const tokens = tokenize(p.text);
    const tf = new Map();
    for (const t of tokens) tf.set(t, (tf.get(t) ?? 0) + 1);
    return { page: p.page, tokens, tf, raw: p.text, embedding: p.embedding || bagEmbedding(p.text) };
  });
  const avgLen = docs.reduce((a, d) => a + d.tokens.length, 0) / Math.max(docs.length, 1);
  const df = new Map();
  for (const d of docs) for (const t of new Set(d.tokens)) df.set(t, (df.get(t) ?? 0) + 1);
  return { docs, avgLen, df, N: docs.length };
}

function bm25Score(index, terms, d) {
  const k1 = 1.5, b = 0.75;
  const tf = d.tf;
  let score = 0, matched = 0;
  for (const t of terms) {
    const f = tf.get(t) ?? 0;
    if (!f) continue;
    matched++;
    const dfT = index.df.get(t) ?? 0;
    const idf = Math.log(1 + (index.N - dfT + 0.5) / (dfT + 0.5));
    score += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * d.tokens.length) / index.avgLen)));
  }
  return { score, matched };
}

function cosine(a, b) {
  if (!a?.length || !b?.length || a.length !== b.length) return 0;
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (!na || !nb) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

/** Lexical bag embedding used when Gemini embeddings are unavailable. */
export function bagEmbedding(text, dim = 64) {
  const vec = new Array(dim).fill(0);
  for (const t of tokenize(text)) {
    let h = 0;
    for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) >>> 0;
    vec[h % dim] += 1;
  }
  const n = Math.sqrt(vec.reduce((s, x) => s + x * x, 0)) || 1;
  return vec.map((x) => x / n);
}

function chartPenalty(text) {
  const t = String(text || "");
  const chars = t.replace(/\s+/g, "");
  if (!chars.length) return 0.2;
  const digits = (chars.match(/\d/g) || []).length;
  const ratio = digits / chars.length;
  let penalty = 0;
  if (ratio > 0.22) penalty += 3;
  if (ratio > 0.3) penalty += 4;
  if (/\b(NC-\d+|OCTAVE BAND|CAPACITY CORRECTION|SOUND PRESSURE|MICRO BAR)\b/i.test(t)) penalty += 6;
  return penalty;
}

const TOO_VAGUE = new Set(["working", "work", "broken", "problem", "issue", "wrong", "help", "fix", "start", "stop"]);

export function isVagueQuery(query) {
  const terms = [...new Set(tokenize(query))];
  if (terms.length === 0) return true;
  if (terms.length === 1 && TOO_VAGUE.has(terms[0])) return true;
  if (terms.every((t) => TOO_VAGUE.has(t))) return true;
  return false;
}

export function search(index, query, k = 5, queryEmbedding = null) {
  const terms = [...new Set(tokenize(query))];
  if (terms.length === 0) return [];
  if (isVagueQuery(query)) return [];

  const codes = [...new Set(String(query).toLowerCase().match(/\b[a-z]\d{1,2}\b/g) ?? [])];
  if (codes.some((c) => !index.df.has(c))) return [];

  const qEmb = queryEmbedding || bagEmbedding(query);
  const minMatch = Math.max(1, Math.ceil(terms.length / 2));
  const scored = [];

  for (const d of index.docs) {
    const { score: bm, matched } = bm25Score(index, terms, d);
    if (matched < minMatch) continue;
    const emb = d.embedding || bagEmbedding(d.raw);
    const sem = cosine(qEmb, emb);
    // Hybrid: BM25 + semantic boost, demote chart/table pages full of numbers
    const score = bm + 2.5 * sem - chartPenalty(d.raw);
    scored.push({ page: d.page, score: Number(score.toFixed(3)), matched, of: terms.length, bm: Number(bm.toFixed(3)), sem: Number(sem.toFixed(3)) });
  }
  scored.sort((a, c) => c.score - a.score);
  return scored.filter((s) => s.score > 0).slice(0, k);
}
