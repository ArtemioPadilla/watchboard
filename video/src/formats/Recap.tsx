/**
 * The year recap (recap.ts): the camera travels from place to place through
 * the twelve months, one sentence and one figure each, and at the end pulls
 * back to every place it visited. This file decides only how it looks.
 */
import React, {useMemo} from 'react';
import {AbsoluteFill, Audio, Img, Sequence, interpolate, staticFile, useVideoConfig} from 'remotion';
import type {GeoProjection} from 'd3-geo';
import {MapView, type Region} from './MapView';
import {camAt, keysThrough, visible, type Cam} from './camera';
import {C, EDITION, FONT, MONO, SAFE, W} from './theme';
import {AiLabel, LangContext, Pin, Sounds, SourceLine, Wordmark, fitSize, reveal, useT} from './ui';
import {shortDate} from './dates';
import {RECAP_TIMING, monthsInto, recapSegments, recapTimeline, type RecapPlan, type RecapStory} from './recap';
import type {Word} from './types';

const WIDTH = SAFE.right - SAFE.left;
const MAP_CY = 1920 * 0.43;
const PHOTO = {top: 800, height: 330};
const FIGURE_TOP = 1152;
const HOOK_CAM: Cam = {lon: -45, lat: 18, scale: 430};
const END_CAM: Cam = {lon: 38, lat: 14, scale: 440};
const MONTHS = {en: 'JFMAMJJASOND', es: 'EFMAMJJASOND'} as const;

export const Recap: React.FC<RecapPlan> = (plan) => (
  <LangContext.Provider value={plan.lang}>
    <Body {...plan} />
  </LangContext.Provider>
);

