/**
 * The instructions the script agent gets (daily-video workflow, through a
 * step output — `prompt:` never passes through a shell). The facts are not in
 * here: they are in the context file the agent reads, and the judge
 * (judge.ts) checks the answer against that same file. These rules only say
 * what a good script looks like; the judge enforces the ones that matter.
 */
export const CONTEXT_PATH = 'video/output/formats/model-context.json';
export const SCRIPT_PATH = 'video/output/formats/script.json';

const COMMON = `
You are writing the narration and on-screen text of a short vertical news video for Watchboard, an open intelligence dashboard. Read ${CONTEXT_PATH}: it holds everything you may say. Then write ONLY a JSON object to ${SCRIPT_PATH} (no markdown fences, no commentary), and stop.

Rules that apply to every word:
- Use only facts stated in the context file. Do not search, fetch or read anything else. Do not use sub-agents or background tasks.
- Every number you write (counts, percentages, money, years) must appear in the context exactly as a number. Write dates as words ("December 14", never "12/14"). Never estimate, round up or combine figures.
- Attribute claims: "according to Reuters", "the health ministry said", "Israel's army says". A claim by one side is stated as that side's claim.
- A KPI's asOf is the day its figure is of: you may say "as of December 20". A checkedOn is only the day we verified it: never give it as the figure's date.
- When a story rests on one publisher, or on state media, or on an anonymous official, say so.
- Plain, calm newsroom English. Present tense for what is happening now. No hype ("shocking", "huge", "slams"), no "breaking", no questions to the viewer, no emoji, no hashtags, no URLs, no exclamation marks.
- The narration is read by a synthetic voice: write numbers as digits ("4,386", "6.4 percent"), spell out abbreviations the first time unless universally known (UN, US, EU, NATO).
`.trim();

const BRIEF = `
Format: the daily brief. The context lists the stories already chosen, in order. Write one entry per story, same order, same eventId:

{"format":"brief","stories":[{"eventId":"…","headline":"…","highlight":"…","context":"…","say":"…","kpiId":"…","link":{"placeId":"p1","kind":"link"},"caveat":"…"}]}

- headline: at most 70 characters, sentence case, says what happened. It is the largest text on screen.
- highlight: optional, 1-4 words copied exactly from the headline that carry the news (shown in amber).
- context: optional, at most 100 characters, one line under the headline: why it matters or what led to it.
- say: what the voice reads for this story, 2 sentences, at most 230 characters. The first sentence states the news (it may repeat the headline in other words); the second gives one fact of context or says who reported it.
- kpiId: optional, the id of ONE kpi of that story whose figure helps understand the news. Leave it out when none is directly related.
- link: optional, when the event connects the place it is drawn at to one other listed place (a strike from one to the other, a broken relation, an agreement). kind is "strike", "cut" (a relation broken) or "link". For a strike, placeId is where it came FROM (the attacker's country, never the target): the arrow lands at drawnAt. Leave it out when the event does not say who struck.
- caveat: optional, at most 30 characters, e.g. "Single source", "Based on state media", "Army's own figures".
`.trim();

/** What the good-news edition adds to the brief's rules. */
const PROGRESS = `
This is the progress edition: it tells what went right in science, health, energy, nature and space.
- Say what was achieved and who gains from it, as plainly as the rest: a trial result is a result in a trial, not a cure; an approval is an approval. Keep every limit the event states (a small trial, one company's own figures, an early phase).
- No cheering, no "hope", no "miracle", no "game-changer".
- Read each event whole. When it is really a setback, a warning, a dispute, politics or company finance, still write its entry and add "notGoodNews": true to it: it is left out. Do not use it for good news that has limits.
- The list may hold one story more than the video tells; write them all.
`.trim();

const DEEP = `
Format: the deep dive — one story explained in about 70 seconds, for someone who has not followed it. The story is the event anchorEventId; the other events are its background. Write 6 to 8 scenes, in this order, each kind at most once:

{"format":"deepdive","title":"…","scenes":[ … ]}

1. {"kind":"hook","eventId":"<anchorEventId>","headline":"…","highlight":"…","say":"…"} — headline at most 48 characters; say: 1-2 sentences that state the news and promise what we know and what we don't.
2. {"kind":"where","placeIds":["p1","p2"],"highlights":[{"country":"…","color":"red|amber|blue|green"}],"arcs":[{"from":"p1","to":"p2","kind":"strike|link|cut"}],"say":"…"} — where this happens and who is involved. Place ids and country names only from the context lists. A strike's "from" is the attacker and its "to" is what was hit; one no event states is not drawn.
3. {"kind":"timeline","items":[{"eventId":"…","label":"…"}],"say":"…"} — 2 to 5 earlier events that led here, oldest first; label at most 28 characters. In say, name every item in that order with its date ("On December 18, …"), one short sentence each: an item the voice does not name is left out, so list only what fits. The video shows each event's own date: do not put dates in labels.
4. {"kind":"numbers","kpiIds":["…"],"say":"…"} — 1 to 3 KPIs that measure the situation; say the figures with what they measure and who counted them.
5. optional, one of:
   {"kind":"quote","eventId":"…","text":"…","say":"…"} — text copied word for word from that event's detail (at most 160 characters), or
   {"kind":"list","eventId":"…","title":"…","items":["…"],"say":"…"} — 2 to 4 short points (at most 60 characters each) of what a plan, deal or report contains, from that event.
6. {"kind":"caveat","eventIds":["…"],"known":["…"],"unknown":["…"],"say":"…"} — what rests on which sources, and what is not known or not published yet (1 to 3 short lines each, at most 50 characters). Never skip this scene.
7. optional {"kind":"next","eventId":"…","label":"…","date":"YYYY-MM-DD","placeId":"…","say":"…"} — the next thing to watch, only if an event names it; date only if that event states it.

- title: at most 60 characters, for the post that carries the video.
- Each say is 1 to 3 sentences, at most 300 characters. All says together: 600 to 1,000 characters.
`.trim();

export function buildPrompt(format: 'brief' | 'progress' | 'deepdive'): string {
  return `${COMMON}\n\n${format === 'deepdive' ? DEEP : format === 'progress' ? `${BRIEF}\n\n${PROGRESS}` : BRIEF}\n`;
}
