#!/bin/bash
set -e

kea_db_args=(
  pgsql
  -u classguard
  -p "${DB_PASSWORD}"
  -n classguard_kea
  -h postgres
)

kea_sql() { PGPASSWORD="${DB_PASSWORD}" psql -h postgres -U classguard -d classguard_kea -tAc "$1" 2>/dev/null; }

# ClassGuard kept its DHCPv4 leases in the database up to version 0.61, and keeps
# them in a file since. This says what the database has, to notice that an older
# version ran in the meantime.
LEASES4=/var/lib/kea/kea-leases4.csv
TAKEN_OVER=/var/lib/kea/leases4-in-database
leases_in_database() { kea_sql "SELECT count(*) || ' ' || coalesce(max(expire)::text, '') FROM lease4"; }

# Run in this container just before going back to a version that reads its leases
# from the database (see restore-points.sh): without the newest leases, it would
# give addresses that are in use to other devices.
if [ "${1:-}" = "leases-to-database" ]; then
  # No new leases from here on. In case the older version never starts, this ends
  # by itself after 10 minutes.
  curl -sf -H 'Content-Type: application/json' -d '{"command":"dhcp-disable","service":["dhcp4"],"arguments":{"max-period":600}}' http://localhost:8000 >/dev/null || true
  copy=$(mktemp -d)/leases4.csv
  # Kea now and then starts a new file and tidies up the one before it.
  head -n 1 "$LEASES4" > "$copy"
  for file in "$LEASES4.2" "$LEASES4.1" "$LEASES4.completed" "$LEASES4"; do
    [ ! -e "$file" ] || tail -n +2 "$file" >> "$copy"
  done
  kea_sql "DELETE FROM lease4" >/dev/null
  # It refuses a file without leases.
  [ "$(wc -l < "$copy")" -le 1 ] || kea-admin lease-upload "${kea_db_args[@]}" -4 -y -i "$copy" >/dev/null
  echo "$(kea_sql "SELECT count(*) FROM lease4") DHCP leases are in the database"
  exit 0
fi

# The mounted config files are read-only and contain a literal "${DB_PASSWORD}"
# placeholder (Kea does not do env-var substitution itself) — render real
# copies into a writable directory before launching either daemon.
mkdir -p /tmp/kea-conf
envsubst '${DB_PASSWORD}' < /etc/kea/kea-dhcp4.conf      > /tmp/kea-conf/kea-dhcp4.conf
envsubst '${DB_PASSWORD}' < /etc/kea/kea-dhcp6.conf      > /tmp/kea-conf/kea-dhcp6.conf
envsubst '${DB_PASSWORD}' < /etc/kea/kea-ctrl-agent.conf > /tmp/kea-conf/kea-ctrl-agent.conf

# Clear stale PID/socket files left behind by a previous crashed run. Kea 3.x
# validates that the control-socket directory is under /run/kea and is not more
# permissive than 0750. The Ubuntu packages run Kea as _kea, so create the
# runtime, log, and state directories explicitly for container usage.
mkdir -p /run/kea /var/log/kea /var/lib/kea
chown -R _kea:_kea /run/kea /var/log/kea /var/lib/kea
chmod 750 /run/kea
rm -f /run/kea/*.pid /run/kea/*.sock

# Initialize or upgrade Kea schema in PostgreSQL.
# Kea gets its own dedicated database (classguard_kea, created by postgres's
# init script — see infrastructure/postgres/init-kea-db.sh) rather than
# sharing the app's "classguard" database: kea-admin db-init requires an
# EMPTY database to run, and the app's migrations always populate dozens of
# tables before Kea ever starts, so db-init would abort every time and Kea
# would never get its lease tables created.
kea_schema_exists="$(
  PGPASSWORD="${DB_PASSWORD}" psql \
    -h postgres \
    -U classguard \
    -d classguard_kea \
    -tAc "SELECT to_regclass('public.schema_version') IS NOT NULL" 2>/dev/null || true
)"

if [ "${kea_schema_exists}" = "t" ]; then
  # Existing installs may have a Kea 2.x lease schema. Upgrade it in place when
  # Kea ships a newer PostgreSQL schema. Failure is tolerated here; daemon
  # startup below still verifies database compatibility and logs the real error.
  kea-admin db-upgrade "${kea_db_args[@]}" >/dev/null 2>&1 || true
else
  kea-admin db-init "${kea_db_args[@]}" >/dev/null 2>&1 || true
fi

# Take the DHCPv4 leases over from the database: once after an update from 0.61 or
# older, and again when such a version ran since. Without them, Kea would give
# addresses that are in use to other devices.
for _ in $(seq 1 30); do
  in_database=$(leases_in_database) && break
  [ ! -e "$TAKEN_OVER" ] || break   # what the file has is good enough
  sleep 2
done
if [ -z "$in_database" ] && [ ! -e "$TAKEN_OVER" ]; then
  echo "Can't read the DHCP leases from the database, trying again" >&2
  exit 1
fi
if [ -n "$in_database" ] && [ "$in_database" != "$(cat "$TAKEN_OVER" 2>/dev/null)" ]; then
  # Without leases in the database there is nothing to take over.
  if [ "${in_database%% *}" != 0 ]; then
    rm -f "$LEASES4.new"
    kea-admin lease-dump "${kea_db_args[@]}" -4 -y -o "$LEASES4.new" >/dev/null
    rm -f "$LEASES4.1" "$LEASES4.2" "$LEASES4.completed"
    mv "$LEASES4.new" "$LEASES4"
    echo "Took $(($(wc -l < "$LEASES4") - 1)) DHCP leases over from the database"
  fi
  echo "$in_database" > "$TAKEN_OVER"
fi

# Start Kea Control Agent in the background
kea-ctrl-agent -c /tmp/kea-conf/kea-ctrl-agent.conf &

# Start Kea DHCPv6 in the background. It keeps its leases in the database, which
# is read-only on a standby.
[ "${NODE_ROLE:-primary}" = "standby" ] || kea-dhcp6 -c /tmp/kea-conf/kea-dhcp6.conf &

# Start Kea DHCP4 in the foreground (PID 1)
exec kea-dhcp4 -c /tmp/kea-conf/kea-dhcp4.conf
