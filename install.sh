#!/usr/bin/env bash
# =============================================================================
# ClassGuard Install Script
# Tested on: Ubuntu 22.04 / 24.04 LTS
# Run as root or with sudo: sudo bash install.sh
# =============================================================================
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
GREEN='\033[0;32m'; YELLOW='\033[1;33m'; RED='\033[0;31m'; NC='\033[0m'

info()    { echo -e "${GREEN}[INFO]${NC}  $*"; }
warn()    { echo -e "${YELLOW}[WARN]${NC}  $*"; }
error()   { echo -e "${RED}[ERROR]${NC} $*"; exit 1; }
section() { echo -e "\n${GREEN}══════════════════════════════════════${NC}"; echo -e "${GREEN} $*${NC}"; echo -e "${GREEN}══════════════════════════════════════${NC}"; }

# Which step an update is on, for the progress shown under System Updates. Only
# update-watcher.sh sets the file; it sends the step to the API. The names are
# listed in frontend/src/lib/updateRun.js.
progress() {
  [[ -z "${CLASSGUARD_PROGRESS_FILE:-}" ]] || echo "$1" > "$CLASSGUARD_PROGRESS_FILE" || true
}

# ---------------------------------------------------------------------------
# Must run as root
# ---------------------------------------------------------------------------
if [[ $EUID -ne 0 ]]; then
  error "Please run as root: sudo bash install.sh"
fi

# One update, backup or restore at a time. The lock ends with this script.
STATE_DIR=/var/lib/classguard
mkdir -p "$STATE_DIR"
[[ ! -f "$STATE_DIR/restore/state" ]] || error "A restore is running. Wait until it has finished: systemctl status classguard-restore"
exec 9>"$STATE_DIR/lock"
flock -w 5 9 || error "Another update, backup or restore is running on this server. Try again when it has finished."

section "ClassGuard Install"
info "Working directory: $REPO_DIR"

# ---------------------------------------------------------------------------
# 0. Pull latest code — makes this script double as the update path too:
# re-running it on an existing install is the only thing needed to pick up
# new commits, no separate manual git pull/build/restart steps.
# Skipped (with a warning) if there are uncommitted local changes, so this
# never silently clobbers something an admin was editing by hand.
# ---------------------------------------------------------------------------
cd "$REPO_DIR"
progress download
if [[ -d .git ]]; then
  # This script always runs as root, but the repo is typically checked out
  # by whichever user cloned it — git refuses to touch a repo it doesn't
  # "own" unless that path is explicitly trusted, so grant it here rather
  # than make every admin hit this the first time the watcher (or they)
  # re-run install.sh as root. --system (not --global) since systemd's
  # update-watcher service runs root with no $HOME set, so a --global
  # write to ~/.gitconfig would be unreadable to git anyway.
  git config --system --add safe.directory "$REPO_DIR"
  section "Step 0 — Pull latest"
  BEFORE_REV=$(git rev-parse HEAD)
  # From the update channel chosen under System Updates. Says itself why it failed.
  bash "$REPO_DIR/infrastructure/update-watcher/download.sh" || exit 1
  if [[ "$BEFORE_REV" != "$(git rev-parse HEAD)" ]]; then
    # The download may have changed install.sh itself (this very file) on disk
    # out from under the running process. Bash doesn't re-read a script
    # file as it executes one -- it keeps reading from wherever its own
    # buffered position in the OLD file content left off, which after a
    # pull that changes the file's size/content corresponds to
    # arbitrary, wrong bytes in the NEW file. Concretely: this is exactly
    # what silently skipped every step after "Health check" on classguard2
    # the first time this ran post-pull -- it landed on the new file's
    # old byte offset instead of actually continuing in order. Re-exec
    # fresh so every step after this point is guaranteed to come from
    # the file that's actually on disk now, read from the start.
    info "Re-executing the updated install.sh"
    exec bash "$REPO_DIR/install.sh" "$@"
  fi
fi

# ---------------------------------------------------------------------------
# 1. System packages
# ---------------------------------------------------------------------------
progress prepare
section "Step 1 — System packages"
apt-get update -qq
apt-get install -y -qq curl ca-certificates gnupg lsb-release openssl iproute2 jq lvm2 e2fsprogs

