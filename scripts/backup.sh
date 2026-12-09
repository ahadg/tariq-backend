#!/usr/bin/env sh
# Nightly Postgres backup, sent off the server with restic.
# Cron on the VPS (03:15 every night):
#   15 3 * * * cd /opt/tariq-backend && ./scripts/backup.sh >> /var/log/tariq-backup.log 2>&1
# Redis is not backed up: it only holds data the server can rebuild.
set -eu
cd "$(dirname "$0")/.."
set -a; . ./.env; set +a

DIR=./backups
FILE="$DIR/tariq-$(date -u +%Y%m%dT%H%M%SZ).dump"
mkdir -p "$DIR"

docker compose exec -T postgres pg_dump -U tariq -d tariq -Fc > "$FILE"
echo "dumped $(du -h "$FILE" | cut -f1) to $FILE"

restic snapshots >/dev/null 2>&1 || restic init
restic backup "$FILE" --tag tariq-db
restic forget --tag tariq-db --keep-daily 7 --keep-weekly 4 --keep-monthly 6 --prune

# Keep only the last 3 dumps on the server itself.
ls -1t "$DIR"/tariq-*.dump | tail -n +4 | xargs -r rm -f
