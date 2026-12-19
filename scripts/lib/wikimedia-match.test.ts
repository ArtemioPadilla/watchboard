import { describe, it, expect } from 'vitest';
import { DocFreq, matchWikimedia, isSearchBackfilled, articleTitle, fileTitle, yearSpans, keys, countriesNamed, foreignCountries, distinctCoverage } from './wikimedia-match';

// A small corpus where "war", "battle", "united states", "crisis" and
// "president" are common, as they are across the real event titles.
const df = new DocFreq();
for (const t of [
  'Battle of Kursk', 'Battle of Midway', 'Battle of Britain', 'War in Ukraine escalates', 'Civil war resumes',
  'United States imposes sanctions', 'United States election', 'President signs decree', 'Crisis deepens',
  'War crimes inquiry', 'Ceasefire collapses', 'Peace talks resume', 'Italy surrenders', 'Germany invades Poland',
  'Sheinbaum approval rises', 'Hostage deal reached', 'Gaza ceasefire', 'Mexico City protests',
]) df.add(t);

const wp = (article: string, file: string) => ({
  url: `https://en.wikipedia.org/wiki/${encodeURIComponent(article.replace(/ /g, '_'))}`,
  source: `Wikipedia / ${article}`,
  thumbnail: `https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/${file}/330px-${file}`,
});

describe('matchWikimedia — the December 2026 audit examples are flagged', () => {
  it.each([
    ['Italy Declares War on Britain and France', 'Jun 10, 1940', 'Napoleonic Wars', 'Napoleonic_Wars_(revision).jpg'],
    ['Sheinbaum Delivers Upbeat First Annual Government Report', 'Oct 1, 2025', 'Assassination of Charlie Kirk', 'Charlie_Kirk_shooting_scene_aerial_view_close_up.jpg'],
    ['9,000 Families Displaced — 50 Rural Communities Abandoned', 'Feb 2025', 'Amish', 'Lancaster_County_Amish_03.jpg'],
    ['Great Green Wall: Senegal Section Reaches 60,000+ Hectares', '2025', 'Tyre, Lebanon', 'SubmergedEgyptianHarbour_TyreSour.jpg'],
  ])('%s', (title, year, article, file) => {
    const v = matchWikimedia(wp(article, file), { title, year, tracker: 'tracker' }, df);
    expect(v.suspect).toBe(true);
    expect(v.reason).toMatch(/^wikimedia-mismatch: /);
  });

  it('flags an article about a year far from the event (Gaza War 2008–2009 on a 2023 event)', () => {
    const v = matchWikimedia(wp('Gaza War (2008–2009)', 'Cast_lead_map.png'), { title: 'IDF Ground Invasion of Northern Gaza Begins', year: 'Oct 27–28, 2023' }, df);
    expect(v.suspect).toBe(true);
    expect(v.reason).toMatch(/2008\/2009/);
  });
});

describe('matchWikimedia — round 2: only generic words, or another country (web audit, December 2026)', () => {
  it.each([
    // world-war-2 timeline, battle-stalingrad: the Bulge photo shares only "battle".
    ['Battle of Stalingrad — War\'s Bloodiest Battle Begins', 'Aug 23, 1942', 'World War II world war 2', 'Battle of the Bulge', '117th_Infantry_North_Carolina_NG_at_St._Vith_1945.jpg', /generic words/],
    // reforestation timeline, ggw-progress-review-2016: "great" and "wall", and a factory in China.
    ['Great Green Wall 10-Year Review: 15% Completion — Senegal and Niger lead', '2016', 'Reforestation reforestation', 'Great Wall Motor', 'Great_Wall_Motor_R&D_Center_in_Baoding,_Hebei,_China.jpg', /China/],
    // sudan-conflict: "civil war" in common, Somalia named.
    ['Sudan Splits: Two Rival Governments Assert Sovereignty', '2025', 'Sudan Conflict sudan conflict', 'Somali Civil War', 'Map_of_the_Somali_Civil_War.svg.png', /wikimedia-mismatch/],
    ['S-400 Purchase from Russia — NATO Crisis', '2019', 'Turkey turkey', 'Greenland crisis', 'Hands_off_Greenland_protest_against_Donald_Trump_in_Copenhagen.jpg', /generic words|Greenland/],
  ])('%s', (title, year, tracker, article, file, reason) => {
    const v = matchWikimedia(wp(article, file), { title, year, tracker }, df);
    expect(v.suspect).toBe(true);
    expect(v.reason).toMatch(reason);
  });

  it('a candidate naming the event\'s year passes the generic-word rule (Mexican Movement of 1968 for a 1968 event)', () => {
    const ev = { title: 'Student Movement Forms Its Strike Council', detail: 'The 1968 movement organises.', year: '1968-08-01', tracker: 'Tlatelolco 1968 tlatelolco 1968' };
    const v = matchWikimedia(wp('Mexican Movement of 1968', 'Exèrcit_al_Zócalo-28_d\'agost.jpg'), ev, df);
    expect(v.distinctCoverage).toBe(0);
    expect(v.suspect).toBe(false);
    // The same words without the year in common are a mismatch.
    expect(matchWikimedia(wp('Mexican Movement', 'Zocalo.jpg'), ev, df).suspect).toBe(true);
  });

  it('a country the event itself names is not foreign; words are whole ("Francesca" is not France)', () => {
    expect(countriesNamed('Piero della Francesca 021')).toEqual([]);
    expect(countriesNamed('Israelis rally; Somali forces')).toEqual(['Israel', 'Somalia']);
    expect(foreignCountries(wp('Somali Civil War (2009–present)', 'Map.png'), { title: 'Al-Shabaab attack', tracker: 'Somalia Conflict' })).toEqual([]);
    // The event names no country: nothing to contradict.
    expect(foreignCountries(wp('Greenland crisis', 'x.jpg'), { title: 'NATO summit opens' })).toEqual([]);
  });

  it('generic words are dropped from the distinctive coverage', () => {
    expect(distinctCoverage(wp('Battle of the Bulge', 'x.jpg'), { title: 'Battle of Stalingrad' }, df)).toBe(0);
    expect(distinctCoverage(wp('Civil War', 'War.jpg'), { title: 'Civil war resumes' }, df)).toBeNull();
  });
});