# ---------------------------------------------------------------------------
# 1b. Disk expansion — claim any unallocated space in the root LVM VG.
# No-op if already fully expanded, so re-running install.sh after a VM disk
# resize (e.g. hypervisor allocates more storage) is all that's needed.
# ---------------------------------------------------------------------------
section "Step 1b — Disk expansion"
bash "$REPO_DIR/infrastructure/disk/expand-disk.sh" || warn "Disk expansion skipped or failed — check manually"

# ---------------------------------------------------------------------------
# 2. Docker Engine + Compose plugin
# ---------------------------------------------------------------------------
section "Step 2 — Docker Engine"

if command -v docker &>/dev/null; then
  info "Docker already installed: $(docker --version)"
else
  info "Installing Docker..."
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg \
    | gpg --dearmor -o /etc/apt/keyrings/docker.gpg
  chmod a+r /etc/apt/keyrings/docker.gpg

  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] \
    https://download.docker.com/linux/ubuntu $(lsb_release -cs) stable" \
    > /etc/apt/sources.list.d/docker.list

  apt-get update -qq
  apt-get install -y -qq docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin

  systemctl enable docker
  systemctl start docker
  info "Docker installed: $(docker --version)"
fi

# Verify compose plugin
if ! docker compose version &>/dev/null; then
  error "Docker Compose plugin not found. Install with: apt-get install docker-compose-plugin"
fi
info "Docker Compose: $(docker compose version)"

# ---------------------------------------------------------------------------
# 3. Add current SUDO_USER to docker group (so they can run docker without sudo)
# ---------------------------------------------------------------------------
section "Step 3 — Docker group"
REAL_USER="${SUDO_USER:-}"
if [[ -n "$REAL_USER" ]]; then
  usermod -aG docker "$REAL_USER"
  info "Added $REAL_USER to docker group (re-login to take effect)"
fi

# ---------------------------------------------------------------------------
# 4. Environment file
# ---------------------------------------------------------------------------
section "Step 4 — Environment (.env)"
cd "$REPO_DIR"

if [[ -f .env ]]; then
  info ".env already exists — skipping generation"
else
  info "No .env found — generating from template..."

  # Detect primary non-loopback IP. The `|| true` matters: under
  # set -euo pipefail, any failure in this pipeline (no default route yet,
  # `ip` missing, etc.) would otherwise kill the whole script right here,
  # before ever reaching the 127.0.0.1 fallback on the next line.
  SERVER_IP=$(ip route get 1.1.1.1 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="src") print $(i+1)}' | head -1) || true
  SERVER_IP="${SERVER_IP:-127.0.0.1}"
  info "Detected server IP: $SERVER_IP"

  DB_PASS=$(openssl rand -base64 32 | tr -dc 'A-Za-z0-9' | head -c 32)
  JWT_SEC=$(openssl rand -base64 64 | tr -dc 'A-Za-z0-9' | head -c 64)
  INT_SEC=$(openssl rand -base64 32 | tr -dc 'A-Za-z0-9' | head -c 32)

  cat > .env <<EOF
# Generated by install.sh on $(date -u +"%Y-%m-%dT%H:%M:%SZ")
# Edit this file to configure ClassGuard.

NODE_ENV=production
PORT=3001
APP_URL=http://${SERVER_IP}
FRONTEND_URL=http://${SERVER_IP}

# Database
DB_PASSWORD=${DB_PASS}
DATABASE_URL=postgresql://classguard:${DB_PASS}@postgres:5432/classguard

# Redis
REDIS_URL=redis://redis:6379

# JWT
JWT_SECRET=${JWT_SEC}
JWT_EXPIRES_IN=8h

# Internal API secret (DNS engine → API)
INTERNAL_SECRET=${INT_SEC}

# Host/IP this server answers on — admin UI (frontend) and the DNS listener
# both bind here. Detected automatically above; if this box has multiple
# NICs and picked the wrong one, edit both lines and re-run
# "docker compose up -d frontend dns".
CLASSGUARD_HOST=${SERVER_IP}
DNS_BIND_IP=${SERVER_IP}

