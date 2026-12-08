#!/usr/bin/env bash
# mix-narration.sh — put the voice-over under the rendered brief, at a
# loudness people can hear.
#
#   bash video/mix-narration.sh <video.mp4> <narration.mp3> <delay-ms> <out.mp4>
#
# Why this is a script and not a filter string in daily-video.yml: the old
# inline mix was `amix=inputs=2:duration=first` after `volume=0.4` on the music
# and `volume=0.9` on the voice. amix normalises by default (each input / 2),
# so on top of the two volume cuts the whole track lost another 6 dB. The
# narrated brief measured −25.2 LUFS integrated, quieter than the silent cut
# it replaced (−21.4) and ~11 dB under what Bluesky, Telegram and the Reels
# players aim for (−14). Review 2026-12, V-03 / subsistemas.md V-d.
#
# Now: the same music/voice balance, `amix normalize=0`, then a two-pass
# `loudnorm` to TARGET_I (−14 LUFS, true peak −1.5 dBTP). Pass one measures,
# pass two applies the measured values, which is what keeps a 23-second clip
# on target — single-pass loudnorm guesses from a few seconds of look-ahead.
#
# Verify the artefact, not the exit code: the output must have an audio
# stream, and its measured integrated loudness must land in
# [TARGET_I − 1, TARGET_I + 1]. Either failing is exit 1 with an ::error::.
# The voice-over-music margin is measured and printed (::warning:: under 6 dB)
# but does not fail the mix — the balance is unchanged from before, and a brief
# with a quiet voice is still better than one with no voice.
#
# Exit codes: 0 mixed and on target · 1 ffmpeg failed or no audio (no file
# is left behind) or the loudness is off target (the file is kept: it is
# still louder and closer than the old mix, and the job gate turns red) ·
# 2 bad arguments.
set -euo pipefail

if [ "$#" -ne 4 ]; then
  echo "usage: $0 <video.mp4> <narration.mp3> <delay-ms> <out.mp4>" >&2
  exit 2
fi
VIDEO=$1
NARR=$2
DELAY=$3
OUT=$4
case "$DELAY" in ''|*[!0-9]*) DELAY=0 ;; esac

TARGET_I=${TARGET_I:--14}
TARGET_TP=${TARGET_TP:--1.5}
# Wide enough that pass two can stay linear (one gain for the whole clip)
# on a brief whose intro is music alone; loudnorm falls back to dynamic
# compression on its own when it cannot.
TARGET_LRA=${TARGET_LRA:-18}
MIN_VOICE_MARGIN_DB=6

MUSIC="[0:a]volume=0.4[music]"
VOICE="[1:a]adelay=delays=${DELAY}ms:all=1,volume=0.9[narr]"
MIX="${MUSIC};${VOICE};[music][narr]amix=inputs=2:duration=first:normalize=0"

# Integrated loudness (LUFS) of the first audio stream after an optional
# filter, as a bare number. Empty when ffmpeg cannot measure it.
lufs() {
  local file=$1 pre=${2:-anull}
  ffmpeg -hide_banner -nostats -i "$file" -map 0:a:0 -af "${pre},ebur128" -f null - 2>&1 \
    | awk '/Integrated loudness:/ { f = 1 } f && $1 == "I:" { print $2; exit }'
}

json_field() {
  # loudnorm prints a flat JSON object; pull one string field out of it.
  sed -n "s/.*\"$1\" *: *\"\\([^\"]*\\)\".*/\\1/p" <<<"$2" | head -n 1
}

echo "[mix] voice delay ${DELAY} ms, target ${TARGET_I} LUFS / ${TARGET_TP} dBTP"

# Pass 1 — measure the mix as it would come out.
measure=$(ffmpeg -hide_banner -nostats -i "$VIDEO" -i "$NARR" \
  -filter_complex "${MIX},loudnorm=I=${TARGET_I}:TP=${TARGET_TP}:LRA=${TARGET_LRA}:print_format=json" \
  -f null - 2>&1) || { echo "::error::ffmpeg could not measure the mix of ${VIDEO} + ${NARR}"; exit 1; }
json=$(sed -n '/^{/,/^}/p' <<<"$measure")
m_i=$(json_field input_i "$json")
m_tp=$(json_field input_tp "$json")
m_lra=$(json_field input_lra "$json")
m_thresh=$(json_field input_thresh "$json")
offset=$(json_field target_offset "$json")
if [ -z "$m_i" ] || [ -z "$m_tp" ] || [ -z "$m_lra" ] || [ -z "$m_thresh" ] || [ -z "$offset" ]; then
  echo "::error::loudnorm pass 1 printed no measurement for ${VIDEO}"
  exit 1
fi
echo "[mix] before: ${m_i} LUFS, true peak ${m_tp} dBTP, LRA ${m_lra} LU"

# Pass 2 — apply. 48 kHz explicitly: loudnorm works at 192 kHz internally and
# would otherwise hand AAC a 192 kHz stream.
if ! ffmpeg -hide_banner -nostats -y -i "$VIDEO" -i "$NARR" \
  -filter_complex "${MIX},loudnorm=I=${TARGET_I}:TP=${TARGET_TP}:LRA=${TARGET_LRA}:measured_I=${m_i}:measured_TP=${m_tp}:measured_LRA=${m_lra}:measured_thresh=${m_thresh}:offset=${offset}:linear=true,aresample=48000[out]" \
  -map 0:v -map '[out]' -c:v copy -c:a aac -b:a 192k "$OUT"; then
  # Remove what is left: the posting steps prefer a narrated file when one
  # exists, and a half-written one must not be it.
  rm -f "$OUT"
  echo "::error::ffmpeg failed mixing ${NARR} into ${VIDEO}"
  exit 1
fi

if ! ffprobe -v error -select_streams a:0 -show_entries stream=codec_name -of csv=p=0 "$OUT" | grep -q .; then
  rm -f "$OUT"
  echo "::error::${OUT} has no audio stream after the mix"
  exit 1
fi

out_i=$(lufs "$OUT")
voice_i=$(lufs "$NARR" "volume=0.9")
music_i=$(lufs "$VIDEO" "volume=0.4")
echo "[mix] after: ${out_i:-?} LUFS · voice ${voice_i:-?} LUFS vs music ${music_i:-?} LUFS"
if [ -n "$voice_i" ] && [ -n "$music_i" ]; then
  margin=$(awk -v v="$voice_i" -v m="$music_i" 'BEGIN { printf "%.1f", v - m }')
  echo "[mix] voice sits ${margin} dB over the music"
  if awk -v d="$margin" -v min="$MIN_VOICE_MARGIN_DB" 'BEGIN { exit !(d < min) }'; then
    echo "::warning::${OUT}: the voice is only ${margin} dB over the music (want ≥ ${MIN_VOICE_MARGIN_DB})"
  fi
fi
if [ -z "$out_i" ] || ! awk -v i="$out_i" -v t="$TARGET_I" 'BEGIN { exit !(i >= t - 1 && i <= t + 1) }'; then
  echo "::error::${OUT} measures ${out_i:-nothing} LUFS, outside ${TARGET_I} ± 1"
  exit 1
fi
echo "[mix] wrote ${OUT}"
