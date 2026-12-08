#!/bin/sh
# Idempotent PostgreSQL bootstrap for the dedicated Keycloak database & role.
# Mounted at /docker-entrypoint-initdb.d/01-init-keycloak-db.sh on first-boot PGDATA init.
# Fails closed if required env vars are missing or identifiers are unsafe.
set -eu

KC_DB_NAME="${KC_DB_NAME:?Set KC_DB_NAME (e.g. keycloak_prod)}"
KC_DB_USERNAME="${KC_DB_USERNAME:?Set KC_DB_USERNAME (e.g. keycloak_app)}"
KC_DB_PASSWORD="${KC_DB_PASSWORD:?Set KC_DB_PASSWORD}"

case "$KC_DB_NAME" in
  ''|*[!A-Za-z0-9_]*)
    echo "Invalid KC_DB_NAME identifier" >&2
    exit 1
    ;;
esac

case "$KC_DB_USERNAME" in
  ''|*[!A-Za-z0-9_]*)
    echo "Invalid KC_DB_USERNAME identifier" >&2
    exit 1
    ;;
esac

psql -v ON_ERROR_STOP=1 \
  --username "$POSTGRES_USER" \
  --dbname "$POSTGRES_DB" \
  -v kc_user="$KC_DB_USERNAME" \
  -v kc_pass="$KC_DB_PASSWORD" \
  -v kc_db="$KC_DB_NAME" <<'EOSQL'
SELECT format('CREATE ROLE %I LOGIN PASSWORD %L', :'kc_user', :'kc_pass')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'kc_user')\gexec

SELECT format('CREATE DATABASE %I OWNER %I', :'kc_db', :'kc_user')
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = :'kc_db')\gexec
EOSQL
