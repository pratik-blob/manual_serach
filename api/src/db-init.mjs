import { initDb } from "./db.mjs";
const path = initDb();
console.log("Database ready:", path);
