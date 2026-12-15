import React from 'react';
import {AbsoluteFill, Audio, Img, Sequence, interpolate, staticFile, useVideoConfig} from 'remotion';
import brief from './stories/brief-2026-12-15.json';
import timing from './stories/brief-2026-12-15.timing.json';
import levant from './geo/levant.json';
import caribbean from './geo/caribbean.json';
import korea from './geo/korea.json';
import {MapView, type Region} from './MapView';
import {camAt, hop, type Cam, type Key} from './geo';
import {C, FONT, MONO, SAFE, W} from './theme';
import {AiLabel, Arc, Kicker, Pin, Progress, SourceLine, Wordmark, reveal, useT, type Word} from './ui';

const REGIONS: Record<string, Region> = {levant: levant as unknown as Region, caribbean: caribbean as unknown as Region, korea: korea as unknown as Region};
type Story = {
  trackerName: string; eventDate: string; region: string; focusIso: string; headline: string; highlight?: string; context?: string;
  cam: Cam; pin: {lon: number; lat: number; label: string};
  arc?: {from: [number, number]; to: [number, number]};
  cuts?: {from: [number, number]; to: [number, number]; label: string}[];
  fact?: {big: string; label: string};
  kpi?: {value: number; prefix?: string; label: string; source: string; asOf: string};
  photo?: {file: string; credit: string; pos: 'left' | 'right'; mode: 'band' | 'pip'} | null;
  caveat?: string; source: string; tier: number;
};
const stories = brief.stories as unknown as Story[];
const segs = timing.segments as {index: number; file: string; duration: number; words: Word[]}[];
const COUNTRY: Record<string, string> = {LBN: 'Lebanon', COL: 'Colombia', PRK: 'North Korea'};

const LEAD = 0.15;
const PAD = 0.75;
const HOP = 1.3;
const starts: number[] = [];
{
  let t = 0;
  segs.forEach((s, i) => {
    starts.push(t);
    t += (i === 0 ? LEAD : 0.35) + s.duration + (i === segs.length - 1 ? 1.4 : PAD);
  });
  starts.push(t);
}
export const BRIEF_SECONDS = starts[starts.length - 1];
const audioAt = (i: number) => starts[i] + (i === 0 ? LEAD : 0.35);
const OUT: Cam = {lon: 40, lat: 25, scale: 470};

const keys: Key[] = (() => {
  const k: Key[] = [{...stories[0].cam, t: 0}, {...stories[0].cam, scale: stories[0].cam.scale * 1.08, t: starts[1], ease: 'linear'}];
  for (let i = 1; i < stories.length; i++) {
    const from = {...stories[i - 1].cam, scale: stories[i - 1].cam.scale * 1.08};
    k.push(...hop(from, stories[i].cam, starts[i], HOP, 480).slice(1));
    k.push({...stories[i].cam, scale: stories[i].cam.scale * 1.08, t: starts[i + 1], ease: 'linear'});
  }
  k.push({...OUT, t: starts[stories.length] + 1.6, ease: 'inOut'});
  return k;
})();

