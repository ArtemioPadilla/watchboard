/** coverage/copy.ts — the coverage section's words in English and Spanish (W10). */
export function coverageCopy(locale: 'en' | 'es') {
  const es = locale === 'es';
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  return {
    title: es ? 'Cómo se cubrió esta historia' : 'How this story was covered',
    outlets: (n: number) => (es ? plural(n, 'medio', 'medios') : plural(n, 'outlet', 'outlets')),
    outletsWord: (n: number) => (es ? (n === 1 ? 'medio' : 'medios') : n === 1 ? 'outlet' : 'outlets'),
    firstSeen: es ? 'visto por primera vez' : 'first seen',
    updated: es ? 'actualizado' : 'updated',
    sectionsNav: es ? 'Secciones de cobertura' : 'Coverage sections',
    summary: es ? 'Resumen' : 'Summary',
    coverage: es ? 'Cobertura' : 'Coverage',
    breakdown: es ? 'Desglose' : 'Breakdown',
    framing: es ? 'Encuadre' : 'Framing',
    sourceN: (n: number) => (es ? `fuente ${n}` : `source ${n}`),
    whatChanged: (n: number) => (es ? `Qué cambió (${n} entradas)` : `What changed (${n} entries)`),
    correctedBy: es ? 'corregido después' : 'corrected later',
    filtersLabel: es ? 'Filtrar medios' : 'Filter outlets',
    all: es ? 'Todos' : 'All',
    sort: es ? 'Orden' : 'Sort',
    oldestFirst: es ? 'Más antiguos primero' : 'Oldest first',
    newestFirst: es ? 'Más recientes primero' : 'Newest first',
    showingTemplate: es ? 'Mostrando {n} de {total} medios' : 'Showing {n} of {total} outlets',
    cited: es ? 'citado' : 'cited',
    via: (v: string) => (es ? `vía ${v}` : `via ${v}`),
    leanRecorded: (l: string) => (es ? `${l} (según Wikidata)` : `${l} (as recorded by Wikidata)`),
    syndicated: (names: string[]) => (es ? `Mismo texto de agencia: ${names.join(', ')}.` : `Same wire text: ${names.join(', ')}.`),
    notEnoughRated: (rated: number, total: number) =>
      es
        ? `No hay suficientes medios calificados: ${rated} de ${total} tienen una orientación política registrada con referencia en Wikidata (se necesitan 3). No asignamos orientaciones propias.`
        : `Not enough rated outlets: ${rated} of ${total} have a political lean recorded with a reference on Wikidata (3 needed). We do not assign leans of our own.`,
    howWeRate: es ? 'Cómo lo medimos' : 'How we measure this',
    framingIntro: es
      ? 'Titulares textuales agrupados por perspectiva. Las palabras resaltadas aparecen en ese grupo más que en el resto (conteo de palabras, sin modelo); solo se comparan titulares en el idioma principal.'
      : 'Headlines quoted as published, grouped by perspective. Highlighted words appear in that group more than in the rest (word counts, no model); only headlines in the main language are compared.',
    by: (t: string) => (es ? `Por ${t.toLowerCase()}` : `By ${t.toLowerCase()}`),
    headlinesN: (n: number) => (es ? plural(n, 'titular', 'titulares') : plural(n, 'headline', 'headlines')),
    wordCounts: (a: number, n: number, b: number, m: number) => (es ? `${a}/${n} aquí, ${b}/${m} en el resto` : `${a}/${n} here, ${b}/${m} elsewhere`),
    moreHeadlines: (n: number) => (es ? `${n} ${n === 1 ? 'titular más' : 'titulares más'}` : `${n} more ${n === 1 ? 'headline' : 'headlines'}`),
    wordsMore: es ? 'Más usado aquí:' : 'Used more here:',
    methodology: es ? 'Cómo se arma esta cobertura (metodología)' : 'How this coverage is put together (methodology)',
  };
}
