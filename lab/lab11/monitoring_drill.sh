#!/usr/bin/env bash
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/../.." && pwd)
KUBECTL=${KUBECTL:-kubectl}
EVIDENCE="$ROOT/lab/lab11/evidence"
mkdir -p "$EVIDENCE"
"$KUBECTL" apply -f "$ROOT/lab/lab11/k8s/16-monitoring.yaml"

restore() {
  "$KUBECTL" -n boardy scale statefulset/boardy-ha --replicas=3 >/dev/null 2>&1 || true
  "$KUBECTL" -n mysql-operator scale deployment/mysql-operator --replicas=1 >/dev/null 2>&1 || true
}
trap restore EXIT

for i in $(seq 1 90); do
  ALERTS=$("$KUBECTL" -n monitoring exec deploy/boardy-prometheus -- wget -qO- \
    'http://127.0.0.1:9090/api/v1/alerts' 2>/dev/null || true)
  if ! printf '%s' "$ALERTS" | grep -q 'BoardyMySQLMemberDown'; then
    break
  fi
  sleep 2
done
if printf '%s' "$ALERTS" | grep -q 'BoardyMySQLMemberDown'; then
  exit 1
fi
"$KUBECTL" -n monitoring rollout restart deployment/boardy-alert-sink
"$KUBECTL" -n monitoring rollout status deployment/boardy-alert-sink --timeout=180s
for i in $(seq 1 30); do
  POD_COUNT=$("$KUBECTL" -n monitoring get pods -l app=boardy-alert-sink --field-selector=status.phase=Running --no-headers | wc -l)
  [ "$POD_COUNT" = "1" ] && break
  sleep 1
done
[ "$POD_COUNT" = "1" ]
SINK_POD=$("$KUBECTL" -n monitoring get pods -l app=boardy-alert-sink -o jsonpath='{.items[0].metadata.name}')
START=$(date +%s)
"$KUBECTL" -n mysql-operator scale deployment/mysql-operator --replicas=0
"$KUBECTL" -n mysql-operator rollout status deployment/mysql-operator --timeout=120s
"$KUBECTL" -n boardy scale statefulset/boardy-ha --replicas=2

RECEIVED=""
for i in $(seq 1 90); do
  RECEIVED=$("$KUBECTL" -n monitoring logs "$SINK_POD" --tail=200 | \
    awk -v start="$START" '/ALERT_RECEIVED/ && /BoardyMySQLMemberDown/ && /status/ && /firing/ && $2 >= start {print $2; exit}')
  [ -n "$RECEIVED" ] && break
  sleep 2
done
[ -n "$RECEIVED" ]
ELAPSED=$(( $(date +%s) - START ))
[ "$ELAPSED" -le 300 ]

restore
"$KUBECTL" -n mysql-operator rollout status deployment/mysql-operator --timeout=300s
"$KUBECTL" -n boardy wait --for=condition=Ready pod/boardy-ha-2 --timeout=300s
for i in $(seq 1 90); do
  ONLINE=$("$KUBECTL" -n boardy get innodbcluster boardy-ha -o jsonpath='{.status.cluster.onlineInstances}' 2>/dev/null || true)
  [ "$ONLINE" = "3" ] && break
  sleep 2
done
[ "$ONLINE" = "3" ]
{
  printf 'alert=BoardyMySQLMemberDown\n'
  printf 'notification_seconds=%s\n' "$ELAPSED"
  printf 'limit_seconds=300\n'
  printf 'cluster_online_instances=%s\n' "$ONLINE"
} | tee "$EVIDENCE/monitoring-alert.txt"
