/** Stable codes only: never return or log matched OCR text. */
export type InspectionReason =
  | "contact_detected"
  | "price_detected"
  | "prohibited_text"
  | "inspection_unavailable";

export type PostInspection =
  | { approved: true }
  | { approved: false; reason: InspectionReason };

export function inspectRecognizedText(text: string): PostInspection {
  const normalized = text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
  // Conservative: separators used to disguise phone numbers are accepted.
  if (
    /(?:\+?\d[\s().\-/]*){8,}/u.test(normalized) ||
    /[\w.+-]+\s*@\s*[\w.-]+\.[a-z]{2,}/u.test(normalized) ||
    /\b(?:whats(?:app)?|wa\s*\.\s*me|telegram|ligue|telefone|contato)\b/u.test(normalized)
  ) {
    return { approved: false, reason: "contact_detected" };
  }
  if (
    /(?:r\s*\$|\$|€|£)\s*\d|\b\d[\d.,]*\s*(?:reais|brl|euros|usd)\b|\b\d{1,6}[,.]\d{2}\b|\b(?:preco|valor|por apenas|a partir de)\s*[:\-]?\s*\d/u.test(
      normalized,
    )
  ) {
    return { approved: false, reason: "price_detected" };
  }
  // Textual policy only. OCR is NOT a visual nudity/violence classifier.
  if (
    /\b(?:pornografia|pedofilia|estupro|cocaina|crack|nazismo|heil hitler|venda de armas)\b/u.test(
      normalized,
    )
  ) {
    return { approved: false, reason: "prohibited_text" };
  }
  return { approved: true };
}
