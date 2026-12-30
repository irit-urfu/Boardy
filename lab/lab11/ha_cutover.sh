#!/usr/bin/env bash
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/../.." && pwd)
KUBECTL=${KUBECTL:-kubectl}
K3D=${K3D:-k3d}
NS=boardy
ROOT_PASSWORD=$("$KUBECTL" -n "$NS" get secret boardy-ha-auth -o jsonpath='{.data.rootPassword}' | base64 -d)
BOARDY_PASSWORD=$("$KUBECTL" -n "$NS" get secret boardy-auth -o jsonpath='{.data.DB_PASSWORD}' | base64 -d)
METRICS_PASSWORD=$("$KUBECTL" -n "$NS" get secret boardy-mysql-metrics -o jsonpath='{.data.password}' | base64 -d)
DUMP="$ROOT/lab/lab11/evidence/ha-seed.sql"
mkdir -p "$ROOT/lab/lab11/evidence"

"$KUBECTL" -n "$NS" wait --for=jsonpath='{.status.cluster.status}'=ONLINE innodbcluster/boardy-ha --timeout=600s
"$KUBECTL" -n "$NS" exec deploy/mysql -- sh -c \
  'mysqldump -uroot -p"$MYSQL_ROOT_PASSWORD" --single-transaction --quick --set-gtid-purged=OFF --column-statistics=0 --no-tablespaces --databases boardy boardy_api' > "$DUMP"
"$KUBECTL" -n "$NS" cp "$DUMP" boardy-ha-0:/tmp/ha-seed.sql -c mysql
"$KUBECTL" -n "$NS" exec boardy-ha-0 -c mysql -- sh -c \
  'mysql -uroot -p"$ROOT_PASSWORD" < /tmp/ha-seed.sql'
"$KUBECTL" -n "$NS" exec boardy-ha-0 -c mysql -- mysql -uroot -p"$ROOT_PASSWORD" -e \
  "CREATE USER IF NOT EXISTS boardy@\"%\" IDENTIFIED WITH mysql_native_password BY \"$BOARDY_PASSWORD\"; GRANT ALL PRIVILEGES ON boardy.* TO boardy@\"%\"; GRANT ALL PRIVILEGES ON boardy_api.* TO boardy@\"%\"; CREATE USER IF NOT EXISTS exporter@\"%\" IDENTIFIED WITH mysql_native_password BY \"$METRICS_PASSWORD\" WITH MAX_USER_CONNECTIONS 3; GRANT PROCESS, REPLICATION CLIENT, SELECT ON *.* TO exporter@\"%\";"

docker build -f "$ROOT/services/api/Dockerfile" -t boardy-api:v1 "$ROOT/services/api"
ARCHIVE=$(mktemp "$ROOT/lab/lab11/evidence/ha-api-image.XXXXXX")
trap 'rm -f "$ARCHIVE"' EXIT
docker image save --platform linux/amd64 --output "$ARCHIVE" boardy-api:v1
"$K3D" image import --cluster boardy-lab9 --mode direct "$ARCHIVE"

"$KUBECTL" apply -f "$ROOT/lab/lab9/k8s/00-config.yaml"
"$KUBECTL" -n "$NS" rollout restart deployment/php deployment/api deployment/outbox-relay
"$KUBECTL" -n "$NS" rollout status deployment/php --timeout=300s
"$KUBECTL" -n "$NS" rollout status deployment/api --timeout=300s
"$KUBECTL" -n "$NS" rollout status deployment/outbox-relay --timeout=300s
node "$ROOT/lab/lab9/e2e.mjs" "$ROOT/lab/lab11/evidence/e2e-ha-cutover.json"
