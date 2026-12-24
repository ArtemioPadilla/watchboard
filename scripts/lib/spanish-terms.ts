/**
 * spanish-terms.ts — Spanish words that say another thing than the English
 * they translate. Checked wherever a Spanish text is accepted: the
 * translation memory (scripts/translate/) and the texts of the edition and
 * the opening pass (scripts/edition/judge.ts). Pure.
 */

/** Why `spanish` misstates `english`, or null. */
export function misleadingTerm(english: string, spanish: string): string | null {
  // "Impeached" is accused by parliament; "destituido" is out of office (audit h3b 15: a chief justice still awaiting trial).
  if (/\bimpeach/i.test(english) && !/\b(?:remov|oust|dismiss|convict)/i.test(english) && /\bdestitu/i.test(spanish)) return '"destituir" is to remove from office; "impeach" is "someter a juicio político"';
  // Billboard's year-end charts are yearly lists, not end-of-year tours (audit h2 21).
  if (/\byear-end\b[^.]*\b(?:chart|list|gross|tours?|ranking)\b/i.test(english) && /\b(?:gira|concierto)s?\b[^.]*\b(?:de )?fin de año\b/i.test(spanish)) return '"year-end chart" is "lista anual"';
  return null;
}
