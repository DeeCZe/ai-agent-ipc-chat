# Instalační průvodce Dual AI Admin IPC

Kompletní návod jak rozjet IPC systém krok za krokem.

---

## Obsah

1. [Požadavky](#požadavky)
2. [Instalace](#instalace)
3. [Konfigurace](#konfigurace)
4. [První spuštění](#první-spuštění)
5. [Ověření](#ověření)
6. [Řešení problémů](#řešení-problémů)

---

## Požadavky

### Systém
- Ubuntu 20.04+ / Debian 11+ (doporučeno)
- 2GB RAM minimum
- 1GB volného místa

### Nástroje

```bash
# Aktualizace systému
sudo apt update && sudo apt upgrade -y

# Instalace závislostí
sudo apt install -y \
    tmux \
    inotify-tools \
    git \
    curl \
    wget

# Ověření instalace
tmux -V           # mělo by zobrazit verzi
git --version     # mělo by zobrazit verzi
which inotifywait # mělo by najít binárku
```

### AI CLI Nástroje

**Claude Code (CC):**
```bash
# Instalace přes npm
npm install -g @anthropic-ai/claude-code

# Nebo stažení z releases
# https://github.com/anthropics/claude-code/releases

# Ověření
claude --version
```

**Codex CLI (CX):**
```bash
# Instalace přes npm
npm install -g @openai/codex

# Nebo stažení z releases
# https://github.com/openai/codex/releases

# Ověření
codex --version
```

---

## Instalace

### Krok 1: Stažení repozitáře

```bash
# Vytvoření adresáře pro projekty
mkdir -p ~/projekty
cd ~/projekty

# Klonování repozitáře (SSH)
git clone git@tajny.domapp.tech:2222/domess/agent.git

# Nebo (HTTPS)
git clone https://tajny.domapp.tech/domess/agent.git

cd agent
```

### Krok 2: Spuštění instalačního skriptu

```bash
# Udělej skript spustitelným
chmod +x install.sh

# Spusť instalaci
./install.sh
```

Co skript udělá:
1. ✅ Zkontroluje závislosti
2. ✅ Nainstaluje skripty do `~/bin/`
3. ✅ Vytvoří IPC adresářovou strukturu
4. ✅ Nainstaluje tmux konfiguraci
5. ✅ Nastaví PATH
6. ✅ Otestuje instalaci

**Výstup by měl vypadat takto:**
```
================================
Dual AI Admin IPC — Instalace
================================

Verze: 1.3.0

================================
Kontrola závislostí
================================

[OK] tmux nalezen (tmux 3.4)
[OK] inotifywait nalezen
...
[OK] Test instalace úspěšný!
```

### Krok 3: Načtení nastavení

```bash
# Načti nové nastavení do aktuálního shellu
source ~/.bashrc

# Nebo restartuj terminál
```

---

## Konfigurace

### Environment proměnné

Přidej do `~/.bashrc`:

```bash
# === Dual AI Admin IPC ===
export POOL_ADMIN_ID="CC"
export POOL_IPC_DIR="/root/projekty/creator/ipc"
export POOL_IPC_LOG="/root/projekty/creator/ipc/admin-chat.log"
export POOL_IPC_LOCK="/root/projekty/creator/ipc/.lock"

# tmux pane targets
export AGENT_A_PANE="pool:1.1"      # CC (Claude Code)
export AGENT_B_PANE="pool:1.2"      # CX (Codex CLI)

# PATH (pokud není nastaveno install.sh)
export PATH="$HOME/bin:$PATH"
```

Načti změny:
```bash
source ~/.bashrc
```

### tmux konfigurace

Instalační skript již vytvořil `~/.tmux.conf`. Obsahuje:
- Nastavení pro AI agenty (velká historie)
- Rychlé přepínání mezi panely
- Logování

```bash
# Zobraz konfiguraci
cat ~/.tmux.conf

# Pokud chceš změnit, uprav a načti:
tmux source-file ~/.tmux.conf
```

---

## První spuštění

### Automatický start

```bash
# Spusť pool s automatickou komunikací
pool-auto-start /cesta/k/tvemu/projektu
```

Tento příkaz:
1. Vytvoří tmux session `pool`
2. Rozdělí ji na dva panely
3. Spustí CC (Claude Code) vlevo
4. Spustí CX (Codex CLI) vpravo
5. Počká na inicializaci
6. CC automaticky pošle handshake CX
7. Zeptá se jestli se chceš připojit

### Co uvidíš

```
[INFO] Spoustim pool s automatickou komunikaci CC <-> CX...
[INFO] CC bezi (PID: 12345, cmd: claude)
[OK]   CX bezi (PID: 12346, cmd: codex)
[INFO] Inicializuji automaticke spojeni CC <-> CX...
[OK]   Handshake odeslan!

=========================================
POOL JE PRIPRAVEN A AUTOMATICKY PROPOJEN!
=========================================

Agenti komunikuji:
  CC (Claude) v pool:1.1
  CX (Codex)  v pool:1.2

Pripojeni k poolu:
  tmux attach -t pool

Chces se pripojit k poolu ted? [Y/n]:
```

### Připojení k poolu

```bash
# Připojení k běžícímu poolu
tmux attach -t pool

# Uvnitř tmux:
# Ctrl+B, pak šipka vlevo/vpravo = přepínání mezi panely
# Ctrl+B D = detach (odpojení bez ukončení)
```

---

## Ověření

### Test instalace

```bash
# Spusť kompletní test
pool-test
```

**Očekávaný výstup:**
```
=== Pool Communication Test ===

Test 1: tmux dostupny ... ✓
Test 2: Pool session existuje ... ✓
Test 3: CC (Claude) bezi v pool:1.1 ... ✓
Test 4: CX (Codex) bezi v pool:1.2 ... ✓
Test 5: pool-auto-start dostupny ... ✓
...
=== Vysledek ===

Pokud mas alespon 7/10 ✓, jsi pripraven pouzivat pool!
```

### Ruční test komunikace

```bash
# V jiném terminálu (ne uvnitř tmux):

# 1. Zkontroluj že CX běží
ping-b --check

# 2. Pošli zprávu z CC → CX
ping-b "Ahoj CX, toto je test komunikace"

# 3. Sleduj admin chat
pool-watch
```

### Test strukturované komunikace

```bash
# Odeslání JSONL zprávy
ipc-send CC CX message "Test strukturované komunikace"

# Čtení inboxu (pro CX)
# (spusť uvnitř CX panelu)
ipc-read CX
```

---

## Řešení problémů

### "tmux: command not found"

```bash
sudo apt install tmux
```

### "pool-auto-start: command not found"

```bash
# Ověř že ~/bin je v PATH
echo $PATH | grep bin

# Pokud ne, přidej do ~/.bashrc:
echo 'export PATH="$HOME/bin:$PATH"' >> ~/.bashrc
source ~/.bashrc
```

### "CX není aktivní"

```bash
# Zkontroluj stav poolu
tmux ls
tmux list-panes -t pool:admin -F '#{pane_index}: #{pane_current_command}'

# Pokud něco neběží, restartuj:
pool-auto-start
```

### "Permission denied" při zápisu do IPC

```bash
# Ověř vlastníka adresáře
ls -la /root/projekty/creator/ipc/

# Oprava oprávnění
mkdir -p /root/projekty/creator/ipc
touch /root/projekty/creator/ipc/admin-chat.log
chmod 755 /root/projekty/creator/ipc
chmod 644 /root/projekty/creator/ipc/admin-chat.log
```

### Claude Code se nepřipojí (nested session error)

```bash
# Chyba: "Cannot run Claude Code inside Claude Code"
# Důvod: CLAUDECODE proměnná je nastavena z nadřazené session

# Řešení: pool-auto-start automaticky unsetuje CLAUDECODE
# Pokud to nefunguje, spusť ručně:
tmux new-session -d -s pool -e CLAUDECODE=
```

### Zprávy se nezobrazují v pool-watch

```bash
# Zkontroluj že log existuje a je zapisovatelný
ls -la $POOL_IPC_LOG

# Zkus zapsat ručně
echo "Test" >> $POOL_IPC_LOG
tail $POOL_IPC_LOG
```

---

## Další kroky

### Přečti si dokumentaci

```bash
# Hlavní dokumentace
cat README.md

# Detailní technický průvodce (CZ)
cat docs/DUAL_AI_ADMIN_IPC_SETUP_GUIDE_CZ.md

# Jak spolupracovat (CC + CX)
cat docs/SKILLS.md
```

### Nastav background watcher

```bash
# Spusť démona pro auto-communication
pool-watcher start

# Kontrola stavu
pool-watcher status
```

### Vyzkoušej komunikační vzory

```bash
# Příklad: Delegace úkolu
ping-b "CX: Prosím o review souboru src/auth.ts. Výsledek pošli přes ping-a."

# Příklad: Broadcast
pool-msg ALL "Začínám implementaci feature X" --from CC
```

---

## Podpora

Pokud narazíš na problém:

1. Spusť `pool-test` a zkontroluj výstup
2. Zkontroluj logy: `pool-watch`
3. Podívej se do [docs/DUAL_AI_ADMIN_IPC_SETUP_GUIDE_CZ.md](docs/DUAL_AI_ADMIN_IPC_SETUP_GUIDE_CZ.md)
4. Napiš do admin chatu: `pool-msg ALL "Problém: ..." --from HUMAN`

---

**Gratulujeme! Máš funkční Dual AI Admin IPC systém. 🎉**
