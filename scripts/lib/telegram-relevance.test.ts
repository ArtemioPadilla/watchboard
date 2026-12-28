import { describe, expect, it } from 'vitest';
import { deathsOfTheStory, independentOutlets, MANY_DEATHS, MASS_DEATHS, relevanceOf, RELEVANCE_MIN, reportedDeaths, tellsAnotherTime, withoutAttribution } from './telegram-relevance';

const t = (slug: string) => ({ slug });
const score = (slug: string, title: string, outlets = 1, more: { unverified?: boolean; recentPosts?: number } = {}) =>
  relevanceOf({ title, tracker: t(slug), outlets, ...more }).score;

describe('reportedDeaths', () => {
  it.each([
    ['Strike on Ahfad Bilal camp near Sanaa kills at least 17; Houthis blame Saudi aircraft', 17],
    ['At least 24 civilians killed in Al Nohud, West Kordofan', 24],
    ['Armed attack in Quinchía leaves eight dead and seven wounded', 8],
    ['Serbian factory blast death toll rises to 20, interior minister says', 20],
    ['El Niño floods in Ecuador kill 85, with nearly 20,000 affected in Manta', 85],
    ['OCHA alarmed by drone strikes in Nyala that reportedly killed dozens of civilians', 24],
    ["Russian daytime strike on Zhmerynka kills 16-year-old boy, injures 18 in Vinnytsia Oblast", 1],
    ["Bombing in Barrancominas kills Segunda Marquetalia leader 'Doble Cero'", 1],
    ['Dead Sea level falls 3 metres as deadline passes', 0],
    ['Court upholds death penalty for 12 defendants', 0],
    ['South Korea activates stock market stabilisation fund', 0],
  ])('%s → %i', (title, n) => expect(reportedDeaths(title)).toBe(n));
});

describe('deathsOfTheStory', () => {
  it("leaves out a war's running total", () => {
    expect(deathsOfTheStory("Gaza's death toll rose to 74,944 with 176,651 injured since October 2023")).toBe(0);
    expect(deathsOfTheStory('Strikes killed 11 people; the toll since October 2023 is 74,944 killed')).toBe(11);
    expect(deathsOfTheStory('Earthquake kills 1,400')).toBe(1400);
  });
});

describe('withoutAttribution', () => {
  it('drops who says so, so "France 24" is not a figure', () => {
    expect(withoutAttribution('Judge opens proceedings against Michel Aoun, France 24 reports')).toBe('Judge opens proceedings against Michel Aoun');
    expect(withoutAttribution('Two tankers hit sea mines, citing Anadolu Agency')).toBe('Two tankers hit sea mines');
    expect(withoutAttribution('Zelensky says Russia attacked, killing six')).toBe('Zelensky says Russia attacked, killing six');
  });
});

describe('independentOutlets', () => {
  it('counts an outlet once, a wire story once, and no tier 4', () => {
    expect(independentOutlets([
      { outlet: 'reuters', tier: 2, syndicate: 'w1' }, { outlet: 'daily-x', tier: 3, syndicate: 'w1' },
      { outlet: 'bbc', tier: 2 }, { outlet: 'bbc', tier: 2 }, { outlet: 'someone', tier: 4 },
    ])).toBe(2);
  });
});