# DNS engine
DNS_UPSTREAM_PRIMARY=1.1.1.1
DNS_UPSTREAM_SECONDARY=8.8.8.8
DNS_BLOCK_PAGE_IP=${SERVER_IP}
BACKEND_URL=http://api:3001

# Kea DHCP
KEA_CONTROL_AGENT_URL=http://kea:8000

# HA / multi-node
NODE_ID=$(hostname)
NODE_ROLE=primary
RUN_CRON_JOBS=true

# Google Workspace (configure via Settings page after first login)
# GOOGLE_CLIENT_ID=
# GOOGLE_CLIENT_SECRET=
# GOOGLE_REDIRECT_URI=http://${SERVER_IP}/api/v1/auth/google/callback
# GOOGLE_WORKSPACE_DOMAIN=
# GOOGLE_SERVICE_ACCOUNT_KEY_PATH=
# SUPERADMIN_EMAIL=
EOF

  chmod 600 .env
  info ".env created with auto-generated secrets"
  warn "DB password and JWT secret are stored in .env — keep this file private"
fi

# An older .env can lack the address this server answers on. Keep the one it
# uses now, and only look for it when nothing runs yet.
for entry in CLASSGUARD_HOST:classguard-postgres DNS_BIND_IP:classguard-dns; do
  name="${entry%%:*}"
  grep -q "^${name}=." .env && continue
  address=$(docker inspect -f '{{range .HostConfig.PortBindings}}{{range .}}{{println .HostIp}}{{end}}{{end}}' "${entry#*:}" 2>/dev/null | grep -m1 . || true)
  [[ -n "$address" ]] || address=$(ip route get 1.1.1.1 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="src") print $(i+1)}' | head -1) || true
  sed -i "/^${name}=/d" .env
  printf '\n%s=%s\n' "$name" "${address:-127.0.0.1}" >> .env
  info "Added $name to .env: ${address:-127.0.0.1}"
done

# Source DB_PASSWORD for use below. Same set -e trap as NODE_ROLE below: a
# failed grep inside an assignment substitution exits the script silently,
# so check it explicitly and fail with a message instead.
DB_PASSWORD=$(grep '^DB_PASSWORD=' .env | cut -d= -f2- || true)
[[ -n "$DB_PASSWORD" ]] || error "DB_PASSWORD missing from .env — cannot continue"

# ---------------------------------------------------------------------------
# 4b. Restore point — a copy of the database and the version it belongs to, so
# this update can be taken back under Backup & Restore. Made before anything
# changes; without one the update stops here. Skipped on a new install, on a
# standby, and when the installed version is run again.
# ---------------------------------------------------------------------------
progress backup
section "Step 4b — Restore point"
if [[ -n "${CLASSGUARD_SKIP_RESTORE_POINT:-}" ]]; then
  warn "Skipped, because CLASSGUARD_SKIP_RESTORE_POINT is set. This update can't be taken back."
elif [[ -z "$(docker ps -aq --filter name='^classguard-postgres$')" ]]; then
  info "New install, nothing to save yet"
else
  docker start classguard-postgres >/dev/null
  PG_UP=false
  for _ in $(seq 1 30); do
    if timeout 5 docker exec classguard-postgres pg_isready -q -U classguard; then PG_UP=true; break; fi
    sleep 2
  done
  [[ "$PG_UP" == "true" ]] || error "The database isn't running, so no restore point could be made. Fix it first (docker logs classguard-postgres), or update without one: sudo CLASSGUARD_SKIP_RESTORE_POINT=1 bash install.sh"
  CLASSGUARD_LOCKED=1 CLASSGUARD_DIR="$REPO_DIR" bash "$REPO_DIR/infrastructure/restore-points/restore-points.sh" before-update \
    || error "Not updated: $(cat "$STATE_DIR/restore/error" 2>/dev/null || echo 'the restore point could not be made')"
fi

