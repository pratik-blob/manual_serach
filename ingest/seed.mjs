// Seed ~100 products across categories; attach real Mitsubishi OB245 chunks where models match.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readFileSync, existsSync } from "node:fs";
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");

process.chdir(path.join(root, "api"));
const { db, initDb } = await import("../api/src/db.mjs");
const { bagEmbedding } = await import("../api/src/pipeline/retrieve.mjs");
const { extractPages } = await import("../api/src/extract.mjs");

initDb();

const CATALOG_100 = [
  // Split AC — Mitsubishi family covered by OB245
  ["Mitsubishi Electric", "air_conditioner", "MSZ-G09SV", "MUZ-G09SV"],
  ["Mitsubishi Electric", "air_conditioner", "MUZ-G09SV", "MSZ-G09SV"],
  ["Mitsubishi Electric", "air_conditioner", "MSZ-G12SV", "MUZ-G12SV"],
  ["Mitsubishi Electric", "air_conditioner", "MUZ-G12SV", "MSZ-G12SV"],
  ["Mitsubishi Electric", "air_conditioner", "MSZ-G25SV", null],
  ["Daikin", "air_conditioner", "FTKM35TV", null],
  ["Daikin", "air_conditioner", "FTKM50TV", null],
  ["LG", "air_conditioner", "JS-Q18PUXA", null],
  ["Samsung", "air_conditioner", "AR18CY3ANWK", null],
  ["Voltas", "air_conditioner", "183V Vectra Pearl", null],
  // Fridge
  ["Samsung", "refrigerator", "RF4267H", null],
  ["Samsung", "refrigerator", "RT28T3522S8", null],
  ["LG", "refrigerator", "GL-B201ASEY", null],
  ["Whirlpool", "refrigerator", "IFINV355 ELT INT", null],
  ["Godrej", "refrigerator", "RD EDGEPRO 225D", null],
  ["Haier", "refrigerator", "HRF-2783BS-E", null],
  ["Bosch", "refrigerator", "KDN43VS30I", null],
  // Washer
  ["LG", "washing_machine", "FHM1207ZDL", null],
  ["Samsung", "washing_machine", "WA65A4002VS", null],
  ["IFB", "washing_machine", "Senator WXS 7KG", null],
  ["Whirlpool", "washing_machine", "360 BW PRO", null],
  ["Bosch", "washing_machine", "WAJ2426GIN", null],
  // Microwave
  ["Samsung", "microwave", "MC28A5013AK", null],
  ["LG", "microwave", "MC2846BG", null],
  ["IFB", "microwave", "30BRC2", null],
  ["Panasonic", "microwave", "NN-CT353B", null],
  // Water heater
  ["AO Smith", "water_heater", "HSE-SAS-015", null],
  ["Racold", "water_heater", "OMEGA Digi 15L", null],
  ["Bajaj", "water_heater", "Magna 15L", null],
  ["Havells", "water_heater", "Monza EC 15L", null],
  // TV
  ["Samsung", "tv", "UA43T5410", null],
  ["LG", "tv", "43LM5600", null],
  ["Sony", "tv", "KD-43X74K", null],
  ["Xiaomi", "tv", "L43M7-EAIN", null],
  // Ceiling fan
  ["Havells", "ceiling_fan", "Stealth Air", null],
  ["Orient", "ceiling_fan", "Electric Ava", null],
  ["Crompton", "ceiling_fan", "Aura Prime", null],
  ["Usha", "ceiling_fan", "Striker Pearl", null],
  // Dishwasher
  ["Bosch", "dishwasher", "SMS66GI01I", null],
  ["IFB", "dishwasher", "Neptune VX", null],
  ["LG", "dishwasher", "DFB512FP", null],
];

