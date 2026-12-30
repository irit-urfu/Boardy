#!/usr/bin/env bash
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
KUBECTL=${KUBECTL:-kubectl}
ROOT_PASSWORD=$("$KUBECTL" -n boardy get secret boardy-ha-auth -o jsonpath='{.data.rootPassword}' | base64 -d)
EVENT_ID=$(cat /proc/sys/kernel/random/uuid)
EVIDENCE="$ROOT/stand/evidence/mysql/relay-drill.txt"
mkdir -p "$ROOT/stand/evidence/mysql"

restore() {
  "$KUBECTL" -n boardy scale deployment/outbox-relay --replicas=1 >/dev/null 2>&1 || true
}
trap restore EXIT

"$KUBECTL" -n boardy scale deployment/outbox-relay --replicas=0
"$KUBECTL" -n boardy wait --for=delete pod -l app=outbox-relay --timeout=120s
"$KUBECTL" -n boardy exec boardy-ha-0 -c mysql -- \
  mysql -h boardy-ha -P 6446 -uroot -p"$ROOT_PASSWORD" -e \
  "INSERT INTO boardy_api.outbox_events (event_id,event_type,payload,status) VALUES ('$EVENT_ID','new_comment',JSON_OBJECT('event_id','$EVENT_ID','id',999003,'ad_id',1,'author_id',1,'author_name','Relay recovery','body','queued while relay down'),'NEW');"
QUEUED=$("$KUBECTL" -n boardy exec boardy-ha-0 -c mysql -- \
  mysql -h boardy-ha -P 6446 -uroot -p"$ROOT_PASSWORD" -N -e \
  "SELECT status FROM boardy_api.outbox_events WHERE event_id='$EVENT_ID';")
[ "$QUEUED" = "NEW" ]

"$KUBECTL" -n boardy scale deployment/outbox-relay --replicas=1
"$KUBECTL" -n boardy rollout status deployment/outbox-relay --timeout=300s
STATUS=NEW
CONSUMERS=0
for i in $(seq 1 60); do
  STATUS=$("$KUBECTL" -n boardy exec boardy-ha-0 -c mysql -- \
    mysql -h boardy-ha -P 6446 -uroot -p"$ROOT_PASSWORD" -N -e \
    "SELECT status FROM boardy_api.outbox_events WHERE event_id='$EVENT_ID';")
  CONSUMERS=$("$KUBECTL" -n boardy exec boardy-ha-0 -c mysql -- \
    mysql -h boardy-ha -P 6446 -uroot -p"$ROOT_PASSWORD" -N -e \
    "SELECT COUNT(*) FROM boardy_api.processed_event_consumers WHERE event_id='$EVENT_ID';")
  [ "$STATUS" = "PUBLISHED" ] && [ "$CONSUMERS" = "2" ] && break
  sleep 1
done
[ "$STATUS" = "PUBLISHED" ]
[ "$CONSUMERS" = "2" ]
{
  printf 'event_id=%s\n' "$EVENT_ID"
  printf 'status_while_down=%s\n' "$QUEUED"
  printf 'status_after_recovery=%s\n' "$STATUS"
  printf 'processed_consumers=%s\n' "$CONSUMERS"
} | tee "$EVIDENCE"