# ---------------------------------------------------------------------------
# 5. Build and start the stack
# ---------------------------------------------------------------------------
progress build
section "Step 5 — Build containers"
info "Building all containers (this takes a few minutes on first run)..."
docker compose build --parallel

progress database
section "Step 6 — Start services"
# The download can put a new pg_hba.conf in place, while the running database has
# the old one open. Servers that copy this one's database stay in the list.
PG_HBA=infrastructure/postgres/pg_hba.conf
while IFS= read -r line; do
  grep -qxF "$line" "$PG_HBA" || echo "$line" >> "$PG_HBA"
done < <(timeout 10 docker exec classguard-postgres grep '^hostssl replication replicator ' /etc/postgresql/pg_hba.conf 2>/dev/null || true)
info "Starting postgres and redis first..."
timeout 60 docker compose up -d postgres redis || error "docker compose up -d postgres redis timed out after 60s — check: docker compose logs postgres"

# On a brand new volume, TimescaleDB auto-tunes itself and restarts once
# during its very first init (separate from our own db-init script) — a
# bare `pg_isready` can catch it ready during that restart's brief window
# and falsely report success right before it bounces. `--wait` polls the
# real Compose healthcheck (which needs several consecutive successful
# checks, not just one) so it rides out that blip correctly. Also
# `timeout`-wrapped on top of `--wait`'s own bound — `--wait` bounds how long
# it waits on the *container's* healthcheck, not how long the `docker compose`
# CLI call itself can hang talking to a slow/contended daemon.
info "Waiting for postgres to be healthy..."
if ! timeout 120 docker compose up -d --wait postgres redis; then
  error "PostgreSQL/Redis did not become healthy in time — check: docker compose logs postgres"
fi
# Opened again only when it isn't the same file any more.
if [[ "$(timeout 10 docker exec classguard-postgres stat -c %i /etc/postgresql/pg_hba.conf)" != "$(stat -c %i "$PG_HBA")" ]]; then
  timeout 60 docker compose restart postgres
  timeout 120 docker compose up -d --wait postgres || error "PostgreSQL did not come back after a restart — check: docker compose logs postgres"
fi
info "PostgreSQL is ready"

# ---------------------------------------------------------------------------
# Ensure Postgres SSL is enabled so replication and join credential exchange
# are always encrypted.  ssl=on is a postmaster parameter — needs a full
# restart to take effect, done here once, transparently.
#
# Every `docker`/`docker compose` call in this section is `timeout`-wrapped
# with a clear before/after `info` marker. This isn't defensive paranoia —
# on the primary node's own real update history, the automated run has
# repeatedly died with ZERO captured error, silently, somewhere in this
# script, with no way to tell which command was actually stuck (see
# infrastructure/update-watcher/update-watcher.sh's comments). A hang here
# now fails loudly with "X timed out after Ns" naming the exact command,
# instead of leaving a truncated log and no clue.
# ---------------------------------------------------------------------------
info "Checking Postgres SSL status..."
SSL_STATUS=$(timeout 30 docker exec classguard-postgres psql -U classguard classguard -tAc "SHOW ssl;" 2>/dev/null | tr -d '[:space:]' || echo "unknown")
if [[ "$SSL_STATUS" != "on" ]]; then
  info "Enabling Postgres SSL (one-time setup — requires a brief restart)..."
  # Generate cert on the host (the Postgres image doesn't include openssl)
  # and copy into the data volume.
  openssl req -new -x509 -days 3650 -nodes \
    -subj '/CN=classguard-postgres' \
    -keyout /tmp/pg-server.key \
    -out /tmp/pg-server.crt >/dev/null 2>&1
  timeout 30 docker cp /tmp/pg-server.key classguard-postgres:/var/lib/postgresql/data/server.key
  timeout 30 docker cp /tmp/pg-server.crt classguard-postgres:/var/lib/postgresql/data/server.crt
  rm -f /tmp/pg-server.key /tmp/pg-server.crt
  timeout 30 docker exec classguard-postgres bash -c "
    chown postgres:postgres /var/lib/postgresql/data/server.key /var/lib/postgresql/data/server.crt
    chmod 600 /var/lib/postgresql/data/server.key /var/lib/postgresql/data/server.crt
    if grep -q '^#ssl = off' /var/lib/postgresql/data/postgresql.conf 2>/dev/null; then
      sed -i 's/^#ssl = off/ssl = on/' /var/lib/postgresql/data/postgresql.conf
    elif ! grep -q '^ssl ' /var/lib/postgresql/data/postgresql.conf 2>/dev/null; then
      echo 'ssl = on' >> /var/lib/postgresql/data/postgresql.conf
    fi
  "
  timeout 30 docker compose restart postgres
  info "Waiting for Postgres to restart with SSL..."
  SSL_WAIT_OK=false
  for i in $(seq 1 60); do
    if timeout 5 docker exec classguard-postgres pg_isready -U classguard >/dev/null 2>&1; then
      SSL_WAIT_OK=true
      break
    fi
    sleep 1
  done
  [[ "$SSL_WAIT_OK" == "true" ]] || error "Postgres did not come back up within 60s after enabling SSL — check: docker compose logs postgres"
  info "Postgres SSL enabled"