const Body: React.FC<RecapPlan> = (plan) => {
  const t = useT();
  const {fps} = useVideoConfig();
  const segs = useMemo(() => recapSegments(plan), [plan]);
  const tl = useMemo(() => recapTimeline(segs), [segs]);
  const {starts, voice} = tl;
  const n = plan.stories.length;
  // The outro drifts from Asia to the Americas, over the places it visited.
  const outroAt = starts[n + 1];
  const keys = useMemo(
    () => keysThrough([HOOK_CAM, ...plan.stories.map((s) => s.cam), END_CAM], starts, {hopDur: RECAP_TIMING.hop, push: 1.05}),
    [plan, starts],
  );
  const i = Math.max(0, starts.findIndex((s, k) => t >= s && t < starts[k + 1]));
  const slot = i > n ? 'outro' : i === 0 ? 'hook' : 'story';
  const st = plan.stories[Math.max(0, Math.min(n - 1, i - 1))];
  const base = camAt(keys, t);
  const spin = t > outroAt ? (t - outroAt) * 13 : 0;
  const cam: Cam = slot === 'outro' ? {...base, lon: base.lon - spin} : base;
  const tint = st.tone === 'good' ? EDITION.progress : EDITION.daily;
  const local = t - starts[i];
  const enter = slot === 'story' ? reveal(local, 0.12, 0.3) : 1;
  const landed = starts[i] + RECAP_TIMING.hop * 0.75;
  const photo = slot === 'story' && st.photo ? reveal(t, landed + 0.1, 0.4) : 0;
  const cy = MAP_CY - 130 * photo;
  const hue = plan.edition === 'good' ? C.green : C.amber;

  return (
    <AbsoluteFill style={{backgroundColor: C.bg}}>
      <MapView
        cam={cam}
        cy={slot === 'outro' ? 1000 : slot === 'hook' ? 1060 : cy}
        regions={(plan.geo ?? []) as Region[]}
        focus={slot === 'story' ? st.focus : []}
        focusColors={tint}
        focusAmount={reveal(t, landed - 0.3, 0.4)}
        svg={(p) => (slot === 'story' && st.moon ? <Moon p={p} t={t} t0={landed} dur={Math.max(1.5, starts[i + 1] - landed - 0.6)} from={[st.place.lon, st.place.lat]} /> : null)}
        html={(p) =>
          slot === 'story' ? (
            !st.whole && <Pin p={p} lon={st.place.lon} lat={st.place.lat} label={st.place.name.toUpperCase()} t={t} t0={landed} color={tint.accent} />
          ) : (
            // Every place: a promise in the opening, the year's map at the end.
            plan.stories.map((s, k) => (!s.whole && visible(cam, s.place.lon, s.place.lat) && !underText(p([s.place.lon, s.place.lat])?.[1] ?? 0, slot) ? <Pin key={s.id} p={p} lon={s.place.lon} lat={s.place.lat} t={t} t0={(slot === 'hook' ? -1 : starts[i]) + k * 0.05} kind="dot" color={s.tone === 'good' ? C.green : C.red} /> : null))
          )
        }
      />
      <AbsoluteFill style={{background: slot === 'story'
        ? 'linear-gradient(180deg, rgba(6,8,12,.95) 0%, rgba(6,8,12,.8) 30%, rgba(6,8,12,0) 43%, rgba(6,8,12,0) 52%, rgba(6,8,12,.78) 61%, rgba(6,8,12,.72) 68%, rgba(6,8,12,.25) 82%)'
        : 'linear-gradient(180deg, rgba(6,8,12,.95) 0%, rgba(6,8,12,.72) 30%, rgba(6,8,12,.1) 46%, rgba(6,8,12,.1) 56%, rgba(6,8,12,.7) 65%, rgba(6,8,12,.3) 80%)'}} />
      <YearBar plan={plan} at={slot === 'hook' ? 0 : slot === 'outro' ? 12 : yearAt(plan, i - 1, reveal(local, 0, RECAP_TIMING.hop * 0.8))} />
      {slot === 'story' ? (
        <div style={{opacity: enter}}>
          <Stamp left={st.when ?? shortDate(st.date, plan.lang)} right={`${i}/${n}`} color={tint.accent} />
          <Spoken text={st.text} highlight={st.highlight} words={segs[i].words.slice(segs[i].words.length - count(st.text))} t={t - voice[i]} top={346} color={st.tone === 'good' ? C.green : C.amber} />
          {st.photo ? (
            <div style={{position: 'absolute', top: PHOTO.top, left: SAFE.left - 20, right: W - SAFE.right - 20, height: PHOTO.height, borderRadius: 14, overflow: 'hidden', opacity: photo, transform: `translateY(${(1 - photo) * 50}px)`, boxShadow: '0 30px 70px rgba(0,0,0,.7)'}}>
              {/* A portrait would lose its forehead and chin in a band this wide: it stands whole on a blur of itself. */}
              {st.photo.portrait ? <Img src={staticFile(st.photo.src)} style={{position: 'absolute', width: '100%', height: '100%', objectFit: 'cover', filter: 'blur(28px) brightness(.55)', transform: 'scale(1.2)'}} /> : null}
              <Img src={staticFile(st.photo.src)} style={{position: 'absolute', left: st.photo.portrait ? '30%' : 0, width: st.photo.portrait ? '40%' : '100%', height: '100%', objectFit: 'cover', objectPosition: st.photo.at ?? '50% 40%', transform: `scale(${1.02 + 0.012 * local})`}} />
              <div style={{position: 'absolute', bottom: 8, left: 8, padding: '3px 8px', borderRadius: 6, background: 'rgba(0,0,0,.74)', fontFamily: MONO, fontSize: 20, color: '#fff'}}>{st.photo.credit}</div>
            </div>
          ) : null}
          <Figure st={st} t={t} t0={landed + 0.35} />
        </div>
      ) : slot === 'hook' ? (
        <>
          <div style={{position: 'absolute', top: plan.kicker ? 356 : 310, left: SAFE.left, fontFamily: FONT, fontWeight: 800, fontSize: 250, lineHeight: 0.95, letterSpacing: -12, color: C.ink}}>{plan.year}</div>
          {plan.kicker ? <div style={{position: 'absolute', top: 312, left: SAFE.left + 8, fontFamily: MONO, fontWeight: 700, fontSize: 40, lineHeight: '48px', letterSpacing: 3, color: hue}}>{plan.kicker}</div> : null}
          <Spoken text={plan.hook.say} highlight={plan.hook.highlight} words={segs[0].words} t={t - voice[0]} top={plan.kicker ? 620 : 570} size={72} color={hue} cover />
          <Wordmark top={1290} size={34} />
        </>
      ) : (
        <Outro plan={plan} t={t} t0={starts[i]} />
      )}
      {segs.map((sg, k) =>
        sg.file ? (
          <Sequence key={k} from={Math.round(voice[k] * fps)} durationInFrames={Math.ceil((sg.duration + 0.2) * fps)}>
            <Audio src={staticFile(sg.file)} />
          </Sequence>
        ) : null,
      )}
      <Sounds on={plan.sfx} passes={starts.slice(1, n + 1)} ticks={starts.slice(1, n + 1).map((x) => x + RECAP_TIMING.hop * 0.75)} />
      <Audio src={staticFile('bg-music.mp3')} loop volume={(f) => interpolate(f / fps, [0, 0.3, tl.total - 1, tl.total], [0, 0.09, 0.09, 0], {extrapolateRight: 'clamp'})} />
    </AbsoluteFill>
  );
};

