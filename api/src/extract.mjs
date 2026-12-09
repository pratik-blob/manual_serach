import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { readFile } from "node:fs/promises";

function textFromContent(content) {
  const lines = new Map();
  for (const item of content.items) {
    if (!item.str?.trim()) continue;
    const y = Math.round(item.transform[5]);
    lines.set(y, (lines.get(y) || "") + (lines.get(y) ? " " : "") + item.str);
  }
  return [...lines.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([, t]) => t.trim())
    .filter(Boolean)
    .join("\n");
}

export async function extractPages(pdfPath, { onProgress, concurrency = 4 } = {}) {
  const data = new Uint8Array(await readFile(pdfPath));
  // Text-only pass: no font loading or eval, which is most of pdf.js's cost.
  const doc = await getDocument({
    data,
    disableFontFace: true,
    useSystemFonts: false,
    isEvalSupported: false,
    verbosity: 0,
  }).promise;

  const total = doc.numPages;
  const pages = new Array(total);
  let next = 1;
  let done = 0;
  onProgress?.(0, total);

  async function worker() {
    while (next <= total) {
      const i = next++;
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      pages[i - 1] = { page: i, text: textFromContent(content) };
      page.cleanup();
      done++;
      onProgress?.(done, total);
    }
  }

  try {
    await Promise.all(Array.from({ length: Math.min(concurrency, total) }, worker));
  } finally {
    await doc.destroy();
  }
  return pages;
}