fi

# A .env from before HA support has no NODE_ROLE line. grep then exits 1,
# and under set -euo pipefail a failed command substitution in an assignment
# kills the whole script with no output at all — the update just dies right
# after "Checking Postgres SSL status..." with nothing in the log. Fall back
# to primary, which is what the backend (config.js) and docker-compose both
# already default to when the variable is unset.
NODE_ROLE_CURRENT=$(grep '^NODE_ROLE=' .env | cut -d= -f2- || true)
if [[ -z "$NODE_ROLE_CURRENT" ]]; then
  warn "NODE_ROLE missing from .env — assuming primary (matches the runtime default)"
  NODE_ROLE_CURRENT=primary
fi

# ---------------------------------------------------------------------------
# Backfill nginx-hostname variables from the cluster database. A .env from
# before HA/TLS support (or restored from an old backup — the same class of
# problem as the missing NODE_ROLE above) can lack VRRP_VIP and/or
# CLASSGUARD_DOMAIN. The frontend bakes both into nginx's server_name at
# container start; when they're missing, any visit via the floating IP or
# the public domain doesn't match the admin SPA and falls through to the
# default_server DNS sinkhole — "Site Blocked" where the login page should
# be, on whichever node holds the VIP. Both values already live in the
# replicated database (readable on a standby too), so derive them here.
# Only ever fills a MISSING/empty value — a deliberately set one is kept.
# On a fresh install these tables don't exist yet; the guarded psql just
# returns empty and this is a no-op.
env_backfill() {
  local key="$1" value="$2" source_label="$3"
  [[ -n "$value" ]] || return 0
  # These values come from the database and this function runs as root
  # during unattended updates — treat them strictly as data. The VIP is
  # rendered by Postgres's host() over an inet column so it's an IP by
  # construction, but the TLS domain is free text a superadmin can set via
  # the API (and either could arrive via a restored/tampered backup), so:
  # (1) allowlist hostname/IP characters only, and (2) never splice the
  # value into a sed/shell program — the rewrite below only ever passes it
  # to printf as an argument.
  if ! [[ "$value" =~ ^[A-Za-z0-9.-]+$ ]]; then
    warn "Refusing to backfill ${key} from ${source_label}: value contains unexpected characters"
    return 0
  fi
  local current
  current=$(grep "^${key}=" .env | cut -d= -f2- || true)
  [[ -z "$current" ]] || return 0
  local tmp
  tmp=$(mktemp .env.backfill.XXXXXX)
  grep -v "^${key}=" .env > "$tmp" || true   # drop an empty KEY= line if present
  printf '%s=%s\n' "$key" "$value" >> "$tmp"
  chmod --reference=.env "$tmp"
  chown --reference=.env "$tmp"
  mv "$tmp" .env
  info "Backfilled ${key}=${value} into .env (from ${source_label})"
}
VIP_FROM_DB=$(timeout 30 docker exec classguard-postgres psql -U classguard classguard -tAc \
  "SELECT host(vip_address) FROM radius_ha_config WHERE vip_address IS NOT NULL LIMIT 1;" 2>/dev/null | tr -d '[:space:]' || true)