export const Brief: React.FC = () => {
  const t = useT();
  const {fps} = useVideoConfig();
  const i = Math.max(0, starts.findIndex((s, k) => t >= s && t < starts[k + 1]));
  const cam = camAt(keys, t);
  const st = stories[Math.min(i, stories.length - 1)];
  const isOutro = i >= stories.length;
  // which region's coastline to draw: the one we are flying to after the hop midpoint
  const regionIdx = isOutro ? stories.length - 1 : t < starts[i] + HOP * 0.5 && i > 0 ? i - 1 : i;
  const rs = stories[regionIdx];
  const localT = t - starts[i];
  const enter = i === 0 ? 1 : reveal(t, starts[i] + HOP * 0.55, 0.35);
  const durations = starts.slice(1).map((s, k) => s - starts[k]);

  return (
    <AbsoluteFill style={{backgroundColor: C.bg}}>
      <MapView
        cam={cam}
        region={REGIONS[rs.region]}
        focus={[COUNTRY[rs.focusIso]]}
        focusAmount={isOutro ? 1 - reveal(t, starts[i], 0.6) : 1}
        dim={isOutro ? 0.35 : 0}
        svg={(p) => (
          <>
            {!isOutro && st.arc ? <Arc p={p} from={st.arc.from} to={st.arc.to} t={t} t0={starts[i] + (i === 0 ? -0.5 : HOP)} color={C.red} lift={0.35} /> : null}
            {!isOutro && st.cuts
              ? st.cuts.map((c, k) => <Arc key={c.label} p={p} from={c.from} to={c.to} t={t} t0={starts[i] + HOP + k * 0.3} dur={0.8} color={C.amber} lift={0.12} cut={starts[i] + HOP + 1.6 + k * 0.25} />)
              : null}
          </>
        )}
        html={(p) =>
          !isOutro ? (
            <>
              <Pin p={p} lon={st.pin.lon} lat={st.pin.lat} label={st.pin.label} t={t} t0={starts[i] + (i === 0 ? -1 : HOP * 0.8)} color={i === 1 ? C.amber : C.red} align={i === 2 ? 'left' : 'right'} />
              {st.cuts?.map((c, k) => <Pin key={c.label} p={p} lon={c.to[0]} lat={c.to[1]} label={c.label} t={t} t0={starts[i] + HOP + 0.6 + k * 0.3} kind="dot" color={C.ink} align={k === 1 ? 'left' : 'right'} />)}
            </>
          ) : null
        }
      />
      {!isOutro ? (
        <>
          <AbsoluteFill style={{background: 'linear-gradient(180deg, rgba(6,8,12,.94) 0%, rgba(6,8,12,.75) 28%, rgba(6,8,12,0) 42%, rgba(6,8,12,0) 58%, rgba(6,8,12,.88) 72%)'}} />
          <div style={{opacity: enter}}>
            <Kicker left={st.trackerName.toUpperCase()} right={`${i + 1}/3 · ${st.eventDate.toUpperCase()}`} />
            <Headline text={st.headline} highlight={st.highlight} a={enter} />
            {st.context ? <Context text={st.context} a={reveal(t, audioAt(i) + firstSentenceEnd(segs[i].words) - 0.2, 0.35)} /> : null}
          </div>
          {st.photo && st.photo.mode === 'pip' ? <Photo file={st.photo.file} credit={st.photo.credit} pos={st.photo.pos} a={reveal(t, starts[i] + HOP + 0.9, 0.45)} /> : null}
          {st.photo && st.photo.mode === 'band' ? <Band file={st.photo.file} credit={st.photo.credit} a={reveal(t, audioAt(i) + firstSentenceEnd(segs[i].words) - 0.1, 0.4)} /> : null}
          <Bottom st={st} t={t} t0={starts[i] + (i === 0 ? 1.2 : HOP + 1.0)} />
        </>
      ) : (
        <OutroCard t={t} t0={starts[i]} />
      )}
      <Progress durations={durations} t={t} />
      {segs.map((sg, k) => (
        <Sequence key={sg.file} from={Math.round(audioAt(k) * fps)} durationInFrames={Math.ceil((sg.duration + 0.2) * fps)}>
          <Audio src={staticFile(`proto/audio/${brief.id}/${sg.file}`)} />
        </Sequence>
      ))}
      <Audio src={staticFile('bg-music.mp3')} loop volume={(f) => interpolate(f / fps, [0, 0.3, BRIEF_SECONDS - 1, BRIEF_SECONDS], [0, 0.07, 0.07, 0], {extrapolateRight: 'clamp'})} />
      {localT < 0 ? null : null}
    </AbsoluteFill>
  );
};

const firstSentenceEnd = (words: Word[]) => {
  const w = words.find((x) => /[.!?]$/.test(x.w));
  return w ? w.e + 0.25 : 2;
};

const Headline: React.FC<{text: string; highlight?: string; a: number}> = ({text, highlight, a}) => {
  const parts = highlight && text.includes(highlight) ? text.split(highlight) : [text];
  return (
    <div style={{position: 'absolute', top: 336, left: SAFE.left, width: SAFE.right - SAFE.left, fontFamily: FONT, fontWeight: 800, fontSize: 78, lineHeight: 1.02, letterSpacing: -2, color: C.ink, transform: `translateY(${(1 - a) * 26}px)`}}>
      {parts.length === 2 ? (
        <>
          {parts[0]}
          <span style={{color: C.amber}}>{highlight}</span>
          {parts[1]}
        </>
      ) : (
        text
      )}
    </div>
  );
};

const Context: React.FC<{text: string; a: number}> = ({text, a}) => (
  <div style={{position: 'absolute', top: 690, left: SAFE.left, width: SAFE.right - SAFE.left - 40, fontFamily: FONT, fontWeight: 600, fontSize: 40, lineHeight: 1.2, color: '#C9CFDA', opacity: a, transform: `translateY(${(1 - a) * 16}px)`}}>{text}</div>
);

