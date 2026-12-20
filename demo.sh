#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
node -e 'if (+process.versions.node.split(".")[0]<24) {console.error("Use Node.js 24 or newer");process.exit(1)}'
export NODE_ENV=development TRAIN_DATA_PROVIDER=simulator PERSISTENCE_MODE=memory NOTIFICATION_MODE=local AUTH_MODE=local
export HOST=127.0.0.1 PORT=3001 ALLOWED_ORIGIN=http://localhost:5173 VITE_API_BASE_URL=http://127.0.0.1:3001
export VITE_COGNITO_CLIENT_ID='' VITE_COGNITO_DOMAIN='' VITE_COGNITO_ISSUER='' SIMULATOR_SCENARIO=on_time
for dir in backend frontend; do
  if [[ ! -d "$dir/node_modules" || "$dir/package-lock.json" -nt "$dir/node_modules" ]]; then
    (cd "$dir" && npm ci --no-fund --no-audit)
  fi
done
(cd backend && exec node --import tsx src/local-server.ts) &
api=$!
trap 'kill "$api" 2>/dev/null || true' EXIT
for i in {1..50}; do
  kill -0 "$api"
  if curl -fs "$VITE_API_BASE_URL/health" | grep -q '"riskEngine":"external"'; then break; fi
  sleep .2
done
kill -0 "$api"
curl -fsS "$VITE_API_BASE_URL/health" | grep -q '"riskEngine":"external"' || exit 1
if [[ "${1:-}" == --check ]]; then
  (cd backend && npm run typecheck && npm run build && npm test)
  (cd frontend && npm run lint -- src tests && FOG_MODE_INTEGRATION_URL="$VITE_API_BASE_URL" node --test tests/*.test.ts && NODE_ENV=production npm run build)
else
  cd frontend
  node node_modules/vite/bin/vite.js --host localhost --port 5173 --strictPort
fi