const count = (x: string) => x.split(/\s+/).filter(Boolean).length;

/** The bar's position while story k plays: it slides there from the story before. */
const yearAt = (plan: RecapPlan, k: number, a: number) => {
  const to = monthsInto(plan.stories[k].date);
  const from = k > 0 ? monthsInto(plan.stories[k - 1].date) : 0;
  return from + (to - from) * a;
};

/** The twelve months, filled up to where the story is. */
const YearBar: React.FC<{plan: RecapPlan; at: number}> = ({plan, at}) => {
  const hue = plan.edition === 'good' ? C.green : C.amber;
  return (
  <div style={{position: 'absolute', top: 250, left: SAFE.left, width: WIDTH, display: 'flex', gap: 6}}>
    {[...MONTHS[plan.lang]].map((m, k) => {
      const fill = Math.max(0, Math.min(1, at - k));
      const now = at >= k && at < k + 1;
      return (
        <div key={k} style={{flex: 1}}>
          <div style={{height: 7, borderRadius: 4, background: 'rgba(255,255,255,.18)', overflow: 'hidden'}}>
            <div style={{width: `${(now ? Math.max(0.12, fill) : fill) * 100}%`, height: '100%', background: now ? hue : C.ink}} />
          </div>
          <div style={{marginTop: 5, textAlign: 'center', fontFamily: MONO, fontWeight: 700, fontSize: 24, lineHeight: '26px', color: now ? hue : fill > 0 ? C.ink : C.mute}}>{m}</div>
        </div>
      );
    })}
  </div>
  );
};

const Stamp: React.FC<{left: string; right: string; color: string}> = ({left, right, color}) => (
  <div style={{position: 'absolute', top: 296, left: SAFE.left, width: WIDTH, display: 'flex', alignItems: 'center', gap: 14, fontFamily: MONO, fontWeight: 700, fontSize: 34, lineHeight: '42px', letterSpacing: 2}}>
    <span style={{width: 16, height: 16, borderRadius: 8, background: color, boxShadow: `0 0 14px ${color}`}} />
    <span style={{color: C.ink}}>{left}</span>
    <span style={{color: C.mute, marginLeft: 'auto', fontSize: 28}}>{right}</span>
  </div>
);

/** The sentence, whole from the start so it can be read ahead; each word lights as it is said. */
const Spoken: React.FC<{text: string; highlight?: string; words: Word[]; t: number; top: number; size?: number; color: string; /** The opening is the cover the apps show: whole and bright from its first frame. */ cover?: boolean}> = ({text, highlight, words, t, top, size, color, cover}) => {
  const list = text.split(/\s+/).filter(Boolean);
  const px = size ?? (text.length <= 44 ? 86 : text.length <= 62 ? 78 : text.length <= 82 ? 68 : 60);
  const at = highlight ? text.indexOf(highlight) : -1;
  let pos = 0;
  return (
    <div style={{position: 'absolute', top, left: SAFE.left, width: WIDTH, fontFamily: FONT, fontWeight: 800, fontSize: px, lineHeight: 1.05, letterSpacing: -2, color: C.ink, textShadow: '0 3px 18px rgba(0,0,0,.6)'}}>
      {list.map((w, k) => {
        const from = text.indexOf(w, pos);
        pos = from + w.length;
        const hot = at >= 0 && from >= at && from < at + highlight!.length;
        const said = cover || !words[k] ? true : t >= words[k].s - 0.05;
        return (
          <span key={k} style={{color: hot ? color : C.ink, opacity: said ? 1 : 0.62}}>
            {w}{k < list.length - 1 ? ' ' : ''}
          </span>
        );
      })}
    </div>
  );
};

