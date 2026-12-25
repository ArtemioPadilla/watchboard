/**
 * plain-description.ts — what a topic is about, without the formula its file
 * opens with: "Intelligence dashboard tracking the 2011 Fukushima disaster"
 * says nothing until its fifth word. Applied where tracker.json is read
 * (tracker-config.ts), so the pages, the cards and the API say the same.
 */
const FORMULA = /^(?:(?:comprehensive|historical)\s+)?intelligence dashboard\s+(?:tracking|covering|tracing|spanning)\s+|^hub tracker for\s+|^tracking\s+/i;

export function plainDescription(text: string): string {
  const plain = text.trim().replace(FORMULA, '');
  // "mRNA vaccines" keeps its capitals; an ordinary word starts the sentence.
  return /^\p{Ll}+\b/u.test(plain) ? plain.replace(/^./u, (c) => c.toUpperCase()) : plain;
}
