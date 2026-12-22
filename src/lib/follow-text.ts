/** Words of the follow button and of the list of followed topics (plan 4.1). */
import type { Locale } from '../i18n/translations';

export const FOLLOW_TEXT: Record<Locale, {
  follow: string; following: string; stop: string; hint: string; alerts: string;
  list: string; one: string; many: string;
}> = {
  en: { follow: 'Follow', following: 'Following', stop: 'Stop following', hint: 'What is new here will be on the home page.', alerts: 'Alert me if something urgent happens', list: 'What you follow', one: '{n} new', many: '{n} new' },
  es: { follow: 'Seguir', following: 'Siguiendo', stop: 'Dejar de seguir', hint: 'Lo nuevo de este tema te espera en la portada.', alerts: 'Avísame si pasa algo urgente', list: 'Lo que sigues', one: '{n} nueva', many: '{n} nuevas' },
  fr: { follow: 'Suivre', following: 'Suivi', stop: 'Ne plus suivre', hint: 'Les nouveautés de ce sujet vous attendent en page d’accueil.', alerts: 'M’avertir en cas d’urgence', list: 'Ce que vous suivez', one: '{n} nouveauté', many: '{n} nouveautés' },
  pt: { follow: 'Seguir', following: 'Seguindo', stop: 'Deixar de seguir', hint: 'As novidades deste tema esperam você na página inicial.', alerts: 'Avise-me se algo urgente acontecer', list: 'O que você segue', one: '{n} nova', many: '{n} novas' },
};
