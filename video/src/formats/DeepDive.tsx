/**
 * The deep dive: one story explained in scenes — the hook, where it happens,
 * how it got here, the numbers, a quote or the contents of a plan, what is
 * not known, what comes next. Every scene is a kind from the plan
 * (types.ts DeepScene); what each scene shows is resolved from the tracker's
 * data by the judge, and this file only decides how it looks and moves. Text
 * appears when the voice reaches it: each element looks for its own words in
 * the scene's word timings and falls back to a fixed stagger.
 */
import React, {useMemo} from 'react';
import {AbsoluteFill, Audio, Sequence, interpolate, staticFile, useVideoConfig} from 'remotion';
import {MapView, type Region} from './MapView';
import {camAt, keysThrough, type Key} from './camera';
import {C, FONT, MONO, SAFE, W} from './theme';
import {AiLabel, Arc, Captions, Kicker, Pin, Progress, Sounds, SourceLine, TierBadge, Wordmark, fitSize, kpiText, reveal, saidAt, sentenceStarts, useT, LangContext, useLang, useUI} from './ui';
import {UI} from './l10n';
import {kpiMeta} from './beats';
import {deepTimeline, estimateSegment, milestoneTimes, saidTimes} from './timing';
import {dayNumber, fmtDay, shortDate} from './dates';
import {layoutLabels, type LabelSpot} from './labels';
import type {DeepPlan, DeepScene, Segment} from './types';

type SceneOf<K extends DeepScene['kind']> = Extract<DeepScene, {kind: K}>;

const COLOR = {red: C.red, amber: C.amber, blue: C.blue, green: C.green} as const;
const ARC = {strike: {color: C.red, lift: 0.35}, cut: {color: C.amber, lift: 0.14}, link: {color: C.blue, lift: 0.22}} as const;
/** How much the map dims under each scene's card, so the card reads. */
const DIM: Record<DeepScene['kind'], number> = {hook: 0, where: 0, timeline: 0, numbers: 0.72, quote: 0.62, list: 0.55, caveat: 0.74, next: 0.15, outro: 0.4};
const CAPTIONS: Record<DeepScene['kind'], boolean> = {hook: true, where: true, timeline: true, numbers: true, quote: true, list: true, caveat: true, next: true, outro: false};

/** The hook's captions sit above its two tags. */
const HOOK_CAPTION = 1120;

/** Everything a scene overlay needs to time itself. */
type Clock = {t: number; start: number; end: number; voice: number; seg: Segment};

/** Absolute time the voice says `name` in this scene, or `fallback` seconds after the scene starts. */
const when = (c: Clock, name: string, fallback: number) => {
  const s = saidAt(c.seg.words, name);
  return s === null ? c.start + fallback : c.voice + s;
};

export const DeepDive: React.FC<DeepPlan> = (plan) => (
  <LangContext.Provider value={plan.lang}>
    <DeepDiveBody {...plan} />
  </LangContext.Provider>
);

