import {loadFont as loadInterTight} from '@remotion/google-fonts/InterTight';
import {loadFont as loadMono} from '@remotion/google-fonts/JetBrainsMono';

const inter = loadInterTight('normal', {weights: ['500', '600', '700', '800'], subsets: ['latin', 'latin-ext']});
const mono = loadMono('normal', {weights: ['500', '700'], subsets: ['latin']});

export const FONT = inter.fontFamily;
export const MONO = mono.fontFamily;
export const FPS = 30;
export const W = 1080;
export const H = 1920;

/** Safe area shared by TikTok, Reels and Shorts (strictest union): keep text inside it. */
export const SAFE = {top: 270, bottom: 1920 - 560, left: 84, right: 1080 - 130};

export const C = {
  bg: '#06080C',
  ocean: '#050A12',
  oceanEdge: '#0A1626',
  land: '#243042',
  landNear: '#26334A',
  border: '#4A5C80',
  focus: '#4D2832',
  focusStroke: '#FF5A5F',
  ink: '#F5F2EA',
  mute: '#8D97A8',
  dim: '#5B6577',
  red: '#FF4D52',
  amber: '#FFB224',
  blue: '#4C8DFF',
  green: '#3DD68C',
  paper: '#EFEAE0',
  paperInk: '#14161A',
};

/** What marks the story of a brief: its country, its pin and the dot beside its topic. Red is for the day's news; the progress edition is not an alarm. */
export const EDITION = {
  daily: {accent: C.red, focus: C.focus, focusStroke: C.focusStroke},
  progress: {accent: C.green, focus: '#1F4A40', focusStroke: C.green},
} as const;

export const TIER: Record<number, {color: string}> = {
  1: {color: '#3DD68C'},
  2: {color: '#4C8DFF'},
  3: {color: '#FFB224'},
  4: {color: '#8D97A8'},
};
