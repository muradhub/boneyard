#!/usr/bin/env bash
# Runs every Python test file (and the web tests) at the same time. Exit code 1 if any fail.
cd "$(dirname "$0")/.." || exit 1
export OMP_NUM_THREADS=2 MKL_NUM_THREADS=2
logs=$(mktemp -d); pids=(); names=()
for f in tests/test_*.py; do
  python -m pytest -q -p no:cacheprovider "$f" >"$logs/$(basename "$f").log" 2>&1 &
  pids+=($!); names+=("$(basename "$f")")
done
if ls web/tests/*.test.js >/dev/null 2>&1; then
  node --test --test-reporter=tap web/tests/*.test.js >"$logs/web.log" 2>&1 &
  pids+=($!); names+=(web)
fi
fail=0
for k in "${!pids[@]}"; do
  if wait "${pids[$k]}"; then echo "PASS ${names[$k]}  $(grep -E 'passed|^# pass' "$logs/${names[$k]}.log" | tail -1)"
  else echo "FAIL ${names[$k]}"; tail -40 "$logs/${names[$k]}.log"; fail=1; fi
done
rm -rf "$logs"; exit $fail
