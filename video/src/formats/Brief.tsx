/**
 * The daily brief: up to three stories, each on the map where it happened,
 * with its headline, one line of context, the article's photo when there is
 * a usable one, a KPI when the script tied one to the story, and its source
 * with the tier from the fixed table. Everything comes from the plan
 * (types.ts BriefPlan) — this file decides only how it looks and moves.
 */
import React, {useMemo} from 'react';
import {AbsoluteFill, Audio, Img, Sequence, interpolate, staticFile, useVideoConfig} from 'remotion';
import {MapView, type Region} from './MapView';
import {camAt, keysThrough, makeProjection} from './camera';
import {C, EDITION, FONT, H, MONO, SAFE, W} from './theme';
import {layoutLabels} from './labels';
import {AiLabel, Arc, Captions, Kicker, Pin, Progress, Sounds, SourceLine, LangContext, useLang, useUI, Wordmark, fitSize, kpiText, reveal, useT} from './ui';
import {BRIEF_TIMING, briefTimeline, estimateSegment} from './timing';
import type {BriefPlan, BriefStory, Earlier} from './types';
import {shortDate} from './dates';
import {BRIEF_CAPTION, BRIEF_MAP_CY as MAP_CY, CARD, CONTEXT, HEADLINE, SLOT_BOTTOM, cardHeight, cardTiming, contextBottom, headlineBottom, headlineSize, kpiMeta, pinFade, secondBeat} from './beats';

/** The map's centre line; the top of the photo band, and how far above the band or the card the story's pin must stay. */
const BAND_TOP = 830;
const PIN_CLEAR = 60;

const ARC = {strike: {color: C.red, lift: 0.35}, cut: {color: C.amber, lift: 0.14}, link: {color: C.blue, lift: 0.22}} as const;

export const Brief: React.FC<BriefPlan> = (plan) => (
  <LangContext.Provider value={plan.lang}>
    <BriefBody {...plan} />
  </LangContext.Provider>
);

