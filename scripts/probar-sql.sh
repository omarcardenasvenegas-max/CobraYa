#!/bin/sh
# Prueba las migraciones y la seguridad de la base de datos en un PostgreSQL local (sin Supabase).
# Uso: sh scripts/probar-sql.sh   (necesita psql y permiso para crear la base "cobroya_prueba")
set -e
cd "$(dirname "$0")/.."
DB=${DB:-cobroya_prueba}
dropdb --if-exists "$DB" && createdb "$DB"
ARGS="-q -v ON_ERROR_STOP=1 -d $DB -f supabase/pruebas/stub-supabase.sql"
for m in supabase/migrations/*.sql; do ARGS="$ARGS -f $m"; done
psql $ARGS -c 'grant all on all tables in schema public to anon, authenticated; grant all on storage.objects to anon, authenticated' -f supabase/pruebas/seguridad.sql
