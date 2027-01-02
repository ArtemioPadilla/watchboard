"""Narrate the Spanish cut with Qwen3-TTS 1.7B (Apache-2.0, runs on CPU) — no API, no cost.

    python -I tts_qwen.py <segments.json> <out_dir>

Reads and writes what tts_kokoro.py does (segments.json in; seg-<i>.wav and
timing.json out), so the steps after it cannot tell which one ran.

The voice is the sample voices/es-narrator.wav, and es-narrator.txt is what it
says: every line is read in that same timbre, one line at a time (a whole
video in one take drifted to another person's pitch). The model is not
deterministic in what it can get wrong: it may skip a word or ramble. So each
line is transcribed (faster-whisper small, MIT): the words must be the
written ones, or the line is read again with another seed; after TRIES the
script fails and the caller goes back to Kokoro. The same transcription gives
the word times, which here are measured.

QWEN_DIR holds the model and QWEN_DIR/whisper the transcriber (pinned.ts).
About 8 seconds of 4 CPUs per second of voice.
"""
import difflib
import json
import os
import re
import subprocess
import sys
import time
import unicodedata

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)  # python -I leaves it out
from tts_kokoro import spoken, syllables  # noqa: E402

SR = 24000
SEEDS = (11, 23, 47)
# Share of the written letters that must be heard, in order.
HEARD = 0.85
# Letters a second: outside this the line was cut short or padded.
PACE = (7.0, 24.0)

UNITS = "cero uno dos tres cuatro cinco seis siete ocho nueve diez once doce trece catorce quince dieciseis diecisiete dieciocho diecinueve veinte veintiuno veintidos veintitres veinticuatro veinticinco veintiseis veintisiete veintiocho veintinueve".split()
TENS = "_ _ _ treinta cuarenta cincuenta sesenta setenta ochenta noventa".split()
HUNDREDS = "_ ciento doscientos trescientos cuatrocientos quinientos seiscientos setecientos ochocientos novecientos".split()


