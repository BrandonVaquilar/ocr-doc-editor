#!/usr/bin/env bash
# Blocks a commit that stages env files, private keys, or text that looks
# like an API key. Runs from .githooks/pre-commit; CI runs gitleaks as well.
#
#   scripts/check-secrets.sh            check staged changes (pre-commit)
#   scripts/check-secrets.sh --all      check every tracked file
#
# A genuine false positive can be allowed by putting "secret-scan: allow"
# on the same line. Never use it for a real key.
set -euo pipefail

mode="${1:-staged}"
fail=0

if [[ "$mode" == "--all" ]]; then
  files=$(git ls-files)
else
  files=$(git diff --cached --name-only --diff-filter=ACMR)
fi

# 1. Files that must never be committed, whatever they contain.
blocked_files=$(printf '%s\n' "$files" | grep -E \
  '(^|/)(\.env(\..+)?|[^/]*\.env|\.envrc|id_rsa[^/]*|id_ed25519[^/]*|credentials\.json|service-account[^/]*\.json|\.npmrc)$|\.(pem|key|p12|pfx|keystore)$' \
  | grep -vE '(^|/)([^/]*\.)?env\.example$' || true)
if [[ -n "$blocked_files" ]]; then
  echo "✗ These files must not be committed (secrets/env):" >&2
  printf '    %s\n' $blocked_files >&2
  fail=1
fi

# 2. Content that looks like a credential.
patterns=(
  'AKIA[0-9A-Z]{16}'                                  # AWS access key id
  'sk-(ant-|proj-)?[A-Za-z0-9_-]{20,}'                # Anthropic / OpenAI keys
  'sk_(live|test)_[A-Za-z0-9]{16,}'                   # Stripe
  'gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}'  # GitHub tokens
  'xox[abprs]-[A-Za-z0-9-]{10,}'                      # Slack
  'AIza[0-9A-Za-z_-]{35}'                             # Google API key
  're_[A-Za-z0-9]{8,}_[A-Za-z0-9]{16,}'               # Resend
  '-----BEGIN [A-Z ]*PRIVATE KEY-----'                # PEM private keys
  '(postgres|postgresql|mysql|mongodb(\+srv)?|redis)://[^:/@[:space:]]+:[^@[:space:]]{3,}@'  # DB URL with password
  '(api[_-]?key|secret|token|password|passwd)["'\'']?[[:space:]]*[:=][[:space:]]*["'\''][A-Za-z0-9_\-\/+=]{16,}["'\'']'  # key = "long literal"
)
regex=$(IFS='|'; echo "${patterns[*]}")

if [[ "$mode" == "--all" ]]; then
  hits=$(git grep -nIE "$regex" -- . ':!pnpm-lock.yaml' | grep -v 'secret-scan: allow' || true)
else
  hits=$(git diff --cached -U0 --no-color -- . ':!pnpm-lock.yaml' \
    | grep -E '^\+[^+]' | grep -E "$regex" | grep -v 'secret-scan: allow' || true)
fi
if [[ -n "$hits" ]]; then
  echo "✗ Possible secret in staged changes (matches redacted):" >&2
  printf '%s\n' "$hits" | sed -E "s#$regex#[REDACTED]#g" | cut -c1-100 | sed 's/^/    /' >&2
  fail=1
fi

if [[ $fail -ne 0 ]]; then
  echo "Commit blocked. Move secrets to an ignored .env file and reference them via process.env." >&2
  exit 1
fi
