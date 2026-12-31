/**
 * state-outlet.ts — says of a source that a government owns, runs or pays for
 * it, beside its name. The methodology promised it everywhere and only the
 * page of an event kept it (31 Dec 2026). Pure; runs in the browser too.
 */
import type { Locale } from '../i18n/translations';
import { stateAgencyOf } from './source-tiers';

const TEXT: Record<Locale, { state: (c: string) => string; funded: (c: string) => string }> = {
  en: { state: (c) => `state outlet (${c})`, funded: (c) => `outlet funded by the government of ${c}` },
  es: { state: (c) => `medio del Estado (${c})`, funded: (c) => `medio financiado por el gobierno (${c})` },
  fr: { state: (c) => `média d’État (${c})`, funded: (c) => `média financé par l’État (${c})` },
  pt: { state: (c) => `veículo estatal (${c})`, funded: (c) => `veículo financiado pelo governo (${c})` },
};
const TAG: Record<Locale, string> = { en: 'en-US', es: 'es-MX', fr: 'fr-FR', pt: 'pt-BR' };

/** "state outlet (Russia)", "outlet funded by the government of Qatar"; undefined for any other. */
export function stateOutlet(source: { name?: unknown; url?: unknown }, locale: Locale): string | undefined {
  const state = stateAgencyOf(source);
  if (!state) return undefined;
  const country = new Intl.DisplayNames([TAG[locale]], { type: 'region' }).of(state.country) ?? state.country;
  return TEXT[locale][state.funded ? 'funded' : 'state'](country);
}
