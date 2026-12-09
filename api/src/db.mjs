import { DatabaseSync } from "node:sqlite";
import { readFileSync, mkdirSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const dataDir = process.env.FIXMANUAL_DATA_DIR
  ? path.resolve(process.env.FIXMANUAL_DATA_DIR)
  : path.join(root, "data");
if (!existsSync(dataDir)) mkdirSync(dataDir, { recursive: true });

const dbPath = process.env.FIXMANUAL_DB || path.join(dataDir, "fixmanual.sqlite");
export { dataDir };
export const db = new DatabaseSync(dbPath);
db.exec("PRAGMA journal_mode = WAL;");
db.exec("PRAGMA foreign_keys = ON;");

function wrapStatement(stmt) {
  return {
    run(...params) {
      const r = stmt.run(...params);
      return { changes: r.changes, lastInsertRowid: r.lastInsertRowid };
    },
    get(...params) {
      return stmt.get(...params);
    },
    all(...params) {
      return stmt.all(...params);
    },
  };
}

const rawPrepare = db.prepare.bind(db);
db.prepare = (sql) => wrapStatement(rawPrepare(sql));

export function initDb() {
  const schema = readFileSync(path.join(here, "../sql/schema.sql"), "utf8");
  db.exec(schema);
  return dbPath;
}

export function uid(prefix = "id") {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}
