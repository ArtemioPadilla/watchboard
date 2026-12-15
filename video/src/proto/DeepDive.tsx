import React from 'react';
import {AbsoluteFill, Audio, Sequence, interpolate, staticFile, useVideoConfig} from 'remotion';
import story from './stories/lebanon-disarm.json';
import timing from './stories/lebanon-disarm-plan.timing.json';
import levantRaw from './geo/levant.json';
import points from '../../../trackers/lebanon-war-2026/data/map-points.json';
import {MapView, type Region} from './MapView';
import {camAt, type Key} from './geo';
import {C, FONT, MONO, SAFE, W} from './theme';
import {AiLabel, Arc, Captions, Kicker, Pin, Progress, SourceLine, TierBadge, Wordmark, reveal, useT, wordTime, type Word} from './ui';

const levant = levantRaw as unknown as Region;
const LEAD = 0.2;
const PAD = 0.6;
const TAIL = 1.6;
const segs = timing.segments as {index: number; file: string; duration: number; words: Word[]}[];
const starts: number[] = [];
{
  let t = 0;
  segs.forEach((s, i) => {
    starts.push(t);
    t += (i === 0 ? LEAD : 0) + s.duration + PAD;
  });
  starts.push(t + TAIL - PAD);
}
export const DEEP_DIVE_SECONDS = starts[starts.length - 1];
const audioAt = (i: number) => starts[i] + (i === 0 ? LEAD : 0);
/** Absolute time of a spoken word in scene i. */
const at = (i: number, re: RegExp, fb = 0) => audioAt(i) + wordTime(segs[i].words, re, fb);

const LB = {lon: 35.85, lat: 33.85};
const sceneDur = starts.slice(1).map((s, i) => s - starts[i]);
const CHAPTER = ['', 'WHERE', 'HOW WE GOT HERE', 'THE TOLL', 'THE PLAN', 'THE CATCH', 'THE PRESSURE', "WHAT'S NEXT"];

const keys: Key[] = [
  {lon: 35.85, lat: 34.3, scale: 23000, t: 0},
  {lon: 35.85, lat: 34.25, scale: 25500, t: starts[1] + 0.2, ease: 'linear'},
  {lon: 43.5, lat: 31.5, scale: 1150, t: starts[1] + 2.0, ease: 'inOut'},
  {lon: 43.5, lat: 31.5, scale: 1150, t: at(1, /Iran/, 4) + 0.9, ease: 'linear'},
  {lon: 35.9, lat: 33.75, scale: 26000, t: starts[2] - 0.15, ease: 'inOut'},
  {lon: 35.6, lat: 33.4, scale: 21000, t: starts[2] + 1.0, ease: 'inOut'},
  {lon: 35.65, lat: 33.45, scale: 22500, t: starts[3], ease: 'linear'},
  {lon: 35.75, lat: 33.6, scale: 25000, t: starts[6] - 0.3, ease: 'linear'},
  {lon: 35.65, lat: 33.5, scale: 23000, t: starts[6] + 0.8, ease: 'inOut'},
  {lon: 35.7, lat: 33.55, scale: 24000, t: starts[7], ease: 'linear'},
  {lon: 38, lat: 33, scale: 560, t: starts[8], ease: 'inOut'},
];

const CAT: Record<string, string> = {'idf-strike': C.red, 'hezbollah-attack': C.amber, 'ground-operation': '#B07CFF', humanitarian: C.blue, diplomatic: C.green};
const day = (iso: string) => Date.parse(iso + 'T00:00:00Z') / 86400000;
const fmtDay = (d: number) => new Date(d * 86400000).toLocaleDateString('en-US', {month: 'short', day: '2-digit', timeZone: 'UTC'}).toUpperCase();

