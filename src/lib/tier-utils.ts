import { t, type Locale } from '../i18n/translations';

export function tierClass(t: number | string): string {
  return t === 1 ? 't1' : t === 2 ? 't2' : t === 3 ? 't3' : t === 'all' ? 't3' : 't4';
}

export function tierLabelFull(tier: number | string, locale: Locale): string {
  if (tier === 'all') return t('tier.all', locale);
  return t(tier === 1 ? 'tier.full1' : tier === 2 ? 'tier.full2' : tier === 3 ? 'tier.full3' : 'tier.full4', locale);
}
