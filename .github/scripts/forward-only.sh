#!/usr/bin/env bash
# Exits 0 when <head> is <live> or a descendant of it, so deploying it moves production forward.
# Exits 1 when it isn't (a rollback), and 2 when git can't tell (a missing commit or a shallow
# checkout). Prints why to stderr; callers fail closed on both. Usage: forward-only.sh <live> <head>.
set -uo pipefail
live=${1:?live commit}
head=${2:?head commit}
git merge-base --is-ancestor "$live" "$head"
case $? in
  0) exit 0 ;;
  1)
    echo "${head:0:12} is not newer than production (${live:0:12})." >&2
    exit 1
    ;;
  *)
    echo "Can't tell whether ${head:0:12} is newer than production (${live:0:12}): git merge-base failed." >&2
    exit 2
    ;;
esac
