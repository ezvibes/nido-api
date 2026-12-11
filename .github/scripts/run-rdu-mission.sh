#!/usr/bin/env bash
set -euo pipefail

if [[ ! "${ISSUE_NUM:-}" =~ ^[1-9][0-9]*$ ]]; then
  echo 'ISSUE_NUM must be a positive integer' >&2
  exit 1
fi

args=(--issue "$ISSUE_NUM")
if [[ -n "${TASK_PROMPT:-}" ]]; then
  args+=(--task "$TASK_PROMPT")
fi
case "${DRY_RUN:-false}" in
  true) args+=(--dry-run) ;;
  false) ;;
  *) echo 'DRY_RUN must be true or false' >&2; exit 1 ;;
esac

echo "Executing RDU Builder Mission for Issue #${ISSUE_NUM}..."
npm run dev:rdu -- "${args[@]}"