DOMAIN_FROM_DB=$(timeout 30 docker exec classguard-postgres psql -U classguard classguard -tAc \
  "SELECT domain FROM tls_config WHERE domain IS NOT NULL AND domain <> '' LIMIT 1;" 2>/dev/null | tr -d '[:space:]' || true)
env_backfill VRRP_VIP "$VIP_FROM_DB" "radius_ha_config.vip_address"
env_backfill CLASSGUARD_DOMAIN "$DOMAIN_FROM_DB" "tls_config.domain"

# Standbys have a read-only streaming replica — migrations would fail with
# "cannot execute ... on a read-only transaction". Schema is already in sync
# via replication from the primary; skip migrations here.
if [[ "$NODE_ROLE_CURRENT" == "standby" ]]; then
  info "NODE_ROLE=standby — skipping migrations (replica is read-only, schema synced via replication)"
else
  info "Running database migrations..."
  timeout 300 docker compose run --rm migrate || error "Migrations timed out or failed after 300s — check: docker compose logs migrate"
  # A standby that hasn't followed an earlier restore yet should now follow this
  # update instead.
  timeout 30 docker exec classguard-postgres psql -q -U classguard classguard -c "DELETE FROM settings WHERE key = 'restored_code'" || true
  # A new server starts on the channel it was cloned from, and the page shows it.
  case "$(git rev-parse --abbrev-ref '@{u}' 2>/dev/null || true)" in
    origin/main)    CHANNEL=stable ;;
    origin/dev) CHANNEL=development ;;
    *)              CHANNEL="" ;;
  esac
  [[ -z "$CHANNEL" ]] || timeout 30 docker exec classguard-postgres psql -q -U classguard classguard -c \
    "INSERT INTO settings (key, value) VALUES ('update_channel', '$CHANNEL') ON CONFLICT (key) DO NOTHING" || true
  info "Migrations step finished"
fi

progress restart
info "Starting remaining services..."
# A standby's Postgres is read-only, so only bring up the services that are
# actually safe/useful there. Kea is one of them: it keeps its DHCP leases in a
# file and takes over when the primary stops answering.
# --remove-orphans clears any container a previous half-finished run left
# behind — e.g. a renamed '<hash>_classguard-postgres' leftover from a
# recreate that was killed between rename and start. Only ever removes
# containers with no matching service in the compose file, so every real
# service (kea included) is untouched.
STANDBY_SERVICES=(redis api dns frontend kea)
# It can only sign the extension once this server has the key, see Step 7c.
if grep -q '^EXTENSION_SIGNING_KEY=.' .env; then STANDBY_SERVICES+=(extension-builder); fi
if [[ "$NODE_ROLE_CURRENT" == "standby" ]]; then
  info "NODE_ROLE=standby — starting only: ${STANDBY_SERVICES[*]}"
  timeout 180 docker compose up -d --remove-orphans "${STANDBY_SERVICES[@]}" || error "docker compose up -d timed out after 180s — check: docker compose ps / docker compose logs"
else
  timeout 180 docker compose up -d --remove-orphans || error "docker compose up -d timed out after 180s — check: docker compose ps / docker compose logs"
fi
info "Remaining services started"

# ---------------------------------------------------------------------------
# 6. Wait for API to be healthy
# ---------------------------------------------------------------------------
progress check
section "Step 7 — Health check"
info "Waiting for API to be healthy..."
for i in $(seq 1 40); do
  if docker compose exec -T api wget -qO- http://localhost:3001/health &>/dev/null 2>&1; then
    info "API is healthy"
    break
  fi
  if [[ $i -eq 40 ]]; then
    warn "API health check timed out — check logs with: docker compose logs api"
    break
  fi
  sleep 3
done

