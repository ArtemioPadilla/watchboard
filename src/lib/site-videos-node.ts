/**
 * site-videos-node.ts — reads the videos deploy.yml brought into
 * public/_videos/. A record that is not valid, or without its film and cover,
 * is left out with a warning: a bad file must not stop a deploy, nor leave a
 * player that plays nothing.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SITE_VIDEO_DIR, SiteVideoSchema, sortVideos, videoStem, type SiteVideo } from './site-videos';

let memo: { dir: string; videos: SiteVideo[] } | null = null;

export function loadSiteVideos(root = process.cwd(), { fresh = false }: { fresh?: boolean } = {}): SiteVideo[] {
  const dir = join(root, SITE_VIDEO_DIR);
  if (!fresh && memo?.dir === dir) return memo.videos;
  const videos: SiteVideo[] = [];
  for (const f of existsSync(dir) ? readdirSync(dir).filter((x) => x.endsWith('.json')) : []) {
    try {
      const v = SiteVideoSchema.parse(JSON.parse(readFileSync(join(dir, f), 'utf8')));
      const stem = videoStem(v);
      if (`${stem}.json` !== f) throw new Error(`it says it is ${stem}`);
      for (const ext of ['mp4', 'jpg']) if (!existsSync(join(dir, `${stem}.${ext}`))) throw new Error(`no ${stem}.${ext}`);
      videos.push(v);
    } catch (e) {
      console.warn(`[videos] ${f} left out: ${(e as Error).message}`);
    }
  }
  memo = { dir, videos: sortVideos(videos) };
  return memo.videos;
}