const Figure: React.FC<{st: RecapStory; t: number; t0: number}> = ({st, t, t0}) => {
  const a = reveal(t, t0, 0.35);
  const size = st.figure ? fitSize(st.figure.value.length, 470, 104, 52) : 0;
  return (
    <div style={{position: 'absolute', top: FIGURE_TOP, left: SAFE.left, width: WIDTH, opacity: a, transform: `translateY(${(1 - a) * 20}px)`}}>
      <div style={{height: 118, display: 'flex', alignItems: 'center', gap: 22}}>
        {st.figure ? (
          <>
            <span style={{fontFamily: FONT, fontWeight: 800, fontSize: size, lineHeight: 1, letterSpacing: -3, whiteSpace: 'nowrap', color: C.ink, fontVariantNumeric: 'tabular-nums'}}>{st.figure.value}</span>
            <span style={{fontFamily: FONT, fontWeight: 600, fontSize: 32, lineHeight: 1.14, color: '#C9CFDA'}}>{st.figure.label}</span>
          </>
        ) : null}
      </div>
      <SourceLine name={st.source.name} tier={st.source.tier} style={{marginTop: 12}} />
    </div>
  );
};

/** The Moon beside the globe, with the flight's path out, around and back. Not to scale, and it says nothing of scale. */
const Moon: React.FC<{p: GeoProjection; t: number; t0: number; dur: number; from: [number, number]}> = ({p, t, t0, dur, from}) => {
  const a = p(from);
  if (!a) return null;
  const k = reveal(t, t0, 0.4);
  const m = {x: 850, y: 640, r: 62};
  const d = `M ${a[0]} ${a[1]} C ${a[0] + 60} ${m.y - 20}, ${m.x - 120} ${m.y - 130}, ${m.x + 10} ${m.y - 106} C ${m.x + 130} ${m.y - 80}, ${m.x + 130} ${m.y + 90}, ${m.x} ${m.y + 104} C ${m.x - 130} ${m.y + 120}, ${a[0] + 190} ${a[1] - 40}, ${a[0]} ${a[1]}`;
  const go = Math.max(0, Math.min(1, (t - t0) / dur));
  return (
    <g opacity={k}>
      <defs>
        <radialGradient id="moon" cx="38%" cy="34%" r="70%">
          <stop offset="0%" stopColor="#F3F1EA" />
          <stop offset="100%" stopColor="#8B8F98" />
        </radialGradient>
      </defs>
      <path d={d} pathLength={1} fill="none" stroke={C.green} strokeWidth={6} strokeLinecap="round" strokeDasharray="1 1" strokeDashoffset={1 - go} />
      <circle cx={m.x} cy={m.y} r={m.r} fill="url(#moon)" />
      <circle cx={m.x - 18} cy={m.y - 12} r={11} fill="#9FA3AC" opacity={0.7} />
      <circle cx={m.x + 20} cy={m.y + 18} r={15} fill="#969AA4" opacity={0.7} />
      <circle cx={m.x + 12} cy={m.y - 30} r={7} fill="#9FA3AC" opacity={0.7} />
    </g>
  );
};

/** A pin under the opening words, the wordmark or the closing lines makes both hard to read, so it is left out there. */
const underText = (y: number, slot: string) => (slot === 'hook' ? y < 850 || (y > 1262 && y < 1350) : y > 1160 && y < 1390);

const Outro: React.FC<{plan: RecapPlan; t: number; t0: number}> = ({plan, t, t0}) => (
  <>
    <div style={{position: 'absolute', top: 320, left: SAFE.left, width: WIDTH, opacity: reveal(t, t0 + 0.1, 0.4)}}>
      <div style={{fontFamily: MONO, fontWeight: 700, fontSize: 32, letterSpacing: 2, color: plan.edition === 'good' ? C.green : C.amber}}>{plan.outro.title}</div>
      <div style={{marginTop: 16, display: 'flex', flexWrap: 'wrap', gap: '6px 30px', fontFamily: FONT, fontWeight: 800, fontSize: 58, lineHeight: 1.1, letterSpacing: -2, color: C.ink}}>
        {plan.outro.open.map((x, k) => (
          <span key={x} style={{opacity: reveal(t, t0 + 0.3 + k * 0.22, 0.35)}}>{x}</span>
        ))}
      </div>
    </div>
    <div style={{opacity: reveal(t, t0 + 0.8, 0.5)}}>
      <Wordmark top={1186} size={52} />
      <div style={{position: 'absolute', top: 1262, left: SAFE.left, width: WIDTH, textAlign: 'center', fontFamily: MONO, fontSize: 28, color: C.ink}}>{plan.outro.foot}</div>
      <AiLabel top={1312} text={plan.aiLabel} />
    </div>
  </>
);