# ---------------------------------------------------------------------------
# Step 7b — Verify the database survived the update. A container recreate that
# half-completes (killed between 'create' and 'start') can leave Postgres down
# while the rest of this script keeps going, so an update must not report
# success with the database unhealthy. Reconcile once (starts a stuck 'Created'
# container, clears orphans), then require pg_isready — a failed run that names
# the problem beats a node silently left degraded but marked "updated".
# pg_isready works on a standby too (a replica still accepts connections).
# ---------------------------------------------------------------------------
section "Step 7b — Verify database"
if ! timeout 15 docker exec classguard-postgres pg_isready -U classguard >/dev/null 2>&1; then
  warn "Postgres not accepting connections after the update — reconciling containers once..."
  # Reconcile the same service set this role brought up above.
  if [[ "$NODE_ROLE_CURRENT" == "standby" ]]; then
    timeout 180 docker compose up -d --remove-orphans "${STANDBY_SERVICES[@]}" || true
  else
    timeout 180 docker compose up -d --remove-orphans || true
  fi
  DB_OK=false
  for i in $(seq 1 20); do
    if timeout 5 docker exec classguard-postgres pg_isready -U classguard >/dev/null 2>&1; then
      DB_OK=true
      break
    fi
    sleep 3
  done
  [[ "$DB_OK" == "true" ]] || error "Postgres still not accepting connections after reconcile — node left degraded, check: docker compose ps / docker compose logs postgres"
  info "Postgres recovered after reconcile"
else
  info "Database verified healthy"
fi

# An update goes to the next server only when this one reports success, so DNS
# has to work here before the other servers stop theirs.
DNS_OK=false
for i in $(seq 1 30); do
  if timeout 10 docker compose exec -T dns wget -qO- http://localhost:3053/health &>/dev/null; then
    DNS_OK=true
    info "DNS is healthy"
    break
  fi
  sleep 3
done
if [[ "$DNS_OK" != "true" ]]; then
  [[ -z "${CLASSGUARD_PROGRESS_FILE:-}" ]] || error "DNS did not start after the update — check: docker compose logs dns"
  warn "DNS health check timed out — check logs with: docker compose logs dns"
fi

# A standby's database copy has to prove it comes from the primary, not only be
# encrypted. Tried out first, so that it can't interrupt the copy.
if [[ "$NODE_ROLE_CURRENT" == "standby" ]]; then
  CONNINFO=$(timeout 30 docker exec classguard-postgres psql -U classguard classguard -XtAc "SHOW primary_conninfo" 2>/dev/null || true)
  if [[ -n "$CONNINFO" && "$CONNINFO" != *channel_binding=require* ]]; then
    NEW_CONNINFO="$(sed -E 's/ *(channel_binding|sslmode)=[^ ]*//g' <<< "$CONNINFO") sslmode=require channel_binding=require"
    if timeout 30 docker exec -e PGCONNECT_TIMEOUT=10 classguard-postgres psql "$NEW_CONNINFO replication=true" -XtAc "IDENTIFY_SYSTEM" >/dev/null 2>&1 \
      && timeout 30 docker exec -i classguard-postgres psql -U classguard classguard -Xq -v ON_ERROR_STOP=1 -v c="$NEW_CONNINFO" >/dev/null 2>&1 <<'SQL'
ALTER SYSTEM SET primary_conninfo = :'c';
SELECT pg_reload_conf();
SQL
    then
      info "The database copy now checks that it comes from the primary"
    else
      warn "The database copy is encrypted, but doesn't check yet that it comes from the primary. The next update tries again."
    fi
  fi
fi

# ---------------------------------------------------------------------------
# Step 7c — The key that signs the Chrome extension. A new server makes its own,
# and a standby without it gets the primary's. The update watcher tries again
# every minute, so nothing here stops an install.
# ---------------------------------------------------------------------------
section "Step 7c — Chrome extension key"
CLASSGUARD_LOCKED=1 CLASSGUARD_DIR="$REPO_DIR" bash "$REPO_DIR/infrastructure/extension-key/sync-extension-key.sh" \
  || warn "The extension key isn't set up yet. ClassGuard tries again every minute."

# What the running containers were built from, for the next restore point.
[[ ! -d .git ]] || git rev-parse HEAD > "$STATE_DIR/installed-commit"

SERVER_IP=$(grep '^APP_URL=' .env | cut -d= -f2- | sed 's|http://||;s|https://||' | cut -d/ -f1) || true
SERVER_IP="${SERVER_IP:-this-server}"

