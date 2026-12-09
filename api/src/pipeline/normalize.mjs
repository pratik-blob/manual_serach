// Model normalization. Mitsubishi MSZ/MUZ is special-cased; other brands get dash/space cleanup.

export function normalizeModel(raw) {
  if (!raw || !String(raw).trim()) return { ok: false, reason: "empty" };
  const s = String(raw).toUpperCase().replace(/[\u2010-\u2015]/g, "-").replace(/\(.*?\)/g, "").trim();
  const m = s.match(/\b(MSZ|MUZ)[\s-]?([A-Z])([0-9O])([0-9O])([A-Z]{1,2})\b/);
  if (m) {
    const model = m[1] + "-" + m[2] + m[3].replace("O", "0") + m[4].replace("O", "0") + m[5];
    const role = m[1] === "MSZ" ? "indoor" : "outdoor";
    const pairedModel = (role === "indoor" ? "MUZ" : "MSZ") + model.slice(3);
    return { ok: true, model, role, pairedModel, brandHint: "Mitsubishi Electric", raw };
  }
  const cleaned = s.replace(/\s+/g, "-").replace(/-+/g, "-");
  if (cleaned.length < 3) return { ok: false, reason: "too_short", raw };
  return { ok: true, model: cleaned, role: null, pairedModel: null, brandHint: null, raw };
}

export function modelAliases(model) {
  const set = new Set([model, model.replace(/-/g, ""), model.replace(/-/g, " ")]);
  // Letter-O variants for digit slots after a letter capacity code
  const m = model.match(/^([A-Z]+)-([A-Z])(\d{2})([A-Z]*)$/);
  if (m) {
    const [ , p, letter, digits, suf] = m;
    set.add(`${p}-${letter}${digits.replace(/0/g, "O")}${suf}`);
  }
  return [...set];
}
