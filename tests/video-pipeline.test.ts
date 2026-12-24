import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync, mkdtempSync, rmSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/**
 * daily-video.yml and video/mix-narration.sh — review 2026-12, V-01/V-03/V-04.
 * Structural checks on the workflow (what each step is wired to do), plus one
 * real ffmpeg run of the mix when ffmpeg is installed.
 */
const wf = () => readFileSync('.github/workflows/daily-video.yml', 'utf8');
const jobs = () => {
  const src = wf();
  const at = src.indexOf('\n  video-progress:\n');
  expect(at).toBeGreaterThan(0);
  return { video: src.slice(0, at), progress: src.slice(at) };
};
const steps = (job: string) => job.split(/\n\s+- (?=name: |uses: )/);
const stepWith = (job: string, needle: string) => steps(job).find((s) => s.includes(needle))!;

describe('a day with nothing new is skipped, not padded', () => {
  for (const job of ['video', 'progress'] as const) {
    it(`${job}: the render turns exit 78 into skip=true and succeeds`, () => {
      const render = stepWith(jobs()[job], 'npx tsx render.ts');
      expect(render).toMatch(/\n\s+id: render\n/);
      expect(render).toMatch(/if \[ "\$rc" -eq 78 \]; then\s+echo "skip=true" >> "\$GITHUB_OUTPUT"/);
      expect(render).toMatch(/exit "\$rc"/);
    });

    it(`${job}: every step after the render stands down on skip`, () => {
      const all = steps(jobs()[job]);
      const renderAt = all.findIndex((s) => /\n\s+id: render\n/.test(s));
      expect(renderAt).toBeGreaterThan(0);
      for (const s of all.slice(renderAt + 1)) {
        const name = s.split('\n')[0];
        // The skip-streak alert is the one step that runs ONLY on a skipped
        // day: it publishes nothing, it tells the private ops chat.
        const skipOnly = s.includes("if: steps.render.outputs.skip == 'true'") && !/post-video-social|telegram-video-post/.test(s);
        const gated = s.includes("if: steps.render.outputs.skip != 'true'") || /\n\s+if: always\(\)/.test(s) || skipOnly;
        expect(gated, `${job}: "${name}" runs on a skipped day`).toBe(true);
      }
    });

    it(`${job}: three skipped days in a row reach the PRIVATE ops chat, not a silent green run`, () => {
      const alert = stepWith(jobs()[job], 'src/skip-streak.ts');
      expect(alert).toBeTruthy();
      expect(alert).toContain("if: steps.render.outputs.skip == 'true'");
      expect(alert).toContain(`--kind ${job === 'video' ? 'breaking' : 'progress'}`);
      expect(alert).toContain('bash scripts/ci/ops-alert.sh "$MSG"');
      // ops-alert.sh needs both ids to refuse the public channel.
      expect(alert).toContain('TELEGRAM_ALERT_CHAT_ID: ${{ secrets.TELEGRAM_ALERT_CHAT_ID }}');
      expect(alert).toContain('TELEGRAM_CHANNEL_ID: ${{ secrets.TELEGRAM_CHANNEL_ID }}');
      // Right after the render, before anything that publishes.
      const all = steps(jobs()[job]);
      const renderAt = all.findIndex((s) => /\n\s+id: render\n/.test(s));
      expect(all.indexOf(alert)).toBe(renderAt + 1);
    });
  }

  it('render.ts exits 78 on a skipped selection instead of falling back to sample data', () => {
    const src = readFileSync('video/render.ts', 'utf8');
    expect(src).toMatch(/const SKIP_EXIT_CODE = 78;/);
    const skipAt = src.indexOf('if (data.skipped)');
    const sampleAt = src.indexOf("No trackers in data — using sample data");
    expect(skipAt).toBeGreaterThan(0);
    expect(skipAt).toBeLessThan(sampleAt);
  });
});

/**
 * Owner decision 2026-12-14: the English channels stay in English. Owner,
 * 2026-12-15: Spanish goes to SEPARATE Spanish channels. So the Spanish cut
 * is made only while one exists, and only its own step posts it, to them.
 */
describe('one language per channel', () => {
  for (const job of ['video', 'progress'] as const) {
    it(`${job}: the Spanish track is synthesised only with a Spanish channel`, () => {
      const narrate = stepWith(jobs()[job], 'narrate-elevenlabs.ts --mode');
      expect(narrate).toContain('--lang en');
      expect(narrate).toContain('ES_ON: ${{ steps.es.outputs.on }}');
      expect(narrate).toMatch(/if \[ "\$ES_ON" = "true" \][^\n]*\n[^\n]*\n\s+npx tsx scripts\/narrate-elevenlabs\.ts --mode \w+ --lang es/);
      const es = stepWith(jobs()[job], 'HAS_ES:');
      expect(es).toContain("secrets.TELEGRAM_CHANNEL_ID_ES != ''");
      expect(es).toContain("secrets.BLUESKY_HANDLE_ES != '' && secrets.BLUESKY_PASSWORD_ES != ''");
      expect(es).toContain('::warning::No Spanish channel configured');
    });

    it(`${job}: the English posting steps never take the Spanish cut`, () => {
      const post = stepWith(jobs()[job], 'scripts/post-video-social.ts "$FILE"');
      expect(post).not.toMatch(/--lang es|narrated-es/);
      const tg = stepWith(jobs()[job], '--caption-file /tmp/telegram-caption-' + (job === 'video' ? 'breaking' : 'progress') + '.txt');
      expect(tg).not.toMatch(/--channel es|narrated-es/);
    });

    it(`${job}: the Spanish cut goes only to the Spanish channels, gated on them`, () => {
      const s = stepWith(jobs()[job], '--channel es');
      expect(s).toContain("if: steps.render.outputs.skip != 'true' && steps.es.outputs.on == 'true'");
      expect(s).toMatch(/post-video-social\.ts "\$ES_FILE" --lang es/);
      expect(s).toMatch(/narrated-es\.mp4/);
      expect(s).toContain('TELEGRAM_CHANNEL_ID_ES: ${{ secrets.TELEGRAM_CHANNEL_ID_ES }}');
      expect(s).not.toContain('BLUESKY_PASSWORD: ');
      expect(s).toContain('continue-on-error: true');
    });
  }

  it('English Bluesky video posts are tagged English; Spanish ones Spanish', () => {
    const src = readFileSync('scripts/post-video-social.ts', 'utf8');
    expect(src).toMatch(/langs: \[lang\]/);
    expect(src).toMatch(/createBlueskyPost\(agent, es\.handle, postText, videoEmbed, link, 'es'\)/);
  });

  it('the cron comment no longer claims 6 PM CDMX', () => {
    expect(wf()).not.toMatch(/6 PM CDMX/);
  });
});

