#!/usr/bin/env bash
set -euo pipefail

KUBECTL=${KUBECTL:-kubectl}

ensure_secret() {
  local name=$1
  shift
  if "$KUBECTL" -n boardy get secret "$name" >/dev/null 2>&1; then
    return
  fi
  local args=() mapping key variable value
  for mapping in "$@"; do
    key=${mapping%%=*}
    variable=${mapping#*=}
    value=${!variable:-}
    if [ -z "$value" ]; then
      echo "Для чистого развёртывания задайте $variable — секрет $name отсутствует" >&2
      return 1
    fi
    args+=(--from-literal="$key=$value")
  done
  "$KUBECTL" -n boardy create secret generic "$name" "${args[@]}"
}

ensure_boardy_secrets() {
  ensure_secret boardy-ha-auth \
    rootUser=HA_ROOT_USER rootPassword=HA_ROOT_PASSWORD rootHost=HA_ROOT_HOST
  ensure_secret boardy-auth \
    APP_KEY=BOARDY_APP_KEY \
    DB_PASSWORD=BOARDY_DB_PASSWORD \
    MYSQL_PASSWORD=BOARDY_MYSQL_PASSWORD \
    MYSQL_ROOT_PASSWORD=BOARDY_MYSQL_ROOT_PASSWORD \
    RABBITMQ_PASSWORD=BOARDY_RABBITMQ_PASSWORD
  ensure_secret boardy-mysql-metrics password=BOARDY_METRICS_PASSWORD
}