const Photo: React.FC<{file: string; credit: string; pos: 'left' | 'right'; a: number}> = ({file, credit, pos, a}) => (
  <div style={{position: 'absolute', top: 800, [pos]: 64, width: 470, opacity: a, transform: `rotate(${pos === 'left' ? -2 : 2}deg) translateY(${(1 - a) * 40}px) scale(${0.94 + 0.06 * a})`, background: '#0E131B', padding: 12, borderRadius: 10, boxShadow: '0 24px 60px rgba(0,0,0,.65)'} as React.CSSProperties}>
    <div style={{width: '100%', height: 300, overflow: 'hidden', borderRadius: 6}}>
      <Img src={staticFile(`proto/media/${file}`)} style={{width: '100%', height: '100%', objectFit: 'cover', transform: `scale(${1.08 - 0.08 * a})`}} />
    </div>
    <div style={{fontFamily: MONO, fontSize: 20, color: C.mute, marginTop: 8}}>{credit}</div>
  </div>
);

const Band: React.FC<{file: string; credit: string; a: number}> = ({file, credit, a}) => (
  <div style={{position: 'absolute', top: 830, left: SAFE.left - 20, right: W - SAFE.right - 20, height: 380, opacity: a, transform: `translateY(${(1 - a) * 60}px)`, borderRadius: 14, overflow: 'hidden', boxShadow: '0 30px 70px rgba(0,0,0,.7)'}}>
    <Img src={staticFile(`proto/media/${file}`)} style={{width: '100%', height: '100%', objectFit: 'cover', transform: `scale(${1.02 + 0.06 * a})`}} />
    <div style={{position: 'absolute', bottom: 10, left: 14, fontFamily: MONO, fontSize: 20, color: '#fff', textShadow: '0 1px 6px #000'}}>{credit}</div>
  </div>
);

const Bottom: React.FC<{st: Story; t: number; t0: number}> = ({st, t, t0}) => {
  const a = reveal(t, t0, 0.4);
  return (
    <div style={{position: 'absolute', top: 1218, left: SAFE.left, right: W - SAFE.right, opacity: a, transform: `translateY(${(1 - a) * 20}px)`}}>
      {st.fact ? (
        <div style={{display: 'flex', alignItems: 'baseline', gap: 20}}>
          <span style={{fontFamily: FONT, fontWeight: 800, fontSize: 96, color: C.red, letterSpacing: -3}}>{st.fact.big}</span>
          <span style={{fontFamily: FONT, fontWeight: 700, fontSize: 36, color: C.ink, lineHeight: 1.1}}>{st.fact.label}</span>
        </div>
      ) : null}
      {st.kpi ? (
        <div style={{display: 'flex', alignItems: 'baseline', gap: 20}}>
          <span style={{fontFamily: FONT, fontWeight: 800, fontSize: 96, color: C.ink, letterSpacing: -3}}>{st.kpi.prefix}{Math.round(st.kpi.value * reveal(t, t0, 0.9))}</span>
          <span style={{fontFamily: FONT, fontWeight: 700, fontSize: 34, color: C.ink, lineHeight: 1.15}}>{st.kpi.label}<br /><span style={{fontFamily: MONO, fontSize: 22, color: C.mute}}>{st.kpi.source}</span></span>
        </div>
      ) : null}
      <SourceLine name={st.source} tier={st.tier} date={st.caveat ? `· ${st.caveat}` : undefined} style={{marginTop: st.fact || st.kpi ? 10 : 30}} />
    </div>
  );
};

const OutroCard: React.FC<{t: number; t0: number}> = ({t, t0}) => {
  const a = reveal(t, t0 + 0.2, 0.5);
  return (
    <div style={{opacity: a}}>
      <div style={{position: 'absolute', top: 400, left: 0, right: 0, textAlign: 'center', fontFamily: FONT, fontWeight: 800, fontSize: 64, color: C.ink, letterSpacing: -1.5, lineHeight: 1.1}}>
        Every story has<br />a timeline and its sources.
      </div>
      <Wordmark top={1200} size={52} />
      <div style={{position: 'absolute', top: 1280, left: 0, right: 0, textAlign: 'center', fontFamily: MONO, fontSize: 28, color: C.mute}}>{brief.outro.trackers} live trackers · updated daily</div>
      <AiLabel top={1340} />
    </div>
  );
};
