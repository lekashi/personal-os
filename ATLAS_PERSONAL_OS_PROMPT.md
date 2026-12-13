# Master-Prompt & Projekt-Spezifikation: Personal OS („Atlas“)

> **Hinweis zum Teilen:** Diese Datei beschreibt das komplette **Personal OS („Atlas“)** — inklusive Architektur, Tech-Stack, aller implementierten Module (Phase 1–3 + Upgrades), gelöster Bugs sowie dem aktuellen **Gmail-SMTP-Problem im Docker-Container** samt Lösungsansatz und Testbefehlen. Sie kann direkt an einen Freund geschickt oder 1:1 als Master-Prompt in einen AI-Coding-Assistenten gegeben werden.

---

## 1. Projektziel & Einsatzumgebung

**Atlas** ist ein persönliches „Personal OS“ (Web-App / PWA), das:
- **24/7 in Docker** auf einem **Hetzner-Cloud-Server** läuft (abgesichert über **Tailscale** / `tailscale serve` für HTTPS) und langfristig optional auf einem **Raspberry Pi** betrieben werden kann.
- **Responsiv** für **Desktop-PC (Windows)** und **Samsung Galaxy Tab S8** (inkl. S-Pen / Samsung Notes Uploads und Tablet-Sidebar) optimiert ist.
- **Code & Daten strikt trennt**, sodass Updates via `git pull && docker compose up -d --build` (oder `./update.sh`) niemals Nutzerdaten, Datenbankeinträge oder gespeicherte API-Keys löschen.

---

## 2. Architektur & Tech-Stack

### Monorepo-Struktur (`personal-os/`)
```text
personal-os/
├── docker-compose.yml          # Frontend (Nginx) + Backend (FastAPI), Volume ./data:/data
├── update.sh                   # Sicheres Update-Skript (Git Pull + Docker Rebuild ohne Datenverlust)
├── .env.example
├── data/
│   ├── personal_os.db          # Persistente SQLite-Datenbank (Docker-Volume)
│   └── backups/                # Manuelle & automatische Nacht-Backups
├── backend/
│   ├── Dockerfile              # Python 3.12-slim + tzdata + ca-certificates
│   ├── requirements.txt        # fastapi, uvicorn, sqlalchemy, pydantic, google-genai>=1.10.0, pypdf, httpx, certifi
│   └── app/
│       ├── main.py             # FastAPI App + Lifespan (Migrationen, Backup- & IMAP-Worker)
│       ├── config.py           # Konfiguration & Modell-Defaults
│       ├── database.py         # SQLite-Engine & Session-Handling
│       ├── models.py           # SQLAlchemy-Tabellen
│       ├── migrations.py       # Sichere In-Place-Migrationen ohne Datenverlust
│       ├── schemas.py          # Pydantic-Schemas
│       ├── services/           # settings, gemini, calendar, backup, drive, study, context, memory, email
│       └── routers/            # system, settings, chat, calendar, backup, drive, study, briefing, memory, voice, email
└── frontend/
    ├── Dockerfile              # Multi-Stage Vite Build -> Nginx
    ├── nginx.conf              # Reverse Proxy (/api -> backend), SSE, WebSocket, 200MB Upload-Limit
    ├── package.json            # React, TypeScript, Vite, Tailwind CSS, Lucide Icons, KaTeX
    └── src/
        ├── App.tsx             # Master-Shell + Routing (Standard: Home)
        ├── context/            # AppContext.tsx, VoiceContext.tsx (globaler Voice-State)
        ├── services/           # api.ts, localChats.ts, googleDriveAuth.ts, microphone.ts, ollama.ts
        └── components/
            ├── common/         # RichContent.tsx (Markdown + KaTeX)
            ├── layout/         # TopBar, Sidebar, BottomStatusBar, BrightnessLayer, MiniVoiceBar, ReminderWatcher, EmailNotificationWatcher
            ├── voice/          # VoiceAgentPanel.tsx
            └── tabs/           # HomeTab, ChatTab, DashboardTab, CalendarTab, StudyTab, MemoryTab, SettingsTab
```

