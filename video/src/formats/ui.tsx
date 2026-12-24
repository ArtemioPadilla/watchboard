import React from 'react';
import {Audio, Sequence, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig} from 'remotion';
import type {GeoProjection} from 'd3-geo';
import {C, FONT, MONO, SAFE, TIER, W} from './theme';
import {kickerScale} from './beats';
import {UI, type Lang} from './l10n';
import {SFX, SFX_VOLUME} from './sfx';
import {captionChunks, captionWindows} from './timing';

/** Language of the cut being drawn (l10n.ts). */
export const LangContext = React.createContext<Lang>('en');
export const useLang = () => React.useContext(LangContext);
export const useUI = () => UI[useLang()];

export type Word = {w: string; s: number; e: number};

export const useT = () => {
  const f = useCurrentFrame();
  const {fps} = useVideoConfig();
  return f / fps;
};

/** Ease-out reveal between t0 and t0+dur seconds, 0..1. */
export const reveal = (t: number, t0: number, dur = 0.45) =>
  interpolate(t, [t0, t0 + dur], [0, 1], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: (x) => 1 - Math.pow(1 - x, 3)});

/** Time of the first word matching re, or fallback. */
export const wordTime = (words: Word[], re: RegExp, fallback = 0) => words.find((w) => re.test(w.w))?.s ?? fallback;

/**
 * Word-by-word captions; the spoken word lights up. t is seconds since the
 * narration started. Chunking rules: captionChunks (timing.ts).
 */
export const Captions: React.FC<{words: Word[]; t: number; top?: number; size?: number}> = ({words, t, top = 1236, size = 60}) => {
  const lang = useLang();
  const chunks = React.useMemo(() => captionChunks(words, undefined, lang), [words, lang]);
  const windows = React.useMemo(() => captionWindows(chunks), [chunks]);
  const at = windows.findIndex((w) => t >= w.from && t < w.to);
  if (at < 0) return null;
  const chunk = chunks[at];
  const pop = reveal(t, windows[at].from, 0.12);
  // One line always: a long name (captionChunks lets it run over) shrinks instead of wrapping onto what is below.
  const px = Math.min(size, Math.floor((SAFE.right - SAFE.left) / (chunk.reduce((n, w) => n + w.w.length + 1, -1) * 0.56)));
  return (
    <div style={{position: 'absolute', top, left: SAFE.left, width: SAFE.right - SAFE.left, textAlign: 'center', transform: `scale(${0.96 + 0.04 * pop})`, opacity: pop}}>
      <span style={{fontFamily: FONT, fontWeight: 800, fontSize: px, lineHeight: 1.18, whiteSpace: 'nowrap', color: C.ink, textShadow: '0 3px 18px rgba(0,0,0,.85), 0 0 2px rgba(0,0,0,.9)', letterSpacing: -0.5}}>
        {chunk.map((w, i) => {
          const active = t >= w.s && t < w.e + 0.05;
          const numeric = /\d/.test(w.w);
          return (
            <span key={i} style={{color: active ? C.amber : numeric ? '#FFD58A' : C.ink, opacity: t < w.s - 0.02 ? 0.55 : 1}}>
              {w.w}{i < chunk.length - 1 ? ' ' : ''}
            </span>
          );
        })}
      </span>
    </div>
  );
};

/** Story-style progress segments under the platform's top bar. */
export const Progress: React.FC<{durations: number[]; t: number; top?: number}> = ({durations, t, top = 236}) => {
  let acc = 0;
  return (
    <div style={{position: 'absolute', top, left: SAFE.left, right: W - SAFE.right, display: 'flex', gap: 10}}>
      {durations.map((d, i) => {
        const p = Math.max(0, Math.min(1, (t - acc) / d));
        acc += d;
        return (
          <div key={i} style={{flex: d, height: 6, borderRadius: 3, background: 'rgba(255,255,255,.18)', overflow: 'hidden'}}>
            <div style={{width: `${p * 100}%`, height: '100%', background: C.ink}} />
          </div>
        );
      })}
    </div>
  );
};

/** One line always, like the source: a second one would sit on the headline (2026-12-23, "Explosiones en fábrica de Serbia"). */
export const Kicker: React.FC<{left: string; right?: string; top?: number; color?: string}> = ({left, right, top = 276, color = C.red}) => {
  const k = kickerScale(left, right, SAFE.right - SAFE.left);
  return (
    <div style={{position: 'absolute', top, left: SAFE.left, right: W - SAFE.right, height: 37, display: 'flex', alignItems: 'center', gap: 16, whiteSpace: 'nowrap', fontFamily: MONO, fontSize: 28 * k, fontWeight: 700, letterSpacing: 2 * k}}>
      <span style={{width: 14, height: 14, flexShrink: 0, borderRadius: 7, background: color, boxShadow: `0 0 14px ${color}`}} />
      <span style={{color: C.ink}}>{left}</span>
      {right ? <span style={{color: C.mute, marginLeft: 'auto'}}>{right}</span> : null}
    </div>
  );
};

