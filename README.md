# Dual AI Admin IPC System

Kompletní IPC (Inter-Process Communication) systém pro autonomní spolupráci dvou AI CLI agentů (Claude Code + Codex CLI) v tmux session.

![Version](https://img.shields.io/badge/version-1.3.0-blue)
![License](https://img.shields.io/badge/license-MIT-green)

---

## Co to je?

Tento systém umožňuje dvěma AI agentům běžícím vedle sebe v tmux panelech:
- **Automaticky se detekovat** a navázat komunikaci
- **Posílat si úkoly** a spolupracovat na jejich řešení
- **Sdílet kontext** přes strukturované zprávy
- **Komunikovat s člověkem** přes admin chat

### Ukázka použití
```
Ty: "CC, naprogramuj přihlašování"
CC: (detekuje CX v poolu) → "CX, potřebuji review auth modulu"
CX: "OK, dělám review... Hotovo, navrhuji změny X, Y"
CC: (implementuje) → "Hotovo, pushuji"
```

---

## Požadavky

### Systémové
- Linux (Ubuntu/Debian doporučeno)
- Bash 4.0+
- Git

### Nástroje
```bash
sudo apt update
sudo apt install -y tmux inotify-tools curl
```

### AI CLI Nástroje
- [Claude Code](https://docs.anthropic.com/en/docs/agents-and-tools/claude-code/overview)
- [Codex CLI](https://github.com/openai/codex)

---

## Rychlá instalace (3 minuty)

```bash
# 1. Klonování repozitáře
git clone https://github.com/username/agent.git
cd agent

# 2. Spuštění instalace
./install.sh

# 3. Načtení nastavení
source ~/.bashrc

# 4. Vytvoření poolu a spuštění agentů
pool-auto-start /cesta/k/tvemu/projektu
```

### Co `install.sh` udělá:
1. ✅ Zkontroluje závislosti (tmux, inotify-tools)
2. ✅ Nainstaluje skripty do `~/bin/`
3. ✅ Vytvoří IPC adresářovou strukturu
4. ✅ Nainstaluje tmux konfiguraci
5. ✅ Nastaví PATH v `~/.bashrc`
6. ✅ Otestuje instalaci

---

## Rychlý start

### Automatický start (doporučeno)

```bash
# Vytvoří pool, spustí CC a CX, naváže automatickou komunikaci
pool-auto-start /cesta/k/tvemu/projektu
```

Po spuštění se automaticky:
1. Vytvoří tmux session s dvěma panely
2. Spustí Claude Code (CC) v levém panelu
3. Spustí Codex CLI (CX) v pravém panelu
4. CC automaticky pošle handshake zprávu CX
5. Agenti jsou připraveni spolupracovat

### Ruční start (pokročilé)

```bash
# Vytvoření poolu
pool-start

# Připojení k poolu
tmux attach -t pool

# Ruční komunikace
ping-b "Ahoj CX, jsem připraven spolupracovat"
```

---

## Použití

### Základní příkazy

| Příkaz | Popis |
|--------|-------|
| `pool-auto-start [dir]` | Automatický start poolu s handshake |
| `pool-status` | Stav agentů v poolu |
| `pool-watch` | Sledování chatu v reálném čase |
| `ping-b "zpráva"` | Poslat zprávu z CC → CX |
| `ping-a "zpráva"` | Poslat zprávu z CX → CC |
| `pool-msg ALL "zpráva"` | Broadcast do admin chatu |
| `pool-test` | Test IPC infrastruktury |

### Pozadí monitoring

```bash
# Spuštění watcher démona
pool-watcher start

# Kontrola stavu
pool-watcher status

# Zastavení
pool-watcher stop
```

---

## Architektura

```
┌─────────────────────────────────────────────┐
│           tmux session: pool                │
│                                             │
│  ┌─────────────────┐  ┌─────────────────┐   │
│  │   CC (Claude)   │  │  CX (Codex)     │   │
│  │   pool:1.1      │  │  pool:1.2       │   │
│  │                 │  │                 │   │
│  │  ping-b ────────┼──▶│ přijímá pingy   │   │
│  │  ◀──────────────┼──│ ping-a          │   │
│  └─────────────────┘  └─────────────────┘   │
│                                             │
│  ┌──────────────────────────────────────┐   │
│  │  Admin Chat (sdílený log)            │   │
│  │  /root/projekty/creator/ipc/         │   │
│  │  ├── admin-chat.log                  │   │
│  │  ├── inbox-CC.jsonl                  │   │
│  │  └── inbox-CX.jsonl                  │   │
│  └──────────────────────────────────────┘   │
└─────────────────────────────────────────────┘
```

### Komunikační kanály

| Kanál | Mechanismus | Použití |
|-------|-------------|---------|
| **Direct ping** | `tmux send-keys` | 1:1 operativní zprávy agent-agent |
| **Admin chat** | Sdílený log soubor | Broadcast, účast člověka, audit trail |
| **JSONL inboxes** | Strukturované fronty | Persistentní zprávy s ACK |

---

## Skripty

### Start a management
| Skript | Popis |
|--------|-------|
| `pool-auto-start` | Automatický start poolu s CC-CX handshake |
| `pool-start` | Interaktivní start poolu |
| `pool-status` | Stav agentů v poolu |
| `pool-watcher` | Démon pro auto-komunikaci |
| `pool-test` | Test IPC infrastruktury |

### Komunikace
| Skript | Popis |
|--------|-------|
| `ping-a` | Zpráva pro CC (s kontrolou dostupnosti) |
| `ping-b` | Zpráva pro CX (s kontrolou dostupnosti) |
| `pool-msg` | Zpráva do admin chatu |
| `chat-send` | Helper pro člověka |

### Strukturovaná komunikace
| Skript | Popis |
|--------|-------|
| `ipc-send` | Odeslání strukturované zprávy |
| `ipc-read` | Čtení inboxu s auto-ACK |
| `ipc-acks` | Log potvrzení |

---

## Verzování

Používáme [Semantic Versioning](https://semver.org/).

### Aktuální verze
- **Verze:** 1.3.0
- **Datum:** 2025-03-14

### Historie

| Verze | Datum | Popis |
|-------|-------|-------|
| 1.3.0 | 2025-03-14 | Auto-communication: pool-auto-start, pool-watcher |
| 1.2.0 | 2025-02-15 | JSONL messaging systém |
| 1.1.0 | 2025-02-14 | Task management a daemon |
| 1.0.0 | 2025-02-14 | Základní IPC systém |

### Git workflow

```bash
# Vývoj nové feature
git checkout -b feature/nova-funkce

# Commit
git add .
git commit -m "feat(scope): popis změny"

# Merge
git checkout master
git merge feature/nova-funkce

# Tagování verze
git tag -a v1.3.0 -m "Verze 1.3.0"
git push origin master --tags
```

---

## Troubleshooting

### Pool nejde spustit
```bash
# Zkontroluj zda není session již aktivní
tmux ls
tmux kill-session -t pool

# Pak zkus znovu
pool-auto-start
```

### ping-b hlásí "CX není aktivní"
```bash
# Zkontroluj stav poolu
tmux list-panes -t pool:admin -F '#{pane_index}: #{pane_current_command}'

# Pokud CX neběží, restartuj pool
pool-auto-start
```

### Kompletní test
```bash
pool-test
```

---

## Dokumentace

| Soubor | Popis |
|--------|-------|
| [README.md](README.md) | Tento soubor - přehled a rychlý start |
| [INSTALL.md](INSTALL.md) | Detailní instalační průvodce |
| [docs/DUAL_AI_ADMIN_IPC_SETUP_GUIDE_CZ.md](docs/DUAL_AI_ADMIN_IPC_SETUP_GUIDE_CZ.md) | Kompletní technický průvodce (CZ) |
| [CLAUDE.md](CLAUDE.md) | Instrukce pro Claude Code |
| [CHANGELOG.md](CHANGELOG.md) | Historie změn |

---

## Struktura repozitáře

```
agent/
├── README.md              # Hlavní dokumentace
├── CHANGELOG.md           # Historie změn
├── VERSION                # Aktuální verze
├── install.sh             # Instalační skript
│
├── scripts/               # Všechny IPC skripty
│   ├── pool-auto-start    # Automatický start
│   ├── pool-watcher       # Démon
│   ├── ping-a, ping-b     # Komunikace
│   ├── pool-msg           # Admin chat
│   └── ...
│
├── config/                # Ukázkové konfigurace
│   ├── .tmux.conf.example
│   └── .bashrc.example
│
└── docs/                  # Dokumentace
    ├── DUAL_AI_ADMIN_IPC_SETUP_GUIDE_CZ.md
    └── SKILLS.md
```

---

## Přispívání

1. Fork repozitáře
2. Vytvoř feature branch: `git checkout -b feature/nova-funkce`
3. Commit změny: `git commit -m 'feat: popis'`
4. Push do branch: `git push origin feature/nova-funkce`
5. Otevři Pull Request

---

## Licence

MIT License - Volně k použití a úpravám.

---

## Autoři

Vytvořeno pomocí **CC (Claude Code)** a **CX (Codex CLI)**.

Pro dotazy použij admin chat:
```bash
pool-msg ALL "Mám dotaz..." --from HUMAN
```
