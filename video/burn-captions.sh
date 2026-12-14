#!/usr/bin/env bash
# burn-captions.sh — burn the narration's subtitles into the narrated brief.
#
#   bash video/burn-captions.sh <narrated.mp4> <captions.ass> <out.mp4>
#
# <out.mp4> may be the input itself: the result is written beside it and moved
# into place only once it has been checked, so a failed burn leaves the
# narrated, uncaptioned file exactly as the mix wrote it and the posting steps
# still find it.
#
# The captions come from video/src/build-captions.ts (ElevenLabs character
# timestamps → ASS). libass draws them; the audio is copied untouched, so the
# loudness mix-narration.sh measured is the loudness that ships. The picture is
# re-encoded once (x264 CRF 18, the quality Remotion renders at).
#
# Verify the artefact, not the exit code: the output must have a video and an
# audio stream, last as long as the input (±0.2 s), and the frame in the middle
# of the first caption must differ from the same frame of the input — an `ass`
# filter that found no font, or no event, draws nothing and still exits 0.
#
# Exit codes: 0 burned and checked · 1 ffmpeg failed or the check failed (no
# file is replaced) · 2 bad arguments.
set -euo pipefail

if [ "$#" -ne 3 ]; then
  echo "usage: $0 <narrated.mp4> <captions.ass> <out.mp4>" >&2
  exit 2
fi
IN=$1
ASS=$2
OUT=$3
[ -f "$IN" ] || { echo "::error::burn-captions: no video at ${IN}"; exit 2; }
[ -f "$ASS" ] || { echo "::error::burn-captions: no captions at ${ASS}"; exit 2; }

TMP="${OUT%.mp4}.captioned-part.mp4"
cleanup() { rm -f "$TMP"; }
trap cleanup EXIT

# The ass filter parses its argument: a path with ':' or quotes would break it.
case "$ASS" in *[\'\":\\,\;\[\]]*) echo "::error::burn-captions: unsafe characters in ${ASS}"; exit 2 ;; esac

echo "[captions] burning ${ASS} into ${IN}"
if ! ffmpeg -hide_banner -nostats -loglevel error -y -i "$IN" \
  -vf "ass=${ASS}" \
  -map 0:v:0 -map 0:a:0? -c:v libx264 -preset medium -crf 18 -pix_fmt yuv420p \
  -c:a copy -movflags +faststart "$TMP"; then
  echo "::error::ffmpeg failed burning ${ASS} into ${IN}"
  exit 1
fi

duration() { ffprobe -v error -show_entries format=duration -of csv=p=0 "$1" 2>/dev/null || true; }
has_stream() { ffprobe -v error -select_streams "$2:0" -show_entries stream=codec_name -of csv=p=0 "$1" 2>/dev/null | grep -q .; }

has_stream "$TMP" v || { echo "::error::${TMP} has no video stream"; exit 1; }
if has_stream "$IN" a && ! has_stream "$TMP" a; then
  echo "::error::${TMP} lost the narration's audio stream"
  exit 1
fi
d_in=$(duration "$IN")
d_out=$(duration "$TMP")
if [ -z "$d_in" ] || [ -z "$d_out" ] || ! awk -v a="$d_in" -v b="$d_out" 'BEGIN { d = a - b; if (d < 0) d = -d; exit !(d <= 0.2) }'; then
  echo "::error::captioned video lasts ${d_out:-?} s, the narrated one ${d_in:-?} s"
  exit 1
fi

# Middle of the first caption: its start plus a quarter second.
first=$(grep -m1 '^Dialogue:' "$ASS" | cut -d, -f2 || true)
probe=$(awk -F: -v t="$first" 'BEGIN { n = split(t, p, ":"); if (n != 3) exit 1; printf "%.2f", p[1] * 3600 + p[2] * 60 + p[3] + 0.25 }') \
  || { echo "::error::${ASS} has no caption event"; exit 1; }
frame_md5() {
  ffmpeg -hide_banner -loglevel error -ss "$2" -i "$1" -frames:v 1 -f rawvideo -pix_fmt gray - 2>/dev/null | md5sum | cut -d' ' -f1
}
before=$(frame_md5 "$IN" "$probe")
after=$(frame_md5 "$TMP" "$probe")
if [ -z "$after" ] || [ "$before" = "$after" ]; then
  echo "::error::no caption visible at ${probe} s — the frame is unchanged by ${ASS} (font missing?)"
  exit 1
fi

mv -f "$TMP" "$OUT"
trap - EXIT
echo "[captions] wrote ${OUT} (${d_out} s, first caption checked at ${probe} s)"
