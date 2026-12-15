import { describe, it, expect } from 'vitest';
import { readFileSync, mkdtempSync, rmSync, existsSync, writeFileSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/**
 * Burned-in captions for the daily video (docs/proposals/video-tools.md,
 * improvement 1): how daily-video.yml wires them, and one real
 * video/burn-captions.sh run when ffmpeg with libass is installed. The caption
 * maths itself is tested in video/src/captions.test.ts (video's own suite).
 */
const wf = () => readFileSync('.github/workflows/daily-video.yml', 'utf8');
const jobs = () => {
  const src = wf();
  const at = src.indexOf('\n  video-progress:\n');
  expect(at).toBeGreaterThan(0);
  return { video: src.slice(0, at), progress: src.slice(at) };
};
const steps = (job: string) => job.split(/\n\s+- (?=name: |uses: )/);
const indexOfStep = (job: string, needle: string) => steps(job).findIndex((s) => s.includes(needle));
const stepWith = (job: string, needle: string) => steps(job).find((s) => s.includes(needle))!;

const JOBS = [
  { job: 'video' as const, id: 'captions', kind: '', narr: 'narration' },
  { job: 'progress' as const, id: 'captions_progress', kind: '-progress', narr: 'narration-progress' },
];

describe('daily-video.yml burns captions after the mix, in both jobs', () => {
  for (const { job, id, kind, narr } of JOBS) {
    it(`${job}: render → narrate → mix → captions → host/post/Telegram`, () => {
      const j = jobs()[job];
      const render = indexOfStep(j, 'npx tsx render.ts');
      const narrate = indexOfStep(j, 'narrate-elevenlabs.ts --mode');
      const merge = indexOfStep(j, 'bash video/mix-narration.sh');
      const captions = indexOfStep(j, 'bash video/burn-captions.sh');
      const host = indexOfStep(j, 'npx tsx scripts/ci/host-release-asset.ts');
      const post = indexOfStep(j, 'npx tsx scripts/post-video-social.ts');
      const telegram = indexOfStep(j, 'npx tsx scripts/telegram-video-post.ts');
      expect(render).toBeGreaterThan(0);
      // The budget logic is unchanged: narration still runs after the render
      // and still measures the rendered MP4.
      expect(narrate).toBeGreaterThan(render);
      expect(stepWith(j, 'narrate-elevenlabs.ts --mode')).toMatch(/ffprobe[\s\S]*--video-seconds/);
      expect(merge).toBeGreaterThan(narrate);
      expect(captions).toBe(merge + 1);
      for (const later of [host, post, telegram]) expect(later).toBeGreaterThan(captions);
    });

    it(`${job}: captions only a narrated file, from its own alignment and lead-in`, () => {
      const s = stepWith(jobs()[job], 'bash video/burn-captions.sh');
      expect(s).toMatch(new RegExp(`\\n\\s+id: ${id}\\n`));
      expect(s).toContain("if: steps.render.outputs.skip != 'true'");
      expect(s).toContain('continue-on-error: true');
      // English only (owner decision 2026-12-14): no Spanish cut is made.
      expect(s).toContain('for lang in en; do');
      expect(s).not.toMatch(/for lang in [^\n]*\bes\b/);
      // No voice, no captions: the loop skips a language without a narrated file.
      expect(s).toContain(`NARRATED="video/output/watchboard-\${DATE}${kind}-narrated-\${lang}.mp4"`);
      expect(s).toMatch(/\[ -f "\$NARRATED" \] \|\| continue/);
      // The alignment and the delay are the sidecars of the MP3 that was mixed.
      expect(s).toContain(`NARR="video/output/${narr}-\${lang}.mp3"`);
      expect(s).toContain('ALIGN="${NARR}.alignment.json"');
      expect(s).toContain('DELAY=$(cat "${NARR}.delay-ms"');
      expect(s).toMatch(/build-captions\.ts --alignment "\$ALIGN" --delay-ms "\$DELAY"/);
      expect(s).toMatch(/--video-seconds "\$SECS"/);
      // Burned in place, so every posting step picks the captioned file up
      // under the name it already uses.
      expect(s).toContain('bash video/burn-captions.sh "$NARRATED" "$ASS" "$NARRATED"');
      // A voice without its alignment is a failure, not silently uncaptioned.
      expect(s).toMatch(/if \[ ! -f "\$ALIGN" \]; then[\s\S]*?rc=1/);
      expect(s).toContain('bash scripts/ci/ops-alert.sh');
    });

    it(`${job}: the merge step still writes the file the captions step reads`, () => {
      const merge = stepWith(jobs()[job], 'bash video/mix-narration.sh');
      expect(merge).toContain(`OUT="video/output/watchboard-\${DATE}${kind}-narrated-\${lang}.mp4"`);
      expect(merge).toContain(`NARR="video/output/${narr}-\${lang}.mp3"`);
    });

    it(`${job}: a caption failure turns the final gate red`, () => {
      const gate = stepWith(jobs()[job], 'if: always()');
      expect(gate).toContain(`steps.${id}.outcome }}" = "failure"`);
    });
  }

  it('installs the caption font with ffmpeg in both jobs', () => {
    for (const { job } of JOBS) {
      expect(stepWith(jobs()[job], 'name: Install ffmpeg')).toMatch(/apt-get install -y ffmpeg fonts-dejavu-core/);
    }
    expect(readFileSync('video/src/captions.ts', 'utf8')).toMatch(/fontName: 'DejaVu Sans'/);
  });

  it('the breaking job keeps the alternation and hands the same cut to narration', () => {
    const j = jobs().video;
    expect(stepWith(j, 'name: Choose the cut')).toContain('resolve-cut.ts');
    expect(stepWith(j, 'narrate-elevenlabs.ts --mode')).toContain('VIDEO_CUT: ${{ steps.cut.outputs.cut }}');
  });
});

describe('narrate-elevenlabs.ts writes the sidecar the workflow reads', () => {
  it('saves `<out>.alignment.json` beside the MP3, only from the response it mixed', () => {
    const src = readFileSync('scripts/narrate-elevenlabs.ts', 'utf8');
    expect(src).toContain('/with-timestamps?output_format=mp3_44100_128');
    expect(src).toMatch(/const at = `\$\{out\}\.alignment\.json`;/);
    expect(src).toMatch(/if \(alignment\) \{[\s\S]*?writeFileSync/);
    // The exit-3 path (no key) returns before any request, so no sidecar.
    expect(src.indexOf("process.exit(3)")).toBeLessThan(src.indexOf('await synthesize(req)'));
  });
});

describe('video/burn-captions.sh', () => {
  const script = () => readFileSync('video/burn-captions.sh', 'utf8');

  it('copies the mixed audio and checks the artefact before replacing anything', () => {
    const s = script();
    expect(s).toContain('-c:a copy');
    expect(s).toMatch(/mv -f "\$TMP" "\$OUT"/);
    expect(s.indexOf('mv -f "$TMP" "$OUT"')).toBeGreaterThan(s.indexOf('[ "$before" = "$after" ]'));
    expect(statSync('video/burn-captions.sh').mode & 0o111).not.toBe(0);
  });

  const hasLibass = (() => {
    const r = spawnSync('ffmpeg', ['-hide_banner', '-filters'], { encoding: 'utf8' });
    return r.status === 0 && /\sass\s/.test(r.stdout);
  })();

  describe.skipIf(!hasLibass)('on a real (tiny) video', () => {
    const ff = (dir: string, args: string[]) => {
      const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { cwd: dir });
      expect(r.status, r.stderr?.toString()).toBe(0);
    };
    const ass = (dialogue: string) =>
      [
        '[Script Info]', 'ScriptType: v4.00+', 'PlayResX: 1080', 'PlayResY: 1920', 'WrapStyle: 2', '',
        '[V4+ Styles]',
        'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
        'Style: Caption,DejaVu Sans,68,&H00FFFFFF,&H00FFFFFF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,6,2,8,90,90,300,1',
        '', '[Events]', 'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
        dialogue, '',
      ].join('\n');

    const withVideo = (fn: (dir: string) => void) => {
      const dir = mkdtempSync(join(tmpdir(), 'burn-captions-'));
      try {
        ff(dir, ['-f', 'lavfi', '-i', 'color=c=0x0b0d14:s=270x480:r=15:d=2', '-f', 'lavfi', '-i', 'sine=f=220:d=2',
          '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', 'narrated.mp4']);
        fn(dir);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    };
    const run = (dir: string, ...args: string[]) =>
      spawnSync('bash', [resolve('video/burn-captions.sh'), ...args], { cwd: dir, encoding: 'utf8' });

    it('burns the captions in place and keeps the audio', () => {
      withVideo((dir) => {
        writeFileSync(join(dir, 'c.ass'), ass('Dialogue: 0,0:00:00.20,0:00:01.80,Caption,,0,0,0,,Saudi Coalition\\NAirstrikes'));
        const before = readFileSync(join(dir, 'narrated.mp4'));
        const r = run(dir, 'narrated.mp4', 'c.ass', 'narrated.mp4');
        expect(r.status, r.stdout + r.stderr).toBe(0);
        expect(readFileSync(join(dir, 'narrated.mp4')).equals(before)).toBe(false);
        const a = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=codec_name', '-of', 'csv=p=0', 'narrated.mp4'], { cwd: dir, encoding: 'utf8' });
        expect(a.stdout.trim()).toBe('aac');
        expect(existsSync(join(dir, 'narrated.captioned-part.mp4'))).toBe(false);
      });
    });

    it('refuses a caption file that draws nothing, leaving the narrated video untouched', () => {
      withVideo((dir) => {
        // An event with no text changes no pixel: the frame check catches it.
        writeFileSync(join(dir, 'empty.ass'), ass('Dialogue: 0,0:00:00.20,0:00:01.80,Caption,,0,0,0,,'));
        const before = readFileSync(join(dir, 'narrated.mp4'));
        const r = run(dir, 'narrated.mp4', 'empty.ass', 'narrated.mp4');
        expect(r.status).toBe(1);
        expect(r.stdout + r.stderr).toMatch(/no caption visible/);
        expect(readFileSync(join(dir, 'narrated.mp4')).equals(before)).toBe(true);
        expect(existsSync(join(dir, 'narrated.captioned-part.mp4'))).toBe(false);
      });
    });

    it('rejects a path the ass filter would misparse', () => {
      withVideo((dir) => {
        writeFileSync(join(dir, 'a:b.ass'), ass('Dialogue: 0,0:00:00.20,0:00:01.80,Caption,,0,0,0,,x'));
        expect(run(dir, 'narrated.mp4', 'a:b.ass', 'out.mp4').status).toBe(2);
      });
    });
  });
});
