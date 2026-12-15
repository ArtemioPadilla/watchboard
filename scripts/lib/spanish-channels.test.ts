import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  spanishChannels, spanishTelegramProblem, spanishBlueskyProblem, missingSpanishWarning, esShortDate, esLongDate,
  toSpanishLink, isEnglishEventPage, looksSpanish, checkSpanishSummary, servedSpanishFile, SUMMARY_ES_MAX,
} from './spanish-channels';
import { buildBreakingDigest } from './breaking-digest';

describe('spanishChannels: configured only by the three Spanish secrets', () => {
  it('nothing configured without them, whatever the English secrets say', () => {
    expect(spanishChannels({ TELEGRAM_CHANNEL_ID: '-100en', BLUESKY_HANDLE: 'en', BLUESKY_PASSWORD: 'pw' }))
      .toEqual({ telegramChatId: null, bluesky: null });
  });
  it('Bluesky needs both handle and app password', () => {
    expect(spanishChannels({ BLUESKY_HANDLE_ES: 'es.bsky.social' }).bluesky).toBeNull();
    expect(spanishChannels({ BLUESKY_HANDLE_ES: 'es.bsky.social', BLUESKY_PASSWORD_ES: 'pw' }).bluesky)
      .toEqual({ handle: 'es.bsky.social', password: 'pw' });
    expect(spanishChannels({ TELEGRAM_CHANNEL_ID_ES: ' -100es ' }).telegramChatId).toBe('-100es');
  });
  it('refuses a Spanish destination equal to an English one or the ops chat', () => {
    expect(spanishTelegramProblem({ TELEGRAM_CHANNEL_ID_ES: '-1', TELEGRAM_CHANNEL_ID: '-1' })).toMatch(/equals TELEGRAM_CHANNEL_ID/);
    expect(spanishTelegramProblem({ TELEGRAM_CHANNEL_ID_ES: '-1', TELEGRAM_ALERT_CHAT_ID: '-1' })).toMatch(/TELEGRAM_ALERT_CHAT_ID/);
    expect(spanishTelegramProblem({ TELEGRAM_CHANNEL_ID_ES: '-1', TELEGRAM_CHANNEL_ID: '-2' })).toBeNull();
    expect(spanishBlueskyProblem({ BLUESKY_HANDLE_ES: '@Watchboard.bsky.social', BLUESKY_HANDLE: 'watchboard.bsky.social' })).toMatch(/equals/);
    expect(spanishBlueskyProblem({ BLUESKY_HANDLE_ES: 'watchboard-es.bsky.social', BLUESKY_HANDLE: 'watchboard.bsky.social' })).toBeNull();
  });
  it('the missing-secret line is a GitHub warning naming the secret and the runbook', () => {
    expect(missingSpanishWarning('telegram', 'alerts')).toMatch(/^::warning::TELEGRAM_CHANNEL_ID_ES not set .*Canales en español/);
    expect(missingSpanishWarning('bluesky', 'queue posts')).toMatch(/^::warning::BLUESKY_HANDLE_ES\/BLUESKY_PASSWORD_ES not set/);
  });
});

describe('Spanish copy helpers', () => {
  const now = new Date('2026-12-15T00:00:00Z');
  it('dates in Spanish', () => {
    expect(esShortDate('2026-12-08', now)).toBe('8 dic');
    expect(esShortDate('2025-01-30T10:00:00Z', now)).toBe('30 ene 2025');
    expect(esShortDate('soon', now)).toBeNull();
    expect(esLongDate('2026-12-14')).toBe('14 dic 2026');
  });
  it('tracker links go to /es/, event pages stay (they exist only in English)', () => {
    expect(toSpanishLink('https://watchboard.dev/mexico/')).toBe('https://watchboard.dev/es/mexico/');
    expect(toSpanishLink('https://watchboard.dev/mexico')).toBe('https://watchboard.dev/es/mexico/');
    expect(toSpanishLink('https://watchboard.dev/es/mexico/')).toBe('https://watchboard.dev/es/mexico/');
    const ev = 'https://watchboard.dev/mexico/events/2026-12-14-judicial-reform';
    expect(toSpanishLink(ev)).toBe(ev);
    expect(isEnglishEventPage(ev)).toBe(true);
    expect(toSpanishLink('https://example.com/mexico/')).toBe('https://example.com/mexico/');
  });
});

