/**
 * What the formats say on screen beyond the plan's own text, per language.
 * English is the published cut; Spanish goes only to the separate Spanish
 * channels (scripts/lib/spanish-channels.ts), in the site's register:
 * Mexican/neutral, "tracker" as the product term. Pure: no imports.
 */
export type Lang = 'en' | 'es';

export const UI = {
  en: {
    also: 'ALSO THIS WEEK',
    earlier: 'EARLIER ON THIS TOPIC',
    /** A figure's date: the data's own, or (`checked`) the day it was verified. */
    dated: (day: string, checked?: boolean) => `${checked ? 'checked' : 'as of'} ${day}`,
    everyStory: ['Every story has', 'a timeline and its sources.'],
    /** The progress edition: beside the topic, and its closing card. */
    progress: 'PROGRESS',
    whatWentRight: ['What went right,', 'with its sources.'],
    live: (n: number) => `${n} live trackers · updated daily`,
    explained: 'EXPLAINED',
    chapter: { hook: '', where: 'WHERE', timeline: 'HOW WE GOT HERE', numbers: 'THE NUMBERS', quote: 'IN THEIR WORDS', list: 'WHAT IT SAYS', caveat: 'WHO SAYS SO', next: "WHAT'S NEXT", outro: '' },
    know: 'WHAT WE KNOW',
    dont: "WHAT WE DON'T",
    /** The spoken word that brings in each tag of the hook. */
    knowSaid: /^know\b/i,
    dontSaid: /^don['’]?t\b/i,
    /** The word that turns a narration to what is not known. */
    unknownSaid: /^(not|no|unclear|unknown|unconfirmed|open|whether|how|why|don['’]?t|isn['’]?t|hasn['’]?t|cannot|can['’]t)\b/i,
    asReported: (name?: string) => (name ? `AS REPORTED BY ${name.toUpperCase()}` : 'AS REPORTED'),
    translated: '',
    sources: 'SOURCES',
    days: (n: number) => (n === 1 ? 'day' : 'days'),
    follow: (tracker: string) => [`Follow ${tracker}`, 'with every source.'],
    path: '',
    tier: { 1: 'OFFICIAL', 2: 'MAJOR OUTLET', 3: 'INSTITUTIONAL', 4: 'UNVERIFIED' } as Record<number, string>,
  },
  es: {
    also: 'TAMBIÉN ESTA SEMANA',
    earlier: 'ANTES EN ESTE TEMA',
    dated: (day: string, checked?: boolean) => `${checked ? 'verificado el' : /^\d/.test(day) ? 'al' : 'a'} ${day}`,
    everyStory: ['Cada noticia tiene', 'su cronología y sus fuentes.'],
    progress: 'AVANCES',
    whatWentRight: ['Lo que salió bien,', 'con sus fuentes.'],
    live: (n: number) => `${n} temas en vivo · datos diarios`,
    explained: 'EXPLICADO',
    chapter: { hook: '', where: 'DÓNDE', timeline: 'CÓMO SE LLEGÓ AQUÍ', numbers: 'LAS CIFRAS', quote: 'EN SUS PALABRAS', list: 'QUÉ DICE', caveat: 'QUIÉN LO DICE', next: 'QUÉ SIGUE', outro: '' },
    know: 'LO QUE SABEMOS',
    dont: 'LO QUE NO',
    knowSaid: /^(sabemos|sabe)(?!\p{L})/iu,
    dontSaid: /^(no|falta|desconoce)(?!\p{L})/iu,
    unknownSaid: /^(no|sin|falta|faltan|aún|todavía|desconoce|desconocen|quién|quiénes|cómo|cuándo|cuánto|cuántos|ni)(?!\p{L})/iu,
    asReported: (name?: string) => (name ? `SEGÚN ${name.toUpperCase()}` : 'SEGÚN LO REPORTADO'),
    translated: 'traducción',
    sources: 'FUENTES',
    days: (n: number) => (n === 1 ? 'día' : 'días'),
    follow: (tracker: string) => [`Sigue ${tracker}`, 'con todas las fuentes.'],
    path: 'es/',
    tier: { 1: 'OFICIAL', 2: 'MEDIO PRINCIPAL', 3: 'INSTITUCIONAL', 4: 'SIN VERIFICAR' } as Record<number, string>,
  },
} as const;
