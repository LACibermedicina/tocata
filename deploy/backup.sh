#!/bin/sh
# Tocata — backup do banco SQLite e uploads (cron diário criado pelo setup-vps.sh). Mantém 14 dias.
#   DATA_DIR=/var/lib/tocata BACKUP_DIR=/var/backups/tocata/producao sh deploy/backup.sh
set -eu
DATA_DIR="${DATA_DIR:-/var/lib/tocata}"; BACKUP_DIR="${BACKUP_DIR:-/var/backups/tocata}"
mkdir -p "$BACKUP_DIR"; chmod 700 "$BACKUP_DIR"
STAMP="$(date +%Y%m%d-%H%M%S)"
[ -f "$DATA_DIR/tocata.db" ] && sqlite3 "$DATA_DIR/tocata.db" ".backup '$BACKUP_DIR/tocata-$STAMP.db'"
[ -d "$DATA_DIR/uploads" ] && tar -czf "$BACKUP_DIR/uploads-$STAMP.tgz" -C "$DATA_DIR" uploads
find "$BACKUP_DIR" -type f \( -name 'tocata-*.db' -o -name 'uploads-*.tgz' \) -mtime +14 -delete
echo "backup ok: $BACKUP_DIR ($STAMP)"
