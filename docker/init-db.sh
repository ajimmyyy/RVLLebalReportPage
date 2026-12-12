#!/bin/sh

# The official Postgres entrypoint may source this file.
rvl_init_db() (
    set -eu
    RVL_DB_PASSWORD=$(cat /run/secrets/app-db-password)
    : "${RVL_DB_PASSWORD:?The app-db-password file is empty}"
    export RVL_DB_PASSWORD

    psql -X --set=ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'SQL'
\getenv app_password RVL_DB_PASSWORD
\getenv database_name POSTGRES_DB
CREATE ROLE rvl_app LOGIN PASSWORD :'app_password';
ALTER DATABASE :"database_name" OWNER TO rvl_app;
SQL
)
rvl_init_db