export const TierBadge: React.FC<{tier: number; size?: number}> = ({tier, size = 24}) => {
  const t = TIER[tier] ?? TIER[4];
  const label = useUI().tier[tier] ?? useUI().tier[4];
  return (
    <span style={{display: 'inline-flex', alignItems: 'center', gap: 8, whiteSpace: 'nowrap', flexShrink: 0, padding: `${size * 0.25}px ${size * 0.5}px`, borderRadius: 999, border: `2px solid ${t.color}`, color: t.color, fontFamily: MONO, fontWeight: 700, fontSize: size, letterSpacing: 1}}>
      TIER {tier} · {label}
    </span>
  );
};

/** One line always: long names and longer languages shrink it (to 3/4) before it wraps. */
export const SourceLine: React.FC<{name: string; tier: number; date?: string; style?: React.CSSProperties}> = ({name, tier, date, style}) => {
  const label = useUI().tier[tier] ?? '';
  const width = (9 + label.length) * 15.4 + 28 + 16 + name.length * 16.5 + (date ? 16 + date.length * 15.7 : 0);
  const k = Math.max(0.75, Math.min(1, (SAFE.right - SAFE.left) / width));
  return (
  <div style={{display: 'flex', alignItems: 'center', gap: 16 * k, flexWrap: 'wrap', ...style}}>
    <TierBadge tier={tier} size={24 * k} />
    <span style={{fontFamily: FONT, fontWeight: 600, fontSize: 30 * k, color: C.ink}}>{name}</span>
    {date ? <span style={{fontFamily: MONO, fontSize: 26 * k, color: C.mute}}>{date}</span> : null}
  </div>
  );
};

export const Wordmark: React.FC<{top?: number; size?: number}> = ({top = 1650, size = 30}) => (
  <div style={{position: 'absolute', top, left: 0, right: 0, textAlign: 'center', fontFamily: MONO, fontWeight: 700, fontSize: size, letterSpacing: 6, color: C.mute}}>
    WATCHBOARD<span style={{color: C.red}}>.</span>DEV
  </div>
);

export const AiLabel: React.FC<{top: number; text?: string}> = ({top, text = 'AI-generated summary from cited sources · synthetic voice'}) => (
  <div style={{position: 'absolute', top, left: SAFE.left, right: W - SAFE.right, textAlign: 'center', fontFamily: MONO, fontSize: 24, color: C.mute, letterSpacing: 0.5}}>
    {text}
  </div>
);

/** A labelled place pin, drawn in HTML on top of the map. */
export const Pin: React.FC<{p: GeoProjection; lon: number; lat: number; label?: string; color?: string; t: number; t0: number; kind?: 'dot' | 'ring' | 'label'; sub?: string; align?: 'left' | 'right'; dy?: number; fade?: number}> = ({p, lon, lat, label, color = C.red, t, t0, kind = 'ring', sub, align = 'right', dy = 0, fade = 1}) => {
  const xy = p([lon, lat]);
  if (!xy) return null;
  const a = reveal(t, t0, 0.35);
  if (a * fade <= 0) return null;
  const pulse = ((t - t0) % 1.6) / 1.6;
  return (
    <div data-layer="map" style={{position: 'absolute', left: xy[0], top: xy[1], opacity: a * fade}}>
      {kind !== 'label' ? (
        <>
          <div style={{position: 'absolute', left: -12, top: -12, width: 24, height: 24, borderRadius: 12, background: color, border: '3px solid #fff', boxShadow: `0 0 18px ${color}`}} />
          {kind === 'ring' ? <div style={{position: 'absolute', left: -12 - pulse * 40, top: -12 - pulse * 40, width: 24 + pulse * 80, height: 24 + pulse * 80, borderRadius: 999, border: `3px solid ${color}`, opacity: 1 - pulse}} /> : null}
        </>
      ) : null}
      {label ? (
        <div style={{position: 'absolute', top: (kind === 'label' ? -20 : -22) + dy, [align === 'right' ? 'left' : 'right']: kind === 'label' ? -10 : 26, whiteSpace: 'nowrap', fontFamily: MONO, fontWeight: 700, fontSize: kind === 'label' ? 30 : 32, letterSpacing: 2, color: kind === 'label' ? C.mute : C.ink, textShadow: '0 2px 10px #000', transform: `translateY(${(1 - a) * 10}px)`} as React.CSSProperties}>
          {label}
          {sub ? <div style={{fontSize: 24, color: color, letterSpacing: 1, marginTop: 4}}>{sub}</div> : null}
        </div>
      ) : null}
    </div>
  );
};

