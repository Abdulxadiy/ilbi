#!/usr/bin/env bash
# Nightly encrypted backup, started over SSH by .github/workflows/data-backup.yml.
# Waits for a running deployment (up to 30 minutes), makes the backup with
# ops/backup.sh (the writer services pause for a minute or two), removes the
# archives the retention policy no longer keeps and prints one JSON line.
# Exit 75 means the server stayed busy; any other non-zero exit is a failure.
set -euo pipefail
cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/.."
backups=${ILBI_BACKUP_DIR:-/srv/ilbi-backups}

exec 9>.operations.lock
if ! flock -w "${ILBI_BACKUP_LOCK_WAIT:-1800}" 9; then
    echo 'Another deployment or backup is still running.' >&2
    exit 75
fi
# shellcheck source=ops/backup.sh
source ./ops/backup.sh
made=$(backup_data)
result=$(printf '%s\n' "$made" | grep '^{' | tail -n 1 || true)
if [[ -z "$result" ]]; then
    echo 'The backup tool printed no result.' >&2
    exit 1
fi
python3 ops/backup_retention.py dir "$backups" --apply --backup-result "$result"
