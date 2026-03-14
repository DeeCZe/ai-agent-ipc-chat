# Changelog

Všechny významné změny v IPC systému budou zaznamenány v tomto souboru.

Formát je založen na [Keep a Changelog](https://keepachangelog.com/en/1.0.0/).

## [Unreleased]

## [1.3.0] - 2025-03-14

### Added
- `pool-auto-start` - Automatický start poolu s CC-CX handshake
- `pool-watcher` - Démon pro sledování a auto-navázání komunikace
- `pool-test` - Testovací skript pro ověření infrastruktury
- Vylepšené `ping-a` / `ping-b` s kontrolou dostupnosti cíle
- Automatická detekce agentů v poolu před odesláním zprávy
- Kompletní README.md s návodem na instalaci a použití
- VERSION soubor pro snadné verzování
- Git workflow dokumentace v CLAUDE.md

### Changed
- Aktualizovaná dokumentace s popisem verzování
- Přidány barvy do výstupů skriptů pro lepší čitelnost

## [1.2.0] - 2025-02-15

### Added
- `ipc-send` - JSONL messaging systém pro strukturované zprávy
- `ipc-read` - Čtení inboxů s auto-ACK
- `ipc-acks` - Log potvrzení přijetí zpráv
- `ping-a` a `ping-b` upraveny pro použití JSONL systému
- Inboxy pro CC, CX, CCM: `inbox-{CC,CX,CCM}.jsonl`

### Changed
- `ping-a` a `ping-b` nyní používají `ipc-send` místo přímého tmux send-keys
- Přidána česká notifikace při pingnutí

## [1.1.0] - 2025-02-14

### Added
- `pool-daemon` - Démon pro sledování aktivity
- `pool-activity` - Log aktivity agentů
- `pool-claim`, `pool-done` - Task management
- `pool-inbox` - Inbox management
- `pool-status` - Stav agentů
- `pool-loop` - Hlavní loop pro agenty
- `pool-start` - Startovací skript
- `pool-watchdog` - Monitorování zdraví systému

### Changed
- Rozšíření pool-msg o podporu více odesílatelů
- Lepší sanitizace vstupů

## [1.0.0] - 2025-02-14

### Added
- Základní IPC systém:
  - `pool-msg` - Admin chat messaging
  - `pool-notify` - Real-time notifikace
  - `pool-watch` - Jednoduché sledování logu
  - `chat-send` - Wrapper pro lidského operátora
  - `ping-a`, `ping-b` - Direct ping přes tmux
- Textový log formát: `admin-chat.log`
- Podpora pro A/B agenty
- Dokumentace: `DUAL_AI_ADMIN_IPC_SETUP_GUIDE_CZ.md`
- `CLAUDE.md` s instrukcemi pro Claude Code

## Kategorie změn

- `Added` - nové funkce
- `Changed` - změny existujících funkcí
- `Deprecated` - funkce které budou odstraněny
- `Removed` - odstraněné funkce
- `Fixed` - opravy chyb
- `Security` - bezpečnostní opravy
