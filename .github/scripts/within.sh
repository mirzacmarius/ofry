#!/usr/bin/env bash
# Runs one check and fails it when it fails or when it takes longer than its budget:
#   bash .github/scripts/within.sh <seconds> <name> -- <command...>
# Times to the millisecond, and adds a row to the job's summary.
set -uo pipefail

budget=$1
name=$2
shift 3

start=$EPOCHREALTIME
"$@"
status=$?
end=$EPOCHREALTIME

seconds=$(awk -v s="$start" -v e="$end" 'BEGIN { printf "%.2f", e - s }')
over=$(awk -v t="$seconds" -v b="$budget" 'BEGIN { print (t > b) ? 1 : 0 }')

verdict="within budget"
if [ "$status" -ne 0 ]; then
  verdict="failed"
elif [ "$over" = 1 ]; then
  verdict="**over budget**"
fi
if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
  echo "- $name: $seconds s of $budget s, $verdict" >>"$GITHUB_STEP_SUMMARY"
fi

if [ "$status" -ne 0 ]; then
  exit "$status"
fi
if [ "$over" = 1 ]; then
  echo "::error title=$name over budget::$name took $seconds s; its budget is $budget s (docs/CI.md)."
  exit 1
fi
echo "$name: $seconds s of $budget s"
