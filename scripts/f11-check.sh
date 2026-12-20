#!/usr/bin/env bash
# Run from a checkout with dependencies installed. No deployment or AWS account required.
set -euo pipefail
cd "$(dirname "$0")/.."
bash demo.sh --check
if ! command -v sam >/dev/null; then
  echo 'Local tests passed. SAM checks skipped because the SAM CLI is missing.'
  exit 2
fi
export SAM_CLI_TELEMETRY=0 AWS_EC2_METADATA_DISABLED=true AWS_DEFAULT_REGION=ap-south-1
export PATH="$PWD/backend/node_modules/.bin:$PATH"
command -v esbuild >/dev/null || { echo 'Missing esbuild. Check backend dependencies.'; exit 2; }
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
sam validate --lint --template-file infrastructure/template.yaml --region ap-south-1
sam build --template-file infrastructure/template.yaml --build-dir "$work/build"
node scripts/f11-bundles.mjs "$work/build"
