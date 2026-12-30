#!/usr/bin/env bash
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
KUBECTL=${KUBECTL:-kubectl}
NS=boardy
ROOT_PASSWORD=$("$KUBECTL" -n "$NS" get secret boardy-ha-auth -o jsonpath='{.data.rootPassword}' | base64 -d)
DUMP="$ROOT/lab/lab11/evidence/backup.sql"
mkdir -p "$ROOT/lab/lab11/evidence"

"$KUBECTL" apply -f "$ROOT/lab/lab11/k8s/12-restore.yaml"
"$KUBECTL" -n "$NS" rollout status deployment/mysql-restore --timeout=300s
"$KUBECTL" -n "$NS" exec deploy/mysql -- sh -c \
  'mysqldump -uroot -p"$MYSQL_ROOT_PASSWORD" --single-transaction --quick --set-gtid-purged=OFF --column-statistics=0 --no-tablespaces --databases boardy boardy_api' > "$DUMP"
POD=$("$KUBECTL" -n "$NS" get pods -l app=mysql-restore -o jsonpath='{.items[0].metadata.name}')
"$KUBECTL" -n "$NS" cp "$DUMP" "$POD:/tmp/backup.sql"
"$KUBECTL" -n "$NS" exec "$POD" -- sh -c \
  'mysql -uroot -p"$ROOT_PASSWORD" -e "SET GLOBAL super_read_only=OFF; SET GLOBAL read_only=OFF;" && mysql -uroot -p"$ROOT_PASSWORD" < /tmp/backup.sql'
COUNTS=$("$KUBECTL" -n "$NS" exec deploy/mysql -- sh -c \
  'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" -N -e "SELECT COUNT(*) FROM boardy.ads; SELECT COUNT(*) FROM boardy_api.comments; SELECT COUNT(*) FROM boardy.outbox_events; SELECT COUNT(*) FROM boardy_api.outbox_events; SELECT COUNT(*) FROM boardy_api.comments WHERE edited_at IS NULL;"')
RESTORED=$("$KUBECTL" -n "$NS" exec "$POD" -- sh -c \
  'mysql -uroot -p"$ROOT_PASSWORD" -N -e "SELECT COUNT(*) FROM boardy.ads; SELECT COUNT(*) FROM boardy_api.comments; SELECT COUNT(*) FROM boardy.outbox_events; SELECT COUNT(*) FROM boardy_api.outbox_events; SELECT COUNT(*) FROM boardy_api.comments WHERE edited_at IS NULL;"')
[ "$COUNTS" = "$RESTORED" ]
printf 'primary_counts=%s\nrestored_counts=%s\n' "$COUNTS" "$RESTORED" | tee "$ROOT/lab/lab11/evidence/backup-restore.txt"
"$KUBECTL" delete -f "$ROOT/lab/lab11/k8s/12-restore.yaml"
