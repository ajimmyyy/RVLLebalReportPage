#!/bin/sh
set -eu

PGPASSWORD=$(cat "$PGPASSWORD_FILE")
: "${PGPASSWORD:?The app-db-password file is empty}"
export PGPASSWORD

driver=$(mktemp)
trap 'rm -f "$driver"' EXIT
{
    # Keep one connection for the advisory lock across migration transactions.
    printf '%s\n' 'SET search_path TO public;' 'SELECT pg_advisory_lock(73127, 1);'
    for file in /migrations/[0-9][0-9][0-9]_*.sql; do
        test -f "$file"
        name=${file##*/}
        version=${name%%_*}
        cat <<SQL
SELECT to_regclass('public.schema_migrations') IS NOT NULL AS has_versions \\gset
\\set applied false
\\if :has_versions
SELECT EXISTS (SELECT FROM schema_migrations WHERE version = $version) AS applied \\gset
\\endif
\\if :applied
\\echo Already applied: $name
\\else
\\echo Applying: $name
\\include '$file'
\\endif
SQL
    done
} > "$driver"

psql -X --set=ON_ERROR_STOP=1 --file "$driver"