# ---------------------------------------------------------------------------
# 8. Firewall — installs ufw + fail2ban if missing and brings ufw to the
# correct rule set for whichever role this node has (see GET
# /ha/firewall-rules and infrastructure/firewall/sync-ufw.sh). Runs again
# every minute via the update-watcher below, so a node that later joins or
# leaves the cluster keeps the Postgres peer-allow list current without
# anyone re-running install.sh by hand.
# ---------------------------------------------------------------------------
progress finish
section "Step 8 — Firewall"
bash "$REPO_DIR/infrastructure/firewall/sync-ufw.sh" || warn "Firewall sync failed — check manually with: ufw status verbose"
info "ufw + fail2ban configured for this node's role"

# ---------------------------------------------------------------------------
# 8b/8c/8d. VRRP (keepalived), NTP server (chrony), and FreeRADIUS — all
# three no-op entirely unless an admin has actually configured a VIP /
# turned the NTP server feature on / turned on track_freeradius, same
# opt-in reasoning as the firewall step above. Re-run every minute by the
# update-watcher so cluster/config changes propagate without anyone
# re-running install.sh by hand.
# ---------------------------------------------------------------------------
section "Step 8b — VRRP / keepalived"
bash "$REPO_DIR/infrastructure/keepalived/sync-keepalived.sh" || warn "keepalived sync failed — check manually with: systemctl status keepalived"

section "Step 8c — NTP server (chrony)"
bash "$REPO_DIR/infrastructure/chrony/sync-chrony.sh" || warn "chrony sync failed — check manually with: systemctl status chrony"

section "Step 8d — FreeRADIUS"
bash "$REPO_DIR/infrastructure/freeradius/sync-freeradius.sh" || warn "FreeRADIUS sync failed — check manually with: systemctl status freeradius"

section "Step 8e — Zabbix agent"
bash "$REPO_DIR/infrastructure/zabbix/sync-zabbix-agent.sh" || warn "Zabbix agent sync failed — check manually with: systemctl status zabbix-agent2"

# ---------------------------------------------------------------------------
# 9. Scheduled-update watcher — installed once, idempotent on re-run.
# Polls this node's own API every minute for an admin-scheduled update
# (System Updates page) and runs this exact install.sh again once
# the scheduled time arrives, so a maintenance window can be picked in the
# UI instead of someone having to be on a terminal at a specific time.
# ---------------------------------------------------------------------------
section "Step 9 — Scheduled-update watcher"
cp "$REPO_DIR/infrastructure/update-watcher/classguard-update-watcher.service" /etc/systemd/system/
cp "$REPO_DIR/infrastructure/update-watcher/classguard-update-watcher.timer"   /etc/systemd/system/
chmod +x "$REPO_DIR/infrastructure/update-watcher/update-watcher.sh"
systemctl daemon-reload
systemctl enable --now classguard-update-watcher.timer
info "Update watcher installed — checks every minute for an admin-scheduled update"

# ---------------------------------------------------------------------------
# Done
# ---------------------------------------------------------------------------
section "ClassGuard is running!"
echo ""
echo -e "  Web interface:  ${GREEN}http://${SERVER_IP}${NC}"
echo -e "  API health:     ${GREEN}http://${SERVER_IP}/api/v1/auth/setup-status${NC}"
echo ""
echo "  First login:"
echo "  → Open http://${SERVER_IP} in your browser"
echo "  → You will be redirected to the setup wizard to create your admin account"
echo ""
echo "  Useful commands:"
echo "    docker compose ps                  # check container status"
echo "    docker compose logs -f api         # stream API logs"
echo "    docker compose logs -f frontend    # stream frontend logs"
echo "    docker compose down                # stop everything"
echo "    docker compose up -d               # start everything"
echo "    docker compose run --rm migrate    # re-run migrations"
echo ""
echo "  DNS filtering:"
echo "    Point your DHCP server's DNS option to $(grep '^DNS_BLOCK_PAGE_IP=' .env | cut -d= -f2-) (this server)"
echo ""
