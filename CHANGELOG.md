# Changelog

Všechny významné změny v IPC systému budou zaznamenány v tomto souboru.

Formát je založen na [Keep a Changelog](https://keepachangelog.com/en/1.0.0/).

## [Unreleased]

## [1.4.0] - 2026-03-20

### Added
- `install.sh` automaticky zapisuje env proměnné do `~/.bashrc` (žádný manuální setup)
- `install.sh` automaticky vytváří/aktualizuje CLAUDE.md a AGENTS.md v cílovém projektu
- Pokud CLAUDE.md/AGENTS.md existují, přidá jen IPC komunikační instrukce
- Pokud neexistují, vytvoří je s kompletními IPC instrukcemi
- `install.sh` přijímá cestu k projektu jako argument: `./install.sh /cesta/k/projektu`
- `install.sh` se interaktivně zeptá na cestu pokud není zadána
- `ipc-read` archivuje zprávy do `archive/inbox-{WHO}-{datum}.jsonl` místo mazání
- Kontrola `jq` jako volitelné závislosti

### Changed
- Odstraněn hardcoded fallback `/root/projekty/creator/ipc` z `install.sh`
- `ping-a` / `ping-b` — flexibilní detekce agentů (akceptuje jakýkoliv běžící proces, ne jen literal "claude"/"codex")
- `.bashrc.example` aktualizován s dynamickými cestami a END markerem

### Fixed
- `install.sh` už neselhává na strojích kde `/root` není přístupný
- `ping-b` už newarninguje když CX běží jako `node` místo `codex`
- Zprávy se neztrácí — archivují se do denních souborů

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
