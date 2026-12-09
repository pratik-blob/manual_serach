// Scale catalog to 1000+ product metadata rows. Manuals stay attached only where allowed.
import path from "node:path";
import { fileURLToPath } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
process.chdir(path.join(root, "api"));

const { db, initDb } = await import("../api/src/db.mjs");
initDb();

const CATEGORIES = [
  "air_conditioner", "refrigerator", "washing_machine", "microwave",
  "water_heater", "tv", "ceiling_fan", "dishwasher", "air_purifier", "induction_cooktop",
];
const BRANDS = [
  "Samsung", "LG", "Sony", "Panasonic", "Bosch", "Whirlpool", "Haier", "Godrej",
  "Voltas", "Daikin", "Carrier", "Hitachi", "Blue Star", "IFB", "Havells",
  "Crompton", "Orient", "Usha", "Bajaj", "AO Smith", "Racold", "Xiaomi", "TCL",
  "Hisense", "Siemens", "Toshiba", "Sharp", "Lloyd", "V-Guard", "Atomberg",
  "Mitsubishi Electric", "Faber", "Elica", "Morphy Richards", "Onida",
];

const existing = db.prepare("SELECT count(*) AS n FROM products").get().n;
console.log("Products before scale:", existing);

const insert = db.prepare(`
  INSERT OR IGNORE INTO products (id, brand, category, model, aliases, paired_model)
  VALUES (?, ?, ?, ?, ?, ?)
`);

let added = 0;
const target = 1000;
let i = 1;
while (db.prepare("SELECT count(*) AS n FROM products").get().n < target) {
  const brand = BRANDS[i % BRANDS.length];
  const category = CATEGORIES[i % CATEGORIES.length];
  const model = `${brand.replace(/\s+/g, "").slice(0, 4).toUpperCase()}-${category.slice(0, 3).toUpperCase()}${String(i).padStart(4, "0")}`;
  const id = `prod_gen_${category}_${i}`;
  const aliases = JSON.stringify([model, model.replace(/-/g, "")]);
  const info = insert.run(id, brand, category, model, aliases, null);
  if (info.changes) added++;
  i++;
  if (i > 50000) break;
}

// Keep Mitsubishi OB245 links intact for the four real models (already seeded).
const total = db.prepare("SELECT count(*) AS n FROM products").get().n;
const linked = db.prepare("SELECT count(DISTINCT product_id) AS n FROM manual_products").get().n;
const byCat = db.prepare("SELECT category, count(*) AS n FROM products GROUP BY category ORDER BY n DESC").all();
console.log(`Added ${added} new rows. Total products: ${total}. With manuals: ${linked}.`);
console.log("By category:", byCat.map((r) => `${r.category}:${r.n}`).join(", "));
