#!/bin/sh
# Batch simulation over several levels in parallel: tools/sim/par.sh 80 beginner professional elite
n=$1; shift; d=$(mktemp -d)
for l in "$@"; do node tools/sim/run.mjs tools/sim/batch.ts "$n" "$l" > "$d/$l" 2>&1 & done; wait
for l in "$@"; do cat "$d/$l"; done