describe('matchWikimedia — right pictures pass', () => {
  it.each([
    ['Battle of the Sakarya — Turning Point in Independence War', '1921', 'Battle of the Sakarya', 'Battle_of_Sakarya_1921.jpg'],
    ["Egyptian-Ottoman Forces Destroy Dir'iyah", 'Sep 1818', 'Diriyah', 'At-Turaif_District_of_Diriyah,_Saudi_Arabia.jpg'],
    ['Morales Bermúdez Ousts Velasco; Reverses Reforms', '1975', 'Juan Velasco Alvarado', 'Juan_F._Velasco_Alvarado.jpg'],
    ['Hassan Sheikh Mohamud Re-elected, Declares Total War on Al-Shabaab', 'May 2022', 'Somali Civil War (2009–present)', 'Map_of_the_Somali_Civil_War.svg.png'],
    // An odd article (the painter) with the right painting: the file name carries it.
    ['Battles of Contreras and Churubusco', 'Aug 19–20, 1847', 'Carl Nebel', 'Nebel_Mexican_War_07_Battle_of_Churubusco_(cropped).jpg', 'Mexico-US Conflict mexico us conflict'],
  ])('%s', (title, year, article, file, tracker = 'Somalia Conflict somalia conflict') => {
    expect(matchWikimedia(wp(article, file), { title, year, tracker }, df).suspect).toBe(false);
  });
});

describe('helpers', () => {
  it('only checks pictures the text-search backfill wrote', () => {
    expect(isSearchBackfilled(wp('Diriyah', 'x.jpg'))).toBe(true);
    expect(isSearchBackfilled({ source: 'Reuters', thumbnail: 'https://upload.wikimedia.org/x.jpg' })).toBe(false);
    expect(isSearchBackfilled({ source: 'Wikipedia / X', thumbnail: 'https://cdn.example.com/x.jpg' })).toBe(false);
  });
  it('reads titles from source, url and file name', () => {
    expect(articleTitle({ source: 'Wikipedia / Recep Tayyip Erdo%C4%9Fan' })).toBe('Recep Tayyip Erdoğan');
    expect(fileTitle('https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Ruins_of_Guernica.jpg/330px-Ruins_of_Guernica.jpg')).toBe('Ruins of Guernica');
    expect(fileTitle('https://upload.wikimedia.org/x/page1-330px-Sirens-2023.pdf.jpg')).toBe('Sirens-2023');
  });
  it('reads year spans, open-ended included', () => {
    expect(yearSpans('Somali Civil War (2009–present)')).toEqual([[2009, Infinity]]);
    expect(yearSpans('Blockade of Germany (1939–1945)')).toEqual([[1939, 1945]]);
    expect(yearSpans('Nuremberg (2025 film)')).toEqual([[2025, 2025]]);
  });
  it('folds diacritics and apostrophes, and cuts long words to six letters', () => {
    expect([...keys("Erdoğan's Ukrainian Forces")]).toEqual(['erdoga', 'ukrain', 'force']);
  });
});