const BriefBody: React.FC<BriefPlan> = (plan) => {
  const t = useT();
  const ui = useUI();
  const {fps} = useVideoConfig();
  const tint = EDITION[plan.edition];
  const progress = plan.edition === 'progress';
  const segs = plan.segments ?? [...plan.stories.map((s) => estimateSegment(s.say)), estimateSegment(plan.outro.say)];
  const tl = useMemo(() => briefTimeline(segs), [segs]);
  const {starts, voice} = tl;
  const n = plan.stories.length;
  const secondAt = (k: number) => voice[k] + secondBeat(segs[k]);
  const keys = useMemo(() => {
    const last = plan.stories[n - 1].cam;
    // A story without a photo gets its second movement from the camera instead: wide, then into its framing.
    const beats = plan.stories.map((s, k) => (s.photo ? null : secondAt(k)));
    return keysThrough([...plan.stories.map((s) => s.cam), {lon: last.lon, lat: Math.max(-40, Math.min(40, last.lat - 6)), scale: 470}], starts, {hopDur: BRIEF_TIMING.hop, beats});
  }, [plan, starts, n, voice, segs]);
  const i = Math.max(0, starts.findIndex((s, k) => t >= s && t < starts[k + 1]));
  const isOutro = i >= n;
  const st = plan.stories[Math.min(i, n - 1)];
  const si = Math.min(i, n - 1);
  const firstEnd = secondAt(si);
  const cam = camAt(keys, t);
  // While a photo shows, the map slides up so the story's pin stays above it.
  const photoIn = !isOutro && st.photo ? reveal(t, firstEnd - 0.1, 0.5) * (1 - reveal(t, starts[i + 1] - 0.55, 0.45)) : 0;
  // No photo: what else happened in this tracker this week, or what came before, takes its slot once the camera has pushed in.
  const rows: Earlier[] = st.elsewhere?.length ? st.elsewhere : st.earlier ?? [];
  const also = isOutro || st.photo ? null : cardTiming(rows.map((x) => x.text), firstEnd, starts[i + 1]);
  const card = also ? rows.slice(0, also.at.length) : [];
  const slotTop = also ? SLOT_BOTTOM - cardHeight(card.map((x) => x.text)) : BAND_TOP;
  const alsoIn = also ? reveal(t, also.t0, 0.5) * (1 - reveal(t, starts[i + 1] - 0.55, 0.45)) : 0;
  const slotIn = Math.max(photoIn, alsoIn);
  const pinY = slotIn > 0 ? makeProjection(cam, W / 2, MAP_CY)([st.place.lon, st.place.lat])?.[1] ?? 0 : 0;
  const cy = MAP_CY - Math.min(320, Math.max(0, pinY - (slotTop - PIN_CLEAR))) * slotIn;
  const enter = i === 0 ? 1 : reveal(t, starts[i] + BRIEF_TIMING.hop * 0.55, 0.35);
  const durations = starts.slice(1).map((s, k) => s - starts[k]);
  const arcAt = (k: number) => starts[i] + (i === 0 ? -0.5 : BRIEF_TIMING.hop) + k * 0.3;
  // The map's clear band: under the headline (and its context line, once there), above the captions or what fills the slot.
  const contextIn = !isOutro && st.context ? reveal(t, firstEnd - 0.2, 0.35) : 0;
  const clearTop = headlineBottom(st.headline) + (st.context ? (contextBottom(st.headline, st.context) - headlineBottom(st.headline)) * contextIn : 0);
  const clearBottom = BRIEF_CAPTION.top - (BRIEF_CAPTION.top - slotTop) * slotIn;
  const landed = i === 0 ? -1 : BRIEF_TIMING.hop * 0.8;

  return (
    <AbsoluteFill style={{backgroundColor: C.bg}}>
      <MapView
        cam={cam}
        cy={cy}
        regions={(plan.geo ?? []) as Region[]}
        focus={st.focus}
        focusColors={tint}
        focusAmount={isOutro ? 1 - reveal(t, starts[i], 0.6) : 1}
        dim={isOutro ? 0.35 : 0}
        svg={(p) =>
          !isOutro
            ? <g opacity={pinFade(p([st.place.lon, st.place.lat])?.[1] ?? 0, clearTop, clearBottom)}>{st.arcs.map((a, k) => (
                <Arc key={k} p={p} from={[a.from.lon, a.from.lat]} to={[a.to.lon, a.to.lat]} t={t} t0={arcAt(k)} color={ARC[a.kind].color} lift={ARC[a.kind].lift} arrow={a.kind === 'strike'} cut={a.kind === 'cut' ? starts[i] + BRIEF_TIMING.hop + 1.4 + k * 0.25 : undefined} />
              ))}</g>
            : null
        }
        html={(p) => {
          if (isOutro) return null;
          // Pins of the "also this week" card, only where the map is still in the clear.
          const extra = also ? (st.elsewhere ?? []).slice(0, also.at.length).filter((x) => { const q = p([x.place.lon, x.place.lat]); return q && q[0] > 20 && q[0] < W - 20 && q[1] > 560 && q[1] < slotTop - 20; }) : [];
          // The other end of each arc: a strike comes from it, a link goes to it.
          const ends = st.arcs.map((a) => (a.kind === 'strike' ? a.from : a.to));
          const all = [st.place, ...ends, ...extra.map((x) => x.place)].map((pl) => ({pl, xy: p([pl.lon, pl.lat])}));
          const laid = layoutLabels(all.flatMap(({pl, xy}) => (xy ? [{x: xy[0], y: xy[1], label: pl.name.toUpperCase()}] : [])));
          let n = 0;
          const spots = all.map(({xy}) => (xy ? laid[n++] : {show: false, align: 'right' as const, dy: 0}));
          const fades = all.map(({xy}) => (xy ? pinFade(xy[1], clearTop, clearBottom) : 0));
          return (
            <>
              {st.nowhere ? null : <Pin p={p} lon={st.place.lon} lat={st.place.lat} label={spots[0].show ? st.place.name.toUpperCase() : undefined} t={t} t0={starts[i] + landed} color={tint.accent} align={spots[0].align} dy={spots[0].dy} fade={fades[0]} />}
              {st.arcs.map((a, k) => (
                <Pin key={k} p={p} lon={ends[k].lon} lat={ends[k].lat} label={spots[k + 1].show ? ends[k].name.toUpperCase() : undefined} t={t} t0={a.kind === 'strike' ? arcAt(k) - 0.3 : starts[i] + BRIEF_TIMING.hop + 0.6 + k * 0.3} kind="dot" color={C.ink} align={spots[k + 1].align} dy={spots[k + 1].dy} fade={fades[k + 1]} />
              ))}
              {extra.map((x, k) => {
                const spot = spots[1 + st.arcs.length + k];
                return <Pin key={`x${k}`} p={p} lon={x.place.lon} lat={x.place.lat} label={spot.show ? x.place.name.toUpperCase() : undefined} t={t} t0={also!.at[(st.elsewhere ?? []).indexOf(x)]} kind="dot" color={C.amber} align={spot.align} dy={spot.dy} fade={fades[1 + st.arcs.length + k]} />;
              })}
            </>
          );
        }}
      />
      {!isOutro ? (
        <>
          <AbsoluteFill style={{background: 'linear-gradient(180deg, rgba(6,8,12,.94) 0%, rgba(6,8,12,.75) 28%, rgba(6,8,12,0) 42%, rgba(6,8,12,0) 52%, rgba(6,8,12,.7) 61%, rgba(6,8,12,.88) 72%)'}} />
          {progress ? <Dawn /> : null}
          <div style={{opacity: enter}}>
            <Kicker color={tint.accent} left={`${progress ? `${ui.progress} · ` : ''}${st.tracker.toUpperCase()}`} right={`${i + 1}/${n} · ${shortDate(st.eventDate, plan.lang)}`} />
            <Headline text={st.headline} highlight={st.highlight} a={enter} />
            {st.context ? <Context text={st.context} headline={st.headline} a={contextIn} /> : null}
          </div>
          {st.photo ? <Band src={st.photo.src} credit={st.photo.credit} a={photoIn} /> : null}
          {also ? <Card items={card} earlier={!st.elsewhere?.length} top={slotTop} a={alsoIn} t={t} at={also.at} /> : null}
          <Bottom st={st} t={t} t0={starts[i] + (i === 0 ? 1.2 : BRIEF_TIMING.hop + 1.0)} />
          {/* Most feeds play muted: the narration is on screen too. */}
          <Captions words={segs[i].words} t={t - voice[i]} top={BRIEF_CAPTION.top} size={BRIEF_CAPTION.size} />
        </>
      ) : (
        <>
          {progress ? <Dawn /> : null}
          <OutroCard t={t} t0={starts[i]} trackers={plan.outro.trackers} label={plan.aiLabel} lines={progress ? ui.whatWentRight : ui.everyStory} />
        </>
      )}
      <Progress durations={durations} t={t} />
      {segs.map((sg, k) =>
        sg.file ? (
          <Sequence key={k} from={Math.round(voice[k] * fps)} durationInFrames={Math.ceil((sg.duration + 0.2) * fps)}>
            <Audio src={staticFile(sg.file)} />
          </Sequence>
        ) : null,
      )}
      <Sounds on={plan.sfx} passes={starts.slice(1, n)} ticks={starts.slice(1, n).map((x) => x + BRIEF_TIMING.hop * 0.8)} />
      <Audio src={staticFile('bg-music.mp3')} loop volume={(f) => interpolate(f / fps, [0, 0.3, tl.total - 1, tl.total], [0, 0.07, 0.07, 0], {extrapolateRight: 'clamp'})} />
    </AbsoluteFill>
  );
};

