const PRO_ONLY = /(capacitor|refrigerant|\bgas\b|compressor|inverter|fuse|circuit board|p\.?c\.? board|pcb|disassembl|(remove|open) (the )?(front )?(panel|cabinet|cover)|open the unit|solder|braz|flare|vacuum pump|high voltage|\blive\b|wiring|\bwire\b|replace board)/i;

export function proOnlyGate(question) {
  const m = String(question).match(PRO_ONLY);
  if (!m) return { blocked: false };
  return {
    blocked: true,
    gateTerm: m[0].toLowerCase(),
    message: "This topic needs a licensed technician. No steps are shown.",
  };
}