describe('checkSpanishSummary: no Spanish post rather than a wrong one', () => {
  const en = 'Israeli strikes killed 1,200 people in Gaza on Dec 14, the health ministry said.';
  it('accepts a Spanish sentence with the same figures (either number format)', () => {
    for (const es of [
      'Ataques israelíes mataron a 1,200 personas en Gaza el 14 de diciembre, según el Ministerio de Salud.',
      'Ataques israelíes mataron a 1.200 personas en Gaza el 14 de diciembre, según el Ministerio de Salud.',
    ]) expect(checkSpanishSummary(es, en)).toEqual({ ok: true, text: es });
  });
  it('refuses English, an added figure, a missing or oversized text', () => {
    expect(checkSpanishSummary(en, en).ok).toBe(false);
    expect(checkSpanishSummary('Israeli strikes killed many people in Gaza on Sunday, officials said.', en)).toMatchObject({ ok: false, reason: /does not read as Spanish/ });
    expect(checkSpanishSummary('Ataques israelíes mataron a 1,350 personas en Gaza, según el Ministerio de Salud.', en)).toMatchObject({ ok: false, reason: /1,350/ });
    expect(checkSpanishSummary(undefined, en).ok).toBe(false);
    expect(checkSpanishSummary('Hola.', en).ok).toBe(false);
    expect(checkSpanishSummary(`${'Ataques en la franja de Gaza según el ministerio. '.repeat(10)}`, en)).toMatchObject({ ok: false, reason: new RegExp(`> ${SUMMARY_ES_MAX}`) });
  });
  it('looksSpanish', () => {
    expect(looksSpanish('El Congreso aprobó la reforma judicial tras un debate de doce horas.')).toBe(true);
    expect(looksSpanish('Congress passed the judicial reform after a twelve-hour debate.')).toBe(false);
  });
});

describe('breaking digest with a Spanish summary', () => {
  it('stores summaryEs as given, and nothing when absent', () => {
    const now = new Date('2026-12-15T10:00:00Z');
    expect(buildBreakingDigest({ summary: 'A thing happened.', pipeline: 'hourly-scan', now, summaryEs: 'Pasó algo.' }).summaryEs).toBe('Pasó algo.');
    expect('summaryEs' in buildBreakingDigest({ summary: 'A thing happened.', pipeline: 'hourly-scan', now })).toBe(false);
  });
});

describe('servedSpanishFile: the same rule the site uses', () => {
  const setup = () => {
    const dir = mkdtempSync(join(tmpdir(), 'es-served-'));
    mkdirSync(join(dir, 'data'), { recursive: true });
    mkdirSync(join(dir, 'data-es'), { recursive: true });
    const en = JSON.stringify([{ id: 'k', label: 'Killed', value: '1' }]);
    writeFileSync(join(dir, 'data', 'kpis.json'), en);
    writeFileSync(join(dir, 'data-es', 'kpis.json'), JSON.stringify([{ id: 'k', label: 'Muertos', value: '1' }]));
    return { dir, en };
  };
  it('served only while the recorded hash matches today\'s English bytes', () => {
    const { dir, en } = setup();
    expect(servedSpanishFile(dir, 'kpis.json')).toBeNull();
    const hash = createHash('sha256').update(en).digest('hex');
    writeFileSync(join(dir, 'translation-hashes.json'), JSON.stringify({ version: 2, locales: { es: { hashes: { 'kpis.json': hash } } } }));
    expect(servedSpanishFile(dir, 'kpis.json')).toEqual([{ id: 'k', label: 'Muertos', value: '1' }]);
    writeFileSync(join(dir, 'data', 'kpis.json'), JSON.stringify([{ id: 'k', label: 'Killed', value: '2' }]));
    expect(servedSpanishFile(dir, 'kpis.json')).toBeNull();
  });
});
