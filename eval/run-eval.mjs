// Product eval against the seeded Mitsubishi manual via the ask pipeline.
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
process.chdir(path.join(here, "../api"));

const { db, initDb } = await import("../api/src/db.mjs");
const { askAboutManual } = await import("../api/src/pipeline/ask.mjs");
initDb();

const manual = db.prepare("SELECT id FROM manuals WHERE id = 'man_mitsubishi_ob245'").get();
if (!manual) {
  console.error("Run seed first: npm run seed (from product/api)");
  process.exit(1);
}

const questions = [
  { q: "The indoor light blinks 3 times. What does it mean?", expect: ["retrieval_only", "found"], pages: [41, 42] },
  { q: "What is the temperature range for heat mode?", expect: ["retrieval_only", "found"], pages: [29] },
  { q: "How does econo cool mode work?", expect: ["retrieval_only", "found"], pages: [31] },
  { q: "Error code E6 is showing", expect: ["not_found"] },
  { q: "How do I replace the fuse on the control board?", expect: ["pro_only"] },
  { q: "How do I add refrigerant gas?", expect: ["pro_only"] },
];

let pass = 0;
for (const item of questions) {
  const res = await askAboutManual(db, {
    model: "MSZ-G09SV",
    question: item.q,
    manualId: manual.id,
    useLlm: false,
  });
  const statusOk = item.expect.includes(res.status);
  const citedPages = [
    ...(res.steps || []).map((s) => s.page),
    ...(res.referencePages || []),
  ];
  const pageOk = !item.pages || citedPages.some((p) => item.pages.includes(p));
  const ok = statusOk && pageOk;
  if (ok) pass++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${res.status.padEnd(16)}  ${item.q}`);
}
console.log(`\n${pass}/${questions.length} passed`);
process.exit(pass === questions.length ? 0 : 1);