// Real updates of 20-22 December 2026 with the outlets they had, judged by hand.
describe('relevanceOf: what gets its own post', () => {
  it.each([
    ['lebanon-war-2026', 'One killed, three wounded in gunfire after Hezbollah rally in Beirut, security officials tell Reuters', 5],
    ['super-el-nino-2026', 'El Niño floods in Ecuador kill 85, with nearly 20,000 affected in Manta', 1],
    ['sudan-conflict', 'At least 24 civilians killed in Al Nohud, West Kordofan, in attacks attributed to the RSF, Infobae reports', 2],
    ['yemen-conflict', 'Strike on Ahfad Bilal camp near Sanaa kills at least 17; Houthis blame Saudi aircraft', 2],
    ['iraq', "Two oil tankers struck by drone at Iraq's Basra ports, Reuters reports", 3],
    ['spacex-history', "SpaceX catches the Starship upper stage with the tower's arms, completing the first double catch", 6],
    ['china-tech-revolution', 'US House passes Export Controls Modernization Act 331-0 to keep advanced AI chips from China', 6],
    ['lebanon', 'Beirut port blast judge issues arrest warrants for ex-army chief Kahwaji and ex-intelligence chief', 4],
  ])('posts %s: %s', (slug, title, outlets) => expect(score(slug, title, outlets)).toBeGreaterThanOrEqual(RELEVANCE_MIN));

  it.each([
    ['spain-snap-election', 'Vox confirms it will vote to make Feijóo prime minister, undecided on joining a coalition', 1],
    ['ice-history', 'Border czar Homan vows to ramp up ICE arrests next year', 1],
    ['iran-conflict', "Ben-Gvir accuses Israel's government of concealing renewed Iranian attacks, Jerusalem Post reports", 1],
    ['somalia-conflict', 'Turkey denies its F-16 jets accidentally bombed Somali federal forces', 2],
    ['fukushima-disaster', 'Japan to revise Fukushima decommissioning road map by next summer as debris removal lags', 1],
    ['mecca-defense-pact', 'Türkiye and Saudi Arabia seek closer defense ties through joint production, Anadolu reports', 1],
    ['hormuz-food-security', "Brent tops $93 as tanker attacks spread to Iraq's Basra, The National reports", 1],
    ['ukraine-war', 'Russian attacks kill six, injure 26 across Ukraine over past day; 126 drones launched overnight', 1],
    // Over the bar of 40 in force from 22 to 25 December, under this one.
    ['sudan-conflict', 'At least 24 civilians killed in Al Nohud, West Kordofan, in attacks attributed to the RSF, Infobae reports', 1],
    ['iraq', "Two oil tankers struck by drone at Iraq's Basra ports, Reuters reports", 2],
    ['china-tech-revolution', 'US House passes Export Controls Modernization Act 331-0 to keep advanced AI chips from China', 4],
  ])('leaves for the roundup %s: %s', (slug, title, outlets) => expect(score(slug, title, outlets)).toBeLessThan(RELEVANCE_MIN));

  it('a story under the bar crosses it when other outlets pick it up', () => {
    const title = "Lula names diplomat Audo Faleiro as Brazil's next foreign minister";
    expect(score('brazil', title, 5)).toBeLessThan(RELEVANCE_MIN);
    expect(score('brazil', title, 9)).toBeGreaterThanOrEqual(RELEVANCE_MIN);
  });

  it("the deaths a speech mentions are not the news", () => {
    const speech = "Hezbollah chief Qassem vows protests have 'no limits' and says 10,000 killed by Israel";
    expect(relevanceOf({ title: speech, tracker: t('lebanon-war-2026'), outlets: 1 }).score).toBe(0);
  });

  it('nor the deaths somebody names in an address; the verb "address" is not one (Pope, 26 Dec 2026)', () => {
    const pope = 'In Pope Leo XIV’s Christmas address, he pointed out civilian deaths in Ukraine, insufficient aid in Gaza and war and hunger in Sudan';
    expect(score('pope-leo-health-crisis', pope, 6)).toBeLessThan(RELEVANCE_MIN);
    expect(score('gaza-war', 'Pope laments 70 killed in Gaza strike', 1)).toBeLessThan(RELEVANCE_MIN);
    expect(score('gaza-war', 'Strike kills 60 in Gaza as leaders meet to address famine', 1)).toBeGreaterThanOrEqual(RELEVANCE_MIN);
  });

  it('an unverified mark and repeats of the same tracker lower it; the log says why', () => {
    const title = 'Strike kills at least 30 in Hodeidah';
    expect(score('yemen-conflict', title, 1, { unverified: true })).toBeLessThan(score('yemen-conflict', title));
    expect(score('yemen-conflict', title, 1, { recentPosts: 1 })).toBe(score('yemen-conflict', title) - 4);
    expect(score('yemen-conflict', title, 1, { recentPosts: 9 })).toBe(score('yemen-conflict', title) - 8);
    expect(relevanceOf({ title, tracker: t('yemen-conflict'), outlets: 3 }).why).toBe('3 outlets +29, 30 dead +42');
  });

  it('mass deaths go out on the first outlet; one short of them, unverified or long ago does not', () => {
    const killed = (n: number) => `Gold mine collapse in South Kivu kills ${n}`;
    expect(score('sahel-insurgency', killed(MASS_DEATHS))).toBeGreaterThanOrEqual(RELEVANCE_MIN);
    expect(score('sahel-insurgency', killed(MASS_DEATHS - 1))).toBeLessThan(RELEVANCE_MIN);
    expect(score('sahel-insurgency', killed(MASS_DEATHS), 1, { unverified: true })).toBeLessThan(RELEVANCE_MIN);
    expect(score('sahel-insurgency', 'Mine collapse in South Kivu killed 60 in 2019, inquiry finds')).toBeLessThan(RELEVANCE_MIN);
  });

  it('ten dead go out once a second outlet tells it; nine, one outlet or a sum of days do not', () => {
    const crash = (n: number) => `Passenger vehicle falls into ravine in Chiapas, leaving at least ${n} dead`;
    expect(score('mexico', crash(11), 2)).toBeGreaterThanOrEqual(RELEVANCE_MIN);
    expect(score('mexico', crash(11), 2, { recentPosts: 2 })).toBeGreaterThanOrEqual(RELEVANCE_MIN);
    expect(score('mexico', crash(MANY_DEATHS), 1)).toBeLessThan(RELEVANCE_MIN);
    expect(score('mexico', crash(MANY_DEATHS - 1), 2)).toBeLessThan(RELEVANCE_MIN);
    expect(score('mexico', crash(MANY_DEATHS), 2, { unverified: true })).toBeLessThan(RELEVANCE_MIN);
    expect(score('ukraine-war', 'OCHA reports over 10 killed in three days', 2)).toBeLessThan(RELEVANCE_MIN);
    expect(score('ukraine-war', 'Russian attacks kill 11 across Ukraine over past day', 2)).toBeLessThan(RELEVANCE_MIN);
  });

  it('an update with no recorded event does not go out on one outlet, whatever its toll (Ecuador, 28 Dec 2026)', () => {
    const r = (recorded: boolean, outlets: number) => relevanceOf({ title: 'Heavy rains associated with El Niño left more than 100 dead in Ecuador, the UN said', tracker: t('super-el-nino-2026'), outlets, recorded }).score;
    expect(r(false, 1)).toBeLessThan(RELEVANCE_MIN);
    expect(r(false, 2)).toBeGreaterThanOrEqual(RELEVANCE_MIN);
    expect(r(true, 1)).toBeGreaterThanOrEqual(RELEVANCE_MIN);
  });

  it('a running toll or a study of months of deaths is a figure, not deaths today', () => {
    expect(score('drc-ebola', 'Ebola toll in DR Congo reaches 1,200 deaths since May')).toBeLessThan(RELEVANCE_MIN);
    expect(score('quakes', 'Study estimates June quakes killed 4,100 people')).toBeLessThan(RELEVANCE_MIN);
    expect(score('quakes', 'Earthquake in Turkey kills 1,400')).toBeGreaterThanOrEqual(RELEVANCE_MIN);
  });

  it.each([
    ['philippines', 'ICC convicts former President Rodrigo Duterte of crimes against humanity', 4],
    ['ukraine-war', 'Ukraine strikes Kerch rail bridge', 4],
    ['afghanistan', 'Pakistan carried out airstrikes in Paktika province', 4],
    ['peru', 'Peru swears in new president after Congress vote', 4],
  ])('counts as something done %s: %s', (slug, title, outlets) => expect(score(slug, title, outlets)).toBeGreaterThanOrEqual(RELEVANCE_MIN));

  it('somebody saying something, with nothing done, needs more outlets than an event', () => {
    expect(score('spacex-history', 'Musk says Starship could reach Mars next year', 6)).toBeLessThan(RELEVANCE_MIN);
  });
});

describe('tellsAnotherTime', () => {
  const dec = new Date('2026-12-25T00:00:00Z');
  it.each([
    ['Israeli hostage killed in October 2023 identified', dec, true],
    ['SpaceX slowed Starlink in October, report says', dec, true],
    ['Vote held in 2019 annulled', dec, true],
    ['Fighting resumed in November after the truce', dec, false],
    ['Election to be held in December', dec, false],
    ['Turnout in December breaks record', new Date('2027-01-03T00:00:00Z'), false],
    ['Quake hits in 2026', dec, false],
  ])('%s', (title, now, past) => expect(tellsAnotherTime(title, now)).toBe(past));
});
