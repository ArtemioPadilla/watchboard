/**
 * What the sessions of the year recap are asked (year-recap.yml, through a
 * step output). The rules that matter are enforced by recap-year.ts.
 */
import { GOOD_NEWS_HOSTS, LIMITS, MAX_STORIES, type RecapEdition } from './recap-year.js';

const DIR = 'video/output/recap';
export const pathsOf = (e: RecapEdition) => ({
  candidates: `${DIR}/${e}/candidates.md`,
  yearPage: `${DIR}/${e}/year-page.md`,
  picks: `${DIR}/${e}/picks.json`,
  problems: `${DIR}/${e}/problems.md`,
  photos: `${DIR}/${e}/photos.md`,
  photoPicks: `${DIR}/${e}/photo-picks.json`,
});

const WHAT: Record<RecapEdition, (year: number) => string> = {
  year: (y) => `the news that shaped ${y}: what someone who was away all year has to know. Wars and peace, elections and falls of government, disasters with their toll, science and space, sport when the whole world watched, and at most two pieces of good news. Weigh what changed for how many people, not how many articles there were. A country of a billion people is not a footnote, and the whole world is in it: among your stories at least four of Latin America (one of them Mexico's biggest), three of Africa and five of Asia and the Middle East; no more than four of one country, no more than three of one war.`,
  good: (y) => `the good news of ${y}: what went right for people, animals and the planet. Things done, approved, found, recovered or measured: a species back, a disease down, a treatment approved, a treaty in force, a record of clean energy. Mix them: no more than four of medicine, four of animals, two of space. Leave out company announcements, promises, politics, sport and anything contested by its own experts. When the good news has a limit, its figure's label says it ("since 2000, though 72,000 still died").`,
};

/** A rule refuses any other site, so the session is told which ones it takes. */
const MAY_CITE = `Official bodies, news agencies, major outlets, universities and these institutions and specialised press: ${GOOD_NEWS_HOSTS.join(', ')}. Any other site fails the check, however right it is: cite the body or the outlet it took the news from.`;

/** What each field of a story must be: the same for the one who chooses and the one who mends. */
const RULES = `
- date: the day it happened. For a figure published about a stretch of time, the day it was published.
- text: one sentence, present tense, said aloud and shown in large letters. Four seconds of voice: about 50 characters, never over ${LIMITS.text.en - 2} in English and ${LIMITS.text.es - 2} in Spanish. What does not fit goes in the label or stays out. Someone who has never heard of it understands it: say who people are ("Turkey’s president …", "the singer …"). Plain: no hype, no "breaking", no exclamation or hashtag.
- value and label: one figure that gives the size of it, printed by a page you cite, written as the page writes it ("2,663", "51.7%", "13.2 months", "16 of 20"; at most ${LIMITS.value} characters), and what it counts (at most 64 characters, lower case, reads on from the figure). Read the two together aloud: "6,159 people killed, activists say". "At least" or "more than" is a plus sign on the value ("10,000+"), never words in the label. For something that kept growing, the latest figure and not the first day's. The same digits in both languages, the unit in each one's ("64 million", "64 millones"). Leave both out rather than use one you did not see on a page. If it is already in the text, give another. One page has to print the figure and tell the story. Never a year as the figure.
- Never write "first", "record", "largest", "worst" or the like unless a page you cite says it.
- highlight: one to four words copied from the text, letter by letter, that carry the news.
- es: write it again from the facts as a Mexican newsroom would say it, never word by word from the English. "Estados Unidos", never "EE. UU."; names as the Spanish press writes them; figures with the same digits. Everyday words ("calles y carreteras", never "vialidades"). "Median" is "mediana", never "media". The label keeps the year and the limit that the English one gives.
- place: the town, region or sea where it happened, at most ${LIMITS.place} characters, with its latitude and longitude. News of the whole world has the city of who reports it ("WHO, Geneva"/"OMS, Ginebra"), and a flight its launch site. country: the English name a world map gives it ("United States of America", "Dem. Rep. Congo"), or null at sea.
- "aroundTheMoon": true only for a flight to the Moon.
- photos: two or three short searches, in English, for a freely licensed photo on Wikimedia Commons of the subject: first the most exact ("Floreana giant tortoise"), last the safest ("Galapagos tortoise"). People by their full name.
`.trim();

