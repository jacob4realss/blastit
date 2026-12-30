#!/bin/sh
# Many watched matches at once: tools/sim/football.sh <matches> <level> [args]. One process per four matches.
n=${1:-20}; level=${2:-professional}; shift 2 2>/dev/null
d=$(mktemp -d); i=0
while [ $i -lt "$n" ]; do node tools/sim/run.mjs tools/sim/football.ts 4 "$level" $((i + 1)) "$@" > "$d/$(printf %03d $i)" 2>&1 & i=$((i + 4)); done
wait; cat "$d"/*; rm -r "$d"
