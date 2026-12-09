function squash(s) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

export function verifyCitation(pages, page, quote) {
  const p = pages.find((x) => x.page === page);
  if (!p) return { ok: false, method: "no-such-page", score: 0 };
  if (!quote || !quote.trim()) return { ok: false, method: "empty-quote", score: 0 };

  const hay = ` ${squash(p.text)} `;
  const needle = squash(quote);
  if (needle.length >= 8 && hay.includes(` ${needle} `)) return { ok: true, method: "exact", score: 1 };
  if (needle.length >= 8 && hay.includes(needle)) return { ok: true, method: "exact-substring", score: 1 };

  const words = needle.split(" ").filter((w) => w.length > 2);
  if (words.length === 0) return { ok: false, method: "too-short", score: 0 };
  const pageWords = new Set(hay.split(" "));
  const hits = words.filter((w) => pageWords.has(w)).length;
  const score = Number((hits / words.length).toFixed(2));
  // Allow slight paraphrase while still requiring most quote words on the page.
  return { ok: score >= 0.75, method: "word-overlap", score };
}
