# Personal OS — Phase 1 (Modular Monorepo PWA)

Persönliches, selbstgehostetes **Personal OS** (Web-App / installierbare PWA) für **24/7-Betrieb in Docker** auf einem **Hetzner-Cloud-Server (via Tailscale)** sowie kompatibel mit **ARM64 / Raspberry Pi** — optimiert für **Desktop-PC** und **Samsung Galaxy Tab S8** (inkl. Split-Screen-Modus).

---

## 1. Architektur & Verzeichnisstruktur

```text
personal-os/
├── docker-compose.yml          # Startet Frontend (Nginx) + Backend (FastAPI)
├── update.sh                   # Sicheres Update-Skript (Backup + git pull + Docker Rebuild)
├── .env.example                # Optionale Port-/Zeitzonen-Konfiguration
├── data/                       # STRIKT GETRENNTES DATEN-VOLUME (niemals im Image!)
│   ├── personal_os.db          # Persistente SQLite-Datenbank (WAL-Modus)
│   └── backups/                # Manuelle & nächtliche automatische SQLite-Backups
├── backend/
│   ├── Dockerfile              # Python 3.12-slim (x86_64 & ARM64 / Raspberry Pi kompatibel)
│   ├── requirements.txt
│   └── app/
│       ├── main.py             # FastAPI Entry + Lifespan + Nacht-Backup-Scheduler
│       ├── config.py           # Pfade, Zeitzone & Gemini-Preistabelle (€ / 1M Tokens)
│       ├── database.py         # SQLAlchemy Engine + SQLite WAL-Pragmas
│       ├── models.py           # Tabellen: chats, messages, calendar_events, settings, api_usage
│       ├── schemas.py          # Pydantic v2 Request/Response Schemas
│       ├── services/           # Kapselung: Gemini SDK, Kalender-Logik, Online-Backup, Settings
│       └── routers/            # Modulare API-Endpunkte (/api/system, /chat, /calendar, /settings, /backup)
└── frontend/
    ├── Dockerfile              # Multi-Stage Build (Node 22 -> Nginx 1.27 Alpine)
    ├── nginx.conf              # SPA-Hosting + SSE-fähiger Reverse-Proxy auf /api/
    ├── public/                 # PWA Manifest, Icon & Network-First Service Worker
    └── src/
        ├── context/AppContext.tsx
        ├── services/           # REST/SSE API-Client & Browser-localStorage-Store
        └── components/
            ├── layout/         # TopBar, einklappbare Sidebar, BottomStatusBar, BrightnessLayer
            └── tabs/           # Eigenständige Module für Chat, Kalender, Einstellungen + Phase-2-Tabs
```

---

## 2. Deployment auf Hetzner Cloud (mit Tailscale) oder Raspberry Pi

```bash
# 1. Repository auf den Server klonen
git clone <DEIN-REPO-URL> personal-os
cd personal-os

# 2. Optional: .env anlegen (Standard-Port ist 8080)
cp .env.example .env

# 3. Container bauen & im Hintergrund starten
docker compose up -d --build
```

Anschließend erreichst du dein Personal OS direkt über deine Tailscale-IP oder MagicDNS:
- **Web-App / PWA:** `http://<TAILSCALE-IP>:8080`
- *(Tipp für HTTPS & PWA-Vollbild auf dem Galaxy Tab S8)*: `sudo tailscale serve --bg 8080` aktiviert automatisch ein gültiges Let's-Encrypt-Zertifikat auf deiner `*.ts.net`-Domain!

### Erste Schritte in der App
1. Öffne links unten **Einstellungen → API & Dienste**.
2. Trage deinen **Google Gemini API Key** ein, klicke auf **Testen** und anschließend auf **API & Dienste speichern**.

---

## 3. Sichere Code-Updates ohne Datenverlust

```bash
chmod +x update.sh
./update.sh
```

`update.sh` erstellt vor jedem Update automatisch eine konsistente Sicherheitskopie von `./data/personal_os.db` unter `./data/backups/`, zieht den neuesten Git-Stand und baut die Container ohne Volume-Löschung neu.