def words_of(n):
    """A whole number as it is said, without accents: 4568 → cuatro mil quinientos sesenta y ocho."""
    if n < 30:
        return UNITS[n]
    if n < 100:
        return TENS[n // 10] + (f" y {UNITS[n % 10]}" if n % 10 else "")
    if n == 100:
        return "cien"
    if n < 1000:
        return HUNDREDS[n // 100] + (f" {words_of(n % 100)}" if n % 100 else "")
    if n < 1_000_000:
        return ("" if n < 2000 else f"{words_of(n // 1000)} ") + "mil" + (f" {words_of(n % 1000)}" if n % 1000 else "")
    return ("un millon" if n < 2_000_000 else f"{words_of(n // 1_000_000)} millones") + (f" {words_of(n % 1_000_000)}" if n % 1_000_000 else "")


def plain(text):
    """Letters only, figures as words: "4,568 %" and "4568 por ciento" are the same thing said."""
    x = unicodedata.normalize("NFD", text.lower())
    x = re.sub(r"(\d)[.,\s](?=\d{3}\b)", r"\1", x)
    x = re.sub(r"(\d)[.,](\d)", r"\1 punto \2", x)
    x = re.sub(r"\d+", lambda m: f" {words_of(int(m[0]))} " if len(m[0]) < 10 else m[0], x)
    return re.sub(r"[^a-z0-9]", "", x.replace("%", " por ciento "))


def heard(written, got):
    """Share of the written letters found in the transcription, in order."""
    a, b = plain(written), plain(got)
    if not a:
        return 1.0
    same = sum(m.size for m in difflib.SequenceMatcher(None, a, b, autojunk=False).get_matching_blocks())
    return same / max(len(a), len(b))


def word_times(written, got, duration):
    """The written words with the times of the transcribed ones [(word, start)].

    A word the transcription writes another way (a figure, a name) takes the
    time between its neighbours, by syllables.
    """
    ws = written.split()
    a, b = [plain(w) for w in ws], [plain(w) for w, _ in got]
    at = [None] * len(ws)
    for op, i1, i2, j1, j2 in difflib.SequenceMatcher(None, a, b, autojunk=False).get_opcodes():
        if op == "equal" or (op == "replace" and i2 - i1 == j2 - j1):
            for k in range(i2 - i1):
                at[i1 + k] = got[j1 + k][1]
        elif op == "replace":
            at[i1] = got[j1][1]
    at[0] = 0.02 if at[0] is None else min(at[0], 0.1)
    known = [i for i, v in enumerate(at) if v is not None]
    val = at + [duration]
    for p, q in zip(known, known[1:] + [len(ws)]):
        weights = [syllables(w) for w in ws[p:q]]
        acc = weights[0]
        for z in range(p + 1, q):
            val[z] = val[p] + (val[q] - val[p]) * acc / sum(weights)
            acc += weights[z - p]
    for z in range(1, len(ws)):
        val[z] = min(max(val[z], val[z - 1] + 0.03), duration)
    return [{"w": w, "s": round(val[z], 3), "e": round(min(val[z + 1], duration), 3)} for z, w in enumerate(ws)]


def main():
    import librosa
    import numpy as np
    import soundfile as sf
    import torch
    from faster_whisper import WhisperModel
    from qwen_tts import Qwen3TTSModel

    spec_path, out_dir = sys.argv[1], sys.argv[2]
    spec = json.load(open(spec_path, encoding="utf-8"))
    speed = float(spec.get("speed", 1.0))
    q_dir = os.environ.get("QWEN_DIR", ".").rstrip("/")
    threads = os.cpu_count() or 4
    torch.set_num_threads(threads)
    t0 = time.time()
    os.makedirs(out_dir, exist_ok=True)
    tts = Qwen3TTSModel.from_pretrained(q_dir, device_map="cpu", dtype=torch.float32)
    ear = WhisperModel(f"{q_dir}/whisper", device="cpu", compute_type="int8", cpu_threads=threads)
    sample = os.path.join(HERE, "voices", "es-narrator")
    prompt = tts.create_voice_clone_prompt(ref_audio=f"{sample}.wav", ref_text=open(f"{sample}.txt", encoding="utf-8").read().strip())
    print(f"[tts] models ready in {time.time() - t0:.0f}s", flush=True)

    timing = []
    for i, text in enumerate(spec["segments"]):
        say, name = spoken(text.strip(), "es-419"), f"seg-{i}.wav"
        raw, out = os.path.join(out_dir, f"raw-{i}.wav"), os.path.join(out_dir, name)
        for seed in SEEDS:
            torch.manual_seed(seed)
            # 12 steps of the codec a second: room for a slow reading, and a stop for a rambling one.
            waves, sr = tts.generate_voice_clone(text=say, language="Spanish", voice_clone_prompt=prompt, max_new_tokens=int(12.5 * (len(say) / PACE[0] + 3)))
            if sr != SR:
                raise SystemExit(f"unexpected sample rate {sr}")
            y = np.asarray(waves[0], dtype=np.float32)
            loud = np.where(np.abs(y) > 0.012)[0]
            if len(loud) == 0:
                print(f"[tts] {i}: seed {seed} is silent", flush=True)
                continue
            sf.write(raw, y[max(0, loud[0] - 480) : loud[-1] + 1400], SR)
            # Every line at the same level: a soft one after a strong one sounds like a cut.
            subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", raw, "-af", f"atempo={speed},loudnorm=I=-17:TP=-2:LRA=7", "-ar", str(SR), "-ac", "1", out], check=True)
            os.remove(raw)
            y, _ = librosa.load(out, sr=SR)
            duration = len(y) / SR
            segs, _ = ear.transcribe(librosa.resample(y, orig_sr=SR, target_sr=16000), language="es", beam_size=3, word_timestamps=True)
            got = [(w.word.strip(), w.start) for s in segs for w in s.words]
            said = " ".join(w for w, _ in got)
            share, pace = heard(say, said), len(say) / duration
            good = share >= HEARD and PACE[0] <= pace <= PACE[1]
            print(f"[tts] {i}: {duration:.2f}s seed {seed} heard {share:.2f} pace {pace:.1f} t={time.time() - t0:.0f}s {'ok' if good else 'NO: ' + said}", flush=True)
            if good:
                break
        else:
            raise SystemExit(f"segment {i} could not be read as written: {say}")
        timing.append({"file": name, "duration": round(duration, 3), "words": word_times(text, got, duration)})
    json.dump({"voice": "es-narrator", "speed": speed, "segments": timing}, open(os.path.join(out_dir, "timing.json"), "w"), indent=1)


if __name__ == "__main__":
    main()
