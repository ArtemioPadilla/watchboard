"""Narrate a prototype story with Kokoro-82M (Apache-2.0, CPU) and write approximate word timings."""
import json, re, sys, os
import numpy as np, soundfile as sf
from kokoro_onnx import Kokoro
K = os.environ.get('KOKORO_DIR', '.').rstrip('/') + '/'  # kokoro-v1.0.onnx + voices-v1.0.bin
story_path, out_dir, voice = sys.argv[1], sys.argv[2], sys.argv[3]
speed = float(sys.argv[4]) if len(sys.argv) > 4 else 1.0
kok = Kokoro(K + 'kokoro-v1.0.onnx', K + 'voices-v1.0.bin')
story = json.load(open(story_path))
items = story.get('scenes') or story.get('stories')
segs = [(i, it['say']) for i, it in enumerate(items)]
if story.get('outro', {}).get('say'): segs.append((len(items), story['outro']['say']))
os.makedirs(out_dir, exist_ok=True)

def syl(w):
    w = re.sub(r'[^a-z0-9]', '', w.lower())
    if re.fullmatch(r'[0-9]+', w): return max(2, len(w))
    return max(1, len(re.findall(r'[aeiouy]+', w)))

def trim(a, sr, thr=0.01):
    idx = np.where(np.abs(a) > thr)[0]
    if len(idx) == 0: return 0, len(a)
    return max(0, idx[0] - int(0.02*sr)), min(len(a), idx[-1] + int(0.05*sr))

timing = []
for i, text in segs:
    sentences = re.split(r'(?<=[.!?])\s+', text.strip())
    parts, words, t = [], [], 0.0
    sr = 24000
    for s in sentences:
        a, sr = kok.create(s, voice=voice, speed=speed, lang='en-us')
        a0, a1 = trim(a, sr)
        a = a[a0:a1]
        dur = len(a) / sr
        ws = s.split()
        weights = [syl(w) + (1.2 if re.search(r'[,;:]$', w) else 0) for w in ws]
        tot = sum(weights); acc = 0.0
        for w, wt in zip(ws, weights):
            start = t + dur * acc / tot; acc += wt
            words.append({'w': w, 's': round(start, 3), 'e': round(t + dur * acc / tot, 3)})
        parts.append(a); t += dur
        gap = 0.32 if s is not sentences[-1] else 0.0
        parts.append(np.zeros(int(gap * sr), dtype=a.dtype)); t += gap
    audio = np.concatenate(parts)
    fn = f'seg-{i}.wav'
    sf.write(os.path.join(out_dir, fn), audio, sr)
    timing.append({'index': i, 'file': fn, 'duration': round(len(audio) / sr, 3), 'words': words})
    print(i, round(len(audio) / sr, 2), 's', text[:60])
json.dump({'voice': voice, 'speed': speed, 'segments': timing}, open(os.path.join(out_dir, 'timing.json'), 'w'), indent=1)