/** The progress edition's morning light, as its videos have had since the start; below the text, where the daily brief is dark. */
const Dawn: React.FC = () => (
  <AbsoluteFill style={{background: 'radial-gradient(115% 27% at 50% 103%, rgba(255,205,130,.46) 0%, rgba(255,140,90,.24) 42%, rgba(120,60,90,.10) 72%, rgba(0,0,0,0) 100%)'}} />
);

const Headline: React.FC<{text: string; highlight?: string; a: number}> = ({text, highlight, a}) => {
  const parts = highlight && text.includes(highlight) ? text.split(highlight) : [text];
  return (
    <div style={{position: 'absolute', top: HEADLINE.top, left: SAFE.left, width: SAFE.right - SAFE.left, fontFamily: FONT, fontWeight: 800, fontSize: headlineSize(text), lineHeight: 1.03, letterSpacing: -2, color: C.ink, transform: `translateY(${(1 - a) * 26}px)`}}>
      {parts.length >= 2 ? (
        <>
          {parts[0]}
          <span style={{color: C.amber}}>{highlight}</span>
          {parts.slice(1).join(highlight)}
        </>
      ) : (
        text
      )}
    </div>
  );
};

/** Under the headline: placed by the headline's likely height (lines × size). */
const Context: React.FC<{text: string; headline: string; a: number}> = ({text, headline, a}) => {
  return (
    <div style={{position: 'absolute', top: headlineBottom(headline) + CONTEXT.gap, left: SAFE.left, width: SAFE.right - SAFE.left - 40, fontFamily: FONT, fontWeight: 600, fontSize: CONTEXT.size, lineHeight: `${CONTEXT.leading}px`, color: '#C9CFDA', opacity: a, transform: `translateY(${(1 - a) * 16}px)`}}>{text}</div>
  );
};

