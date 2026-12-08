#!/usr/bin/env bash
# Makes docs/images/walkthrough.gif from the frames that
#   SHOTS=1 pnpm e2e e2e/readme-shots.spec.ts -g walkthrough
# leaves in docs/images/walkthrough-frames/ (the reading wait is already sped up 5x).
set -euo pipefail
cd "$(dirname "$0")/.."
frames=docs/images/walkthrough-frames
ffmpeg -v error -y -f concat -safe 0 -i "$frames/frames.txt" -filter_complex "
  fps=12,scale=960:-1:flags=lanczos,split[s0][s1];
  [s0]palettegen=max_colors=128:stats_mode=full[p];
  [s1][p]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle" \
  docs/images/walkthrough.gif
rm -rf "$frames"
ls -la docs/images/walkthrough.gif
