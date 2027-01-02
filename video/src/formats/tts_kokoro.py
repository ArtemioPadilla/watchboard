"""Narrate video segments with Kokoro-82M (Apache-2.0, runs on CPU) — no API, no cost.

    python -I tts_kokoro.py <segments.json> <out_dir>

segments.json: {"voice": "am_michael", "speed": 1.0, "lang": "en-us", "segments": ["text", ...]}
Writes <out_dir>/seg-<i>.wav and <out_dir>/timing.json:
    {"voice", "speed", "segments": [{"file", "duration", "words": [{"w", "s", "e"}]}]}

Word times are not measured by the model: each sentence is synthesised on its
own and timed, and its words are spread over that time by syllable weight
(the same rule as timing.ts spreadWords), so a caption is never more than a
sentence away from the voice. KOKORO_DIR holds kokoro-v1.0.onnx and
voices-v1.0.bin (GitHub release thewh1teagle/kokoro-onnx model-files-v1.0).
"""
import json
import os
import re
import sys
import unicodedata

SR = 24000
SENTENCE_GAP = 0.32
# The full stops of "EE. UU. captura" end no sentence: the voice stopped twice inside the name.
SENTENCE = re.compile(r"(?<=[.!?])(?<!\bEE\.)(?!(?<=\bUU\.)\s+[a-záéíóúñ])\s+")

# Spoken forms only: the captions keep the written word.
SPOKEN = [
    (re.compile(r"\bUS\b"), "U.S."),
    (re.compile(r"\bUN\b"), "U.N."),
    (re.compile(r"\bEU\b"), "E.U."),
    (re.compile(r"\bUK\b"), "U.K."),
    (re.compile(r"\bIDF\b"), "I.D.F."),
    (re.compile(r"(\d)%"), r"\1 percent"),
    (re.compile(r"\bwatchboard\.dev\b", re.I), "watchboard dot dev"),
]


SPOKEN_ES = [
    # Two words for two, so a caption word keeps its time.
    (re.compile(r"\bEE\.? UU\b"), "Estados Unidos"),
    (re.compile(r"(\d),(?=\d{3}\b)"), r"\1"),  # 74,944: a comma would be read as the decimal one
    (re.compile(r"(\d)\.(\d)"), r"\1 punto \2"),
    (re.compile(r"(\d) ?%"), r"\1 por ciento"),
    (re.compile(r"\bUE\b"), "Unión Europea"),
    (re.compile(r"\bwatchboard\.dev\b", re.I), "watchboard punto dev"),
]


def spoken(text, lang="en-us"):
    for pat, rep in SPOKEN_ES if lang.startswith("es") else SPOKEN:
        text = pat.sub(rep, text)
    return text


def syllables(w):
    x = re.sub(r"[^a-z0-9]", "", unicodedata.normalize("NFD", w).lower())
    if re.fullmatch(r"[0-9]+", x):
        return max(2, len(x))
    return max(1, len(re.findall(r"[aeiouy]+", x)))


def spread(text, start, dur):
    ws = text.split()
    weights = [syllables(w) + (1.2 if re.search(r"[,;:]$", w) else 0) for w in ws]
    tot = sum(weights) or 1
    acc, out = 0.0, []
    for w, wt in zip(ws, weights):
        s = start + dur * acc / tot
        acc += wt
        out.append({"w": w, "s": round(s, 3), "e": round(start + dur * acc / tot, 3)})
    return out


def trim(a, thr=0.01):
    import numpy as np

    idx = np.where(np.abs(a) > thr)[0]
    if len(idx) == 0:
        return a
    return a[max(0, idx[0] - int(0.02 * SR)) : min(len(a), idx[-1] + int(0.05 * SR))]


def main():
    # Here, not at the top: tts_qwen.py takes the text rules of this file without this voice's packages.
    import numpy as np
    import soundfile as sf
    from kokoro_onnx import Kokoro

    spec_path, out_dir = sys.argv[1], sys.argv[2]
    spec = json.load(open(spec_path, encoding="utf-8"))
    voice = spec.get("voice", "am_michael")
    speed = float(spec.get("speed", 1.0))
    lang = spec.get("lang", "en-us")
    k_dir = os.environ.get("KOKORO_DIR", ".").rstrip("/") + "/"
    kok = Kokoro(k_dir + "kokoro-v1.0.onnx", k_dir + "voices-v1.0.bin")
    os.makedirs(out_dir, exist_ok=True)
    timing = []
    for i, text in enumerate(spec["segments"]):
        sentences = [s for s in SENTENCE.split(text.strip()) if s]
        parts, words, t = [], [], 0.0
        for n, s in enumerate(sentences):
            a, sr = kok.create(spoken(s, lang), voice=voice, speed=speed, lang=lang)
            if sr != SR:
                raise SystemExit(f"unexpected sample rate {sr}")
            a = trim(a)
            dur = len(a) / SR
            words.extend(spread(s, t, dur))
            parts.append(a)
            t += dur
            if n < len(sentences) - 1:
                parts.append(np.zeros(int(SENTENCE_GAP * SR), dtype=a.dtype))
                t += SENTENCE_GAP
        audio = np.concatenate(parts) if parts else np.zeros(int(0.5 * SR), dtype=np.float32)
        name = f"seg-{i}.wav"
        sf.write(os.path.join(out_dir, name), audio, SR)
        timing.append({"file": name, "duration": round(len(audio) / SR, 3), "words": words})
        print(f"[tts] {i}: {len(audio) / SR:.2f}s {text[:70]}")
    json.dump({"voice": voice, "speed": speed, "segments": timing}, open(os.path.join(out_dir, "timing.json"), "w"), indent=1)


if __name__ == "__main__":
    main()