/** `until`: the last day a story may be of. */
export function pickPrompt(e: RecapEdition, year: number, until: string): string {
  const p = pathsOf(e);
  const open = e === 'good'
    ? `"open": three to five subjects of your list worth watching in ${year + 1} ("High seas", "Measles")`
    : '"open": three to five countries or territories whose armed conflicts are still open at the end of the year';
  return `
You are the editor of Watchboard's year recap, an 80-second vertical video in English and another in Spanish. This one is ${WHAT[e](year)}

1. Read ${p.candidates}: our own events of ${year}, month by month. "topics" and "outlets" say how widely each was told. It is incomplete: our coverage is thin in some months and misses whole stories.
2. ${e === 'year' ? `Read ${p.yearPage}: the events a public page of the year lists. It is there to find stories by, never a source. Then search` : 'So search'} the web too: the year in review of several major outlets and agencies, and for each month its biggest stories. Anything that belongs here and is not in our file comes in the same way. Do this before you choose.
3. Choose 24 stories from January 1 to ${until}: at least two for every month that has ended. Up to ${MAX_STORIES} are told; the others stand in when one of yours fails its check. "rank" 1 is the one that matters most, 24 the least, no ties.
4. For each, open at least one of its pages with WebFetch and take the facts from it. Use pages that open: an article, not a PDF, a live blog, a video or a home page. ${e === 'good' ? MAY_CITE : 'Official bodies, news agencies and major outlets only.'} The outlet's own page (apnews.com, npr.org, reuters.com), never the copy at a local station or an aggregator. No wikis, no social networks. Give two pages from different publishers when you can, best first: a rule will open them again and drop the story when none says what you wrote.
5. Write ONLY the JSON below to ${p.picks}, and stop. Write no other file.

{${open.split(':')[0]}:{"en":["…"],"es":["…"]},"stories":[{
 "id":"short-slug","date":"YYYY-MM-DD","rank":1,
 "en":{"text":"…","highlight":"…","value":"…","label":"…","place":"…"},
 "es":{"text":"…","highlight":"…","value":"…","label":"…","place":"…"},
 "lat":0.0,"lon":0.0,"country":"…",
 "sources":[{"name":"…","url":"https://…"}],
 "photos":["…","…"]}]}

- ${open}, each at most 16 characters, the same ones in both languages.
${RULES}
`.trim();
}

export function repairPrompt(e: RecapEdition, year: number, until: string): string {
  const p = pathsOf(e);
  return `
You are the editor of Watchboard's year recap of ${year} (${e === 'good' ? 'its good news' : 'the news that shaped it'}). Some of the stories in ${p.picks} did not pass their check: ${p.problems} says which, why, and which months have none left.

Read both. Mend each story that deserves it: find with WebSearch and open with WebFetch a page that says it and can be read, correct the text, or give another figure that the page prints. When it cannot be mended, put another story of the same month in its place. Every month that has ended needs at least one that passes. Keep the stories that passed as they are, except for what problems.md says of them, and "rank" without ties. Dates from January 1 to ${until}. No PDFs.${e === 'good' ? ` ${MAY_CITE}` : ''}

${RULES}

Write the whole corrected JSON to ${p.picks}, and stop. Write no other file.
`.trim();
}

export function photoPrompt(e: RecapEdition): string {
  const p = pathsOf(e);
  return `
You choose the photos of a news video. Read ${p.photos}: for each story, what it says and a sheet of freely licensed photos (an image file to open with Read), numbered from left to right and from top to bottom, with what each file says of itself.

Open every sheet and look. Choose the photo that shows the story's subject: that person, that animal, that place, that machine. It fills a wide band, 950 by 330, so its subject must survive being cut to a strip, unless it is a portrait.
- It may be from another year or another place of the same kind when nothing better exists: the year is printed beside it. Your caption then says what it really is ("Amur tiger, Helsinki").
- Never one that would make the viewer believe something false: another person, another flood, another war's damage.
- No corpses or wounds, no child whose face can be recognised, no text or watermark across it, no blurred or tiny subject.
- When nothing shows the subject, a clear photo of the city, the country's landscape or the building is better than none, with a caption that names it ("Santiago, Chile").
- None, only when every photo would mislead: the map tells the story alone.

Write ONLY this JSON to ${p.photoPicks}, and stop. No sub-agents, no background tasks, no other file:
{"<story id>":{"n":3,"y":40,"en":"…","es":"…"},"<story id>":null}

- y: how far down the photo the middle of what must be seen is, from 0 (top) to 100 (bottom): the strip is cut around it. For a person or an animal, the face.
- en, es: what the photo shows, at most 24 characters in each language, from what its file says and you see. Empty when it is obvious.
`.trim();
}