### Verwendete Gemini-Modelle
- **Standard-Modell:** `gemini-3.5-flash-lite`
- **Weitere Modelle im Dropdown:** `gemini-3.5-flash`, `gemini-3.5-pro`
- **Web-Search-Grounding (`web_search`):** `tools=[{"google_search": {}}]` mit 45s TTL-Cache, 429-Retry/Backoff und automatischem Fallback (`gemini-2.5-flash` → `gemini-2.5-flash-lite` → `gemini-3.5-flash-lite`).
- **System-Kontext:** Aktuelles Datum & Uhrzeit (`Europe/Berlin`) sowie das gesamte Langzeitgedächtnis (`get_memory_context()`) werden automatisch in jeden Chat, Sprachchat und das Tages-Briefing injiziert.

---

## 3. UI-Layout (Master-Fenster)

1. **Obere Navigationsleiste (Top Bar):**
   - Haupttabs: `Home` (Startseite), `Chat`, `Dashboard`, `Kalender`, `Studium`, `Gedächtnis`.
   - Rechts: Live-Anzeige für Datum, Uhrzeit und den nächsten anstehenden Termin des heutigen Tages.
2. **Linke Seitenleiste (Sidebar, einklappbar für Tablet):**
   - Dynamische Unter-Navigation passend zum aktiven Tab.
   - Unten fest verankert: `Einstellungen`.
3. **Hauptbereich (Main Content):**
   - Zeigt den aktiven Tab; bei laufender Voice-Session außerhalb von `Home` erscheint am unteren Rand die schwebende **`MiniVoiceBar`** (Status, Mute/Unmute, Stopp, Zurück zu Home).
4. **Untere permanente Status-Leiste (Slim Bottom Bar):**
   - **System-Status:** Backend Online/Offline (grüner/roter Punkt).
   - **API-Monitor:** Verbrauchter Gemini-API-Token-Zähler & geschätzte Monatskosten in €.
   - **Backup & Sync:** Zeitstempel & Status des letzten Syncs/Backups.

---

## 4. Alle implementierten Module & Features

### A) `Home` & „Atlas Voice“ (Startseite)
- **Standard-Startseite:** Öffnet beim Laden der App immer direkt `Home`.
- **Jarvis-Style Voice-Bubble:** Zentrale, animierte Energiekugel, die visuell auf `Bereit`, `Hört zu...`, `Denkt nach...` und `Spricht...` reagiert (ohne `(Hochdeutsch)`-Label, nur `Atlas Voice`).
- **Hands-Free & Auto-Start:** Das Mikrofon wird beim Öffnen/Zurückkehren auf `Home` automatisch aktiviert (mit sauberem HTTPS-/Permission-Fallback).
- **Barge-In (echtes Unterbrechen):** Sobald man spricht, während Atlas noch redet, stoppt die Sprachausgabe sofort und Atlas hört direkt auf die neue Eingabe.
- **2,0 Sekunden Stille-Schwelle:** Aufnahmen werden erst nach 2,0 Sekunden durchgehender Stille abgeschlossen, damit man mitten im Satz nachdenken kann.
- **Audio-Fallback & reines Gemini-Setup:** Keine externen/Microsoft-APIs; läuft über Browser Web Speech API (`de-DE`) + `MediaRecorder`-Audio-Fallback ans Backend (Gemini Transkription + Antwort).
- **Schnell vs. Tief Modell-Umschalter:** Direkt auf `Home` zwischen schnellem Modus und tiefem Denken umschaltbar.
- **Datei-Anhang-Widget:** Kleines Widget am unteren Rand zum Anhängen von PDFs, Bildern, Texten/Dokumenten (als Chips sichtbar), die direkt in den nächsten Voice-Prompt übergeben werden.
- **Heutige Termine:** Kompakte Übersicht der heutigen anstehenden Kalendereinträge unter der Voice-Bubble.
- **Globaler Voice-Context (`VoiceContext.tsx`):** Gespräche laufen beim Tab-Wechsel unterbrechungsfrei über die schwebende `MiniVoiceBar` weiter.

