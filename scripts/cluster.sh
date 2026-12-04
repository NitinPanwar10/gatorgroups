#!/usr/bin/env bash
# Runs two GatorGroups instances behind nginx, sharing MongoDB and Redis.
#
#   npm run cluster
#   open http://localhost:8080
#
# Needs: MongoDB and Redis running (brew services), nginx (brew install nginx),
# and REDIS_URL set in server/.env.
set -euo pipefail
cd "$(dirname "$0")/.."

# macOS allows only 256 open files per process by default; every socket is one.
ulimit -n 10240 2>/dev/null || echo "warning: could not raise the open-file limit (ulimit -n)"

command -v nginx >/dev/null || { echo "nginx is not installed. Run: brew install nginx"; exit 1; }
grep -q '^REDIS_URL=.\+' server/.env 2>/dev/null || { echo "Set REDIS_URL in server/.env first: the instances talk through Redis."; exit 1; }

echo "Building client and server…"
npm run build >/dev/null

export CLIENT_DIST_DIR="$PWD/client/dist"   # Express serves the built React app
export CLIENT_ORIGIN="http://localhost:8080"

pids=()
cleanup() {
  echo
  echo "Stopping…"
  kill "${pids[@]}" 2>/dev/null || true
  nginx -p "$PWD/deploy" -c nginx.conf -e /tmp/gatorgroups-nginx-error.log -s stop 2>/dev/null || true
}
trap cleanup EXIT

(cd server && PORT=4001 INSTANCE_ID=server-a node dist/index.js) &
pids+=($!)
(cd server && PORT=4002 INSTANCE_ID=server-b node dist/index.js) &
pids+=($!)

# Wait until both answer their health check.
for port in 4001 4002; do
  for _ in $(seq 1 30); do
    curl -sf "http://localhost:$port/api/health" >/dev/null && break
    sleep 0.5
  done
done

nginx -p "$PWD/deploy" -c nginx.conf -e /tmp/gatorgroups-nginx-error.log

cat <<'EOF'

  GatorGroups cluster is up
    App (through nginx):  http://localhost:8080
    server-a directly:    http://localhost:4001   metrics: http://localhost:4001/metrics
    server-b directly:    http://localhost:4002   metrics: http://localhost:4002/metrics

  See the load balancing:  for i in 1 2 3 4; do curl -s localhost:8080/api/health; echo; done
  Press Ctrl+C to stop everything.

EOF
wait
