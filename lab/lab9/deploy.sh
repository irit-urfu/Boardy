#!/usr/bin/env bash
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/../.." && pwd)
KUBECTL=${KUBECTL:-kubectl}
CONTEXT=${CONTEXT:-k3d-boardy-lab9}
BASE=${BASE:-http://127.0.0.1:18090}
mkdir -p "$ROOT/lab/lab9/evidence"
START=$(date +%s)

k() { "$KUBECTL" --context "$CONTEXT" "$@"; }

ensure_job() {
  local file=$1 name=$2 complete failed
  if k -n boardy get job "$name" >/dev/null 2>&1; then
    complete=$(k -n boardy get job "$name" -o jsonpath='{.status.conditions[?(@.type=="Complete")].status}')
    failed=$(k -n boardy get job "$name" -o jsonpath='{.status.conditions[?(@.type=="Failed")].status}')
    if [ "$complete" = "True" ]; then
      echo "Job $name уже завершена"
      return
    elif [ "$failed" = "True" ]; then
      k -n boardy delete job "$name"
      k apply -f "$file"
    fi
  else
    k apply -f "$file"
  fi
  if ! k -n boardy wait --for=condition=complete "job/$name" --timeout=300s; then
    k -n boardy logs "job/$name" --tail=200
    exit 1
  fi
}

k apply -f "$ROOT/lab/lab9/k8s/00-config.yaml"
source "$ROOT/lab/lab11/ensure-secrets.sh"
ensure_boardy_secrets
k apply -f "$ROOT/lab/lab11/k8s/operator/deploy-crds.yaml"
k apply -f "$ROOT/lab/lab11/k8s/operator/deploy-operator.yaml"
k -n mysql-operator rollout status deployment/mysql-operator --timeout=600s
k apply -f "$ROOT/lab/lab11/k8s/13-ha-cluster.yaml"
for attempt in $(seq 1 180); do
  ONLINE=$(k -n boardy get innodbcluster boardy-ha -o jsonpath='{.status.cluster.onlineInstances}' 2>/dev/null || true)
  [ "$ONLINE" = "3" ] && break
  [ "$attempt" = 180 ] && exit 1
  sleep 2
done
ensure_job "$ROOT/lab/lab11/k8s/18-ha-init.yaml" boardy-ha-init

k apply -f "$ROOT/lab/lab9/k8s/11-redis.yaml"
k -n boardy rollout status deployment/redis --timeout=300s
if ! k -n boardy get secret boardy-comment-jwt >/dev/null 2>&1; then
  echo 'Отсутствует Secret boardy-comment-jwt. Создайте его из ключей ДЗ 8 перед deploy.' >&2
  exit 1
fi
ensure_job "$ROOT/lab/lab9/k8s/20-migrate.yaml" boardy-migrate-v1

k apply -f "$ROOT/lab/lab9/k8s/50-rabbitmq.yaml"
k -n boardy rollout status deployment/rabbitmq --timeout=300s
ensure_job "$ROOT/lab/lab9/k8s/21-outbox-migrate.yaml" boardy-outbox-migrate
ensure_job "$ROOT/lab/lab9/k8s/22-outbox-api-migrate.yaml" boardy-api-outbox-migrate
KUBECTL="$KUBECTL" CONTEXT="$CONTEXT" bash "$ROOT/lab/lab11/compatible_migration.sh" expand
KUBECTL="$KUBECTL" CONTEXT="$CONTEXT" bash "$ROOT/lab/lab11/compatible_migration.sh" backfill

k apply -f "$ROOT/lab/lab9/k8s/30-apps.yaml"
k apply -f "$ROOT/lab/lab9/k8s/31-outbox-relay.yaml"
k -n boardy rollout restart deployment/php deployment/api deployment/nginx deployment/outbox-relay
k -n boardy rollout status deployment/php --timeout=300s
k -n boardy rollout status deployment/api --timeout=300s
k -n boardy rollout status deployment/nginx --timeout=300s
k -n boardy rollout status deployment/outbox-relay --timeout=300s

k apply -f "$ROOT/lab/lab11/k8s/14-backup.yaml"
k apply -f "$ROOT/lab/lab11/k8s/15-mysql-metrics.yaml"
k apply -f "$ROOT/lab/lab11/k8s/16-monitoring.yaml"
k -n boardy rollout status deployment/mysql-exporter-0 --timeout=300s
k -n boardy rollout status deployment/mysql-exporter-1 --timeout=300s
k -n boardy rollout status deployment/mysql-exporter-2 --timeout=300s
k -n monitoring rollout restart deployment/boardy-prometheus deployment/boardy-alertmanager deployment/boardy-alert-sink
k -n monitoring rollout status deployment/boardy-prometheus --timeout=300s
k -n monitoring rollout status deployment/boardy-alertmanager --timeout=300s
k -n monitoring rollout status deployment/boardy-alert-sink --timeout=300s
KUBECTL="$KUBECTL" CONTEXT="$CONTEXT" bash "$ROOT/lab/lab11/compatible_migration.sh" backfill
KUBECTL="$KUBECTL" CONTEXT="$CONTEXT" bash "$ROOT/lab/lab11/compatible_migration.sh" cleanup

for attempt in $(seq 1 120); do
  if curl -fsS --max-time 2 "$BASE/health" >/dev/null \
    && curl -fsS --max-time 5 "$BASE/" >/dev/null \
    && curl -fsS --max-time 5 "$BASE/api/ads/1/comments" >/dev/null; then
    break
  fi
  if [ "$attempt" = 120 ]; then
    echo 'Boardy did not become ready' >&2
    exit 1
  fi
  sleep 2
done

END=$(date +%s)
{
  echo "context=$CONTEXT"
  echo "base=$BASE"
  echo "deploy_seconds=$((END-START))"
  k version
  k get nodes -o wide
  k -n boardy get innodbcluster boardy-ha -o jsonpath='{.status.cluster}{"\n"}'
  k -n boardy get pods -o wide
  k -n boardy get svc,pvc
  curl -fsS "$BASE/release.txt"
} | tee "$ROOT/lab/lab9/evidence/clean-start.txt"
