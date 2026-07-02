# Medical Academy Hub - Alt-vs-Neu Feature Matrix

## Analysebasis
- Alt-System: hochgeladenes React/BASE44-Projekt (AdminPanel, ApplicationsPanel, BookingRequestsPanel, EventSignupOverview, DiscordSettings, DiscordSyncLogPanel, CreateUserDialog, Training- und Event-Module).
- Neu-System: laufende produktive App unter `/opt/medical-academy` (Express + SQLite + Vanilla SPA + Caddy + PM2).

## Alt vorhanden (identifiziert)
- AdminPanel
- ApplicationsPanel
- BookingRequestsPanel
- CreateUserDialog
- DiscordSettings
- DiscordSyncLogPanel
- EventSignupOverview
- EventCalendar / EventOverviewCalendar
- EventTasksPanel
- TicketsPanel
- PasswordSettings
- Training-Module (TrainingRecord / TrainingSession)
- GlobalChat
- Rollen- und Benutzer-Entities
- Discord-bezogene Functions (Role Sync, Slash Commands, Training Listener)

## Neu benötigt (Zielbild)
- Dashboard
- Globale Suche
- Tracking (A1/A2/A3 + Verlauf + kritisch)
- Einsatz-Kalender
- Sondertermine
- Anträge
- Tickets
- Admin Panel
- Rank Settings
- Rechteverwaltung
- SSE Live Stream
- Discord Login
- Audit Logs
- Sicherheit
- Einstellungen
- Minigame (Placeholder)

## Entscheidung pro Alt-Modul
- AdminPanel: **übernehmen + umbauen**
- ApplicationsPanel: **übernehmen + reparieren**
- BookingRequestsPanel: **umbauen** (in Kalender/Anträge integrieren)
- CreateUserDialog: **übernehmen + absichern**
- DiscordSettings: **übernehmen** (Admin-Tab Discord)
- DiscordSyncLogPanel: **übernehmen** (Discord-Tab + Audit)
- EventSignupOverview: **übernehmen** (Einsatz-Kalender/Sondertermine)
- EventCalendar/Week Views: **übernehmen + erweitern**
- TicketsPanel: **übernehmen + absichern**
- PasswordSettings: **ersetzen** (Discord-first, kein Klartext)
- GlobalChat: **entfernen** (nicht mehr Teil des Zielsystems)

## Delta-Status im aktuellen Build
- Erledigt:
  - Discord-Only Login aktiv
  - Dashboard mit PF-Kacheln vorhanden
  - Tracking/Kalender/Sondertermine/Anträge/Tickets/Admin vorhanden
  - SSE aktiv inklusive Statusanzeige
  - Rollen/Permissions-Datenmodell vorhanden
  - Audit Logs vorhanden
- Neu gehärtet:
  - Rollenhierarchie serverseitig bei User-/Role-Management
  - Sensitive User-Felder nur mit `security.manage`
  - Self-Service Profile Update über `/api/me`
  - Erweiterte globale Suche (inkl. Audit/Anträge/Sondertermine + Filter)
  - Admin-Tabs erweitert: Rank Settings, Discord, Sicherheit
- Offene Integrationen (nächster Schritt):
  - BookingRequestsPanel als eigenständiger Migrationspfad in Kalender/Anträge
  - Detaillierte EventSignupOverview-Metriken im Kalender
  - Discord Webhook-Test/Sync als echte Server-Action statt UI-Stub
  - Vollständige End-to-End Button-Regression mit Playwright-Flow