/** The photo band's slot in a story without one. */
const Card: React.FC<{items: Earlier[]; earlier: boolean; top: number; a: number; t: number; at: number[]}> = ({items, earlier, top, a, t, at}) => {
  const lang = useLang();
  const ui = useUI();
  return (
    <div style={{position: 'absolute', top, left: SAFE.left - 20, right: W - SAFE.right - 20, padding: `${CARD.pad}px 28px`, boxSizing: 'border-box', opacity: a, transform: `translateY(${(1 - a) * 60}px)`, borderRadius: 14, background: 'rgba(10,15,24,.93)', border: `2px solid ${C.border}`}}>
      <div style={{fontFamily: MONO, fontWeight: 700, fontSize: 26, lineHeight: `${CARD.label}px`, letterSpacing: 2, color: C.amber}}>{earlier ? ui.earlier : ui.also}</div>
      {items.map((x, k) => {
        const r = reveal(t, at[k], 0.4);
        return (
          <div key={k} style={{marginTop: CARD.gap, opacity: r, transform: `translateX(${(1 - r) * -24}px)`}}>
            <div style={{fontFamily: FONT, fontWeight: 700, fontSize: 35, lineHeight: `${CARD.line}px`, color: C.ink}}>{x.text}</div>
            <div style={{fontFamily: MONO, fontSize: 24, lineHeight: `${CARD.meta}px`, color: C.mute}}>{`${shortDate(x.date, lang)} · ${x.source.name} · tier ${x.source.tier}`}</div>
          </div>
        );
      })}
    </div>
  );
};

const Band: React.FC<{src: string; credit: string; a: number}> = ({src, credit, a}) => (
  <div style={{position: 'absolute', top: BAND_TOP, left: SAFE.left - 20, right: W - SAFE.right - 20, height: SLOT_BOTTOM - BAND_TOP, opacity: a, transform: `translateY(${(1 - a) * 60}px)`, borderRadius: 14, overflow: 'hidden', boxShadow: '0 30px 70px rgba(0,0,0,.7)'}}>
    <Img src={staticFile(src)} style={{width: '100%', height: '100%', objectFit: 'cover', transform: `scale(${1.02 + 0.06 * a})`}} />
    {/* On its own dark plate: over a bright photo, white with a shadow was 1.9:1 and the check held the video back (2026-12-26). */}
    <div style={{position: 'absolute', bottom: 8, left: 8, padding: '3px 8px', borderRadius: 6, background: 'rgba(0,0,0,.72)', fontFamily: MONO, fontSize: 20, color: '#fff'}}>{credit}</div>
  </div>
);

const Bottom: React.FC<{st: BriefStory; t: number; t0: number}> = ({st, t, t0}) => {
  const ui = useUI();
  const a = reveal(t, t0, 0.4);
  const full = st.kpi ? kpiText(st.kpi) : '';
  const size = fitSize(full.length, 484, 76, 40);
  return (
    <div style={{position: 'absolute', top: 1218, left: SAFE.left, right: W - SAFE.right, opacity: a, transform: `translateY(${(1 - a) * 20}px)`}}>
      {st.kpi ? (
        <div style={{display: 'flex', alignItems: 'center', gap: 20}}>
          <span style={{fontFamily: FONT, fontWeight: 800, fontSize: size, lineHeight: 1, color: C.ink, letterSpacing: -2, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums'}}>{full}</span>
          <span style={{fontFamily: FONT, fontWeight: 700, fontSize: 28, color: C.ink, lineHeight: 1.12}}>
            {st.kpi.label}
            <br />
            <span style={{fontFamily: MONO, fontSize: 22, fontWeight: 500, color: C.mute}}>{kpiMeta(st.kpi.source, st.kpi.asOf ? ui.dated(st.kpi.asOf, st.kpi.checked) : undefined, SAFE.right - SAFE.left - 20 - full.length * size * 0.6)}</span>
          </span>
        </div>
      ) : null}
      <SourceLine name={st.source.name} tier={st.source.tier} date={st.caveat ? `· ${st.caveat}` : undefined} style={{marginTop: st.kpi ? 8 : 30}} />
    </div>
  );
};

const OutroCard: React.FC<{t: number; t0: number; trackers: number; label: string; lines: readonly string[]}> = ({t, t0, trackers, label, lines}) => {
  const ui = useUI();
  const a = reveal(t, t0 + 0.2, 0.5);
  return (
    <div style={{opacity: a}}>
      <div style={{position: 'absolute', top: 400, left: 0, right: 0, textAlign: 'center', fontFamily: FONT, fontWeight: 800, fontSize: 64, color: C.ink, letterSpacing: -1.5, lineHeight: 1.1}}>
        {lines[0]}
        <br />
        {lines[1]}
      </div>
      <Wordmark top={1200} size={52} />
      <div style={{position: 'absolute', top: 1280, left: 0, right: 0, textAlign: 'center', fontFamily: MONO, fontSize: 28, color: C.mute}}>{ui.live(trackers)}</div>
      <AiLabel top={1340} text={label} />
    </div>
  );
};
