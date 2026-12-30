#!/usr/bin/env bash
set -euo pipefail

KUBECTL=${KUBECTL:-kubectl}
CONTEXT=${CONTEXT:-k3d-boardy-lab9}
NS=boardy
PHASE=${1:?Укажите expand, backfill, cleanup или status}
ROOT_PASSWORD=$("$KUBECTL" --context "$CONTEXT" -n "$NS" get secret boardy-ha-auth -o jsonpath='{.data.rootPassword}' | base64 -d)

sql() {
  "$KUBECTL" --context "$CONTEXT" -n "$NS" exec boardy-ha-0 -c mysql -- \
    mysql -h boardy-ha -P 6446 -uroot -p"$ROOT_PASSWORD" -e "$1"
}

scalar() {
  "$KUBECTL" --context "$CONTEXT" -n "$NS" exec boardy-ha-0 -c mysql -- \
    mysql -h boardy-ha -P 6446 -uroot -p"$ROOT_PASSWORD" -N -e "$1" 2>/dev/null
}

case "$PHASE" in
  expand)
    column=$(scalar "SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA='boardy_api' AND TABLE_NAME='comments' AND COLUMN_NAME='edited_at'")
    if [ "$column" = "0" ]; then
      sql "ALTER TABLE boardy_api.comments ADD COLUMN edited_at TIMESTAMP NULL AFTER updated_at"
    fi
    sql "CREATE TABLE IF NOT EXISTS boardy_api.comment_edited_at_migration_backup (id BIGINT UNSIGNED PRIMARY KEY, previous_updated_at TIMESTAMP NULL)"
    sql "INSERT IGNORE INTO boardy_api.comment_edited_at_migration_backup (id, previous_updated_at) SELECT id, updated_at FROM boardy_api.comments"
    ;;
  backfill)
    sql "UPDATE boardy_api.comments SET edited_at=updated_at WHERE edited_at IS NULL; SELECT ROW_COUNT() AS backfilled_rows"
    ;;
  cleanup)
    missing=$(scalar "SELECT COUNT(*) FROM boardy_api.comments WHERE edited_at IS NULL")
    if [ "$missing" != "0" ]; then
      echo "Есть $missing строк без edited_at; cleanup запрещён" >&2
      exit 1
    fi
    sql "DROP TABLE IF EXISTS boardy_api.comment_edited_at_migration_backup"
    ;;
  status)
    sql "SELECT COUNT(*) AS comments, COUNT(edited_at) AS with_edited_at FROM boardy_api.comments; SELECT COUNT(*) AS backup_rows FROM boardy_api.comment_edited_at_migration_backup"
    ;;
  *)
    echo "Неизвестная фаза: $PHASE" >&2
    exit 2
    ;;
esac
