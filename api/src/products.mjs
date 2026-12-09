import { normalizeModel, modelAliases } from "./pipeline/normalize.mjs";

export function searchProducts(db, q, limit = 20) {
  const raw = String(q || "").trim();
  if (!raw) {
    return db.prepare(`
      SELECT p.*, (
        SELECT m.id FROM manuals m
        JOIN manual_products mp ON mp.manual_id = m.id
        WHERE mp.product_id = p.id LIMIT 1
      ) AS manual_id
      FROM products p ORDER BY p.brand, p.model LIMIT ?
    `).all(limit);
  }

  const norm = normalizeModel(raw);
  const needle = (norm.ok ? norm.model : raw).toUpperCase();
  const like = `%${needle.replace(/%/g, "")}%`;
  const compact = needle.replace(/[-\s]/g, "");

  // Prefer real model matches. Avoid weak brand/category hits for short queries like "AM80".
  const rows = db.prepare(`
    SELECT p.*, (
      SELECT m.id FROM manuals m
      JOIN manual_products mp ON mp.manual_id = m.id
      WHERE mp.product_id = p.id LIMIT 1
    ) AS manual_id
    FROM products p
    WHERE upper(p.model) = ?
       OR replace(replace(upper(p.model), '-', ''), ' ', '') = ?
       OR upper(p.model) LIKE ?
       OR replace(replace(upper(p.model), '-', ''), ' ', '') LIKE ?
       OR upper(p.aliases) LIKE ?
    ORDER BY
      CASE WHEN upper(p.model) = ? THEN 0
           WHEN replace(replace(upper(p.model), '-', ''), ' ', '') = ? THEN 1
           WHEN upper(p.model) LIKE ? THEN 2
           ELSE 3 END,
      p.brand, p.model
    LIMIT ?
  `).all(
    needle, compact,
    like, `%${compact}%`, like,
    needle, compact, like,
    limit
  );

  return rows.filter((p) => {
    const m = String(p.model).toUpperCase().replace(/[-\s]/g, "");
    return m === compact || m.includes(compact) || compact.includes(m);
  });
}

export function getProduct(db, id) {
  return db.prepare(`
    SELECT p.*, (
      SELECT m.id FROM manuals m
      JOIN manual_products mp ON mp.manual_id = m.id
      WHERE mp.product_id = p.id LIMIT 1
    ) AS manual_id
    FROM products p WHERE p.id = ?
  `).get(id);
}

export function manualForProduct(db, productId) {
  return db.prepare(`
    SELECT m.* FROM manuals m
    JOIN manual_products mp ON mp.manual_id = m.id
    WHERE mp.product_id = ?
    ORDER BY CASE m.doc_type WHEN 'owner' THEN 0 WHEN 'service' THEN 1 ELSE 2 END
    LIMIT 1
  `).get(productId);
}

export function ensureAliasesJson(product) {
  try {
    const aliases = JSON.parse(product.aliases || "[]");
    return [...new Set([...aliases, ...modelAliases(product.model)])];
  } catch {
    return modelAliases(product.model);
  }
}
