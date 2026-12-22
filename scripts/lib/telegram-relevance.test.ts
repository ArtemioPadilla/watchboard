import { describe, expect, it } from 'vitest';
import { independentOutlets, relevanceOf, RELEVANCE_MIN, reportedDeaths, withoutAttribution } from './telegram-relevance';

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
    ['sudan-conflict', 'At least 24 civilians killed in Al Nohud, West Kordofan, in attacks attributed to the RSF, Infobae reports', 1],
    ['yemen-conflict', 'Strike on Ahfad Bilal camp near Sanaa kills at least 17; Houthis blame Saudi aircraft', 2],
    ['iraq', "Two oil tankers struck by drone at Iraq's Basra ports, Reuters reports", 2],
    ['spacex-history', "SpaceX catches the Starship upper stage with the tower's arms, completing the first double catch", 5],
    ['china-tech-revolution', 'US House passes Export Controls Modernization Act 331-0 to keep advanced AI chips from China', 4],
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
  ])('leaves for the roundup %s: %s', (slug, title, outlets) => expect(score(slug, title, outlets)).toBeLessThan(RELEVANCE_MIN));

  it('a story under the bar crosses it when other outlets pick it up', () => {
    const title = "Lula names diplomat Audo Faleiro as Brazil's next foreign minister";
    expect(score('brazil', title, 2)).toBeLessThan(RELEVANCE_MIN);
    expect(score('brazil', title, 5)).toBeGreaterThanOrEqual(RELEVANCE_MIN);
  });

  it("the deaths a speech mentions are not the news", () => {
    const speech = "Hezbollah chief Qassem vows protests have 'no limits' and says 10,000 killed by Israel";
    expect(relevanceOf({ title: speech, tracker: t('lebanon-war-2026'), outlets: 1 }).score).toBe(0);
  });

  it('an unverified mark and repeats of the same tracker lower it; the log says why', () => {
    const title = 'Strike kills at least 30 in Hodeidah';
    expect(score('yemen-conflict', title, 1, { unverified: true })).toBeLessThan(score('yemen-conflict', title));
    expect(score('yemen-conflict', title, 1, { recentPosts: 1 })).toBe(score('yemen-conflict', title) - 8);
    expect(score('yemen-conflict', title, 1, { recentPosts: 9 })).toBe(score('yemen-conflict', title) - 16);
    expect(relevanceOf({ title, tracker: t('yemen-conflict'), outlets: 3 }).why).toBe('3 outlets +29, 30 dead +42');
  });
});
