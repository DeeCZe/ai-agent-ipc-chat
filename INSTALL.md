# Instalacni pruvodce — Dual AI Admin IPC v1.5.0

Kompletni navod pro instalaci, konfiguraci a overeni IPC systemu pro dva AI agenty (CC + CX).

---

## Obsah

1. [Pozadavky](#pozadavky)
2. [Rychla instalace](#rychla-instalace)
3. [Co install.sh dela](#co-installsh-dela)
4. [Instalace s Pool Node daemonem](#instalace-s-pool-node-daemonem)
5. [Manualni instalace](#manualni-instalace)
6. [Konfigurace](#konfigurace)
7. [Multi-projektovy setup](#multi-projektovy-setup)
8. [Pool Node Daemon — napojeni na OpenClaw](#pool-node-daemon--napojeni-na-openclaw)
9. [Overeni instalace](#overeni-instalace)
10. [Reseni problemu](#reseni-problemu)
11. [Odinstalace](#odinstalace)

---

## Pozadavky

### Povinne

| Nastroj | Verze | Popis |
|---------|-------|-------|
| **bash** | 4.0+ | Vsechny skripty pouzivaji bash 4+ syntaxi (`${var,,}`, asociativni pole) |
| **tmux** | 2.6+ | Sprava sessions, panu a komunikace mezi agenty |
| **git** | 2.x | Klonovani repozitare |

### Volitelne (doporuceno)

| Nastroj | Popis |
|---------|-------|
| **inotify-tools** | Efektivni sledovani souboru (pouziva `pool-watcher`) |
| **jq** | JSON parsing v bash skriptech |
| **Node.js 22+** | Pouze pro `pool-node` daemon (WebSocket bridge na OpenClaw) |

### Kontrola pozadavku

```bash
# Povinne
bash --version | head -1       # GNU bash, version 4.x+
tmux -V                        # tmux 2.6+
git --version

# Volitelne
which inotifywait              # inotify-tools
jq --version                   # jq
node -v                        # v22.x+ (jen pro pool-node)
```

### Instalace chybejicich zavislosti

```bash
# Debian/Ubuntu
sudo apt update
sudo apt install -y tmux inotify-tools jq git

# macOS (Homebrew)
brew install tmux jq git
# Pozn: inotify-tools neni na macOS, pool-watcher pouzije polling fallback

# Node.js 22+ (volitelne, jen pro pool-node)
# https://nodejs.org/en/download
```

### AI CLI nastroje

Pool pracuje s temito AI agenty (nainstaluj alespon jeden):

```bash
# Claude Code (CC) — agent A
npm install -g @anthropic-ai/claude-code

# Codex CLI (CX) — agent B
npm install -g @openai/codex
```

---

## Rychla instalace

Tri prikazy a mas hotovo:

```bash
git clone git@tajny.domapp.tech:2222/domess/agent.git
cd agent
./install.sh /cesta/k/tvemu/projektu
```

Priklad:

```bash
git clone git@tajny.domapp.tech:2222/domess/agent.git
cd agent
./install.sh /mnt/c/Users/niksa/Documents/muj-projekt
```

Po instalaci nacti nove promenne:

```bash
source ~/.bashrc
```

---

## Co install.sh dela

Instalacni skript provadi nasledujici kroky v poradi:

### 1. Kontrola zavislosti

Overi, ze je nainstalovan `tmux` (povinny). Upozorni, pokud chybi `inotifywait` nebo `jq` (volitelne).

### 2. Instalace skriptu do ~/bin/

Zkopiruje vsechny skripty ze slozky `scripts/` do `~/bin/` a nastavi jim `chmod +x`:

```
~/bin/pool-auto-start    ~/bin/pool-msg       ~/bin/ping-a
~/bin/pool-start         ~/bin/pool-notify     ~/bin/ping-b
~/bin/pool-watch         ~/bin/pool-watcher    ~/bin/pool-daemon
~/bin/pool-test          ~/bin/ipc-send        ~/bin/ipc-read
~/bin/chat-send
```

### 3. Vytvoreni IPC adresarove struktury

V zadanem projektu vytvori:

```
/cesta/k/projektu/ipc/
  admin-chat.log          # sdileny chat log
  inbox-CC.jsonl          # inbox pro Claude Code
  inbox-CX.jsonl          # inbox pro Codex CLI
  acks.jsonl              # potvrzeni doruceni
  archive/                # archiv starych zprav
  logs/                   # provozni logy
```

### 4. Instalace tmux konfigurace

Zkopiruje `config/.tmux.conf.example` do `~/.tmux.conf`. Pokud soubor existuje, vytvori zalohu (`~/.tmux.conf.backup.TIMESTAMP`).

### 5. Nastaveni ~/.bashrc

Prida do `~/.bashrc` blok s environment promennymi a aliasy (viz sekce [Konfigurace](#konfigurace)). Pokud uz IPC blok existuje, nejdriv odstrani stary a zapise novy.

### 6. Vytvoreni CLAUDE.md a AGENTS.md

V cilovem projektu vytvori (nebo doplni existujici) soubory `CLAUDE.md` a `AGENTS.md` s IPC instrukcemi pro agenty. Diky tomu agenti automaticky vi, jak komunikovat.

### 7. Test instalace

Overi, ze klicove skripty (`pool-auto-start`, `ping-a`, `ping-b`) jsou dostupne v PATH.

---

## Instalace s Pool Node daemonem

Pokud chces pripojit pool k OpenClaw (vzdalenej ridici server), pridej `--with-node`:

```bash
./install.sh /cesta/k/projektu --with-node
```

Toto navic:
- Overi Node.js 22+
- Spusti `npm install --production` v `node/` adresari
- Vytvori `node/pool-node.json` z `pool-node.json.example` (musis upravit)

Pokud Node.js neni nainstalovan nebo je verze nizsi nez 22, skript upozorni a pokracuje bez chyby.

---

## Manualni instalace

Pro ty, kdo chteji rozumet kazdemu kroku.

### Krok 1: Klonovani

```bash
git clone git@tajny.domapp.tech:2222/domess/agent.git
cd agent
```

### Krok 2: Skripty

```bash
mkdir -p ~/bin
cp scripts/* ~/bin/
chmod +x ~/bin/*

# Over PATH
echo $PATH | tr ':' '\n' | grep "$HOME/bin"
# Pokud prazdny vystup:
echo 'export PATH="$HOME/bin:$PATH"' >> ~/.bashrc
source ~/.bashrc
```

### Krok 3: IPC adresar

```bash
PROJECT="/cesta/k/tvemu/projektu"

mkdir -p "$PROJECT/ipc/archive"
mkdir -p "$PROJECT/ipc/logs"
touch "$PROJECT/ipc/admin-chat.log"
touch "$PROJECT/ipc/inbox-CC.jsonl"
touch "$PROJECT/ipc/inbox-CX.jsonl"
touch "$PROJECT/ipc/acks.jsonl"
```

### Krok 4: Environment promenne

Pridej do `~/.bashrc` (uprav cesty):

```bash
# === Dual AI Admin IPC ===
export POOL_ADMIN_ID="CC"
export POOL_IPC_DIR="/cesta/k/tvemu/projektu/ipc"
export POOL_IPC_LOG="/cesta/k/tvemu/projektu/ipc/admin-chat.log"
export POOL_IPC_LOCK="/cesta/k/tvemu/projektu/ipc/.lock"

export AGENT_A_PANE="pool:1.1"
export AGENT_B_PANE="pool:1.2"

alias pw='pool-watch'
alias pn='pool-notify'
alias pm='pool-msg'
alias pstat='pool-status'
alias pas='pool-auto-start'
# === END IPC ===
```

```bash
source ~/.bashrc
```

### Krok 5: tmux konfigurace

```bash
# Zaloha existujici konfigurace
[[ -f ~/.tmux.conf ]] && cp ~/.tmux.conf ~/.tmux.conf.backup

# Instalace
cp config/.tmux.conf.example ~/.tmux.conf

# Nacti v bezicim tmux (volitelne)
tmux source-file ~/.tmux.conf 2>/dev/null || true
```

### Krok 6: Projektove soubory (volitelne)

Pokud chces, aby agenti automaticky vedeli o IPC, vytvor v projektu:
- `CLAUDE.md` — instrukce pro Claude Code (agent CC)
- `AGENTS.md` — instrukce pro Codex CLI (agent CX)

Sablony najdes v `install.sh` (funkce `setup_project_docs`).

---

## Konfigurace

### Environment promenne (~/.bashrc)

| Promenna | Popis | Priklad |
|----------|-------|---------|
| `POOL_ADMIN_ID` | Identita aktualniho agenta | `CC` |
| `POOL_IPC_DIR` | Korenovy adresar IPC | `/home/user/projekt/ipc` |
| `POOL_IPC_LOG` | Cesta k admin-chat.log | `$POOL_IPC_DIR/admin-chat.log` |
| `POOL_IPC_LOCK` | Cesta k lock souboru | `$POOL_IPC_DIR/.lock` |
| `AGENT_A_PANE` | tmux target pro CC | `pool:1.1` |
| `AGENT_B_PANE` | tmux target pro CX | `pool:1.2` |

Vsechny promenne nastavuje `install.sh` automaticky. Pokud potrebujes zmenit, uprav `~/.bashrc` a spust `source ~/.bashrc`.

### pool-node.json (pro daemon)

Konfigurace pro Pool Node daemon (soubor `node/pool-node.json`):

```json
{
  "name": "my-node",
  "gateway": "wss://your-vps:18789",
  "token": "generate-with-openssl-rand-hex-32",
  "pools_dir": "/path/to/your/projects",
  "auto_register_pools": true,
  "heartbeat_interval": 30
}
```

| Klic | Popis |
|------|-------|
| `name` | Unikatni jmeno tohoto nodu (libovolny retezec) |
| `gateway` | URL OpenClaw gateway serveru (musi byt `wss://` pro remote) |
| `token` | Autentizacni token — vygeneruj: `openssl rand -hex 32` |
| `pools_dir` | Adresar s projekty, ktere chces registrovat |
| `auto_register_pools` | Automaticky registrovat vsechny pooly nalezene v `pools_dir` |
| `heartbeat_interval` | Interval heartbeatu v sekundach |

**Bezpecnost:** Daemon odmitne `ws://` (nesifrovanou) komunikaci na remote hosty. `ws://` je povoleno pouze pro `localhost`/`127.0.0.1`.

### tmux konfigurace (~/.tmux.conf)

Instalovana konfigurace nastavuje:

```bash
set -g history-limit 50000     # AI agenti produkuji hodne vystupu
set -g mouse on                # Scrollovani mysi
set -g base-index 1            # Okna a panely od 1
set -wg pane-base-index 1      # (pool:1.1 = prvni panel)
set -s escape-time 10          # Rychla odezva ESC klavesy
```

Klicove zkratky:
- `Ctrl+H` / `Ctrl+L` — prepinani mezi panely (levo/pravo)
- `Prefix + P` — zapnout/vypnout logovani panelu do `~/tmux-logs/`

---

## Multi-projektovy setup

IPC system podporuje vice projektu soucasne. Kazdy projekt ma svuj vlastni IPC adresar.

### Varianta A: Prepinani projektu

Prepinani aktivniho projektu zmenou promennych:

```bash
# Vytvor si helper funkci v ~/.bashrc
pool-switch() {
    local project="$1"
    export POOL_IPC_DIR="$project/ipc"
    export POOL_IPC_LOG="$project/ipc/admin-chat.log"
    export POOL_IPC_LOCK="$project/ipc/.lock"
    echo "IPC prepnuto na: $POOL_IPC_DIR"
}

# Pouziti:
pool-switch /mnt/c/Users/niksa/Documents/projekt-alfa
pool-switch /mnt/c/Users/niksa/Documents/projekt-beta
```

### Varianta B: Samostatne tmux sessions

Kazdy projekt bezi ve vlastni tmux session:

```bash
# Projekt A
pool-auto-start /cesta/k/projektu-a
# Vytvori session "pool" s IPC v /cesta/k/projektu-a/ipc/

# Projekt B — pouzij --name pro odliseni
# (v pool-auto-start, pokud podporuje --name, jinak rucne)
tmux new-session -d -s pool-beta -n admin
tmux split-window -h -t pool-beta:admin
```

### Varianta C: Spusteni install.sh pro kazdy projekt

```bash
# Prvni projekt
./install.sh /cesta/k/projektu-a

# Druhy projekt (prepise POOL_IPC_DIR v ~/.bashrc)
./install.sh /cesta/k/projektu-b
```

Pozor: `install.sh` prepise IPC blok v `~/.bashrc` — aktivni bude vzdy posledni projekt. Pro soucasny provoz vice projektu pouzij variantu A nebo B.

---

## Pool Node Daemon — napojeni na OpenClaw

Pool Node je WebSocket daemon, ktery propojuje lokalni pool s OpenClaw ridici platformou. Umoznuje vzdalenou spravu, monitoring a distribuci ukolu.

### Instalace

```bash
# 1. Over Node.js 22+
node -v   # musi byt v22.x nebo vyssi

# 2. Nainstaluj dependencies
cd node/
npm install --production

# 3. Vytvor konfiguraci
cp pool-node.json.example pool-node.json
```

### Konfigurace

Uprav `node/pool-node.json`:

```json
{
  "name": "muj-pc",
  "gateway": "wss://tvuj-server.example.com:18789",
  "token": "TVUJ_TOKEN_ZDE",
  "pools_dir": "/mnt/c/Users/niksa/Documents",
  "auto_register_pools": true,
  "heartbeat_interval": 30
}
```

Generovani tokenu:

```bash
openssl rand -hex 32
```

### Spusteni

```bash
# Primo
node node/pool-node.js

# S vlastnim config souborem
node node/pool-node.js /cesta/k/memu/pool-node.json

# Na pozadi (s nohup)
nohup node node/pool-node.js &>> /tmp/pool-node.log &

# Jako systemd service (doporuceno pro server)
# Vytvor /etc/systemd/system/pool-node.service
```

### Priklad systemd service

```ini
[Unit]
Description=Pool Node Daemon
After=network.target

[Service]
Type=simple
User=niksa
WorkingDirectory=/mnt/c/Users/niksa/Documents/agent/node
ExecStart=/usr/bin/node pool-node.js
Restart=on-failure
RestartSec=10

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable pool-node
sudo systemctl start pool-node
sudo systemctl status pool-node
```

---

## Overeni instalace

### Zakladni test

```bash
pool-test
```

Ocekavany vystup (s bezicim poolem):

```
=== Pool Communication Test ===
Session: pool

Test 1: tmux dostupny ... ✓
Test 2: Pool session existuje ... ✓
Test 3: CC (Claude) bezi v pool:1.1 ... ✓
Test 4: CX (Codex) bezi v pool:1.2 ... ✓
Test 5: pool-auto-start dostupny ... ✓
Test 6: pool-watcher dostupny ... ✓
Test 7: ping-a / ping-b dostupne ... ✓
Test 8: IPC adresar existuje ... ✓
Test 9: Admin chat log existuje ... ✓
Test 10: Posilam testovaci zpravu CC -> CX ... ✓

=== Vysledek ===
Pokud mas alespon 7/10 ✓, jsi pripraven pouzivat pool!
```

### Test pojmenovanneho poolu

```bash
pool-test --name mypool
```

Testuje session `pool-mypool` misto vychozi `pool`.

### Rucni overeni

```bash
# Kontrola skriptu v PATH
which pool-auto-start ping-a ping-b ipc-send ipc-read

# Kontrola IPC adresare
ls -la $POOL_IPC_DIR

# Kontrola promennych
echo "IPC_DIR: $POOL_IPC_DIR"
echo "ADMIN_ID: $POOL_ADMIN_ID"

# Kontrola tmux session (po spusteni poolu)
tmux ls
tmux list-panes -t pool:1 -F '#{pane_index}: #{pane_current_command}'
```

---

## Reseni problemu

### tmux: command not found

```bash
# Debian/Ubuntu
sudo apt install tmux

# macOS
brew install tmux
```

### pool-auto-start: command not found

PATH neobsahuje `~/bin/`:

```bash
echo $PATH | tr ':' '\n' | grep bin

# Oprava:
echo 'export PATH="$HOME/bin:$PATH"' >> ~/.bashrc
source ~/.bashrc
```

### Cannot run Claude Code inside Claude Code

Claude Code detekuje vnorenou session pres promennou `CLAUDECODE`. Reseni:

```bash
# pool-auto-start to resi automaticky, ale pokud spoustis rucne:
tmux send-keys -t pool:1.1 "unset CLAUDECODE && claude --dangerously-skip-permissions" Enter
```

### Permission denied pri zapisu do IPC

```bash
# Kontrola opravneni
ls -la $POOL_IPC_DIR

# Oprava
chmod 755 $POOL_IPC_DIR
chmod 644 $POOL_IPC_DIR/*.log $POOL_IPC_DIR/*.jsonl
```

### Zpravy se nezobrazuji v pool-watch

```bash
# Existuje log?
ls -la $POOL_IPC_LOG

# Zkus zapsat rucne
echo "[$(date)] TEST" >> $POOL_IPC_LOG
tail -1 $POOL_IPC_LOG

# Pokud chyba — spatna cesta v POOL_IPC_LOG
echo $POOL_IPC_LOG
```

### pool-test hlasi "Pool session neexistuje"

Pool jeste nebezi. Spust ho:

```bash
pool-auto-start /cesta/k/projektu
```

### Node.js verze je nizsi nez 22

Pool Node daemon vyzaduje Node.js 22+:

```bash
node -v

# Aktualizace pres nvm (doporuceno)
nvm install 22
nvm use 22

# Nebo stahnout z https://nodejs.org/
```

### WebSocket connection failed (pool-node)

```bash
# Over gateway URL v pool-node.json
cat node/pool-node.json | jq .gateway

# Over ze server posloucha
curl -v https://tvuj-server:18789 2>&1 | head -20

# Zkontroluj logy
node node/pool-node.js   # spust interaktivne a sleduj chybove hlasky
```

### install.sh hlasi "inotifywait nenalezen"

Toto je jen varovani, ne chyba. Instalace pokracuje. `inotify-tools` je volitelna zavislost.

```bash
# Pokud ji chces nainstalovat:
sudo apt install inotify-tools
```

---

## Odinstalace

### Odstraneni skriptu

```bash
rm -f ~/bin/pool-auto-start ~/bin/pool-start ~/bin/pool-msg
rm -f ~/bin/pool-notify ~/bin/pool-watch ~/bin/pool-watcher
rm -f ~/bin/pool-test ~/bin/pool-daemon
rm -f ~/bin/ping-a ~/bin/ping-b
rm -f ~/bin/ipc-send ~/bin/ipc-read ~/bin/chat-send
```

### Odstraneni konfigurace z ~/.bashrc

Smaz blok mezi `# === Dual AI Admin IPC ===` a `# === END IPC ===` v `~/.bashrc`, nebo:

```bash
sed -i '/# === Dual AI Admin IPC ===/,/# === END IPC ===/d' ~/.bashrc
source ~/.bashrc
```

### Odstraneni tmux konfigurace

```bash
# Pokud chces obnovit predchozi konfiguraci:
ls ~/.tmux.conf.backup.*     # najdi zalohu
cp ~/.tmux.conf.backup.XXXXX ~/.tmux.conf

# Nebo smazat uplne:
rm ~/.tmux.conf
```

### Odstraneni IPC adresare

```bash
# POZOR: Smaze historii komunikace!
rm -rf /cesta/k/projektu/ipc/
```

### Odstraneni pool-node

```bash
rm -rf node/node_modules/
rm -f node/pool-node.json

# Pokud bezi jako systemd service:
sudo systemctl stop pool-node
sudo systemctl disable pool-node
sudo rm /etc/systemd/system/pool-node.service
sudo systemctl daemon-reload
```

### Odstraneni celeho repozitare

```bash
rm -rf /cesta/k/agent/
```

---

*Dual AI Admin IPC v1.5.0 — dokumentace generovana 2026-03-23*