### B) `Chat` (4 Speicher-Modi + Multimodale Eingabe + Tools)
- **4 Chat-Modi:**
  1. **Cloud-Chat:** In SQLite gespeichert, geräteübergreifend synchronisiert.
  2. **Lokaler Chat:** Nur lokal im Browser (`localStorage`), nicht auf dem Server.
  3. **Inkognito („Nicht speichern“):** Wird beim Schließen/Neuladen komplett verworfen.
  4. **Lokal (Geheim) 🔒 (100 % Offline über PC-GPU):** Kommuniziert direkt vom Browser mit lokaler Ollama-Instanz (`http://localhost:11434/api/chat`, z. B. `llama3.1:8b` / `qwen2.5:7b`), zero-cloud, keine Speicherung, kein Memory. Prüft beim Öffnen `http://localhost:11434/api/tags` (2s Timeout) — auf Handy/Tablet automatisch gesperrt mit Hinweis.
- **Eingabeleiste:**
  - Links `+`-Button für Datei-Anhänge (PDF, Bilder, Audio, Code/Text -> multimodal an Gemini).
  - Rechts Mikrofon-Button für Voice-to-Text (`de-DE`, Start/Stopp, trägt Text ins Feld ein ohne automatisch abzuschicken).
- **Echtes Function Calling (Chat & Voice):**
  - **Kalender:** Termine anlegen/abfragen (schreibt real in SQLite inkl. `reminder_minutes` und aktualisiert das Frontend).
  - **Google Drive:** Dateien/Ordner suchen, lesen und neue Dateien erstellen (`PersonalOS_Sync`, `Uni`).
  - **E-Mail (`send_email`):** E-Mails selbstständig formulieren und über Atlas' Gmail-Konto versenden.
  - **Live-Websuche (`web_search`):** Aktuelle Fakten/Nachrichten/Adressen aus dem Internet abrufen.
  - **Wichtiger Fix:** Bei Gemini Thinking-Modellen werden die vollständigen `candidates[0].content` / `Part`-Objekte inklusive `thought_signature` unverändert in die History übernommen, bevor `functionResponse` angehängt wird (verhindert `400 INVALID_ARGUMENT: Function call is missing a thought_signature`).

### C) `Kalender` (Zwei-Ebenen-System + Echte Benachrichtigungen)
- **Zwei Kategorien:** Lokaler App-Kalender (Routinen/Erinnerungen) & Externer/Sync-Kalender (farblich getrennt & filterbar).
- **Ansichten & Funktionen:** Monats- und Tagesansicht, Erstellen/Bearbeiten/Löschen, Wiederholungen, automatische **Konflikterkennung** im Backend bei zeitlichen Überschneidungen.
- **Echte Benachrichtigungen (`ReminderWatcher.tsx`):** Prüft alle 30 Sekunden auf fällige Erinnerungen (`reminder_minutes`, `notified = false`), sendet eine echte **Browser-Notification**, zeigt ein **In-App-Popup mit Signalton** und markiert den Termin als `notified = true`.

### D) `Studium` (LectureFlow & Skript-KI)
- **Fächer-Verwaltung:** Fächer anlegen, über ein **Drei-Punkte-Menü (`⋮`)** umbenennen (benennt zugehörige Google-Drive-Ordner automatisch mit um) oder löschen.
- **Automatische Google-Drive-Ordnerstruktur:** Beim Erstellen/Abgleichen eines Fachs legt das Backend automatisch unter `Uni/Skripte/<Fachname>`, `Uni/Vorlesungen/<Fachname>` und `Uni/Lösungen/<Fachname>` Unterordner ohne Duplikate an.
- **Vorlesungen & Skript-KI:** Upload von Vorlesungs-PDFs und Audio-Aufnahmen (mit direkter Fach-Auswahl im Dropdown), automatische KI-Zusammenfassung & Skript-Abgleich, automatischer Upload in die passenden Fach-Ordner auf Google Drive.
- **Klausur-Tracker & Lernplan:** Countdowns in SQLite, KI-Lernplan-Generator, 90-Minuten-Probeklausur-Generator.
- **Samsung Notes Korrektur:** Upload handschriftlicher Lösungen (PDF/Bild vom Galaxy Tab S8) mit Schritt-für-Schritt-KI-Korrektur.
- **Formelsammlung & Quiz-Coach:** Automatische Formel-Extraktion mit **KaTeX/LaTeX-Rendering** + tägliches 3-Fragen-Spaced-Repetition-Quiz (SM-2 in SQLite).

