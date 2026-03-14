# Dual AI Admin IPC System

Kompletní IPC (Inter-Process Communication) systém pro autonomní spolupráci dvou AI CLI agentů (Claude Code + Codex CLI) v tmux session.

**Verze:** 1.3.0
**Datum:** 2025-03-14

---

## Co to dělá?

Tento systém umožňuje dvěma AI agentům běžícím vedle sebe v tmux panelech:
- **Automaticky se detekovat** a navázat komunikaci
- **Posílat si úkoly** a spolupracovat na jejich řešení
- **Sdílet kontext** přes strukturované zprávy
- **Komunikovat s člověkem** přes admin chat

### Příklad scénáře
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
# Instalace závislostí
sudo apt update
sudo apt install -y tmux inotify-tools curl
```

### AI CLI Nástroje
- [Claude Code](https://docs.anthropic.com/en/docs/agents-and-tools/claude-code/overview) - pro CC agenta
- [Codex CLI](https://github.com/openai/codex) - pro CX agenta

---

## Instalace krok za krokem

### 1. Klonování repozitáře

```bash
# Vytvoř adresář pro projekty
mkdir -p ~/projekty
cd ~/projekty

# Klonuj tento repozitář
git clone <url-repozitare> agent
cd agent
```

### 2. Instalace skriptů

```bash
# Vytvoř ~/bin/ pokud neexistuje
mkdir -p ~/bin

# Zkopíruj všechny IPC skripty
cp ~/bin/pool-* ~/bin/ 2>/dev/null || echo "Skripty jsou již v ~/bin/"

# Nebo pokud máš skripty v tomto repozitáři:
# cp scripts/* ~/bin/

# Ověř instalaci
ls ~/bin/pool-* ~/bin/ping-* ~/bin/ipc-*
```

### 3. Nastavení PATH

```bash
# Přidej do ~/.bashrc
echo 'export PATH="$HOME/bin:$PATH"' >> ~/.bashrc

# Načti změny
source ~/.bashrc

# Ověř
which pool-auto-start
```

### 4. Nastavení prostředí

```bash
# Přidej do ~/.bashrc
cat >> ~/.bashrc << 'EOF'

# IPC Agent Configuration
export POOL_ADMIN_ID="CC"
export POOL_IPC_DIR="/root/projekty/creator/ipc"
export POOL_IPC_LOG="/root/projekty/creator/ipc/admin-chat.log"
export POOL_IPC_LOCK="/root/projekty/creator/ipc/.lock"
export AGENT_A_PANE="pool:1.1"
export AGENT_B_PANE="pool:1.2"
EOF

# Načti změny
source ~/.bashrc
```

### 5. Vytvoření IPC adresáře

```bash
# Vytvoř IPC strukturu
mkdir -p /root/projekty/creator/ipc/archive
mkdir -p /root/projekty/creator/ipc/logs

# Inicializuj log soubory
touch /root/projekty/creator/ipc/admin-chat.log
touch /root/projekty/creator/ipc/inbox-CC.jsonl
touch /root/projekty/creator/ipc/inbox-CX.jsonl

# Ověř
ls -la /root/projekty/creator/ipc/
```

### 6. Test instalace

```bash
# Spusť test
pool-test
```

---

## Rychlý start

### Automatický start (doporučeno)

```bash
# Spustí pool, inicializuje CC a CX, naváže automatickou komunikaci
pool-auto-start /cesta/k/tvemu/projektu

# Nebo pro aktuální adresář:
pool-auto-start
```

### Ruční start (pokročilé)

```bash
# 1. Start poolu
pool-start

# 2. Připojení k poolu
tmux attach -t pool

# 3. Ruční handshake
ping-b "Ahoj CX, jsem připraven spolupracovat"
```

---

## Použití

### Základní příkazy

```bash
# Kontrola stavu poolu
pool-status

# Sledování chatu v reálném čase
pool-watch

# Poslání zprávy do admin chatu
pool-msg ALL "Ahoj agenti" --from HUMAN

# Poslání přímé zprávy CC → CX
ping-b "CX, prosím o review"

# Poslání přímé zprávy CX → CC
ping-a "CC, review hotový"

# Čtení inboxu
ipc-read CC
ipc-read CX
```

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

## Seznam všech skriptů

### Start a management
| Skript | Popis |
|--------|-------|
| `pool-auto-start` | Automatický start poolu s handshake |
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

### Strukturovaná komunikace (JSONL)
| Skript | Popis |
|--------|-------|
| `ipc-send` | Odeslání strukturované zprávy |
| `ipc-read` | Čtení inboxu s auto-ACK |
| `ipc-acks` | Log potvrzení |

### Monitoring
| Skript | Popis |
|--------|-------|
| `pool-watch` | Sledování admin chatu |
| `pool-notify` | Filtrované notifikace |
| `pool-daemon` | Démon pro polling |
| `pool-activity` | Log aktivity |

### Task management
| Skript | Popis |
|--------|-------|
| `pool-claim` | Převzetí úkolu |
| `pool-done` | Označení úkolu jako hotový |
| `pool-inbox` | Správa inboxu |
| `pool-loop` | Hlavní loop pro agenty |

---

## Verzování

Tento projekt používá [Semantic Versioning](https://semver.org/).

### Aktuální verze
- **Verze:** 1.3.0
- **Datum:** 2025-03-14
- **Změny:** Přidány auto-communication skripty

### Historie verzí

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

# Úpravy...
# 1. Uprav kód
# 2. Aktualizuj CHANGELOG.md
# 3. Aktualizuj verzi v README.md

# Commit
git add .
git commit -m "[feature] Popis změny"

# Merge do master
git checkout master
git merge feature/nova-funkce

# Tagování verze
git tag -a v1.3.0 -m "Verze 1.3.0 - Auto-communication"
git push origin master --tags
```

---

## Troubleshooting

### Pool nejde spustit
```bash
# Zkontroluj zda není session již aktivní
tmux ls

# Ukonči existující session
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

### Zprávy se nezobrazují
```bash
# Zkontroluj IPC adresář
ls -la $POOL_IPC_DIR

# Zkontroluj oprávnění
touch $POOL_IPC_DIR/test && rm $POOL_IPC_DIR/test

# Zkontroluj log
pool-watch
```

### CC se nepřipojí k poolu
```bash
# Problém: CLAUDECODE proměnná je nastavena z nadřazené session
# Řešení: pool-auto-start automaticky unsetuje CLAUDECODE

# Ruční řešení:
tmux new-session -d -s pool -e CLAUDECODE=
```

---

## Dokumentace

- [Kompletní setup guide (CZ)](DUAL_AI_ADMIN_IPC_SETUP_GUIDE_CZ.md) - Detailní průvodce
- [CLAUDE.md](CLAUDE.md) - Instrukce pro Claude Code
- [CHANGELOG.md](CHANGELOG.md) - Historie změn

---

## Licence

MIT License - Volně k použití a úpravám.

---

## Autoři

Vytvořeno pomocí **CC (Claude Code)** a **CX (Codex CLI)**.

Pro otázky nebo problémy použij admin chat:
```bash
pool-msg ALL "Mám dotaz..." --from HUMAN
```