describe('video/mix-narration.sh', () => {
  const script = () => readFileSync('video/mix-narration.sh', 'utf8');

  it('keeps the balance, drops amix\'s halving, and normalises to -14 LUFS in two passes', () => {
    const s = script();
    expect(s).toContain('[0:a]volume=0.4[music]');
    expect(s).toContain('volume=0.9[narr]');
    expect(s).toContain('amix=inputs=2:duration=first:normalize=0');
    expect(s).toMatch(/TARGET_I=\$\{TARGET_I:--14\}/);
    expect(s).toMatch(/TARGET_TP=\$\{TARGET_TP:--1\.5\}/);
    expect(s).toMatch(/print_format=json/);
    expect(s).toMatch(/measured_I=\$\{m_i\}/);
  });

  it('checks the loudness it produced, not just the exit code', () => {
    const s = script();
    expect(s).toMatch(/out_i=\$\(lufs "\$OUT"\)/);
    expect(s).toMatch(/outside \$\{TARGET_I\} ± 1/);
  });

  const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;

  describe.skipIf(!hasFfmpeg && !process.env.REQUIRE_FFMPEG)('on real audio', () => {
    let dir: string;
    const ff = (args: string[]) => {
      const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { cwd: dir });
      if (r.status !== 0) throw new Error(r.stderr.toString());
    };
    const lufs = (file: string): number => {
      const r = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-map', '0:a', '-af', 'ebur128', '-f', 'null', '-'], { cwd: dir });
      const summary = r.stderr.toString().split('Summary:')[1] ?? '';
      return Number(summary.match(/I:\s+(-?[\d.]+) LUFS/)![1]);
    };

    beforeAll(() => {
      dir = mkdtempSync(join(tmpdir(), 'wb-mix-'));
      // A 23 s brief at the measured production level (-21.4 LUFS), music
      // ducked under a 3 s intro, and a voice track at about -19 LUFS.
      ff(['-f', 'lavfi', '-i', 'color=c=black:s=64x114:r=30:d=23',
        '-f', 'lavfi', '-i', "anoisesrc=color=pink:amplitude=0.6:d=23,lowpass=f=4000,volume='if(lt(t,3),0.05,1)':eval=frame",
        '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', 'base.mp4']);
      ff(['-f', 'lavfi', '-i', 'sine=f=180:d=17', '-f', 'lavfi', '-i', 'anoisesrc=color=white:amplitude=0.05:d=17',
        '-filter_complex', "[0:a][1:a]amix=inputs=2,volume='4*(0.5+0.5*sin(2*PI*3*t))':eval=frame,aformat=channel_layouts=mono",
        '-c:a', 'libmp3lame', '-b:a', '128k', 'narr.mp3']);
    }, 60_000);
    afterAll(() => rmSync(dir, { recursive: true, force: true }));

    it('the old inline mix lands far below the target, the script on it', () => {
      ff(['-i', 'base.mp4', '-i', 'narr.mp3', '-filter_complex',
        '[0:a]volume=0.4[music];[1:a]adelay=delays=3000ms:all=1,volume=0.9[narr];[music][narr]amix=inputs=2:duration=first[out]',
        '-map', '0:v', '-map', '[out]', '-c:v', 'copy', 'old.mp4']);
      expect(lufs('old.mp4')).toBeLessThan(-20);

      const r = spawnSync('bash', [resolve('video/mix-narration.sh'), 'base.mp4', 'narr.mp3', '3000', 'new.mp4'], { cwd: dir });
      expect(r.status, r.stdout.toString() + r.stderr.toString()).toBe(0);
      const i = lufs('new.mp4');
      expect(i).toBeGreaterThanOrEqual(-15);
      expect(i).toBeLessThanOrEqual(-13);
      expect(r.stdout.toString()).toMatch(/voice sits [\d.]+ dB over the music/);
    }, 60_000);

    it('fails, and leaves no file, when there is nothing to mix', () => {
      const r = spawnSync('bash', [resolve('video/mix-narration.sh'), 'base.mp4', 'missing.mp3', '0', 'bad.mp4'], { cwd: dir });
      expect(r.status).toBe(1);
      expect(r.stdout.toString()).toMatch(/::error::/);
      expect(existsSync(join(dir, 'bad.mp4'))).toBe(false);
    }, 60_000);
  });
});