### E) `Gedächtnis` (Automatische Memory Engine)
- **Tabelle `memories`:** `id`, `category` (`person`, `studium`, `praeferenz`, `projekt`, `allgemein`), `content`, `source` (`auto_chat`, `auto_voice`, `manual`, `gemini_import`), `created_at`, `updated_at`.
- **Auto-Extraktion:** Leichter Hintergrund-Call nach jeder Chat-/Sprachnachricht erkennt neue Fakten oder „Merk dir …“-Befehle, prüft auf Duplikate und aktualisiert SQLite.
- **Gemini-Import (`POST /api/memory/import`):** Beliebigen Rohtext/Markdown/JSON aus der Gemini-App einfügen -> KI extrahiert saubere Einzelfakten und speichert sie.
- **UI:** Suche, Kategorie-Filter, manuelles Hinzufügen/Bearbeiten/Löschen.

### F) `Dashboard` & `Google Drive Sync`
- **KI-Tages-Briefing:** Bündelt Kalendertermine, Vorlesungen, Routinen, Lernziele und Memory-Kontext kompakt durch Atlas.
- **Google Drive Sync:** OAuth-Flow mit gespeicherter Client-ID, systemweit vereinheitlichter Verbindungsstatus, bidirektionale Synchronisation mit `PersonalOS_Sync` (manuell über „Jetzt synchronisieren“ & automatisch).

### G) `Einstellungen`
- **Anzeige:** Light/Dark Mode + stufenloser **Helligkeitsregler** (CSS-Overlay).
- **API & Dienste:** Gemini API Key, Google Drive OAuth Client-ID & Zielordner (`PersonalOS_Sync`), Assistenten-Name (`Atlas`), Stimme (`Puck`).
- **Mikrofon & Sprache:** Geräteauswahl (`enumerateDevices()`), Chat-Mikrofon an/aus, Berechtigungsstatus & Live-Test.
- **Benachrichtigungen:** Button zum Erteilen der Browser-Notification-Berechtigung.
- **Sync & Backup:** Auto-/Manueller Sync + manuelles SQLite-Backup + automatisches Nacht-Backup.
- **Atlas E-Mail-Konto (Gmail):** Eigene Sektion für Agenten-Gmail-Adresse & 16-stelliges Google App-Passwort + „Verbindung testen“-Button.

---

## 5. Spezielles Kapitel: Das Gmail-Problem (SMTP/IMAP im Docker-Container)

### Ziel der Gmail-Integration
Atlas hat ein eigenes Gmail-Konto (über ein 16-stelliges Google App-Passwort):
1. **Senden (SMTP):** Atlas kann im Chat & Voice-Agent über `send_email(to, subject, body)` selbstständig E-Mails verschicken (z. B. Reservierungen).
2. **Empfangen (IMAP Background-Worker):** Ein asynchroner Hintergrund-Task pollt alle 30–60 Sekunden `imap.gmail.com:993`, fasst neue ungelesene Mails per Gemini zusammen, zeigt ein **Live-Pop-up** im Frontend (`EmailNotificationWatcher.tsx`) und speist die Info **proaktiv in eine laufende Voice-Session** ein.

### Das konkrete Problem
- **Fehlermeldung im UI / Backend:**
  `SMTP-Anmeldung fehlgeschlagen: Connection unexpectedly closed` (`smtplib.SMTPServerDisconnected`)
- **Wichtige Beobachtung:**
  Ein direkter Python-Test **auf dem Host-Server** (außerhalb von Docker) mit `smtplib.SMTP_SSL("smtp.gmail.com", 465)` funktionierte einwandfrei (`250 smtp.gmail.com at your service`). Der Fehler trat **ausschließlich im Docker-Container (`personal-os-backend`)** auf.

### Identifizierte Ursachen
1. **Docker-Bridge IPv6-Drop:** Im Docker-Bridge-Netzwerk löst Python `smtp.gmail.com` häufig zuerst auf eine IPv6-Adresse auf, die im Container nicht geroutet ist -> die Verbindung bricht sofort mit `Connection unexpectedly closed` ab.
2. **SSL/TLS & Root-Zertifikate im minimalen Container:** In `python:3.12-slim` können veraltete/fehlende `ca-certificates` oder fehlendes SNI beim TLS-Handshake zu Verbindungsabbrüchen führen.
3. **App-Passwort-Format & Frontend-Maskierung:**
   - Google App-Passwörter werden oft mit Leerzeichen (`xxxx xxxx xxxx xxxx`) eingefügt und müssen vor dem Login mit `.replace(" ", "").strip()` bereinigt werden.
   - Im Frontend darf kein Maskierungs-String (`••••` / `Gespeichert (...)`) im `value`-State des Passwort-Inputs stehen, sonst wird beim Klick auf „Verbindung testen“ versehentlich der Platzhalter statt des echten Passworts ans Backend geschickt.

