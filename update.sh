#!/usr/bin/env bash
# ==============================================================================
# Personal OS - Sicheres Update-Skript (Hetzner Cloud / Raspberry Pi)
# Aktualisiert Code & Docker-Container OHNE Datenverlust in ./data/personal_os.db
# ==============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

echo "=================================================="
echo " Personal OS - Sicheres System-Update starten"
echo "=================================================="

# 1. Datenverzeichnisse sicherstellen
mkdir -p ./data/backups

# 2. Sicherheitskopie der SQLite-Datenbank VOR dem Update anlegen
DB_FILE="./data/personal_os.db"
if [ -f "$DB_FILE" ]; then
    TIMESTAMP="$(date +%Y%m%d_%H%M%S)"
    BACKUP_FILE="./data/backups/pre_update_${TIMESTAMP}.db"
    echo "[1/4] Erstelle Sicherheits-Backup der Datenbank: ${BACKUP_FILE}"
    if command -v sqlite3 >/dev/null 2>&1; then
        sqlite3 "$DB_FILE" ".backup '${BACKUP_FILE}'"
    else
        cp "$DB_FILE" "$BACKUP_FILE"
    fi
else
    echo "[1/4] Noch keine bestehende Datenbank gefunden (Erstinstallation)."
fi

# 3. Neuesten Code via Git beziehen
echo "[2/4] Hole aktuelle Änderungen aus dem Git-Repository..."
if [ -d ".git" ]; then
    git pull --ff-only
else
    echo "      Hinweis: Kein .git-Verzeichnis gefunden, überspringe git pull."
fi

# 4. Container neu bauen und ohne Volume-Löschung neu starten (NIEMALS -v verwenden!)
echo "[3/4] Baue und starte Docker-Container neu..."
docker compose up -d --build --remove-orphans

# 5. Verwaiste Build-Images aufräumen (spart Speicher auf Hetzner & Raspberry Pi)
echo "[4/4] Bereinige alte Docker-Build-Images..."
docker image prune -f >/dev/null 2>&1 || true

APP_PORT_VAL="${APP_PORT:-8080}"
if [ -f ".env" ]; then
    ENV_PORT="$(grep -E '^APP_PORT=' .env | cut -d'=' -f2 | tr -d '[:space:]' || true)"
    if [ -n "$ENV_PORT" ]; then
        APP_PORT_VAL="$ENV_PORT"
    fi
fi

echo "=================================================="
echo " Update erfolgreich abgeschlossen!"
echo " Datenbank-Pfad : ./data/personal_os.db (unverändert)"
echo " Web-Oberfläche : http://localhost:${APP_PORT_VAL}"
echo "=================================================="