/** A curved strike / link arc in screen space that draws itself between t0 and t0+dur. */
export const Arc: React.FC<{p: GeoProjection; from: [number, number]; to: [number, number]; t: number; t0: number; dur?: number; color?: string; lift?: number; dashed?: boolean; cut?: number; arrow?: boolean}> = ({p, from, to, t, t0, dur = 0.9, color = C.red, lift = 0.28, dashed, cut, arrow}) => {
  const a = p(from);
  const b = p(to);
  if (!a || !b) return null;
  const k = reveal(t, t0, dur);
  if (k <= 0) return null;
  const mx = (a[0] + b[0]) / 2;
  const my = (a[1] + b[1]) / 2;
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = Math.hypot(dx, dy);
  const cx = mx - (dy / len) * len * lift;
  const cy = my + (dx / len) * len * lift;
  const d = `M ${a[0]} ${a[1]} Q ${cx} ${cy} ${b[0]} ${b[1]}`;
  // quadratic Bezier length approximation
  const L = len * (1 + lift * lift * 1.6);
  const cutK = cut === undefined ? 0 : reveal(t, cut, 0.4);
  const midX = 0.25 * a[0] + 0.5 * cx + 0.25 * b[0];
  const midY = 0.25 * a[1] + 0.5 * cy + 0.25 * b[1];
  // Who hit whom: a head on the pin's edge, along the curve's last stretch, once the line has arrived.
  const end = Math.hypot(b[0] - cx, b[1] - cy) || 1;
  const [ux, uy] = [(b[0] - cx) / end, (b[1] - cy) / end];
  const head = arrow ? reveal(t, t0 + dur * 0.6, 0.25) : 0;
  return (
    <g>
      <path d={d} fill="none" stroke={color} strokeWidth={6} strokeLinecap="round" strokeDasharray={dashed ? '14 12' : `${L} ${L}`} strokeDashoffset={dashed ? 0 : L * (1 - k)} opacity={dashed ? k * (1 - cutK * 0.6) : 1 - cutK * 0.6} style={{filter: `drop-shadow(0 0 8px ${color})`}} />
      {head > 0 && len > 90 ? (
        <path d="M 0 0 L -34 -17 L -26 0 L -34 17 Z" transform={`translate(${b[0] - ux * 20} ${b[1] - uy * 20}) rotate(${(Math.atan2(uy, ux) * 180) / Math.PI}) scale(${head})`} fill={color} />
      ) : null}
      {cutK > 0 ? (
        <g transform={`translate(${midX} ${midY}) scale(${0.6 + 0.4 * cutK})`} opacity={cutK}>
          <circle r={30} fill={C.bg} stroke={color} strokeWidth={5} />
          <path d="M -12 -12 L 12 12 M 12 -12 L -12 12" stroke={color} strokeWidth={6} strokeLinecap="round" />
        </g>
      ) : null}
    </g>
  );
};

/** Start time of each sentence (seconds after the voice starts). */
export const sentenceStarts = (words: Word[]): number[] => {
  const out: number[] = [];
  words.forEach((w, i) => {
    if (i === 0 || /[.!?]["”]?$/.test(words[i - 1].w)) out.push(w.s);
  });
  return out;
};

/** Escape text for use inside a RegExp. */
export const escapeRe = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** When the voice first says `name` (its first word of 3+ letters), seconds after the voice starts, or null. */
export const saidAt = (words: Word[], name: string): number | null => {
  const first = name.split(/[\s,.-]+/).find((x) => x.length >= 3);
  if (!first) return null;
  const re = new RegExp(`^["“(]?${escapeRe(first)}`, 'i');
  const w = words.find((x) => re.test(x.w));
  return w ? w.s : null;
};

/**
 * A KPI's figure, whole from its first frame. It used to count up from zero,
 * and a paused or shared frame read "11,724+ civilian deaths" for 17,994.
 */
export function kpiText(k: {value: string; num?: number; prefix?: string; suffix?: string; decimals?: number}): string {
  if (k.num === undefined) return k.value;
  const v = k.num;
  const d = k.decimals ?? 0;
  const body = Math.abs(v).toLocaleString('en-US', {minimumFractionDigits: d, maximumFractionDigits: d});
  return `${v < 0 ? '−' : ''}${k.prefix ?? ''}${body}${k.suffix ?? ''}`;
}

/** Text size that fits `chars` characters of the big display font across `width` px, capped at `max`. */
export const fitSize = (chars: number, width: number, max: number, min = 40) => Math.max(min, Math.min(max, Math.floor(width / (Math.max(1, chars) * 0.56))));

export const springIn = (frame: number, fps: number, delay = 0) => spring({frame: frame - delay, fps, config: {damping: 200, stiffness: 120, mass: 0.6}});

/** The formats' two sounds at the times given (seconds); silent when the plan carries none (Studio fixtures). */
export const Sounds: React.FC<{on?: boolean; ticks: number[]; passes?: number[]}> = ({on, ticks, passes = []}) => {
  const {fps} = useVideoConfig();
  if (!on) return null;
  const at = (kind: 'tick' | 'pass') => (t: number, k: number) => (
    <Sequence key={`${kind}${k}`} from={Math.max(0, Math.round(t * fps))} durationInFrames={Math.ceil(fps * 0.6)} layout="none">
      <Audio src={staticFile(`formats/run/${SFX[kind]}`)} volume={SFX_VOLUME[kind]} />
    </Sequence>
  );
  return (
    <>
      {ticks.map(at('tick'))}
      {passes.map(at('pass'))}
    </>
  );
};