export const DeepDive: React.FC = () => {
  const t = useT();
  const {fps} = useVideoConfig();
  const scene = Math.max(0, starts.findIndex((s, i) => t >= s && t < starts[i + 1]));
  const cam = camAt(keys, t);
  const s = story.scenes;

  // chronology playhead: narration words map onto milestone dates
  const chron = s[2] as unknown as {from: string; to: string; milestones: {date: string; label: string}[]};
  const chronKeys = [starts[2] + 0.3, at(2, /invasion/, 2), at(2, /^truce/, 4), at(2, /^June/, 7), at(2, /^August/, 9), starts[3] - 0.2];
  const chronDays = [day(chron.from), ...chron.milestones.map((m) => day(m.date)), day(chron.to)];
  const playDay = interpolate(t, chronKeys, chronDays, {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'});
  const inChron = scene >= 2;

  const dim = interpolate(t, [starts[3] - 0.2, starts[3] + 0.3, starts[6] - 0.3, starts[6] + 0.2], [0, 0.72, 0.72, 0], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'})
    + interpolate(t, [starts[7] + 0.5, starts[7] + 1.4], [0, 0.62], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'});

  return (
    <AbsoluteFill style={{backgroundColor: C.bg}}>
      <MapView
        cam={cam}
        region={levant}
        focus={['Lebanon']}
        focusAmount={1}
        highlights={[
          {name: 'Israel', color: C.amber, amount: scene === 1 ? reveal(t, at(1, /Israel/, 3), 0.4) : 0},
          {name: 'Iran', color: C.red, amount: scene === 1 ? reveal(t, at(1, /Iran/, 4), 0.4) : 0},
        ]}
        dim={dim}
        svg={(p) => (
          <>
            {scene === 1 ? (
              <>
                <Arc p={p} from={[34.9, 32.1]} to={[51.4, 35.7]} t={t} t0={at(1, /strikes/, 3)} color={C.red} lift={0.22} />
                <Arc p={p} from={[35.6, 33.25]} to={[35.0, 32.2]} t={t} t0={at(1, /fired/, 2)} color={C.amber} lift={0.6} />
              </>
            ) : null}
            {scene === 6 ? <Arc p={p} from={[35.45, 33.0]} to={[36.1, 33.95]} t={t} t0={at(6, /struck/, 6)} color={C.red} lift={0.3} /> : null}
          </>
        )}
        html={(p) => (
          <>
            {scene === 1 ? (
              <>
                <Pin p={p} lon={51.39} lat={35.69} label="IRAN" color={C.red} t={t} t0={at(1, /Iran/, 4)} kind="dot" />
                <Pin p={p} lon={35.5} lat={33.89} label="LEBANON" color={C.focusStroke} t={t} t0={starts[1] + 1.0} kind="dot" align="left" dy={-34} />
                <Pin p={p} lon={34.85} lat={32.1} label="ISRAEL" color={C.amber} t={t} t0={at(1, /Israel/, 3)} kind="dot" align="left" dy={30} />
              </>
            ) : null}
            {scene >= 2 && scene <= 2
              ? (points as {id: string; lon: number; lat: number; cat: string; date: string}[])
                  .filter((pt) => day(pt.date) <= playDay)
                  .map((pt) => {
                    const xy = p([pt.lon, pt.lat]);
                    if (!xy) return null;
                    const age = (playDay - day(pt.date)) / 6;
                    const k = Math.min(1, age);
                    return <div key={pt.id} style={{position: 'absolute', left: xy[0] - 11, top: xy[1] - 11, width: 22, height: 22, borderRadius: 11, background: CAT[pt.cat] ?? C.mute, opacity: 0.35 + 0.65 * k, transform: `scale(${2.2 - 1.2 * k})`, boxShadow: `0 0 ${16 * (1 - k) + 4}px ${CAT[pt.cat] ?? C.mute}`, border: '2px solid rgba(255,255,255,.7)'}} />;
                  })
              : null}
            {scene === 1 || scene === 2 ? (
              <>
                {(s[1] as unknown as {labels: {name: string; lon: number; lat: number; kind: string}[]}).labels.filter((l) => l.kind !== 'water').map((l, i) => (
                  <Pin key={l.name} p={p} lon={l.lon} lat={l.lat} label={l.name} t={t} t0={starts[2] + 0.5 + i * 0.15} kind={l.kind === 'city' ? 'dot' : 'label'} color={C.ink} align={l.kind === 'country' && l.name === 'SYRIA' ? 'right' : 'right'} />
                ))}
              </>
            ) : null}
            {scene === 6 ? (
              <>
                <Pin p={p} lon={35.5} lat={33.89} label="BEIRUT" sub="PROTESTS · DAY 14" color={C.amber} t={t} t0={at(6, /Beirut/, 2)} align="left" />
                <Pin p={p} lon={36.1} lat={33.95} label="BEKAA" sub="FIRST SINCE SEPT." color={C.red} t={t} t0={at(6, /struck/, 6) + 0.8} />
                <Pin p={p} lon={35.14} lat={33.12} label="UNIFIL HQ" sub="MANDATE ENDS DEC 31" color={C.blue} t={t} t0={at(6, /peacekeepers/, 10)} align="left" />
              </>
            ) : null}
          </>
        )}
      />

      {/* scene overlays */}
      {scene === 0 ? <Hook t={t} /> : null}
      {scene === 2 && inChron ? <Chronology t={t} playDay={playDay} milestones={chron.milestones} from={day(chron.from)} to={day(chron.to)} /> : null}
      {scene === 3 ? <Numbers t={t} /> : null}
      {scene === 4 ? <DocumentCard t={t} /> : null}
      {scene === 5 ? <Caveat t={t} /> : null}
      {scene === 6 ? <Countdown t={t} /> : null}
      {scene === 7 ? <Outro t={t} /> : null}

      {scene > 0 ? <Kicker left="LEBANON WAR 2026" right={CHAPTER[scene]} /> : null}
      <Progress durations={sceneDur} t={t} />
      {scene > 0 && scene < 7 ? <Captions words={segs[scene].words} t={t - audioAt(scene)} /> : null}

      {segs.map((sg, i) => (
        <Sequence key={sg.file} from={Math.round(audioAt(i) * fps)} durationInFrames={Math.ceil((sg.duration + 0.2) * fps)}>
          <Audio src={staticFile(`proto/audio/${story.id}/${sg.file}`)} />
        </Sequence>
      ))}
      <Audio src={staticFile('bg-music.mp3')} loop volume={(f) => interpolate(f / fps, [0, 0.5, DEEP_DIVE_SECONDS - 1.2, DEEP_DIVE_SECONDS], [0, 0.06, 0.06, 0], {extrapolateRight: 'clamp'})} />
    </AbsoluteFill>
  );
};

const Hook: React.FC<{t: number}> = ({t}) => {
  const words = segs[0].words;
  const know = audioAt(0) + wordTime(words, /know,/, 3);
  const dont = audioAt(0) + wordTime(words, /don't/, 4);
  const sc = interpolate(t, [0, 1.2], [1.035, 1], {extrapolateRight: 'clamp'});
  return (
    <>
      <AbsoluteFill style={{background: 'linear-gradient(180deg, rgba(6,8,12,.92) 0%, rgba(6,8,12,.55) 34%, rgba(6,8,12,0) 55%, rgba(6,8,12,.0) 70%, rgba(6,8,12,.85) 100%)'}} />
      <Kicker left="LEBANON · EXPLAINED" right="DEC 15" />
      <div style={{position: 'absolute', top: 350, left: SAFE.left, width: SAFE.right - SAFE.left, transform: `scale(${sc})`, transformOrigin: 'left top'}}>
        <div style={{fontFamily: FONT, fontWeight: 800, fontSize: 118, lineHeight: 0.98, color: C.ink, letterSpacing: -3}}>
          A US plan to <span style={{color: C.red}}>disarm Hezbollah</span>
        </div>
        <div style={{marginTop: 30, fontFamily: MONO, fontSize: 28, color: C.mute}}>Reported Dec 12 · Middle East Eye</div>
      </div>
      <div style={{position: 'absolute', top: 1240, left: SAFE.left, right: W - SAFE.right, display: 'flex', gap: 22, justifyContent: 'center'}}>
        <Tag text="WHAT WE KNOW" color={C.green} a={reveal(t, know - 0.3, 0.3)} />
        <Tag text="WHAT WE DON'T" color={C.red} a={reveal(t, dont - 0.2, 0.3)} outline />
      </div>
    </>
  );
};

const Tag: React.FC<{text: string; color: string; a: number; outline?: boolean}> = ({text, color, a, outline}) => (
  <div style={{opacity: a, transform: `translateY(${(1 - a) * 24}px)`, padding: '18px 28px', borderRadius: 14, background: outline ? 'rgba(6,8,12,.7)' : color, border: `3px solid ${color}`, color: outline ? color : C.bg, fontFamily: MONO, fontWeight: 700, fontSize: 34, letterSpacing: 2}}>{text}</div>
);

const Chronology: React.FC<{t: number; playDay: number; milestones: {date: string; label: string}[]; from: number; to: number}> = ({t, playDay, milestones, from, to}) => {
  const passed = milestones.filter((m) => day(m.date) <= playDay + 0.5);
  const last = passed[passed.length - 1];
  const x0 = SAFE.left;
  const x1 = SAFE.right;
  const X = (d: number) => x0 + ((d - from) / (to - from)) * (x1 - x0);
  const a = reveal(t, starts[2], 0.4);
  return (
    <>
      <AbsoluteFill style={{background: 'linear-gradient(180deg, rgba(6,8,12,.9) 0%, rgba(6,8,12,.0) 30%, rgba(6,8,12,0) 62%, rgba(6,8,12,.9) 78%)', opacity: a}} />
      <div style={{position: 'absolute', top: 340, left: SAFE.left, opacity: a}}>
        <div style={{fontFamily: MONO, fontWeight: 700, fontSize: 96, color: C.ink, letterSpacing: -2}}>{fmtDay(playDay)}<span style={{color: C.dim}}> 2026</span></div>
        <div style={{height: 52, marginTop: 6, fontFamily: FONT, fontWeight: 800, fontSize: 46, color: C.amber}}>{last ? last.label.toUpperCase() : ''}</div>
      </div>
      <svg width={W} height={260} style={{position: 'absolute', top: 1080, left: 0, opacity: a}}>
        <line x1={x0} x2={x1} y1={110} y2={110} stroke="rgba(255,255,255,.2)" strokeWidth={6} strokeLinecap="round" />
        <line x1={x0} x2={X(playDay)} y1={110} y2={110} stroke={C.ink} strokeWidth={6} strokeLinecap="round" />
        {milestones.map((m) => {
          const on = day(m.date) <= playDay;
          return <circle key={m.date} cx={X(day(m.date))} cy={110} r={on ? 13 : 9} fill={on ? C.amber : C.bg} stroke={on ? C.amber : 'rgba(255,255,255,.4)'} strokeWidth={4} />;
        })}
        <circle cx={X(playDay)} cy={110} r={8} fill={C.ink} />
      </svg>
      <div style={{position: 'absolute', top: 1140, left: SAFE.left, right: W - SAFE.right, display: 'flex', justifyContent: 'space-between', fontFamily: MONO, fontSize: 24, color: C.mute, opacity: a}}>
        <span>MAR 2</span>
        <span style={{display: 'flex', gap: 18}}>
          <Legend c={C.red} l="Israeli strikes" />
          <Legend c={C.amber} l="Hezbollah attacks" />
          <Legend c="#B07CFF" l="Ground ops" />
        </span>
        <span>OCT 28</span>
      </div>
    </>
  );
};

const Legend: React.FC<{c: string; l: string}> = ({c, l}) => (
  <span style={{display: 'inline-flex', alignItems: 'center', gap: 6}}>
    <span style={{width: 12, height: 12, borderRadius: 6, background: c}} />
    {l}
  </span>
);

const Numbers: React.FC<{t: number}> = ({t}) => {
  const stats = (story.scenes[3] as unknown as {stats: {value: number; format: string; label: string; source: string; asOf: string; tier: number}[]}).stats;
  const nums = segs[3].words.filter((w) => /\d/.test(w.w));
  return (
    <div style={{position: 'absolute', top: 380, left: SAFE.left, right: W - SAFE.right, display: 'flex', flexDirection: 'column', gap: 34}}>
      {stats.map((st, i) => {
        const t0 = audioAt(3) + (nums[i]?.s ?? i * 3) - 0.25;
        const a = reveal(t, t0, 0.4);
        const k = reveal(t, t0, 0.9);
        const v = st.value * k;
        const txt = st.format === 'int' ? Math.round(v).toLocaleString('en-US') : st.format === 'M' ? `${v.toFixed(1)}M` : `${v.toFixed(1)}%`;
        const color = st.format === 'pct' ? C.red : C.ink;
        return (
          <div key={st.label} style={{opacity: a, transform: `translateX(${(1 - a) * -40}px)`, borderLeft: `6px solid ${i === 0 ? C.red : i === 1 ? C.blue : C.amber}`, paddingLeft: 30}}>
            <div style={{fontFamily: MONO, fontSize: 28, letterSpacing: 2, color: C.mute}}>{st.label.toUpperCase()}</div>
            <div style={{fontFamily: FONT, fontWeight: 800, fontSize: 148, lineHeight: 1, color, fontVariantNumeric: 'tabular-nums', letterSpacing: -4}}>{txt}</div>
            <div style={{display: 'flex', alignItems: 'center', gap: 14, marginTop: 8}}>
              <TierBadge tier={st.tier} size={20} />
              <span style={{fontFamily: MONO, fontSize: 24, color: C.mute, lineHeight: 1.25}}>{st.source}{st.asOf !== 'peak' ? ` · as of ${st.asOf}` : ''}</span>
            </div>
          </div>
        );
      })}
    </div>
  );
};

const DocumentCard: React.FC<{t: number}> = ({t}) => {
  const sc = story.scenes[4] as unknown as {docTitle: string; points: string[]};
  const triggers = [/army/, /rebuild/, /list/];
  const a = reveal(t, starts[4], 0.5);
  return (
    <div style={{position: 'absolute', top: 360, left: SAFE.left + 10, width: SAFE.right - SAFE.left - 20, transform: `rotate(-1.2deg) translateY(${(1 - a) * 80}px)`, opacity: a, background: C.paper, borderRadius: 10, padding: '54px 52px 60px', boxShadow: '0 30px 80px rgba(0,0,0,.6)'}}>
      <div style={{fontFamily: MONO, fontSize: 24, letterSpacing: 3, color: '#6B6457'}}>DOCUMENT · DELIVERED BY THE UNITED STATES</div>
      <div style={{fontFamily: FONT, fontWeight: 800, fontSize: 66, lineHeight: 1.02, color: C.paperInk, marginTop: 18, letterSpacing: -1.5}}>{sc.docTitle}</div>
      <div style={{height: 3, background: '#C9C0AE', margin: '34px 0 26px'}} />
      {sc.points.map((pt, i) => {
        const pa = reveal(t, audioAt(4) + wordTime(segs[4].words, triggers[i], 2 + i * 3) - 0.2, 0.35);
        return (
          <div key={pt} style={{display: 'flex', gap: 22, alignItems: 'flex-start', marginTop: 22, opacity: 0.15 + 0.85 * pa}}>
            <span style={{fontFamily: MONO, fontWeight: 700, fontSize: 34, color: C.red, minWidth: 44}}>0{i + 1}</span>
            <span style={{fontFamily: FONT, fontWeight: 700, fontSize: 44, lineHeight: 1.12, color: C.paperInk}}>{pt}</span>
          </div>
        );
      })}
    </div>
  );
};

const Caveat: React.FC<{t: number}> = ({t}) => {
  const sc = story.scenes[5] as unknown as {missing: string[]};
  const chain = [
    {who: 'Senior Lebanese official', note: 'ANONYMOUS', color: C.amber},
    {who: 'Al Jazeera', note: 'REPORTED IT', color: C.mute},
    {who: 'Middle East Eye', note: 'TIER 2', color: C.blue},
  ];
  const tNo = audioAt(5) + wordTime(segs[5].words, /^no$/, 3);
  return (
    <div style={{position: 'absolute', top: 360, left: SAFE.left, right: W - SAFE.right}}>
      <div style={{fontFamily: MONO, fontSize: 30, letterSpacing: 3, color: C.mute, opacity: reveal(t, starts[5], 0.3)}}>WHO SAYS SO?</div>
      {chain.map((c, i) => {
        const a = reveal(t, starts[5] + 0.25 + i * 0.45, 0.35);
        return (
          <div key={c.who} style={{opacity: a, transform: `translateY(${(1 - a) * 20}px)`}}>
            {i > 0 ? <div style={{marginLeft: 28, height: 34, borderLeft: '4px dashed rgba(255,255,255,.3)'}} /> : <div style={{height: 22}} />}
            <div style={{display: 'flex', alignItems: 'baseline', gap: 20, padding: '20px 28px', borderRadius: 14, border: `3px solid ${c.color}`, background: 'rgba(10,14,20,.85)'}}>
              <span style={{fontFamily: FONT, fontWeight: 800, fontSize: 46, color: C.ink}}>{c.who}</span>
              <span style={{fontFamily: MONO, fontWeight: 700, fontSize: 24, color: c.color, marginLeft: 'auto'}}>{c.note}</span>
            </div>
          </div>
        );
      })}
      <div style={{marginTop: 56, fontFamily: MONO, fontSize: 30, letterSpacing: 3, color: C.red, opacity: reveal(t, tNo - 0.3, 0.3)}}>NOT PUBLISHED YET</div>
      {sc.missing.map((m, i) => {
        const a = reveal(t, tNo + i * 0.35, 0.3);
        return (
          <div key={m} style={{display: 'flex', alignItems: 'center', gap: 22, marginTop: 18, opacity: a}}>
            <span style={{width: 46, height: 46, borderRadius: 23, border: `3px solid ${C.red}`, color: C.red, display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: MONO, fontWeight: 700, fontSize: 28}}>✕</span>
            <span style={{fontFamily: FONT, fontWeight: 700, fontSize: 40, color: C.ink}}>{m}</span>
          </div>
        );
      })}
    </div>
  );
};

const Countdown: React.FC<{t: number}> = ({t}) => {
  const t0 = at(6, /thirty-first/, 12) - 0.4;
  const a = reveal(t, t0, 0.4);
  return (
    <div style={{position: 'absolute', top: 360, right: W - SAFE.right, textAlign: 'right', opacity: a, transform: `translateY(${(1 - a) * 20}px)`}}>
      <div style={{fontFamily: MONO, fontSize: 26, letterSpacing: 3, color: C.blue}}>UN PEACEKEEPERS LEAVE IN</div>
      <div style={{fontFamily: FONT, fontWeight: 800, fontSize: 150, lineHeight: 1, color: C.ink, letterSpacing: -4}}>16<span style={{fontSize: 64, color: C.mute}}> days</span></div>
    </div>
  );
};

const Outro: React.FC<{t: number}> = ({t}) => {
  const sc = story.scenes[7] as unknown as {watch: string[]; sources: {name: string; tier: number}[]};
  const t0 = starts[7];
  return (
    <>
      <div style={{position: 'absolute', top: 360, left: SAFE.left, right: W - SAFE.right}}>
        <div style={{fontFamily: MONO, fontSize: 30, letterSpacing: 3, color: C.amber, opacity: reveal(t, t0, 0.3)}}>WHAT TO WATCH</div>
        {sc.watch.map((w, i) => {
          const a = reveal(t, t0 + 0.3 + i * 0.4, 0.35);
          return (
            <div key={w} style={{marginTop: 20, opacity: a, transform: `translateX(${(1 - a) * -30}px)`, fontFamily: FONT, fontWeight: 800, fontSize: 54, lineHeight: 1.08, color: C.ink}}>
              <span style={{color: C.amber}}>▸ </span>{w}
            </div>
          );
        })}
        <div style={{marginTop: 70, fontFamily: MONO, fontSize: 26, letterSpacing: 3, color: C.mute, opacity: reveal(t, t0 + 1.8, 0.3)}}>SOURCES</div>
        {sc.sources.map((s, i) => (
          <SourceLine key={s.name} name={s.name} tier={s.tier} style={{marginTop: 16, opacity: reveal(t, t0 + 2.0 + i * 0.2, 0.3)}} />
        ))}
      </div>
      <div style={{opacity: reveal(t, t0 + 3, 0.5)}}>
        <Wordmark top={1300} size={44} />
        <AiLabel top={1370} />
      </div>
    </>
  );
};