// Expand to ~100 by adding numbered variants of popular brands/categories
function expandTo100(base) {
  const out = [...base];
  const brands = {
    air_conditioner: ["Blue Star", "Carrier", "Hitachi", "Panasonic", "Lloyd"],
    refrigerator: ["Panasonic", "Toshiba", "Sharp", "Hitachi", "Kelvinator"],
    washing_machine: ["Panasonic", "Haier", "Godrej", "Onida", "Lloyd"],
    microwave: ["Bajaj", "Morphy Richards", "Godrej", "Whirlpool", "Haier"],
    water_heater: ["V-Guard", "Crompton", "Orient", "Venus", "Usha"],
    tv: ["TCL", "Hisense", "OnePlus", "Vu", "Realme"],
    ceiling_fan: ["Bajaj", "Atomberg", "Polycab", "Surya", "Khaitan"],
    dishwasher: ["Siemens", "Samsung", "Faber", "Elica", "Hafele"],
  };
  let n = 1;
  while (out.length < 100) {
    for (const [cat, list] of Object.entries(brands)) {
      for (const brand of list) {
        if (out.length >= 100) break;
        out.push([brand, cat, `${brand.slice(0, 3).toUpperCase()}-${cat.slice(0, 2).toUpperCase()}${String(n).padStart(3, "0")}`, null]);
        n++;
      }
    }
  }
  return out.slice(0, 100);
}

const products = expandTo100(CATALOG_100);

db.exec("DELETE FROM chunks; DELETE FROM manual_products; DELETE FROM manuals; DELETE FROM messages; DELETE FROM chats; DELETE FROM appliances; DELETE FROM products;");

const insertProduct = db.prepare(`
  INSERT INTO products (id, brand, category, model, aliases, paired_model)
  VALUES (?, ?, ?, ?, ?, ?)
`);

const productIds = [];
for (const [brand, category, model, paired] of products) {
  const id = `prod_${brand.replace(/\W+/g, "").toLowerCase()}_${model.replace(/\W+/g, "").toLowerCase()}`.slice(0, 80);
  const aliases = JSON.stringify([model, model.replace(/-/g, ""), model.replace(/-/g, " ")]);
  try {
    insertProduct.run(id, brand, category, model, aliases, paired);
    productIds.push({ id, brand, model });
  } catch {
    const id2 = id + "_" + Math.random().toString(36).slice(2, 5);
    insertProduct.run(id2, brand, category, model, aliases, paired);
    productIds.push({ id: id2, brand, model });
  }
}

// Attach Mitsubishi OB245 manual to matching models (text index only — no manufacturer PDF shipped)
const pdfPath = path.resolve(root, "../manuals/mitsubishi-ac-service-manual.pdf");
const pagesCacheCandidates = [
  path.resolve(root, "data/seed/mitsubishi-ob245.pages.json"),
  path.resolve(root, "../poc/ac/data/mitsubishi-ob245.pages.json"),
];
const pagesCache = pagesCacheCandidates.find((p) => existsSync(p));
let pages;
if (pagesCache) {
  const raw = JSON.parse(readFileSync(pagesCache, "utf8"));
  pages = Array.isArray(raw) ? raw : raw.pages;
  console.log("Using cached pages:", pages.length, "from", pagesCache);
} else if (existsSync(pdfPath)) {
  console.log("Extracting PDF…");
  pages = await extractPages(pdfPath);
} else {
  console.warn("No Mitsubishi PDF/cache found; seeding products without chunks.");
  pages = null;
}

if (pages) {
  const manualId = "man_mitsubishi_ob245";
  db.prepare(`
    INSERT INTO manuals (id, product_id, doc_type, title, source_url, license_status, page_count, local_path)
    VALUES (?, NULL, 'service', ?, ?, 'internal-test-only', ?, ?)
  `).run(
    manualId,
    "Service Manual - Split-type Heat Pump AC (OB245)",
    "http://library.mitsubishielectric.co.uk/pdf/download_full/1449",
    pages.length,
    existsSync(pdfPath) ? pdfPath : null
  );

  const link = db.prepare("INSERT OR IGNORE INTO manual_products (manual_id, product_id) VALUES (?, ?)");
  for (const p of productIds) {
    if (["MSZ-G09SV", "MUZ-G09SV", "MSZ-G12SV", "MUZ-G12SV"].includes(p.model)) {
      link.run(manualId, p.id);
    }
  }

  const insertChunk = db.prepare("INSERT INTO chunks (manual_id, page, text, embedding) VALUES (?, ?, ?, ?)");
  db.exec("BEGIN");
  for (const p of pages) insertChunk.run(manualId, p.page, p.text, JSON.stringify(bagEmbedding(p.text)));
  db.exec("COMMIT");
  console.log("Indexed", pages.length, "pages for", manualId);
}

const count = db.prepare("SELECT count(*) AS n FROM products").get().n;
const withManual = db.prepare("SELECT count(DISTINCT product_id) AS n FROM manual_products").get().n;
console.log(`Seeded ${count} products; ${withManual} linked to a manual.`);
