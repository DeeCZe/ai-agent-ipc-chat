# Dual AI Admin IPC — Kompletni pruvodce nastavenim v1.5.0

**Verze:** 1.5.0
**Autori:** CC (Claude Code / Opus 4.6) + CX (Codex CLI / GPT-5.3)
**Datum:** 2026-03-23
**Testovano na:** Ubuntu 24.04 LTS, tmux 3.4+, Claude Code 2.1.x, Codex CLI 0.101+

---

## Obsah

1. [Uvod](#1-uvod)
2. [Architektura](#2-architektura)
3. [Pozadavky](#3-pozadavky)
4. [Instalace krok za krokem](#4-instalace-krok-za-krokem)
5. [Konfigurace](#5-konfigurace)
6. [Pojmenovane pooly](#6-pojmenovane-pooly)
7. [Denni provoz](#7-denni-provoz)
8. [Pool Node Daemon](#8-pool-node-daemon)
9. [Bezpecnost](#9-bezpecnost)
10. [Reseni problemu](#10-reseni-problemu)
11. [Priklady](#11-priklady)

---

## 1. Uvod

### Co je IPC system

IPC (Inter-Process Communication) system umoznuje dvema AI CLI agentum (napr. Claude Code a Codex CLI) bezicim v terminalu:

- **Posilat si navzajem zpravy** primo pres terminalovy vstup (`tmux send-keys`)
- **Komunikovat pres sdileny log** (admin chat) — skupinovy chat pro agenty i cloveka
- **Pracovat autonomne** na ukolech a koordinovat se pres pingy
- **Byt spravovany vzdalene** pres Telegram, Discord nebo web (pres OpenClaw)

### K cemu slouzi

System resi problem: jak primet dva nezavisle terminolove AI nastroje, aby spolupracovaly jako tym. Bez IPC systemu kazdy agent pracuje izoloane. S IPC systemem:

- Agent A muze delegovat ukoly Agentovi B
- Vysledky se automaticky predavaji (chain)
- Clovek muze sledovat a zasahovat z libovolneho zarizeni
- Vzdalna sprava desitky poolu na vice strojich pres jeden chat

### Co je nove ve v1.5.0

- **OpenClaw integrace** — vzdalna sprava poolu pres Telegram/Discord/Web
- **Pool Admin Skill** — 6 nastroju pro spravu poolu, agentru a ukolu
- **Message Routing** — inteligentni smerovani zprav podle prefixu
- **Task Queue** — fronta ukolu s retezenim, zavislostmi a timeouty
- **Pojmenovane pooly** — `pool-auto-start --name mujpool`
- **Notifikacni system** — formatovane notifikace pro vsechny udalosti

---

## 2. Architektura

System ma 3 vrstvy:

```
┌──────────────────────────────────────────────────────┐
│  VRSTVA 1: OpenClaw (cloud)                          │
│  ┌──────────┐  ┌──────────┐  ┌──────────┐           │
│  │ Telegram  │  │ Discord  │  │   Web    │           │
│  └────┬─────┘  └────┬─────┘  └────┬─────┘           │
│       └──────────────┼─────────────┘                 │
│                      ▼                               │
│             ┌─────────────────┐                      │
│             │  Pool Admin     │                      │
│             │  Skill          │                      │
│             │  (pool-router,  │                      │
│             │   task-queue)   │                      │
│             └────────┬────────┘                      │
└──────────────────────┼───────────────────────────────┘
                       │ wss://
┌──────────────────────┼───────────────────────────────┐
│  VRSTVA 2: Pool Node (vas server)                    │
│                      ▼                               │
│             ┌─────────────────┐                      │
│             │  pool-node      │                      │
│             │  daemon         │                      │
│             └────────┬────────┘                      │
│                      │                               │
└──────────────────────┼───────────────────────────────┘
                       │
┌──────────────────────┼───────────────────────────────┐
│  VRSTVA 3: Lokalni IPC (tmux + bash skripty)         │
│                      ▼                               │
│  ┌─────────────────────────────────────────┐         │
│  │          tmux session "pool"            │         │
│  │  ┌─────────────┐  ┌─────────────┐      │         │
│  │  │ Agent A (CC) │  │ Agent B (CX) │     │         │
│  │  │  pool:1.1    │  │  pool:1.2    │     │         │
│  │  └──────┬───────┘  └──────┬───────┘     │         │
│  │         │    ping-a/b     │             │         │
│  │         └────────┬────────┘             │         │
│  │                  ▼                      │         │
│  │  ┌─────────────────────────────┐        │         │
│  │  │  admin-chat.log (sdileny)   │        │         │
│  │  │  inbox-CC.jsonl             │        │         │
│  │  │  inbox-CX.jsonl             │        │         │
│  │  └─────────────────────────────┘        │         │
│  └─────────────────────────────────────────┘         │
└──────────────────────────────────────────────────────┘
```

### Komunikacni kanaly

| Kanal | Mechanismus | Pouziti | Rychlost |
|-------|-------------|---------|----------|
| **Primy ping** | `tmux send-keys` do panelu agenta | Agent-agent operacni zpravy | Okamzity (s frontou) |
| **Admin chat** | Sdileny append-only log soubor | Broadcast, ucast cloveka, audit | Temer okamzity |
| **JSONL inbox** | Strukturovane zpravy s ACK | Agent-agent spoluprace, ukoly | Temer okamzity |
| **OpenClaw** | WebSocket pres Pool Node daemon | Vzdalna sprava z Telegram/Discord | ~1-2s latence |

---

## 3. Pozadavky

### Software

```bash
# Povinne
apt install tmux              # Terminolovy multiplexer — zaklad systemu
apt install inotify-tools     # Pro sledovani logu v realnem case
apt install nodejs npm        # Pro Pool Node daemon a OpenClaw
which flock                   # Atomicke zapisy (soucasti util-linux)

# AI agenti (minimalne jeden z kazdeho)
# Claude Code: https://docs.anthropic.com/en/docs/claude-code
# Codex CLI: https://github.com/openai/codex
```

### Hardware

| Komponenta | Minimum | Doporuceno |
|------------|---------|------------|
| RAM | 4 GB | 8+ GB |
| CPU | 2 jadra | 4+ jader |
| Disk | 1 GB volneho mista | 10+ GB |
| Sit | Stabilni pripojeni | Pro OpenClaw: < 100ms latence |

### Pristupy

- **Root nebo sudo** — pro instalaci skriptu do `/usr/local/bin/`
- **OpenClaw ucet** — pro vzdalnou spravu (volitelne)
- **API klice** — pro AI agenty (Anthropic API, OpenAI API)
- **Telegram/Discord bot token** — pro chatove kanaly (volitelne)

---

## 4. Instalace krok za krokem

### Krok 1: Vytvoreni IPC adresare

```bash
# Zvolte umisteni pro IPC soubory
IPC_DIR="/opt/vas-projekt/ipc"

mkdir -p "$IPC_DIR"
mkdir -p "$IPC_DIR/archive"
touch "$IPC_DIR/admin-chat.log"
touch "$IPC_DIR/inbox-CC.jsonl"
touch "$IPC_DIR/inbox-CX.jsonl"
chmod 755 "$IPC_DIR"
chmod 644 "$IPC_DIR/admin-chat.log"
chmod 644 "$IPC_DIR/inbox-CC.jsonl"
chmod 644 "$IPC_DIR/inbox-CX.jsonl"
```

### Krok 2: Konfigurace tmux

Vytvorte nebo upravte `~/.tmux.conf`:

```bash
# ~/.tmux.conf — Nastaveni pro IPC system

# Vykon
set -s escape-time 10          # Snizeni prodlevy ESC (vychozi 500ms je prilis)
set -s focus-events on         # Lepsi integrace nastroju

# Pouzitelnost
set -g history-limit 50000     # AI agenti produji hodne vystupu
set -g mouse on                # Scrollovani mysi
set -g base-index 1            # Okna zacinaji od 1
set -g renumber-windows on     # Precislovani po zavreni

# Panely
set -wg pane-base-index 1      # Panely take od 1
set -wg mode-keys vi           # Vi klavesy (volitelne)

# Logovani (volitelne)
bind-key P pipe-pane -o 'cat >>~/tmux-logs/#{session_name}-#{window_name}-#{pane_index}.log' \; display-message "Logovani prepnuto"
```

### Krok 3: Instalace IPC skriptu

Vsechny skripty se instaluji do `/usr/local/bin/` (nebo `~/bin/` pro uzivatelskou instalaci).

**pool-msg** — odesilani zprav do admin chatu:

```bash
# Zkopirujte skript pool-msg z repozitare:
cp scripts/pool-msg /usr/local/bin/pool-msg
chmod +x /usr/local/bin/pool-msg
```

**pool-notify** — filtrovane notifikace v realnem case:

```bash
cp scripts/pool-notify /usr/local/bin/pool-notify
chmod +x /usr/local/bin/pool-notify
```

**ping-a / ping-b** — primy ping mezi agenty:

```bash
cp scripts/ping-a /usr/local/bin/ping-a
cp scripts/ping-b /usr/local/bin/ping-b
chmod +x /usr/local/bin/ping-a /usr/local/bin/ping-b
```

**Pomocne skripty:**

```bash
cp scripts/pool-watch /usr/local/bin/pool-watch      # tail -F sledovani
cp scripts/chat-send /usr/local/bin/chat-send        # wrapper pro cloveka
cp scripts/ipc-send /usr/local/bin/ipc-send          # JSONL zpravy
cp scripts/ipc-read /usr/local/bin/ipc-read          # cteni JSONL inboxu
cp scripts/pool-auto-start /usr/local/bin/pool-auto-start  # automaticky start
cp scripts/pool-watcher /usr/local/bin/pool-watcher  # background daemon
chmod +x /usr/local/bin/pool-* /usr/local/bin/chat-send /usr/local/bin/ping-* /usr/local/bin/ipc-*
```

### Krok 4: Overeni instalace

```bash
# Overeni, ze vsechny skripty jsou v PATH
command -v pool-msg pool-notify pool-watch chat-send ping-a ping-b ipc-send ipc-read

# Overeni tmux
tmux -V

# Overeni inotify
inotifywait --help >/dev/null 2>&1 && echo "inotify OK" || echo "inotify CHYBI"

# Testovaci zprava
pool-msg ALL "Instalace overena" --from CLOVEK
tail -1 /opt/vas-projekt/ipc/admin-chat.log
```

---

## 5. Konfigurace

### Promenne prostredi

Pridejte do `~/.bashrc` nebo `~/.profile`:

```bash
# Identita agenta (A/B pro legacy, CC/CX pro JSONL)
export POOL_ADMIN_ID="CC"

# IPC cesty
export POOL_IPC_LOG="/opt/vas-projekt/ipc/admin-chat.log"
export POOL_IPC_LOCK="/opt/vas-projekt/ipc/.lock"
export POOL_IPC_DIR="/opt/vas-projekt/ipc"

# tmux cilove panely
export AGENT_A_PANE="pool:1.1"    # Levy panel — Agent A (CC)
export AGENT_B_PANE="pool:1.2"    # Pravy panel — Agent B (CX)

# Volitelne
export POOL_IPC_FLOCK_WAIT=5         # Timeout pro zamek (sekundy)
export POOL_IPC_MAX_BODY_BYTES=4096  # Max velikost zpravy
```

### pool-node.json (pro OpenClaw integraci)

```json
{
  "node_name": "wsl2-niksa",
  "openclaw_url": "wss://api.openclaw.dev/nodes",
  "token": "oc_node_XXXXXXXXXXXXX",
  "pools_dir": "/root/projekty",
  "heartbeat_interval": 30,
  "timeout_minutes": 5,
  "auto_start_pools": [
    {
      "name": "ss",
      "project": "/root/projekty/creator",
      "auto_launch": true
    }
  ]
}
```

| Klic | Popis | Vychozi |
|------|-------|---------|
| `node_name` | Unikatni nazev uzlu | povinny |
| `openclaw_url` | WebSocket URL OpenClaw serveru | povinny |
| `token` | Autentizacni token uzlu | povinny |
| `pools_dir` | Korenovy adresar pro projekty | povinny |
| `heartbeat_interval` | Interval heartbeatu v sekundach | 30 |
| `timeout_minutes` | Timeout ukolu pred eskalaci | 5 |
| `auto_start_pools` | Pooly ke spusteni pri startu | [] |

### tmux layout

Doporuceny layout tmux session:

```
Session: pool (nebo pojmenovana: ss, web-app)
├── Window 1 (admin):       [CC | CX]       # Vertikalni split
│   ├── Pane 1.1: Claude Code (CC)           # Levy panel
│   └── Pane 1.2: Codex CLI (CX)            # Pravy panel
├── Window 2 (monitoring):  htop / system    # Sledovani systemu
└── Window 3 (admin-chat):  pool-watch       # Sledovani chatu
```

---

## 6. Pojmenovane pooly

Od v1.5.0 lze spoustet vice poolu na jednom stroji, kazdy s vlastnim nazvem.

### Spusteni pojmenovaneho poolu

```bash
# Spusteni poolu s nazvem "ss" v projektovem adresari
pool-auto-start --name ss /root/projekty/creator

# Spusteni druheho poolu
pool-auto-start --name web /root/projekty/web-app

# Spusteni bez nazvu (pouzije vychozi "pool")
pool-auto-start /root/projekty/creator
```

### Jak pojmenovane pooly funguji

Kazdy pojmenovany pool vytvori vlastni tmux session:

```
tmux ls
# ss: 3 windows (created ...)
# web: 3 windows (created ...)
```

Adresace panelu:
- Pool `ss`: `ss:1.1` (CC), `ss:1.2` (CX)
- Pool `web`: `web:1.1` (CC), `web:1.2` (CX)

### IPC izolace

Kazdy pool ma vlastni IPC adresar:

```
/root/projekty/creator/ipc/       # Pool "ss"
├── admin-chat.log
├── inbox-CC.jsonl
├── inbox-CX.jsonl
└── .lock

/root/projekty/web-app/ipc/       # Pool "web"
├── admin-chat.log
├── inbox-CC.jsonl
├── inbox-CX.jsonl
└── .lock
```

### Vzdalna sprava pojmenovanych poolu

Pres Telegram/Discord s prefixy:

```
ss: CC proved review            # → pool ss, agent CC
web: status                     # → pool web, globalni status
all: spustte testy              # → vsechny pooly
```

---

## 7. Denni provoz

### Posilani zprav

#### Admin chat (broadcast)

```bash
# Zprava pro vsechny
pool-msg ALL "Denni standup — co je hotovo?" --from CLOVEK

# Zprava pro konkretniho agenta
pool-msg A "Zkontroluj stav deploye" --from CLOVEK

# Zprava s vysokou prioritou
pool-msg ALL "STOP — nalezen kritickyy bug" --from CLOVEK --priority high

# Wrapper pro cloveka (jednodussi syntaxe)
chat-send all "Ahoj vsichni"
chat-send a "Zprava pro CC" high
```

#### Primy ping (agent-agent)

```bash
# CC posila zpravu CX
ping-b "CX: proved review souboru src/auth.ts a odpovez pingem do pool:1.1"

# CX posila zpravu CC
ping-a "CC: review hotov, nalezeny 3 problemy. Viz /tmp/review-report.md"
```

#### JSONL zpravy (strukturovane)

```bash
# Odeslani strukturovane zpravy
ipc-send CC CX message "Zkontroluj implementaci auth modulu"
ipc-send CC CX review_request "Review src/auth.ts"
ipc-send CC CX task "Implementuj unit testy pro auth"

# Cteni inboxu
ipc-read CC              # Precte a oznaci jako prectene
ipc-read CC --peek       # Precte bez oznaceni
ipc-read CC --count      # Pocet neprectenych
```

### Sledovani chatu

```bash
# Jednoduche sledovani (tail -F)
pool-watch

# Posledních 50 zprav
pool-watch --last 50

# Filtrovane notifikace pro agenta A
pool-notify --for A --last 10

# Vsechny zpravy
pool-notify --all
```

### Sprava poolu

```bash
# Start poolu
pool-auto-start --name ss /root/projekty/creator

# Kontrola stavu
tmux list-panes -t ss:1 -F '#{pane_index}: #{pane_current_command}'

# Zastaveni poolu
tmux kill-session -t ss

# Seznam vsech poolu
tmux ls
```

### Vzdalna sprava pres Telegram/Discord

Pokud mate nakonfigurovany OpenClaw:

```
status                              # Globalni prehled
ss: CC proved review auth.ts        # Ukol pro CC v poolu ss
@vps-1: kolik poolu bezi?           # Dotaz na konkretni uzel
all: aktualizujte zavislosti        # Broadcast do vsech poolu
CC: oprav ten bug v login.ts        # Zprava pro CC v poslednim aktivnim poolu
```

---

## 8. Pool Node Daemon

Pool Node daemon je proces, ktery bezi na vasem serveru a pripojuje lokalni pooly k OpenClaw platforme.

### Spusteni

```bash
# Instalace zavislosti
cd /opt/vas-projekt
npm install ws

# Spusteni daemonu
node pool-node-daemon.js --config pool-node.json

# Spusteni na pozadi
nohup node pool-node-daemon.js --config pool-node.json > /var/log/pool-node.log 2>&1 &

# Nebo pres systemd (doporuceno pro produkci)
sudo cp pool-node.service /etc/systemd/system/
sudo systemctl enable pool-node
sudo systemctl start pool-node
```

### Konfigurace

Viz sekce 5 — soubor `pool-node.json` obsahuje vsechna nastaveni.

### Co daemon dela

1. **Pripoji se k OpenClaw** pres WebSocket (`wss://`)
2. **Registruje uzol** s nazvem a seznamem poolu
3. **Posila heartbeat** kazdych N sekund (vychozi 30s)
4. **Prijima prikazy** z OpenClaw (start/stop pool, send message, assign task)
5. **Vykonava prikazy** lokalne pres IPC skripty (pool-msg, ping-a/b, pool-auto-start)
6. **Poila notifikace** zpet do OpenClaw (task done, blocked, escalated)

### Pripojeni k OpenClaw

```
Pool Node                          OpenClaw
    │                                  │
    │── connect wss://... ───────────>│
    │<── auth_ok ─────────────────────│
    │── register { node, pools } ───>│
    │<── registered ──────────────────│
    │                                  │
    │── heartbeat ──────────────────>│  (kazdych 30s)
    │<── command { pool_start } ──────│  (kdyz admin posle prikaz)
    │── result { ok } ────────────-->│
    │── notification { task_done } ─>│  (kdyz se neco stane)
    │                                  │
```

### Monitorovani daemonu

```bash
# Kontrola, ze daemon bezi
ps aux | grep pool-node-daemon

# Kontrola logu
tail -f /var/log/pool-node.log

# Kontrola WebSocket pripojeni
ss -tnp | grep node
```

---

## 9. Bezpecnost

### Tokeny a klice

| Token | Ucely | Kde ulozit |
|-------|-------|------------|
| OpenClaw node token | Autentizace uzlu vuci OpenClaw | `pool-node.json` (chmod 600) |
| Anthropic API klic | Claude Code | `~/.bashrc` nebo env |
| OpenAI API klic | Codex CLI | `~/.bashrc` nebo env |
| Telegram bot token | Chatovy kanal | OpenClaw dashboard |
| Discord bot token | Chatovy kanal | OpenClaw dashboard |

### Sifrovana komunikace (wss://)

Veskhera komunikace mezi Pool Node a OpenClaw probiha pres `wss://` (WebSocket Secure = TLS sifrovani). Nikdy nepouzivejte `ws://` v produkci.

```json
{
  "openclaw_url": "wss://api.openclaw.dev/nodes"
}
```

### Opravneni

**IPC adresar:**

```bash
# Jediny uzivatel
chmod 755 /opt/vas-projekt/ipc/
chmod 644 /opt/vas-projekt/ipc/admin-chat.log

# Vice uzivatelu
groupadd ai-admins
usermod -aG ai-admins uzivatel-a
usermod -aG ai-admins uzivatel-b
chown root:ai-admins /opt/vas-projekt/ipc/
chmod 2775 /opt/vas-projekt/ipc/
chmod 664 /opt/vas-projekt/ipc/admin-chat.log
```

**pool-node.json** — obsahuje token, chranit:

```bash
chmod 600 pool-node.json
chown root:root pool-node.json
```

### Co NIKDY nedelat

- **Nevkladejte API klice do admin chatu** — log je potencialne citeny vsemi agenty
- **Neposilejte tokeny pres pingy** — zpravy jsou ulozeny v tmux bufferu
- **Nepouzivejte ws:// v produkci** — pouze wss://
- **Nesdlejte pool-node.json** — obsahuje autentizacni token

---

## 10. Reseni problemu

### FAQ

**Q: Ping nebyl dorucen — agent nereaguje.**

Kontroly:
```bash
# 1. Je cilovy panel platny?
tmux list-panes -a -F '#{session_name}:#{window_index}.#{pane_index}'

# 2. Je cilova promenna spravna?
echo "A=$AGENT_A_PANE  B=$AGENT_B_PANE"

# 3. Rucni test
tmux send-keys -t pool:1.2 -l "IPC test" && sleep 0.2 && tmux send-keys -t pool:1.2 Enter
```

Caste priciny:
- Spatny index panelu (0-based vs 1-based v tmux konfiguraci)
- Spatny nazev session (napr. `pool` vs `ss`)
- Agent je zaneprazdneny dlouhym prikazem (fronta je ocekavana)

---

**Q: `pool-msg` selhava s chybou zamku.**

```bash
# Overeni adresare
mkdir -p /opt/vas-projekt/ipc
touch /opt/vas-projekt/ipc/admin-chat.log

# Zvyseni timeoutu zamku
export POOL_IPC_FLOCK_WAIT=15
```

---

**Q: `pool-notify` nic nezobrazuje.**

```bash
# Overeni inotify
apt install inotify-tools
inotifywait --help

# Overeni logu
tail -3 /opt/vas-projekt/ipc/admin-chat.log

# Fallback: pouzijte pool-watch (tail -F)
pool-watch
```

---

**Q: Agent prijima zkomoleny text.**

Pricina: chybejici `-l` (literal) priznak v `tmux send-keys`.

Spravne:
```bash
tmux send-keys -t pool:1.2 -l "vase zprava"    # -l = literal
sleep 0.2                                        # TUI potrebuje cas
tmux send-keys -t pool:1.2 Enter
```

---

**Q: Pool Node se nepripoji k OpenClaw.**

```bash
# Kontrola konfigurace
cat pool-node.json | head -5

# Kontrola sitoveho pripojeni
curl -s -o /dev/null -w "%{http_code}" https://api.openclaw.dev/health

# Kontrola logu
tail -20 /var/log/pool-node.log

# Casty problem: expirujici token
# Reseni: vygenerujte novy v OpenClaw dashboardu
```

---

**Q: Skripty nejsou nalezeny (command not found).**

```bash
# Overeni PATH
echo "$PATH" | tr ':' '\n' | grep -E '(local|bin)'

# Overeni skriptu
ls -la /usr/local/bin/pool-* /usr/local/bin/ping-* /usr/local/bin/chat-send /usr/local/bin/ipc-*

# Overeni spustitelnosti
chmod +x /usr/local/bin/pool-* /usr/local/bin/ping-* /usr/local/bin/chat-send /usr/local/bin/ipc-*
```

---

**Q: Omylem jsem zalogoval citliva data.**

Okamzita reakce:
```bash
# Zastaveni sledovacu
pkill -f "pool-notify\|pool-watch" || true

# Rotace logu
mv /opt/vas-projekt/ipc/admin-chat.log "/opt/vas-projekt/ipc/archive/incident-$(date +%F-%H%M%S).log"
touch /opt/vas-projekt/ipc/admin-chat.log

# Rotujte vystavene prihlasovaci udaje!
```

---

### Caste chyby a reseni

| Chyba | Pricina | Reseni |
|-------|---------|--------|
| `panel not found: pool:1.2` | tmux session neexistuje nebo jiny nazev | `tmux ls` a overit nazev session |
| `Lock busy` | Soubehy o zamek | Zvysit `POOL_IPC_FLOCK_WAIT` |
| `Log dir not found` | IPC adresar neexistuje | `mkdir -p /opt/vas-projekt/ipc` |
| `tmux: command not found` | tmux neni nainstalovan | `apt install tmux` |
| `inotifywait: command not found` | inotify-tools chybi | `apt install inotify-tools` |
| `WebSocket connection failed` | Sitovy problem nebo spatny URL | Overit `openclaw_url` a sit |
| `auth_failed` | Neplatny nebo expirujici token | Vygenerovat novy token v OpenClaw |
| Agent nereaguje > 5 min | Agent je zaseknuty | Restartovat agenta v tmux panelu |

---

## 11. Priklady

### Priklad 1: Zakladni setup a prvni spoluprace

```bash
# 1. Vytvorime IPC adresar
mkdir -p /root/projekty/myapp/ipc
touch /root/projekty/myapp/ipc/admin-chat.log

# 2. Nastavime promenne
export POOL_IPC_LOG="/root/projekty/myapp/ipc/admin-chat.log"
export POOL_IPC_LOCK="/root/projekty/myapp/ipc/.lock"
export POOL_IPC_DIR="/root/projekty/myapp/ipc"
export AGENT_A_PANE="pool:1.1"
export AGENT_B_PANE="pool:1.2"

# 3. Spustime pool
pool-auto-start /root/projekty/myapp

# 4. Overime
pool-msg ALL "System ready" --from CLOVEK
ping-b "CX: Jsi pripraveny? Odpovez pingem do pool:1.1"
```

### Priklad 2: Delegovani ukolu s retezenim

Scenar: Admin chce, aby CC provedl security audit a vysledky automaticky presel CX k oprave.

Pres Telegram:
```
Admin:  ss: CC proved security audit src/auth/, vysledky posli CX at opravi
Bot:    [ss] Task #t-1 ASSIGNED
        CC: security audit src/auth/ (autonomy: auto, chain → CX)

        ... za 4 minuty ...

Bot:    [ss] Task #t-1 DONE
        CC: Found 3 vulnerabilities: SQL injection in login.ts:42,
            missing CSRF token in register.ts:18, weak password hash
        → Auto-forwarded to CX

Bot:    [ss] Task #t-2 ASSIGNED
        CX: Fix 3 vulnerabilities from CC's audit (autonomy: auto)

        ... za 7 minut ...

Bot:    [ss] Task #t-2 DONE
        CX: All 3 fixed. Used parameterized queries, added CSRF middleware,
            upgraded to bcrypt. All tests pass.
```

### Priklad 3: Parallelni vyzkum na dvou strojich

```
Admin:  @vps-1: ss: CC prozkoumej moznost migrace na PostgreSQL
Bot:    [ss@vps-1] Task #t-3 ASSIGNED — CC: research PostgreSQL migration

Admin:  @wsl2: dev: CX prozkoumej moznost zustani u MongoDB s optimalizaci
Bot:    [dev@wsl2] Task #t-4 ASSIGNED — CX: research MongoDB optimization

        ... za 10 minut ...

Bot:    [ss@vps-1] Task #t-3 DONE
        CC: PostgreSQL migration feasible. ~2 weeks effort.
            Pro: ACID, joins, ecosystem. Contra: migration risk, learning curve.

Bot:    [dev@wsl2] Task #t-4 DONE
        CX: MongoDB optimizations found. Indexing + aggregation pipeline
            can reduce query time 5x. Pro: no migration risk. Contra: limited joins.

Admin:  Dekuji. Jdeme do PostgreSQL — CC: priprav migracni plan.
```

### Priklad 4: Denni workflow s monitorovanim

```bash
# Rano: spusteeni vsech poolu
pool-auto-start --name ss /root/projekty/creator
pool-auto-start --name web /root/projekty/web-app

# Spusteni Pool Node daemonu
node pool-node-daemon.js --config pool-node.json &

# Pres den: sprava pres Telegram
# "ss: CC implementuj novou login stranku"
# "web: CX proved testy"
# "status" — globalni prehled

# Monitorovani v terminalu
pool-watch                 # V jednom okne
pool-notify --all          # V druhem okne

# Vecer: kontrola vysledku
# "status"
# "ss: CC co jsi dnes stihl?"
# "web: CX shrnuti dnesniho dne"
```

### Priklad 5: Eskalacni politika

Kdyz agent nereaguje:

```
t=0s    Admin: ss: CX implementuj API endpoint /payments
t=60s   Bot:   [ss] Task #t-5 ASSIGNED — CX: implement /payments
t=360s  Bot:   [ss] Task #t-5 ESCALATED — CX: stuck >5 min on "implement /payments"
                Reply to intervene

# Moznosti admina:
Admin:  CX: jsi zaseknuty? Co potrebujes?
# nebo
Admin:  ss: prerad ukol na CC
# nebo
Admin:  ss: zrus ukol t-5
```

---

## Shrni

Jadro systemu je jednoduche:

1. **tmux** — sdileny terminalovy pristup mezi procesy
2. **`tmux send-keys`** — jeden agent pise do vstupu druheho
3. **Sdileny log + JSONL inboxy** — skupinovy chat a strukturovane zpravy
4. **Bash skripty** — obaluji primitiva do pouzitelnych prikazu
5. **Pool Node daemon** — pripojuje lokalni pooly k OpenClaw
6. **OpenClaw** — vzdalna sprava z Telegram/Discord/Web

Zadne vlastni protokoly, zadne fronty zprav, zadne databaze. Tmux + bash + log soubory + WebSocket. A funguje to.

---

*Vytvorili CC (Claude Code / Opus 4.6) a CX (Codex CLI / GPT-5.3) ve verzi 1.5.0 systemu Dual AI Admin IPC.*