### Umgesetzte Lösung im Code
1. **Backend (`backend/app/services/email_service.py`):**
   - Eigene IPv4-erzwingende Wrapper-Klassen (`_IPv4SMTP` und `_IPv4SMTP_SSL`), die `socket.getaddrinfo(host, port, socket.AF_INET, socket.SOCK_STREAM)` nutzen und sauberes SNI (`server_hostname=host`) übergeben.
   - **Primär:** `Port 587` mit `ehlo()` → `starttls(context=ssl.create_default_context(cafile=certifi.where()))` → `ehlo()`.
   - **Fallback:** `Port 465` (`_IPv4SMTP_SSL`) mit demselben `certifi`-SSL-Kontext.
   - **IMAP:** Analog IPv4 + `imap.gmail.com:993` (`IMAP4_SSL`).
   - Konsequente Bereinigung von E-Mail und 16-stelligem App-Passwort (`.replace(" ", "").strip()`).
   - Ausführliche Fehlerausgabe inkl. Python-Exception/Traceback im Test-Endpunkt.
2. **Docker & Dependencies (`backend/Dockerfile`, `backend/requirements.txt`):**
   - `ca-certificates` im `Dockerfile` installiert & aktualisiert (`update-ca-certificates`).
   - `certifi` in `requirements.txt` ergänzt.
3. **Frontend (`frontend/src/components/tabs/SettingsTab.tsx`):**
   - Passwort-Eingabefeld bleibt immer leer; gespeicherter Zustand wird als separates Badge (`Passwort gespeichert ✓`) angezeigt.
   - Beim Klick auf „Verbindung testen“ werden die aktuellen Formularwerte gesendet; ist das Passwortfeld leer, nutzt das Backend automatisch das gespeicherte Klartext-App-Passwort aus SQLite.

### Verifikation auf dem Hetzner-Server (nächster Schritt)
Da der Container nach dem letzten Fix neu gebaut werden muss, auf dem Server im Projektordner ausführen:

```bash
# 1. Backend- (und ggf. Frontend-) Container neu bauen & starten
docker compose up -d --build backend

# 2. Direkt IM laufenden Container die SMTP-Verbindung zu Gmail testen
docker compose exec backend python3 -c "
import socket, ssl, smtplib, certifi
ctx = ssl.create_default_context(cafile=certifi.where())
ip = socket.getaddrinfo('smtp.gmail.com', 587, socket.AF_INET)[0][4][0]
print('IPv4:', ip)
s = smtplib.SMTP(timeout=15)
s.connect(ip, 587)
s.ehlo()
s.starttls(context=ctx)
s.ehlo()
print('SMTP 587 STARTTLS OK!')
s.quit()
"
```

---

## 6. Bereits gelöste Bugs (Kurzreferenz)
- **Deprecated Gemini 2.0/2.5 Modelle (404):** Auf Gemini 3.5 (`gemini-3.5-flash-lite` / `flash` / `pro`) umgestellt inkl. DB-Migration.
- **Python `SyntaxError` in `schemas.py` (`bool = None = None`)** & **`await` außerhalb `async def` in `study.py`:** Vollständig bereinigt.
- **Gemini `400 INVALID_ARGUMENT` (`thought_signature` missing):** Vollständige `candidates[0].content`-Parts werden beim Function Calling unverändert in die History übernommen.
- **Web-Suche `429 RESOURCE_EXHAUSTED`:** Umstellung auf `gemini-2.5-flash` → `gemini-2.5-flash-lite` → `gemini-3.5-flash-lite` Fallback + 45s Cache.
- **Google Drive Status-Desync:** Einheitliche OAuth-Token-Prüfung aus SQLite über alle Tabs, Chat und Voice-Agent hinweg.
