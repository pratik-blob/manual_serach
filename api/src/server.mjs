import express from "express";
import cors from "cors";
import multer from "multer";
import path from "node:path";
import { existsSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { loadApiEnv } from "./load-env.mjs";
import { db, initDb, uid, dataDir } from "./db.mjs";
import { searchProducts, getProduct, manualForProduct } from "./products.mjs";
import { normalizeModel } from "./pipeline/normalize.mjs";
import { askAboutManual } from "./pipeline/ask.mjs";
import { extractPages } from "./extract.mjs";
import { bagEmbedding } from "./pipeline/retrieve.mjs";

loadApiEnv();
initDb();

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const webDir = path.join(root, "web");
const uploadDir = path.join(dataDir, "uploads");
if (!existsSync(uploadDir)) mkdirSync(uploadDir, { recursive: true });

const upload = multer({ dest: uploadDir, limits: { fileSize: 40 * 1024 * 1024 } });
const app = express();
app.use(cors());
const defaultJson = express.json({ limit: "2mb" });
app.use((req, res, next) => (req.path.endsWith("/upload-manual-text") ? next() : defaultJson(req, res, next)));

app.get("/api/health", (_req, res) => {
  const products = db.prepare("SELECT count(*) AS n FROM products").get().n;
  const manuals = db.prepare("SELECT count(*) AS n FROM manuals").get().n;
  const chunks = db.prepare("SELECT count(*) AS n FROM chunks").get().n;
  res.json({ ok: true, products, manuals, chunks, llm: Boolean(process.env.GEMINI_API_KEY) });
});

app.get("/api/products", (req, res) => {
  res.json({ products: searchProducts(db, req.query.q || "", Number(req.query.limit) || 20) });
});

app.get("/api/products/:id", (req, res) => {
  const p = getProduct(db, req.params.id);
  if (!p) return res.status(404).json({ error: "not_found" });
  const manual = manualForProduct(db, p.id);
  res.json({ product: p, manual: manual || null });
});

app.get("/api/appliances", (_req, res) => {
  const rows = db.prepare(`
    SELECT a.*, p.brand, p.model, p.category,
      (SELECT count(*) FROM chats c WHERE c.appliance_id = a.id) AS chat_count
    FROM appliances a
    LEFT JOIN products p ON p.id = a.product_id
    ORDER BY a.created_at DESC
  `).all();
  res.json({ appliances: rows });
});

app.post("/api/appliances", (req, res) => {
  const { name, model, problem, whenStarted, productId } = req.body || {};
  if (!name?.trim()) return res.status(400).json({ error: "name_required" });
  const norm = normalizeModel(model || "");
  let product = productId ? getProduct(db, productId) : null;
  if (!product && norm.ok) {
    product = searchProducts(db, norm.model, 1)[0] || null;
  }
  const manual = product ? manualForProduct(db, product.id) : null;
  const id = uid("app");
  db.prepare(`
    INSERT INTO appliances (id, name, product_id, model_raw, problem, when_started, manual_id)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(id, name.trim(), product?.id || null, model || null, problem || null, whenStarted || null, manual?.id || null);

  const appliance = db.prepare("SELECT * FROM appliances WHERE id = ?").get(id);
  res.status(201).json({ appliance, product: product || null, manual: manual || null });
});

app.get("/api/appliances/:id", (req, res) => {
  const a = db.prepare(`
    SELECT a.*, p.brand, p.model, p.category FROM appliances a
    LEFT JOIN products p ON p.id = a.product_id WHERE a.id = ?
  `).get(req.params.id);
  if (!a) return res.status(404).json({ error: "not_found" });
  const manual = a.manual_id
    ? db.prepare("SELECT * FROM manuals WHERE id = ?").get(a.manual_id)
    : (a.product_id ? manualForProduct(db, a.product_id) : null);
  res.json({ appliance: a, manual: manual || null });
});

app.get("/api/appliances/:id/history", (req, res) => {
  const chats = db.prepare(`
    SELECT c.*, (
      SELECT content FROM messages m WHERE m.chat_id = c.id AND m.role = 'user' ORDER BY m.created_at LIMIT 1
    ) AS first_question,
    (SELECT count(*) FROM messages m WHERE m.chat_id = c.id) AS message_count
    FROM chats c WHERE c.appliance_id = ? ORDER BY c.updated_at DESC
  `).all(req.params.id);
  res.json({ chats });
});

app.get("/api/chats/:id", (req, res) => {
  const chat = db.prepare("SELECT * FROM chats WHERE id = ?").get(req.params.id);
  if (!chat) return res.status(404).json({ error: "not_found" });
  const messages = db.prepare("SELECT * FROM messages WHERE chat_id = ? ORDER BY created_at").all(chat.id)
    .map((m) => ({ ...m, citations: JSON.parse(m.citations || "[]"), meta: JSON.parse(m.meta || "{}") }));
  res.json({ chat, messages });
});

app.post("/api/appliances/:id/ask", async (req, res) => {
  try {
    const a = db.prepare("SELECT * FROM appliances WHERE id = ?").get(req.params.id);
    if (!a) return res.status(404).json({ error: "not_found" });
    const question = String(req.body?.question || "").trim();
    if (!question) return res.status(400).json({ error: "question_required" });

    let chatId = req.body?.chatId;
    if (!chatId) {
      chatId = uid("chat");
      db.prepare("INSERT INTO chats (id, appliance_id, title) VALUES (?, ?, ?)").run(chatId, a.id, question.slice(0, 80));
    } else {
      db.prepare("UPDATE chats SET updated_at = datetime('now') WHERE id = ?").run(chatId);
    }

    const userMsg = uid("msg");
    db.prepare("INSERT INTO messages (id, chat_id, role, content, status) VALUES (?, ?, 'user', ?, 'ok')")
      .run(userMsg, chatId, question);

    const manualId = a.manual_id || (a.product_id ? manualForProduct(db, a.product_id)?.id : null);
    const product = a.product_id ? getProduct(db, a.product_id) : null;
    const model = product?.model || a.model_raw || "unknown";

    let answer;
    if (!manualId) {
      answer = {
        status: "not_found",
        headline: "Manual needed",
        message: "No manual is linked to this appliance yet. Upload a PDF to answer from it.",
        model,
      };
    } else {
      answer = await askAboutManual(db, {
        model,
        question,
        manualId,
        useLlm: req.body?.useLlm !== false,
      });
    }

    const stepLines = (answer.steps || []).map((s, i) => {
      const tag = s.tag ? `[${s.tag}] ` : "";
      return `${i + 1}. ${tag}${s.text}`;
    }).join("\n");
    const content = answer.headline
      ? `${answer.headline}\n\n${answer.summary || answer.message || ""}${stepLines ? "\n\n" + stepLines : ""}`.trim()
      : (answer.message || "Nothing related was found in this manual.");

    const citations = (answer.steps || [])
      .filter((s) => s.page)
      .map((s) => ({ page: s.page, quote: s.quote || s.text, tag: s.tag || null }));

    const asst = uid("msg");
    db.prepare(`
      INSERT INTO messages (id, chat_id, role, content, status, citations, meta)
      VALUES (?, ?, 'assistant', ?, ?, ?, ?)
    `).run(asst, chatId, content, answer.status, JSON.stringify(citations), JSON.stringify(answer));

    res.json({ chatId, answer, citations });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "ask_failed", detail: String(err.message || err) });
  }
});

const SCANNED_PDF_MESSAGE =
  "This PDF has no readable text (it looks like a scanned image). Please upload the text version of the manual.";

function saveManualPages(appliance, { title, pages, localPath = null }) {
  const withText = pages.filter((p) => p.text.trim());
  const textChars = withText.reduce((n, p) => n + p.text.length, 0);
  if (textChars < 200) throw new Error(SCANNED_PDF_MESSAGE);

  const manualId = uid("man");
  db.prepare(`
    INSERT INTO manuals (id, product_id, doc_type, title, source_url, license_status, page_count, local_path)
    VALUES (?, ?, 'user_upload', ?, NULL, 'user_private', ?, ?)
  `).run(manualId, appliance.product_id, title || "Uploaded manual", pages.length, localPath);

  if (appliance.product_id) {
    db.prepare("INSERT OR IGNORE INTO manual_products (manual_id, product_id) VALUES (?, ?)").run(manualId, appliance.product_id);
  }

  const insert = db.prepare("INSERT INTO chunks (manual_id, page, text, embedding) VALUES (?, ?, ?, ?)");
  db.exec("BEGIN");
  try {
    for (const p of withText) insert.run(manualId, p.page, p.text, JSON.stringify(bagEmbedding(p.text)));
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }

  db.prepare("UPDATE appliances SET manual_id = ? WHERE id = ?").run(manualId, appliance.id);
  return { manualId, pageCount: pages.length };
}

// Preferred path: the browser extracts text, so only a few hundred KB cross the network.
app.post("/api/appliances/:id/upload-manual-text", express.json({ limit: "30mb" }), (req, res) => {
  const a = db.prepare("SELECT * FROM appliances WHERE id = ?").get(req.params.id);
  if (!a) return res.status(404).json({ error: "not_found" });
  const pages = Array.isArray(req.body?.pages)
    ? req.body.pages
        .filter((p) => Number.isInteger(p?.page) && typeof p?.text === "string")
        .map((p) => ({ page: p.page, text: p.text }))
    : [];
  if (!pages.length) return res.status(400).json({ error: "pages_required" });
  try {
    res.status(201).json(saveManualPages(a, { title: String(req.body.title || "").slice(0, 200), pages }));
  } catch (err) {
    const scanned = err.message === SCANNED_PDF_MESSAGE;
    if (!scanned) console.error("[upload-text]", err);
    res.status(scanned ? 422 : 500).json({ error: "upload_failed", detail: String(err.message || err) });
  }
});

// Fallback path: server-side extraction runs after the response so large PDFs don't hold the request open.
const uploadJobs = new Map();

async function indexUploadedManual(appliance, file, job) {
  try {
    const pages = await extractPages(file.path, {
      onProgress: (done, total) => { job.done = done; job.total = total; },
    });
    job.phase = "saving";
    const saved = saveManualPages(appliance, { title: file.originalname, pages, localPath: file.path });
    Object.assign(job, { status: "ready", phase: "done", ...saved });
  } catch (err) {
    if (err.message !== SCANNED_PDF_MESSAGE) console.error("[upload]", err);
    Object.assign(job, { status: "error", error: String(err.message || err) });
  }
}

app.post("/api/appliances/:id/upload-manual", upload.single("file"), (req, res) => {
  const a = db.prepare("SELECT * FROM appliances WHERE id = ?").get(req.params.id);
  if (!a) return res.status(404).json({ error: "not_found" });
  if (!req.file) return res.status(400).json({ error: "file_required" });
  if (uploadJobs.get(a.id)?.status === "processing") {
    return res.status(409).json({ error: "upload_in_progress" });
  }

  const job = { status: "processing", phase: "reading", done: 0, total: 0, startedAt: Date.now() };
  uploadJobs.set(a.id, job);
  indexUploadedManual(a, req.file, job);
  res.status(202).json({ status: "processing" });
});

app.get("/api/appliances/:id/upload-status", (req, res) => {
  const job = uploadJobs.get(req.params.id);
  if (!job) return res.json({ status: "none" });
  res.json(job);
});

app.get("/api/manuals/:id/pages/:page", (req, res) => {
  const row = db.prepare("SELECT page, text FROM chunks WHERE manual_id = ? AND page = ?")
    .get(req.params.id, Number(req.params.page));
  if (!row) return res.status(404).json({ error: "not_found" });
  res.json(row);
});

const pdfjsBuildDir = path.resolve(here, "../node_modules/pdfjs-dist/build");
app.use("/vendor/pdfjs", express.static(pdfjsBuildDir, { maxAge: "7d", immutable: true }));

if (existsSync(webDir)) {
  app.use(express.static(webDir));
  app.get("*", (req, res, next) => {
    if (req.path.startsWith("/api/")) return next();
    res.sendFile(path.join(webDir, "index.html"));
  });
}

const port = Number(process.env.PORT || 8787);
const host = process.env.HOST || "0.0.0.0";
app.listen(port, host, () => {
  console.log(`FixManual API http://${host}:${port}`);
  console.log(`Gemini LLM: ${process.env.GEMINI_API_KEY ? "on" : "off"}`);
});
