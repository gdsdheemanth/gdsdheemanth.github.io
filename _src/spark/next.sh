#!/bin/sh
# usage: ./next.sh <finished_sid>  -> decheck it, mark done in QUEUE, build, print next sid
cd "$(dirname "$0")"
python3 decheck.py "$1" | tail -1
sed -i '' "s/^\([0-9]*\)\. $1  (/\1. [done] $1  (/" QUEUE.md
echo "code blocks: $(grep -c "^\`\`\`[a-z]" course/$1.md)"
grep -n -E "\bI (tried|ran|tested|checked|verified|confirmed)\b|\bmy (test|run)\b|your (earlier )?notes" course/$1.md | head -5
python3 build.py >/dev/null && echo built
grep -E '^[0-9]+\. [a-z0-9]+  \(' QUEUE.md | head -1
