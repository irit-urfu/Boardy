#!/usr/bin/env bash
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd)
KUBECTL=${KUBECTL:-kubectl}
NS=boardy
DUMP="$ROOT/stand/evidence/mysql/replication-seed.sql"
mkdir -p "$ROOT/stand/evidence/mysql"

"$KUBECTL" -n "$NS" rollout status deployment/mysql --timeout=300s
"$KUBECTL" -n "$NS" rollout status deployment/mysql-replica --timeout=300s
"$KUBECTL" -n "$NS" exec deploy/mysql -- sh -c \
  'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" -e "CREATE USER IF NOT EXISTS repl@\"%\" IDENTIFIED WITH mysql_native_password BY \"repl\"; ALTER USER repl@\"%\" IDENTIFIED WITH mysql_native_password BY \"repl\"; GRANT REPLICATION SLAVE ON *.* TO repl@\"%\";"'
"$KUBECTL" -n "$NS" exec deploy/mysql -- sh -c \
  'mysqldump -uroot -p"$MYSQL_ROOT_PASSWORD" --single-transaction --quick --set-gtid-purged=ON --column-statistics=0 --no-tablespaces --databases boardy boardy_api' > "$DUMP"
"$KUBECTL" -n "$NS" exec deploy/mysql-replica -- sh -c \
  'mysql -uroot -e "STOP REPLICA; RESET REPLICA ALL; SET GLOBAL super_read_only=OFF; SET GLOBAL read_only=OFF; RESET MASTER;"'
REPLICA_POD=$("$KUBECTL" -n "$NS" get pods -l app=mysql-replica -o jsonpath='{.items[0].metadata.name}')
"$KUBECTL" -n "$NS" cp "$DUMP" "$REPLICA_POD:/tmp/replication-seed.sql"
"$KUBECTL" -n "$NS" exec deploy/mysql-replica -- sh -c \
  'mysql -uroot < /tmp/replication-seed.sql'
"$KUBECTL" -n "$NS" exec deploy/mysql-replica -- sh -c \
  'mysql -uroot -e "CREATE USER IF NOT EXISTS boardy@\"%\" IDENTIFIED WITH mysql_native_password BY \"boardy\"; GRANT ALL PRIVILEGES ON boardy.* TO boardy@\"%\"; GRANT ALL PRIVILEGES ON boardy_api.* TO boardy@\"%\";"'
"$KUBECTL" -n "$NS" exec deploy/mysql-replica -- sh -c \
  'mysql -uroot -e "CHANGE REPLICATION SOURCE TO SOURCE_HOST=\"mysql\", SOURCE_USER=\"repl\", SOURCE_PASSWORD=\"repl\", SOURCE_AUTO_POSITION=1; START REPLICA; SET GLOBAL read_only=ON; SET GLOBAL super_read_only=ON;"'
"$KUBECTL" -n "$NS" exec deploy/mysql-replica -- sh -c \
  'mysql -uroot -e "SHOW REPLICA STATUS\G"'
