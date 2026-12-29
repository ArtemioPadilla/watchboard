/** "1 news item", "28 news items". */
import type { ExplorerLocale } from '../../../lib/ontology/explorer-view';
import { xs } from '../../../lib/ontology/explorer-i18n';

export const news = (n: number, locale: ExplorerLocale): string => (n === 1 ? xs('newsCountOne', locale) : xs('newsCount', locale, { n: n.toLocaleString(locale === 'es' ? 'es-MX' : 'en-US') }));
