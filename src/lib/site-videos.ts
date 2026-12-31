/**
 * site-videos.ts — the videos the site can play (/videos/, the daily edition,
 * a topic's page). Pure: what one is and which go where. The files come from
 * video-formats.yml: `cli.ts site` writes a 720p copy, its cover and this
 * record beside it, and deploy.yml brings the recent ones into
 * public/_videos/ before the build (scripts/ci/fetch-site-videos.ts). A build
 * without them (local, Docker) shows no player and no empty box.
 */
import { z } from 'zod';

export const SITE_VIDEO_DIR = 'public/_videos';
/** Artifact names video-formats.yml uploads and deploy.yml asks for. */
export const SITE_VIDEO_ARTIFACTS = ['site-video-brief', 'site-video-progress', 'site-video-deepdive'] as const;

/** `progress` is the brief's good-news edition. */
export const VIDEO_FORMATS = ['brief', 'progress', 'deepdive'] as const;
export type VideoFormat = (typeof VIDEO_FORMATS)[number];
export type VideoLocale = 'en' | 'es';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const SiteVideoSchema = z.object({
  version: z.literal(1),
  format: z.enum(VIDEO_FORMATS),
  date: day,
  lang: z.enum(['en', 'es']),
  /** A deep dive's own title; a brief has none. */
  title: z.string().min(1).optional(),
  seconds: z.number().positive(),
  stories: z.array(z.object({ slug: z.string().regex(/^[a-z0-9-]+$/), name: z.string().min(1), headline: z.string().min(1) })).min(1),
  /** What the voice says, a paragraph per scene. */
  script: z.array(z.string().min(1)).min(1),
});
export type SiteVideo = z.infer<typeof SiteVideoSchema>;

/** `brief-2026-12-24.es`: the name its three files share. */
export function videoStem(v: Pick<SiteVideo, 'format' | 'date' | 'lang'>): string {
  return `${v.format}-${v.date}.${v.lang}`;
}

export const VIDEO_FILE = /^(brief|progress|deepdive)-\d{4}-\d{2}-\d{2}\.(en|es)\.(mp4|jpg|json)$/;

/** Newest day first; on one day the brief, the deep dive, then the good news. */
export function sortVideos(videos: readonly SiteVideo[]): SiteVideo[] {
  return [...videos].sort((a, b) => b.date.localeCompare(a.date) || a.format.localeCompare(b.format));
}

/** A page in Spanish plays the Spanish cut, every other one the English one: never the other language's voice. */
export function videosIn(videos: readonly SiteVideo[], locale: VideoLocale): SiteVideo[] {
  return sortVideos(videos.filter((v) => v.lang === locale));
}

/** The videos of the edition's own day. */
export function videosOfEdition(videos: readonly SiteVideo[], date: string, locale: VideoLocale): SiteVideo[] {
  return videosIn(videos, locale).filter((v) => v.date === date);
}

/**
 * The one video of a topic's page: its explainer, else the newest brief that
 * opens with it. One that only mentions it has another story on its cover:
 * Iran's page showed a video that said "the US attacked Cuba" (30 Dec 2026).
 */
export function videoOfTopic(videos: readonly SiteVideo[], slug: string, locale: VideoLocale): SiteVideo | undefined {
  const all = videosIn(videos, locale);
  return all.find((v) => v.format === 'deepdive' && v.stories.some((s) => s.slug === slug)) ?? all.find((v) => v.stories[0].slug === slug);
}

export const VIDEO_TEXT = {
  en: {
    page: 'Videos', brief: 'The news in brief', progress: 'What went right', explained: 'Explained',
    lede: 'The news of the day in under a minute, what went right when there is something new to tell and, three times a week, one story explained. The voice is made by a computer.',
    kept: 'Briefs stay here for a week and explainers for two.', none: 'There is no video to play right now. The next one is out overnight.',
    elsewhere: 'The latest ones can be watched on our channels:', and: 'and',
    script: 'Read what it says', all: 'All videos', edition: 'Watch it', earlier: 'Earlier videos', earlierNote: 'What each one told. They can no longer be played here.',
    behind: '',
  },
  es: {
    page: 'Videos', brief: 'Las noticias en breve', progress: 'Lo que salió bien', explained: 'A fondo',
    lede: 'Las noticias del día en menos de un minuto, lo que salió bien cuando hay algo nuevo que contar y, tres veces por semana, una historia explicada. La voz está hecha por computadora.',
    kept: 'Los resúmenes se quedan aquí una semana y los análisis, dos.', none: 'Ahora no hay un video que reproducir. El próximo sale en la noche.',
    elsewhere: 'Los últimos se pueden ver en nuestros canales:', and: 'y',
    script: 'Leer lo que dice', all: 'Todos los videos', edition: 'Verlo en video', earlier: 'Videos anteriores', earlierNote: 'Lo que contó cada uno. Aquí ya no se pueden reproducir.',
    behind: 'Los videos en español van detrás de los de inglés. Los días que faltan están en la página en inglés.',
  },
} as const;

/** 51.3 → `0:51`. */
export function duration(seconds: number): string {
  const s = Math.round(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** The name a player goes by. */
export function videoTitle(v: SiteVideo, locale: VideoLocale): string {
  return v.title ?? VIDEO_TEXT[locale][v.format === 'progress' ? 'progress' : 'brief'];
}
