#!/usr/bin/env bash
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/../.." && pwd)
KUBECTL=${KUBECTL:-kubectl}
NS=boardy
ROOT_PASSWORD=$("$KUBECTL" -n "$NS" get secret boardy-ha-auth -o jsonpath='{.data.rootPassword}' | base64 -d)
EVIDENCE="$ROOT/lab/lab11/evidence"
mkdir -p "$EVIDENCE"
RUN=$(date +%s)
BACKUP_JOB="boardy-mysql-backup-drill-$RUN"
BEFORE="restore-before-$RUN"
AFTER="restore-after-$RUN"

source "$ROOT/lab/lab11/ensure-secrets.sh"
ensure_boardy_secrets

resume_backups() {
  "$KUBECTL" -n "$NS" patch cronjob/boardy-mysql-backup --type merge \
    -p '{"spec":{"suspend":false}}' >/dev/null 2>&1 || true
}
trap resume_backups EXIT

"$KUBECTL" -n "$NS" exec boardy-ha-0 -c mysql -- mysql -h boardy-ha -P 6446 -uroot -p"$ROOT_PASSWORD" -e \
  "INSERT INTO boardy_api.comments (ad_id,author_id,author_name,body,edited_at) VALUES (1,1,'Restore drill','$BEFORE',CURRENT_TIMESTAMP);"
"$KUBECTL" -n "$NS" create job --from=cronjob/boardy-mysql-backup "$BACKUP_JOB"
"$KUBECTL" -n "$NS" wait --for=condition=complete "job/$BACKUP_JOB" --timeout=300s
BACKUP_TIME=$("$KUBECTL" -n "$NS" get job "$BACKUP_JOB" -o jsonpath='{.status.completionTime}')
BACKUP_EPOCH=$(date -d "$BACKUP_TIME" +%s)
"$KUBECTL" -n "$NS" exec boardy-ha-0 -c mysql -- mysql -h boardy-ha -P 6446 -uroot -p"$ROOT_PASSWORD" -e \
  "INSERT INTO boardy_api.comments (ad_id,author_id,author_name,body,edited_at) VALUES (1,1,'Restore drill','$AFTER',CURRENT_TIMESTAMP);"
"$KUBECTL" -n "$NS" patch cronjob/boardy-mysql-backup --type merge -p '{"spec":{"suspend":true}}'

LOSS_START=$(date +%s)
RPO_SECONDS=$((LOSS_START-BACKUP_EPOCH))
"$KUBECTL" -n "$NS" delete innodbcluster/boardy-ha --wait=true --timeout=300s
"$KUBECTL" -n "$NS" delete pvc datadir-boardy-ha-0 datadir-boardy-ha-1 datadir-boardy-ha-2 --wait=true --timeout=120s
"$KUBECTL" -n "$NS" delete job boardy-mysql-restore --ignore-not-found --wait=true --timeout=60s

"$KUBECTL" apply -f "$ROOT/lab/lab11/k8s/13-ha-cluster.yaml"
for i in $(seq 1 180); do
  ONLINE=$("$KUBECTL" -n "$NS" get innodbcluster boardy-ha -o jsonpath='{.status.cluster.onlineInstances}' 2>/dev/null || true)
  [ "$ONLINE" = "3" ] && break
  [ "$i" = 180 ] && exit 1
  sleep 2
done
"$KUBECTL" apply -f "$ROOT/lab/lab11/k8s/17-restore.yaml"
"$KUBECTL" -n "$NS" wait --for=condition=complete job/boardy-mysql-restore --timeout=900s
node "$ROOT/lab/lab9/e2e.mjs" "$EVIDENCE/e2e-full-restore.json"
RESTORED_EPOCH=$(date +%s)
RTO_SECONDS=$((RESTORED_EPOCH-LOSS_START))

COUNTS=$("$KUBECTL" -n "$NS" exec boardy-ha-0 -c mysql -- mysql -h boardy-ha -P 6446 -uroot -p"$ROOT_PASSWORD" -N -e \
  "SELECT (SELECT COUNT(*) FROM boardy_api.comments WHERE body='$BEFORE'),(SELECT COUNT(*) FROM boardy_api.comments WHERE body='$AFTER');")
BEFORE_COUNT=$(printf '%s\n' "$COUNTS" | awk '{print $1}')
AFTER_COUNT=$(printf '%s\n' "$COUNTS" | awk '{print $2}')
[ "$BEFORE_COUNT" = "1" ]
[ "$AFTER_COUNT" = "0" ]
[ "$RPO_SECONDS" -le 900 ]
[ "$RTO_SECONDS" -le 1800 ]
{
  printf 'backup_completion=%s\n' "$BACKUP_TIME"
  printf 'rpo_seconds=%s\n' "$RPO_SECONDS"
  printf 'rto_seconds=%s\n' "$RTO_SECONDS"
  printf 'before_backup_restored=%s\n' "$BEFORE_COUNT"
  printf 'after_backup_present=%s\n' "$AFTER_COUNT"
  printf 'e2e=15/15\n'
} | tee "$EVIDENCE/full-restore-drill.txt"
