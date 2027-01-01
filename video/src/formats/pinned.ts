/**
 * Files the formats download at run time, pinned by sha256: the Natural Earth
 * 1:10m shapes (geo-crop.ts NATURAL_EARTH) and the Kokoro-82M voice model.
 * A file that is already there with the right hash is kept (the workflow
 * caches the directories); a download whose hash differs is deleted and the
 * step fails, so a moved or tampered file never reaches a render.
 */
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import { dirname, join } from 'node:path';
import { NATURAL_EARTH } from './geo-crop.js';

export interface Pinned {
  file: string;
  url: string;
  sha256: string;
}

/** Kokoro-82M (Apache-2.0) in ONNX, from kokoro-onnx's model release; read by tts_kokoro.py from KOKORO_DIR. */
export const KOKORO: Record<'model' | 'voices', Pinned> = {
  model: {
    file: 'kokoro-v1.0.onnx',
    url: 'https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/kokoro-v1.0.onnx',
    sha256: '7d5df8ecf7d4b1878015a32686053fd0eebe2bc377234608764cc0ef3636a6c5',
  },
  voices: {
    file: 'voices-v1.0.bin',
    url: 'https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/voices-v1.0.bin',
    sha256: 'bca610b8308e8d99f32e6fe4197e7ec01679264efed0cac9140fe9c29f1fbf7d',
  },
};

const fromHub = (repo: string, revision: string, files: [string, string][], dir = ''): Pinned[] =>
  files.map(([file, sha256]) => ({ file: `${dir}${file}`, url: `https://huggingface.co/${repo}/resolve/${revision}/${file}`, sha256 }));

/** Qwen3-TTS 1.7B Base (Apache-2.0), the Spanish narrator: read by tts_qwen.py from QWEN_DIR. About 4.5 GB. */
export const QWEN: Pinned[] = fromHub('Qwen/Qwen3-TTS-12Hz-1.7B-Base', 'fd4b254389122332181a7c3db7f27e918eec64e3', [
  ['config.json', 'b4f01752d15a488abde3e1ab44723ae4f4b9e68a4037257b098b3737893cc1f9'],
  ['generation_config.json', 'f1b90b4513f3b34c62851049e2492d7b4c5940daf1276f89c82b8ef04127f3aa'],
  ['merges.txt', '599bab54075088774b1733fde865d5bd747cbcc7a547c5bc12610e874e26f5e3'],
  ['model.safetensors', '38fc7fc51c5e776e840414b6fd443962e9411b9654888fd7913e4da643cb857c'],
  ['preprocessor_config.json', 'efdde1022ea9d76928bf7a9cd53139138f5ba2e466e837f08f6105ab1af1c119'],
  ['speech_tokenizer/config.json', 'ee65bb901c876664ab8707c487157aa1a6ee57c65969b28fb5ec9dc211e68167'],
  ['speech_tokenizer/configuration.json', '6bc26d64eb5024b4d1dab5a52371958b429256d6c9d59787f1f5294a54e0cebd'],
  ['speech_tokenizer/model.safetensors', '836b7b357f5ea43e889936a3709af68dfe3751881acefe4ecf0dbd30ba571258'],
  ['speech_tokenizer/preprocessor_config.json', 'fcb3805e597e786d4067706e602f6688524640f8d3396790e2e09b5942fcbdfb'],
  ['tokenizer_config.json', 'dc3c31c3bdaedd5016382bb3cbe07323026775ad51f5a4fb564505992ae4a670'],
  ['vocab.json', 'ca10d7e9fb3ed18575dd1e277a2579c16d108e32f27439684afa0e10b1440910'],
]);

/** faster-whisper small (MIT), which listens to what Qwen read. In QWEN_DIR/whisper. */
export const WHISPER: Pinned[] = fromHub('Systran/faster-whisper-small', '536b0662742c02347bc0e980a01041f333bce120', [
  ['config.json', 'b55496ac7940a7ae47d2c01eab40edfd8701feec1229d9cce3b40014383fb828'],
  ['model.bin', '3e305921506d8872816023e4c273e75d2419fb89b24da97b4fe7bce14170d671'],
  ['tokenizer.json', 'fb7b63191e9bb045082c79fd742a3106a12c99513ab30df4a0d47fa6cb6fd0ab'],
  ['vocabulary.txt', '34ce3fe1c5041027b3f8d42912270993f986dbc4bb34cf27f951e34a1e453913'],
], 'whisper/');

export const GEO: Pinned[] = [NATURAL_EARTH.countries, NATURAL_EARTH.rivers];

export async function sha256Of(path: string): Promise<string> {
  const h = createHash('sha256');
  await pipeline(createReadStream(path), h);
  return h.digest('hex');
}

/** Makes `dir/file` the pinned file: kept when its hash matches, else downloaded and checked. */
export async function ensurePinned(p: Pinned, dir: string, fetchImpl: typeof fetch = fetch): Promise<'kept' | 'downloaded'> {
  const dest = join(dir, p.file);
  mkdirSync(dirname(dest), { recursive: true });
  if (existsSync(dest) && (await sha256Of(dest)) === p.sha256) return 'kept';
  const res = await fetchImpl(p.url, { redirect: 'follow' });
  if (!res.ok || !res.body) throw new Error(`${p.url}: HTTP ${res.status}`);
  const tmp = `${dest}.part`;
  await pipeline(Readable.fromWeb(res.body as unknown as WebReadableStream<Uint8Array>), createWriteStream(tmp));
  const got = await sha256Of(tmp);
  if (got !== p.sha256) {
    rmSync(tmp, { force: true });
    throw new Error(`${p.file}: sha256 ${got}, expected ${p.sha256} — not used`);
  }
  renameSync(tmp, dest);
  return 'downloaded';
}