const DeepDiveBody: React.FC<DeepPlan> = (plan) => {
  const ui = UI[plan.lang];
  const t = useT();
  const {fps} = useVideoConfig();
  const segs = useMemo(() => plan.segments ?? plan.scenes.map((s) => estimateSegment(s.say)), [plan]);
  const {starts, voice, total} = useMemo(() => deepTimeline(segs), [segs]);
  const keys = useMemo<Key[]>(() => {
    // The scenes that are only the map and a line (hook, what's next) get a second movement half-way
    // through their first sentence: the place among its neighbours first, then its own framing.
    const beats = plan.scenes.map((s, k) => {
      if (s.kind !== 'hook' && s.kind !== 'next') return null;
      const firstEnd = sentenceStarts(segs[k].words)[1] ?? segs[k].duration;
      return voice[k] + Math.max(k === 0 ? 3 : 2.4, firstEnd * 0.5);
    });
    const k = keysThrough(plan.scenes.map((s) => s.cam ?? plan.home), starts, {beats});
    // Open wide and fall onto the place in the first second.
    if (starts[1] > 1.8) k.splice(0, 1, {...k[0], scale: k[0].scale * 0.45, t: 0}, {...k[0], t: 1.2, ease: 'out'});
    return k;
  }, [plan, starts, segs, voice]);
  const i = Math.max(0, starts.findIndex((s, k) => t >= s && t < starts[k + 1]));
  const scene = plan.scenes[Math.min(i, plan.scenes.length - 1)];
  const clock = (k: number): Clock => ({t, start: starts[k], end: starts[k + 1], voice: voice[k], seg: segs[k]});
  const c = clock(i);
  const cam = camAt(keys, t);
  const durations = starts.slice(1).map((s, k) => s - starts[k]);

  // A soft knock when the hook's pin lands and at each milestone of the timeline.
  const ticks = useMemo(
    () => plan.scenes.flatMap((s, k) => (s.kind === 'hook' ? [starts[k] + 1.1] : s.kind === 'timeline' ? timelinePlay(s, {t: 0, start: starts[k], end: starts[k + 1], voice: voice[k], seg: segs[k]}).times : [])),
    [plan, starts, voice, segs],
  );

  // Dim eases from the previous scene's level to this one's.
  const prevDim = i > 0 ? DIM[plan.scenes[i - 1].kind] : 0;
  const dim = interpolate(t, [starts[i], starts[i] + 0.45], [prevDim, DIM[scene.kind]], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'});

  const whereIdx = plan.scenes.findIndex((s) => s.kind === 'where');
  const where = whereIdx >= 0 ? (plan.scenes[whereIdx] as SceneOf<'where'>) : null;
  const highlights = where
    ? where.highlights.map((h, k) => {
        const w = clock(whereIdx);
        const on = reveal(t, when(w, h.label ?? h.name, 0.6 + k * 0.5) - 0.2, 0.5);
        const off = reveal(t, w.end - 0.2, 0.6);
        return {name: h.name, color: COLOR[h.color], amount: on * (1 - off)};
      })
    : [];

  return (
    <AbsoluteFill style={{backgroundColor: C.bg}}>
      <MapView
        cam={cam}
        regions={(plan.geo ?? []) as Region[]}
        focus={plan.focus}
        focusAmount={scene.kind === 'outro' ? 1 - reveal(t, starts[i], 0.8) : 1}
        highlights={highlights}
        dim={dim}
        svg={(p) => (scene.kind === 'where' ? <WhereArcs p={p} s={scene} c={c} /> : null)}
        html={(p) => <MapLayer p={p} scene={scene} c={c} />}
      />

      {scene.kind === 'hook' ? <Hook s={scene} c={c} tracker={plan.tracker} date={plan.date} /> : null}
      {scene.kind === 'timeline' ? <Timeline s={scene} c={c} /> : null}
      {scene.kind === 'numbers' ? <Numbers s={scene} c={c} /> : null}
      {scene.kind === 'quote' ? <Quote s={scene} c={c} /> : null}
      {scene.kind === 'list' ? <List s={scene} c={c} /> : null}
      {scene.kind === 'caveat' ? <Caveat s={scene} c={c} /> : null}
      {scene.kind === 'next' ? <Next s={scene} c={c} /> : null}
      {scene.kind === 'outro' ? <Outro c={c} slug={plan.slug} tracker={plan.tracker} label={plan.aiLabel} /> : null}

      {scene.kind !== 'hook' && scene.kind !== 'outro' ? (
        <>
          {scene.kind === 'where' || scene.kind === 'next' ? <TopShade a={1} /> : null}
          <Kicker left={plan.tracker.toUpperCase()} right={ui.chapter[scene.kind]} />
        </>
      ) : null}
      <Progress durations={durations} t={t} />
      {CAPTIONS[scene.kind] ? (
        <>
          {scene.kind === 'hook' ? null : <BottomShade />}
          <Captions words={segs[i].words} t={t - voice[i]} {...(scene.kind === 'hook' ? {top: HOOK_CAPTION} : {})} />
        </>
      ) : null}

      {segs.map((sg, k) =>
        sg.file ? (
          <Sequence key={k} from={Math.round(voice[k] * fps)} durationInFrames={Math.ceil((sg.duration + 0.2) * fps)}>
            <Audio src={staticFile(sg.file)} />
          </Sequence>
        ) : null,
      )}
      <Sounds on={plan.sfx} ticks={ticks} />
      <Audio src={staticFile('bg-music.mp3')} loop volume={(f) => interpolate(f / fps, [0, 0.5, total - 1.2, total], [0, 0.06, 0.06, 0], {extrapolateRight: 'clamp'})} />
    </AbsoluteFill>
  );
};

const TopShade: React.FC<{a: number}> = ({a}) => (
  <AbsoluteFill style={{opacity: a, background: 'linear-gradient(180deg, rgba(6,8,12,.85) 0%, rgba(6,8,12,0) 22%)'}} />
);
const BottomShade: React.FC = () => <AbsoluteFill style={{background: 'linear-gradient(180deg, rgba(6,8,12,0) 58%, rgba(6,8,12,.8) 68%, rgba(6,8,12,.8) 76%, rgba(6,8,12,0) 84%)'}} />;

type Projector = Parameters<NonNullable<React.ComponentProps<typeof MapView>['html']>>[0];

/** Label spots for places on this frame's projection (labels.ts); a place off the globe keeps no label. */
const spotsFor = (p: Projector, places: {name: string; lon: number; lat: number}[]): LabelSpot[] => {
  const on = places.map((pl) => ({pl, xy: p([pl.lon, pl.lat])}));
  const laid = layoutLabels(on.flatMap(({pl, xy}) => (xy ? [{x: xy[0], y: xy[1], label: pl.name.toUpperCase()}] : [])));
  let k = 0;
  return on.map(({xy}) => (xy ? laid[k++] : {show: false, align: 'right', dy: 0}));
};

/** Pins drawn on the map for the scenes that point at places. */
const MapLayer: React.FC<{p: Parameters<NonNullable<React.ComponentProps<typeof MapView>['html']>>[0]; scene: DeepScene; c: Clock}> = ({p, scene, c}) => {
  const side = (lon: number, lat: number) => {
    const xy = p([lon, lat]);
    return xy && xy[0] > W * 0.58 ? 'left' : 'right';
  };
  switch (scene.kind) {
    case 'hook':
      return <Pin p={p} lon={scene.place.lon} lat={scene.place.lat} label={scene.place.name.toUpperCase()} t={c.t} t0={c.start - 1} color={C.red} align={side(scene.place.lon, scene.place.lat)} />;
    case 'where': {
      const ends = scene.arcs.flatMap((a) => [a.from, a.to]).filter((x) => !scene.places.some((q) => q.name === x.name));
      const all = [...scene.places, ...ends.filter((x, k) => ends.findIndex((y) => y.name === x.name) === k)];
      const spots = spotsFor(p, all);
      return (
        <>
          {all.map((pl, k) => (
            <Pin key={pl.name} p={p} lon={pl.lon} lat={pl.lat} label={spots[k].show ? pl.name.toUpperCase() : undefined} t={c.t} t0={when(c, pl.name, 0.9 + k * 0.4) - 0.15} kind={k === 0 ? 'ring' : 'dot'} color={k === 0 ? C.red : C.ink} align={spots[k].align} dy={spots[k].dy} />
          ))}
        </>
      );
    }
    case 'timeline': {
      const play = timelinePlay(scene, c);
      const seen = new Set<string>();
      // Every place of the scene laid out at once, so a label does not jump when the next one appears.
      const places = scene.items.flatMap((x) => (x.place ? [x.place] : [])).filter((x, k, a) => a.findIndex((y) => y.name === x.name) === k);
      const spots = spotsFor(p, places);
      return (
        <>
          {scene.points.map((pt, k) => {
            const d = dayNumber(pt.date);
            if (d > play.day) return null;
            const xy = p([pt.lon, pt.lat]);
            if (!xy) return null;
            const fresh = Math.min(1, (play.day - d) / Math.max(1, play.span / 12));
            return <div key={k} style={{position: 'absolute', left: xy[0] - 10, top: xy[1] - 10, width: 20, height: 20, borderRadius: 10, background: pt.color, opacity: 0.4 + 0.6 * fresh, transform: `scale(${2 - fresh})`, boxShadow: `0 0 ${14 * (1 - fresh) + 4}px ${pt.color}`, border: '2px solid rgba(255,255,255,.7)'}} />;
          })}
          {scene.items.map((it, k) => {
            if (!it.place || seen.has(it.place.name)) return null;
            seen.add(it.place.name);
            const first = scene.items.findIndex((x) => x.place?.name === it.place!.name);
            const spot = spots[places.findIndex((x) => x.name === it.place!.name)];
            // Named while the date on screen is its own; afterwards it stays as a dot.
            const now = play.index < 0 || scene.items[play.index].place?.name === it.place.name;
            return <Pin key={it.place.name} p={p} lon={it.place.lon} lat={it.place.lat} label={spot.show && now ? it.place.name.toUpperCase() : undefined} t={c.t} t0={play.times[first] - 0.1} kind={now ? 'ring' : 'dot'} color={C.amber} align={spot.align} dy={spot.dy} />;
          })}
        </>
      );
    }
    case 'next':
      return scene.place ? <Pin p={p} lon={scene.place.lon} lat={scene.place.lat} label={scene.place.name.toUpperCase()} t={c.t} t0={c.start + 1.0} color={C.blue} align={side(scene.place.lon, scene.place.lat)} /> : null;
    default:
      return null;
  }
};

const WhereArcs: React.FC<{p: Parameters<NonNullable<React.ComponentProps<typeof MapView>['svg']>>[0]; s: SceneOf<'where'>; c: Clock}> = ({p, s, c}) => (
  <>
    {s.arcs.map((a, k) => {
      const t0 = Math.max(when(c, a.from.name, 1.2), when(c, a.to.name, 1.6)) + 0.1 + k * 0.2;
      return <Arc key={k} p={p} from={[a.from.lon, a.from.lat]} to={[a.to.lon, a.to.lat]} t={c.t} t0={t0} color={ARC[a.kind].color} lift={ARC[a.kind].lift} arrow={a.kind === 'strike'} cut={a.kind === 'cut' ? t0 + 1.1 : undefined} />;
    })}
  </>
);

// ── Scenes ───────────────────────────────────────────────────────────────────

const Hook: React.FC<{s: SceneOf<'hook'>; c: Clock; tracker: string; date: string}> = ({s, c, tracker, date}) => {
  const ui = useUI();
  const lang = useLang();
  // "what we know… what we don't": each tag comes in on its word, the second only after the first.
  const knowAt = c.seg.words.find((w) => ui.knowSaid.test(w.w));
  const dontAt = c.seg.words.find((w) => ui.dontSaid.test(w.w) && (lang === 'en' || (!!knowAt && w.s > knowAt.s)));
  const know = knowAt ? c.voice + knowAt.s : null;
  const dont = dontAt ? c.voice + dontAt.s : null;
  const size = fitSize(Math.min(s.headline.length, 26), SAFE.right - SAFE.left, 112, 80);
  const parts = s.highlight && s.headline.includes(s.highlight) ? s.headline.split(s.highlight) : null;
  // Whole on the first frame: the posts use it as their cover (a dark map with no headline on 2026-12-23).
  const rise = 1 - reveal(c.t, 0.1, 0.5);
  return (
    <>
      <AbsoluteFill style={{background: 'linear-gradient(180deg, rgba(6,8,12,.94) 0%, rgba(6,8,12,.6) 36%, rgba(6,8,12,0) 54%, rgba(6,8,12,0) 66%, rgba(6,8,12,.85) 100%)'}} />
      <Kicker left={`${tracker.toUpperCase()} · ${ui.explained}`} right={shortDate(date, lang)} />
      <div style={{position: 'absolute', top: 346, left: SAFE.left, width: SAFE.right - SAFE.left, transform: `translateY(${rise * 12}px)`}}>
        <div style={{fontFamily: FONT, fontWeight: 800, fontSize: size, lineHeight: 0.98, color: C.ink, letterSpacing: -3}}>
          {parts ? (
            <>
              {parts[0]}
              <span style={{color: C.red}}>{s.highlight}</span>
              {parts.slice(1).join(s.highlight)}
            </>
          ) : (
            s.headline
          )}
        </div>
        <div style={{marginTop: 28, fontFamily: MONO, fontSize: 28, color: C.mute}}>{s.sub}</div>
      </div>
      <div style={{position: 'absolute', top: 1230, left: SAFE.left, right: W - SAFE.right, display: 'flex', gap: 22, justifyContent: 'center'}}>
        {know !== null ? <Tag text={ui.know} color={C.green} a={reveal(c.t, know - 0.25, 0.3)} /> : null}
        {dont !== null ? <Tag text={ui.dont} color={C.red} a={reveal(c.t, dont - 0.2, 0.3)} outline /> : null}
      </div>
    </>
  );
};

const Tag: React.FC<{text: string; color: string; a: number; outline?: boolean}> = ({text, color, a, outline}) => (
  <div style={{opacity: a, transform: `translateY(${(1 - a) * 24}px)`, padding: '18px 28px', borderRadius: 14, background: outline ? 'rgba(6,8,12,.7)' : color, border: `3px solid ${color}`, color: outline ? color : C.bg, fontFamily: MONO, fontWeight: 700, fontSize: 34, letterSpacing: 2}}>{text}</div>
);

/**
 * Where the timeline's playhead is: item k is reached when the voice names
 * it (timing.ts saidTimes), one it never names between its neighbours. The
 * bar's playhead moves continuously and `day` runs to each item's date, for
 * the points on the map; the date written on screen is always the item's own.
 */
export function timelinePlay(s: SceneOf<'timeline'>, c: Pick<Clock, 't' | 'start' | 'end' | 'voice' | 'seg'>) {
  const n = s.items.length;
  const times = milestoneTimes(saidTimes(c.seg.words, s.items), 0.2, c.seg.duration - 0.6).map((x) => c.voice + x);
  for (let k = 1; k < n; k++) times[k] = Math.max(times[k], times[k - 1] + 0.4);
  const days = s.items.map((it) => dayNumber(it.date));
  const pos = n === 1 ? 0 : interpolate(c.t, times, s.items.map((_, k) => k), {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'});
  const index = c.t < times[0] ? -1 : s.items.findIndex((_, k) => k === n - 1 || c.t < times[k + 1]);
  const from = index > 0 ? days[index - 1] : days[0];
  const day = index < 0 ? days[0] : from + (days[index] - from) * reveal(c.t, times[index] - 0.1, 0.6);
  return {times, pos, day, index, span: Math.max(1, days[n - 1] - days[0])};
}

const Timeline: React.FC<{s: SceneOf<'timeline'>; c: Clock}> = ({s, c}) => {
  const lang = useLang();
  const play = timelinePlay(s, c);
  const n = s.items.length;
  const x0 = SAFE.left + 20;
  const x1 = SAFE.right - 20;
  const X = (k: number) => (n === 1 ? (x0 + x1) / 2 : x0 + ((x1 - x0) * k) / (n - 1));
  const a = reveal(c.t, c.start, 0.4);
  const cur = play.index >= 0 ? s.items[play.index] : null;
  // The item's own date, never one on the way to it: a paused frame read "DEC 13 · troops to stay" for December 18.
  const day = dayNumber((cur ?? s.items[0]).date);
  const year = new Date(day * 86400000).getUTCFullYear();
  return (
    <>
      <AbsoluteFill style={{background: 'linear-gradient(180deg, rgba(6,8,12,.9) 0%, rgba(6,8,12,.5) 26%, rgba(6,8,12,0) 36%)', opacity: a}} />
      <div style={{position: 'absolute', top: 340, left: SAFE.left, right: W - SAFE.right, opacity: a}}>
        <div style={{fontFamily: MONO, fontWeight: 700, fontSize: 92, color: C.ink, letterSpacing: -2, fontVariantNumeric: 'tabular-nums'}}>
          {fmtDay(day, lang)}
          <span style={{color: C.dim}}> {year}</span>
        </div>
        <div style={{minHeight: 58, marginTop: 4, fontFamily: FONT, fontWeight: 800, fontSize: 50, lineHeight: 1.08, color: C.amber, opacity: cur ? reveal(c.t, play.times[play.index] - 0.1, 0.25) : 0}}>{cur ? cur.label : ''}</div>
      </div>
      <svg width={W} height={120} style={{position: 'absolute', top: 1050, left: 0, opacity: a}}>
        <line x1={x0} x2={x1} y1={40} y2={40} stroke="rgba(255,255,255,.22)" strokeWidth={6} strokeLinecap="round" />
        <line x1={x0} x2={X(play.pos)} y1={40} y2={40} stroke={C.ink} strokeWidth={6} strokeLinecap="round" />
        {s.items.map((it, k) => {
          const on = k <= play.pos + 0.001;
          return <circle key={k} cx={X(k)} cy={40} r={on ? 14 : 10} fill={on ? C.amber : C.bg} stroke={on ? C.amber : 'rgba(255,255,255,.45)'} strokeWidth={4} />;
        })}
        {s.items.map((it, k) => (
          <text key={`d${k}`} x={X(k)} y={96} textAnchor={k === 0 && n > 1 ? 'start' : k === n - 1 && n > 1 ? 'end' : 'middle'} fontFamily={MONO} fontSize={24} fill={k <= play.pos + 0.001 ? C.ink : C.mute}>
            {shortDate(it.date, lang)}
          </text>
        ))}
      </svg>
    </>
  );
};

const Numbers: React.FC<{s: SceneOf<'numbers'>; c: Clock}> = ({s, c}) => {
  const ui = useUI();
  const nums = c.seg.words.filter((w) => /\d/.test(w.w));
  const accent = [C.red, C.blue, C.amber];
  return (
    <div style={{position: 'absolute', top: 372, left: SAFE.left, right: W - SAFE.right, display: 'flex', flexDirection: 'column', gap: s.kpis.length === 3 ? 26 : 44}}>
      {s.kpis.map((k, j) => {
        // The first figure opens the scene (the voice names the source first: four seconds of empty screen on 2026-12-23), the rest as they are said.
        const digits = k.value.replace(/\D/g, '');
        const said = nums.find((w) => w.w.replace(/\D/g, '') === digits) ?? nums[j];
        const t0 = j === 0 ? c.start + 0.3 : (said ? c.voice + said.s : c.start + 0.4 + j * 2.2) - 0.3;
        const a = reveal(c.t, t0, 0.4);
        const shown = kpiText(k);
        const size = fitSize(Math.max(k.value.length, shown.length) + 1, SAFE.right - SAFE.left - 40, s.kpis.length === 3 ? 124 : 148, 64);
        return (
          <div key={k.id} style={{opacity: a, transform: `translateX(${(1 - a) * -40}px)`, borderLeft: `6px solid ${accent[j]}`, paddingLeft: 30}}>
            <div style={{fontFamily: MONO, fontSize: 26, letterSpacing: 2, color: C.mute, lineHeight: 1.2}}>{k.label.toUpperCase()}</div>
            <div style={{fontFamily: FONT, fontWeight: 800, fontSize: size, lineHeight: 1.02, color: C.ink, fontVariantNumeric: 'tabular-nums', letterSpacing: -4, whiteSpace: 'nowrap'}}>{shown}</div>
            <div style={{display: 'flex', alignItems: 'center', gap: 14, marginTop: 6, flexWrap: 'wrap'}}>
              {k.tier ? <TierBadge tier={k.tier} size={20} /> : null}
              <span style={{fontFamily: MONO, fontSize: 22, color: C.mute, lineHeight: 1.25}}>{kpiMeta(k.source, k.asOf ? ui.dated(k.asOf, k.checked) : undefined, Infinity)}</span>
            </div>
          </div>
        );
      })}
    </div>
  );
};

const Quote: React.FC<{s: SceneOf<'quote'>; c: Clock}> = ({s, c}) => {
  const ui = useUI();
  const lang = useLang();
  const a = reveal(c.t, c.start + 0.2, 0.45);
  const size = s.text.length <= 40 ? 92 : s.text.length <= 90 ? 70 : 54;
  const words = s.text.split(/\s+/);
  // The quote writes itself over the first second and a half.
  const shown = Math.ceil(words.length * reveal(c.t, c.start + 0.35, 1.5));
  return (
    <div style={{position: 'absolute', top: 400, left: SAFE.left, right: W - SAFE.right, opacity: a}}>
      <div style={{fontFamily: FONT, fontWeight: 800, fontSize: 200, lineHeight: 0.6, color: C.amber, height: 90}}>“</div>
      <div style={{fontFamily: FONT, fontWeight: 800, fontSize: size, lineHeight: 1.06, color: C.ink, letterSpacing: -1.5}}>
        {words.map((w, k) => (
          <span key={k} style={{opacity: k < shown ? 1 : 0.12}}>
            {w}
            {k < words.length - 1 ? ' ' : ''}
          </span>
        ))}
        <span style={{color: C.amber}}>”</span>
      </div>
      <SourceLine name={s.source.name} tier={s.source.tier} date={[shortDate(s.date, lang), ui.translated].filter(Boolean).join(' · ')} style={{marginTop: 44, opacity: reveal(c.t, c.start + 1.4, 0.4)}} />
    </div>
  );
};

const List: React.FC<{s: SceneOf<'list'>; c: Clock}> = ({s, c}) => {
  const ui = useUI();
  const a = reveal(c.t, c.start, 0.5);
  const sent = sentenceStarts(c.seg.words);
  return (
    <div style={{position: 'absolute', top: 360, left: SAFE.left + 10, width: SAFE.right - SAFE.left - 20, transform: `rotate(-1.2deg) translateY(${(1 - a) * 80}px)`, opacity: a, background: C.paper, borderRadius: 10, padding: '50px 48px 54px', boxShadow: '0 30px 80px rgba(0,0,0,.6)'}}>
      <div style={{fontFamily: MONO, fontSize: 22, letterSpacing: 3, color: '#6B6457'}}>{ui.asReported(s.source?.name)}</div>
      <div style={{fontFamily: FONT, fontWeight: 800, fontSize: s.title.length > 40 ? 54 : 64, lineHeight: 1.02, color: C.paperInk, marginTop: 16, letterSpacing: -1.5}}>{s.title}</div>
      <div style={{height: 3, background: '#C9C0AE', margin: '30px 0 22px'}} />
      {s.items.map((it, k) => {
        const said = saidAt(c.seg.words, it.split(/\s+/).find((w) => w.length >= 5) ?? it);
        const t0 = said !== null ? c.voice + said : (sent[k] !== undefined ? c.voice + sent[k] : c.start + 0.8 + k * 1.6);
        const pa = reveal(c.t, t0 - 0.25, 0.35);
        return (
          <div key={k} style={{display: 'flex', gap: 22, alignItems: 'flex-start', marginTop: 20, opacity: 0.15 + 0.85 * pa}}>
            <span style={{fontFamily: MONO, fontWeight: 700, fontSize: 32, color: C.red, minWidth: 44}}>0{k + 1}</span>
            <span style={{fontFamily: FONT, fontWeight: 700, fontSize: 42, lineHeight: 1.12, color: C.paperInk}}>{it}</span>
          </div>
        );
      })}
    </div>
  );
};

const Caveat: React.FC<{s: SceneOf<'caveat'>; c: Clock}> = ({s, c}) => {
  const ui = useUI();
  // The unknowns arrive when the voice turns to them ("not", "unclear", "open question"…), else half-way.
  const turn = c.seg.words.find((w) => ui.unknownSaid.test(w.w));
  const tUnknown = turn ? c.voice + turn.s - 0.3 : c.start + c.seg.duration * 0.45;
  const Row: React.FC<{text: string; ok: boolean; t0: number}> = ({text, ok, t0}) => {
    const a = reveal(c.t, t0, 0.3);
    const col = ok ? C.green : C.red;
    return (
      <div style={{display: 'flex', alignItems: 'center', gap: 22, marginTop: 14, opacity: a, transform: `translateX(${(1 - a) * -24}px)`}}>
        <span style={{flexShrink: 0, width: 44, height: 44, borderRadius: 22, border: `3px solid ${col}`, color: col, display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: MONO, fontWeight: 700, fontSize: 26}}>{ok ? '✓' : '?'}</span>
        <span style={{fontFamily: FONT, fontWeight: 700, fontSize: 38, lineHeight: 1.12, color: C.ink}}>{text}</span>
      </div>
    );
  };
  return (
    <div style={{position: 'absolute', top: 360, left: SAFE.left, right: W - SAFE.right}}>
      {s.known.length ? (
        <>
          <div style={{fontFamily: MONO, fontSize: 28, letterSpacing: 3, color: C.green, opacity: reveal(c.t, c.start + 0.1, 0.3)}}>{ui.know}</div>
          {s.known.map((k, j) => <Row key={`k${j}`} text={k} ok t0={c.start + 0.3 + j * 0.35} />)}
        </>
      ) : null}
      <div style={{marginTop: s.known.length ? 44 : 0, fontFamily: MONO, fontSize: 28, letterSpacing: 3, color: C.red, opacity: reveal(c.t, tUnknown - 0.1, 0.3)}}>{ui.dont}</div>
      {s.unknown.map((k, j) => <Row key={`u${j}`} text={k} ok={false} t0={tUnknown + j * 0.4} />)}
      <div style={{marginTop: 44, fontFamily: MONO, fontSize: 24, letterSpacing: 3, color: C.mute, opacity: reveal(c.t, c.start + 0.8, 0.3)}}>{ui.sources}</div>
      <div style={{display: 'flex', flexWrap: 'wrap', gap: '12px 26px', marginTop: 12}}>
        {s.sources.map((src, j) => (
          <span key={src.name} style={{display: 'inline-flex', alignItems: 'center', gap: 12, opacity: reveal(c.t, c.start + 1.0 + j * 0.2, 0.3)}}>
            <TierBadge tier={src.tier} size={18} />
            <span style={{fontFamily: FONT, fontWeight: 600, fontSize: 28, color: C.ink}}>{src.name}</span>
          </span>
        ))}
      </div>
    </div>
  );
};

const Next: React.FC<{s: SceneOf<'next'>; c: Clock}> = ({s, c}) => {
  const ui = useUI();
  const lang = useLang();
  const a = reveal(c.t, c.start + 0.3, 0.4);
  return (
    <div style={{position: 'absolute', top: 350, left: SAFE.left, right: W - SAFE.right, opacity: a, transform: `translateY(${(1 - a) * 20}px)`}}>
      <div style={{fontFamily: FONT, fontWeight: 800, fontSize: fitSize(Math.min(s.label.length, 22), SAFE.right - SAFE.left, 84, 56), lineHeight: 1.02, color: C.ink, letterSpacing: -1.5}}>{s.label}</div>
      {s.date ? (
        <div style={{display: 'flex', alignItems: 'baseline', gap: 22, marginTop: 18}}>
          {s.days !== undefined && s.days > 0 ? (
            <span style={{fontFamily: FONT, fontWeight: 800, fontSize: 120, lineHeight: 1, color: C.blue, letterSpacing: -4}}>
              {s.days}
              <span style={{fontSize: 52, color: C.mute}}> {ui.days(s.days)}</span>
            </span>
          ) : null}
          <span style={{fontFamily: MONO, fontSize: 32, color: C.mute}}>{shortDate(s.date, lang)}</span>
        </div>
      ) : null}
    </div>
  );
};

const Outro: React.FC<{c: Clock; slug: string; tracker: string; label: string}> = ({c, slug, tracker, label}) => {
  const ui = useUI();
  const a = reveal(c.t, c.start + 0.2, 0.5);
  return (
    <div style={{opacity: a}}>
      <div style={{position: 'absolute', top: 420, left: SAFE.left, right: W - SAFE.right, textAlign: 'center', fontFamily: FONT, fontWeight: 800, fontSize: 62, lineHeight: 1.08, color: C.ink, letterSpacing: -1.5}}>
        {ui.follow(tracker)[0]}
        <br />
        <span style={{color: C.mute}}>{ui.follow(tracker)[1]}</span>
      </div>
      <Wordmark top={1190} size={52} />
      <div style={{position: 'absolute', top: 1268, left: 0, right: 0, textAlign: 'center', fontFamily: MONO, fontSize: 28, color: C.mute}}>watchboard.dev/{ui.path}{slug}</div>
      <AiLabel top={1330} text={label} />
    </div>
  );
};
