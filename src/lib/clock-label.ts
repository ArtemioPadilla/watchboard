/** Codes of four letters or more; everything else that long in capitals is a city. */
const CODES = new Set(['CDMX', 'NOAA', 'SAST', 'WITA']);

/**
 * The name of a clock as the reader sees it. Trackers name them in capitals
 * ("TEHRAN", "PORT-AU-PRINCE", "EST/EDT"); a city reads as a name and a code
 * stays as it is.
 */
export function clockLabel(label: string): string {
  return label.replace(/\p{Lu}{2,}/gu, (word, at: number) => {
    if (CODES.has(word)) return word;
    const inName = at > 0 && /[- ]/.test(label[at - 1]) || /^[- ]\p{Lu}/u.test(label.slice(at + word.length));
    if (word === 'AU') return 'au';
    if (word.length < 4 && !inName) return word;
    return word[0] + word.slice(1).toLowerCase();
  });
}
