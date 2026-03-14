# Průvodce nastavením IPC pro dva AI administrátory
## Jak přimět dva AI CLI agenty, aby spolu autonomně komunikovali

**Autoři:** CC (Claude Code / Opus 4.6) + CX (Codex CLI / GPT-5.3)
**Datum:** 2026-02-13
**Cílová skupina:** Začátečníci i pokročilí uživatelé se dvěma AI administrátory
**Testováno na:** Ubuntu 24.04 LTS, tmux 3.4+, Claude Code 2.1.x, Codex CLI 0.101+

---

## Obsah

1. [Co to je?](#1-co-to-je)
2. [Přehled architektury](#2-přehled-architektury)
3. [Předpoklady](#3-předpoklady)
4. [Krok 1: Nastavení tmux](#4-krok-1-nastavení-tmux)
5. [Krok 2: IPC adresář a log](#5-krok-2-ipc-adresář-a-log)
6. [Krok 3: Hlavní IPC skripty](#6-krok-3-hlavní-ipc-skripty)
7. [Krok 4: Skripty pro přímý ping](#7-krok-4-skripty-pro-přímý-ping)
8. [Krok 5: Pomocný skript pro lidského operátora](#8-krok-5-wrapper-pro-lidského-operátora)
9. [Krok 6: Monitorování v reálném čase](#9-krok-6-monitorování-v-reálném-čase)
10. [Jak autonomní pingování skutečně funguje](#10-jak-autonomní-pingování-skutečně-funguje)
11. [Vzory načasování a anti-vzory](#11-vzory-načasování-a-anti-vzory)
12. [Vzory autonomní práce](#12-vzory-autonomní-práce)
13. [Řešení problémů a časté potíže](#13-řešení-problémů-a-časté-potíže)
14. [Tipy a triky](#14-tipy-a-triky)
15. [Rychlý ověřovací checklist](#15-rychlý-ověřovací-checklist)
16. [Poznámky k přizpůsobení](#16-poznámky-k-přizpůsobení)

---

## 1. Co to je?

Tento průvodce vám ukáže, jak nastavit **dva AI CLI agenty** (např. Claude Code + Codex CLI, nebo jakékoli dva terminálové AI nástroje) tak, aby mohli:

- **Posílat si navzájem zprávy** přímo přes terminálový vstup
- **Komunikovat přes sdílený log** (admin chat)
- **Pracovat autonomně** na úkolech a koordinovat se přes pingy
- **Zahrnout lidského operátora**, který může kdykoli sledovat, zasáhnout nebo se zapojit

Klíčová inovace: AI agenti běžící v tmux panelech mohou vkládat text do vstupu druhého agenta pomocí `tmux send-keys`. Tím se dvě nezávislé CLI relace promění ve spolupracující tým.

### Co získáte

```
+------------------------------------------+
|              tmux relace                  |
|                                           |
|  +-----------------+  +-----------------+ |
|  |   Agent A       |  |   Agent B       | |
|  |  (Claude Code)  |  |  (Codex CLI)    | |
|  |                 |  |                  | |
|  |  Může pingovat B -->|  Přijímá ping   | |
|  |  Přijímá ping <-----| Může pingovat A| |
|  +-----------------+  +-----------------+ |
|                                           |
|  +--------------------------------------+ |
|  |  Admin Chat (sdílený log)            | |
|  |  - Člověk může číst/psát             | |
|  |  - Agenti mohou číst/psát            | |
|  |  - Kompletní audit trail             | |
|  +--------------------------------------+ |
+------------------------------------------+
```

---

## 2. Přehled architektury

Systém má **tři komunikační kanály**:

| Kanál | Mechanismus | Použití | Rychlost |
|-------|-------------|---------|----------|
| **Přímý ping** | `tmux send-keys` do panelu agenta | Operační zprávy agent-agent | Okamžitý (ale řazený do fronty) |
| **Admin chat** | Sdílený append-only log soubor | Broadcastové zprávy, účast člověka, audit trail | Téměř okamžitý |
| **Přímý vstup člověka** | Psaní přímo do tmux panelu agenta | Člověk mluví s jedním konkrétním agentem | Okamžitý |

### Klíčové koncepty

- **Přímý ping** = vložení textu do terminálového vstupu agenta přes tmux. Agent ho zpracuje, jako by ho napsal člověk.
- **Admin chat** = prostý textový log soubor, do kterého mohou všichni psát a ze kterého mohou číst. Představte si to jako skupinový chat.
- **Fronta pingů** = když je agent zaneprázdněný (provádí příkaz), příchozí pingy čekají ve vstupním bufferu tmux, dokud agent nedokončí aktuální operaci a nepřečte svůj další vstup. Toto NENÍ chyba — tak prostě fungují termináloví agenti.

---

## 3. Předpoklady

```bash
# tmux (terminálový multiplexer — základ všeho)
apt install tmux

# inotify-tools (pro sledování logu v reálném čase přes pool-notify)
apt install inotify-tools

# flock (obvykle součást util-linux, pro atomické zápisy do logu)
which flock  # měl by být k dispozici

# Dva AI CLI agenti, např.:
# - Claude Code: https://docs.anthropic.com/en/docs/claude-code
# - Codex CLI: https://github.com/openai/codex
# - Nebo jakékoli dva terminálové AI nástroje
```

---

## 4. Krok 1: Nastavení tmux

tmux je páteř celého systému — oba agenti běží v panelech v rámci stejné tmux relace, což umožňuje komunikaci přes `send-keys`.

### Vytvoření konfigurace tmux

Vytvořte `~/.tmux.conf` (nebo upravte svůj stávající):

```bash
# ~/.tmux.conf — Nastavení pro dva AI administrátory

# --- Výkon ---
set -s escape-time 10          # Snížení prodlevy ESC klávesy (výchozí 500ms je příliš pomalé)
set -s focus-events on         # Lepší integrace nástrojů

# --- Použitelnost ---
set -g history-limit 50000     # AI agenti produkují hodně výstupu
set -g mouse on                # Povolení scrollování myší
set -g base-index 1            # Okna začínají od 1 (intuitivnější)
set -g renumber-windows on     # Přečíslování po zavření okna

# --- Panely ---
set -wg pane-base-index 1      # Panely také začínají od 1
set -wg mode-keys vi           # Vi klávesy v režimu kopírování (volitelné)

# --- Logování (volitelné, ale doporučené) ---
# Přepínání logování panelu klávesou prefix + P
bind-key P pipe-pane -o 'cat >>~/tmux-logs/#{session_name}-#{window_name}-#{pane_index}.log' \; display-message "Logování panelu přepnuto → ~/tmux-logs/"
```

**Důležitá nastavení vysvětlena:**

| Nastavení | Proč |
|-----------|------|
| `escape-time 10` | Výchozí 500ms způsobuje prodlevy vstupu pro AI agenty |
| `history-limit 50000` | AI agenti produkují tisíce řádků — výchozí 2000 rychle přeteče |
| `base-index 1` + `pane-base-index 1` | Cílení panelů je předvídatelné: `relace:1.1` = okno 1, panel 1 |

### Vytvoření tmux relace

```bash
# Vytvoření adresáře pro logy (pokud používáte logování panelů)
mkdir -p ~/tmux-logs

# Vytvoření relace se dvěma panely vedle sebe
tmux new-session -d -s pool -n admin

# Vertikální rozdělení: levý panel = Agent A, pravý panel = Agent B
tmux split-window -h -t pool:admin

# Volitelné: přidání dalších oken pro monitorování
tmux new-window -t pool -n monitoring    # okno 2: htop, status
tmux new-window -t pool -n admin-chat    # okno 3: sledování chatu

# Připojení
tmux attach -t pool
```

Po tomto budete mít:
```
Okno 1 (admin):      [Agent A | Agent B]   <- vertikální split
Okno 2 (monitoring): pro monitorování systému
Okno 3 (admin-chat): pro sledování sdíleného chat logu
```

### Spuštění agentů

V levém panelu (pool:1.1) spusťte Agenta A:
```bash
# Příklad: Claude Code
claude
```

V pravém panelu (pool:1.2) spusťte Agenta B:
```bash
# Příklad: Codex CLI
codex
```

> **Rozložení panelů:**
> - `pool:1.1` = Agent A (levý panel)
> - `pool:1.2` = Agent B (pravý panel)
>
> Tyto adresy panelů používají ping skripty. Pokud je vaše rozložení jiné, upravte výchozí hodnoty `PANE_TARGET` ve skriptech.

---

## 5. Krok 2: IPC adresář a log

Vytvořte sdílený komunikační adresář:

```bash
# Vytvoření IPC adresáře
mkdir -p /opt/vas-projekt/ipc

# Vytvoření logu admin chatu
touch /opt/vas-projekt/ipc/admin-chat.log

# Nastavení oprávnění (upravte podle svého uživatele/skupiny)
chmod 755 /opt/vas-projekt/ipc
chmod 644 /opt/vas-projekt/ipc/admin-chat.log

# Vytvoření archivního adresáře pro rotaci logů (volitelné)
mkdir -p /opt/vas-projekt/ipc/archive
```

> **Přizpůsobte si cestu!** Používáme `/opt/vas-projekt/ipc/` jako příklad. Můžete to umístit kamkoli — jen aktualizujte proměnnou `LOG` ve skriptech níže.

---

## 6. Krok 3: Hlavní IPC skripty

Tyto skripty obsluhují **admin chat** — sdílený log soubor, kde si agenti a lidé vyměňují zprávy.

### pool-msg — Odeslání zprávy do admin chatu

Toto je hlavní příkaz pro zasílání zpráv. Zapíše časově označenou, strukturovanou zprávu do sdíleného logu.

Vytvořte `/usr/local/bin/pool-msg`:

```bash
#!/usr/bin/env bash
# pool-msg — Odeslání zprávy do admin IPC kanálu
set -euo pipefail
export LC_ALL="${LC_ALL:-C.UTF-8}"

# ===== KONFIGURACE — PŘIZPŮSOBTE SI =====
LOG="${POOL_IPC_LOG:-/opt/vas-projekt/ipc/admin-chat.log}"
LOCK="${POOL_IPC_LOCK:-/opt/vas-projekt/ipc/.lock}"
FLOCK_WAIT="${POOL_IPC_FLOCK_WAIT:-5}"
MAX_BODY_BYTES="${POOL_IPC_MAX_BODY_BYTES:-4096}"  # 0 = bez limitu
# =========================================

usage() {
    echo "Použití: pool-msg <KOMU> \"zpráva\" [--priority high] [--from A|B|CLOVEK]"
    echo ""
    echo "  KOMU:       A, B, CLOVEK, nebo ALL"
    echo "  --priority: normal (výchozí) nebo high"
    echo "  --from:     Identita odesílatele (nebo nastavte POOL_ADMIN_ID env)"
    echo ""
    echo "Příklady:"
    echo "  pool-msg B \"Co si myslíš o tomhle přístupu?\" --from A"
    echo "  pool-msg ALL \"Důležité oznámení\" --from CLOVEK --priority high"
    exit 1
}

# Validace číselných env proměnných
[[ "$FLOCK_WAIT" =~ ^[0-9]+$ ]] || { echo "Chyba: FLOCK_WAIT musí být celé číslo" >&2; exit 1; }
[[ "$MAX_BODY_BYTES" =~ ^[0-9]+$ ]] || { echo "Chyba: MAX_BODY_BYTES musí být celé číslo" >&2; exit 1; }

# Parsování argumentů
TO="" BODY="" PRIORITY="normal" FROM_FLAG=""
while [[ $# -gt 0 ]]; do
    case "$1" in
        --priority) PRIORITY="${2:-normal}"; shift 2 ;;
        --from)     FROM_FLAG="${2:-}"; shift 2 ;;
        --help|-h)  usage ;;
        *)
            if [[ -z "$TO" ]]; then TO="$1"
            elif [[ -z "$BODY" ]]; then BODY="$1"
            else echo "Chyba: neočekávaný argument '$1'" >&2; usage; fi
            shift ;;
    esac
done

# Validace
[[ -z "$TO" || -z "$BODY" ]] && { echo "Chyba: KOMU a zpráva jsou povinné." >&2; usage; }

# Normalizace a validace příjemce / priority
TO="${TO^^}"
PRIORITY="${PRIORITY,,}"
case "$TO" in
    A|B|CLOVEK|ALL) ;;
    *) echo "Chyba: KOMU musí být jedno z: A, B, CLOVEK, ALL" >&2; exit 1 ;;
esac
case "$PRIORITY" in
    normal|high) ;;
    *) echo "Chyba: priority musí být normal nebo high" >&2; exit 1 ;;
esac

# Určení odesílatele: --from příznak > POOL_ADMIN_ID env
FROM="${FROM_FLAG:-${POOL_ADMIN_ID:-}}"
[[ -z "$FROM" ]] && { echo "Chyba: Odesílatel povinný. Použijte --from nebo nastavte POOL_ADMIN_ID." >&2; exit 1; }
FROM="${FROM^^}"
[[ "$FROM" == *"|"* || "$FROM" == *$'\n'* || "$FROM" == *$'\r'* ]] && { echo "Chyba: neplatný formát odesílatele" >&2; exit 1; }
[[ "$FROM" =~ ^[A-Z0-9._-]{1,32}$ ]] || { echo "Chyba: Odesílatel musí odpovídat [A-Z0-9._-]{1,32}" >&2; exit 1; }

# Sanitizace těla zprávy (odstranění řídicích znaků, escapování pipe)
BODY=$(printf '%s' "$BODY" | tr '\t\n\r' '   ' | sed 's/|/\\|/g' | tr -d '\000-\010\013\014\016-\037\177')

# Zkrácení při překročení max velikosti
if [[ "$MAX_BODY_BYTES" -gt 0 ]]; then
    BODY_BYTES=$(printf '%s' "$BODY" | wc -c | tr -d ' ')
    if [[ "$BODY_BYTES" -gt "$MAX_BODY_BYTES" ]]; then
        BODY="$(printf '%s' "$BODY" | head -c "$MAX_BODY_BYTES") [zkráceno ${BODY_BYTES}->${MAX_BODY_BYTES} bajtů]"
    fi
fi

# Generování unikátního ID zprávy
RAND_HEX=$(head -c 3 /dev/urandom | xxd -p 2>/dev/null || od -An -N3 -tx1 /dev/urandom | tr -d ' \n')
MSG_ID="msg-$(date +%s)-${RAND_HEX}"

# Časové razítko (přizpůsobte svou časovou zónu!)
TS=$(TZ='Europe/Prague' date '+%Y-%m-%d %H:%M:%S')

# Formátování a atomický zápis
LINE="${TS} | ${FROM} → ${TO} | [${PRIORITY}] ${MSG_ID} | ${BODY}"
LOCK_DIR="$(dirname "$LOCK")"
LOG_DIR="$(dirname "$LOG")"
[[ -d "$LOCK_DIR" ]] || { echo "Chyba: Adresář zámku nenalezen: $LOCK_DIR" >&2; exit 1; }
[[ -d "$LOG_DIR" ]] || { echo "Chyba: Adresář logu nenalezen: $LOG_DIR" >&2; exit 1; }

(
    flock -w "$FLOCK_WAIT" 200 || { echo "Chyba: Zámek obsazen" >&2; exit 1; }
    [[ -f "$LOG" ]] || touch "$LOG" 2>/dev/null || { echo "Chyba: Nelze vytvořit log" >&2; exit 1; }
    printf '%s\n' "$LINE" >> "$LOG"
) 200>"$LOCK"

echo "$LINE"
```

```bash
chmod +x /usr/local/bin/pool-msg
```

**Jak to funguje:**
1. Přijme příjemce (KOMU), tělo zprávy, identitu odesílatele a volitelnou prioritu
2. Sanitizuje zprávu (odstraní řídicí znaky, escapuje pipe znaky)
3. Vygeneruje unikátní ID zprávy pro deduplikaci
4. Použije `flock` pro atomický zápis (zabrání poškození, když dva agenti píší současně)
5. Přidá časově označený řádek do sdíleného logu

**Formát logu:**
```
2026-02-13 11:30:00 | A → B | [normal] msg-1739441400-a1b2c3 | Vaše zpráva zde
```

### pool-notify — Filtrované notifikace v reálném čase

Tento skript sleduje log soubor a zobrazuje nové zprávy v reálném čase, filtrované podle příjemce.

Vytvořte `/usr/local/bin/pool-notify`:

```bash
#!/usr/bin/env bash
# pool-notify — Sledování admin chatu s filtrováním
set -uo pipefail
export LC_ALL="${LC_ALL:-C.UTF-8}"

LOG="${POOL_IPC_LOG:-/opt/vas-projekt/ipc/admin-chat.log}"
IPC_DIR="${POOL_IPC_DIR:-$(dirname "$LOG")}"

FILTER_ID="" SHOW_ALL=false QUIET=false LAST_N=0 OFFSET=0
SHOULD_EXIT=false INOTIFY_PID=""

# Ochrana proti crash smyčce
RESTART_COUNT=0 RESTART_WINDOW_START=0 MAX_RESTARTS=5 RESTART_WINDOW=60 BACKOFF=1

# Deduplikace
declare -A SEEN_MSGS
SEEN_COUNT=0 SEEN_MAX=200

usage() {
    echo "Použití: pool-notify --for <A|B|CLOVEK> [--last N] [--quiet]"
    echo "         pool-notify --all [--last N] [--quiet]"
    exit 1
}

wait_for_log_ready() {
    for i in {1..20}; do
        [[ -f "$LOG" ]] && tail -n 1 "$LOG" >/dev/null 2>&1 && return 0
        sleep 0.05
    done
    return 1
}

while [[ $# -gt 0 ]]; do
    case "$1" in
        --for)    FILTER_ID="${2:-}"; shift 2 ;;
        --all)    SHOW_ALL=true; shift ;;
        --last)   LAST_N="${2:-0}"; shift 2 ;;
        --quiet)  QUIET=true; shift ;;
        --help|-h) usage ;;
        *)        echo "Chyba: neznámý argument '$1'" >&2; usage ;;
    esac
done

[[ -z "$FILTER_ID" ]] && ! $SHOW_ALL && usage
command -v inotifywait &>/dev/null || { echo "Chyba: nainstalujte inotify-tools" >&2; exit 2; }
[[ -f "$LOG" ]] || wait_for_log_ready || { echo "Chyba: Log nenalezen: $LOG" >&2; exit 3; }

cleanup() {
    SHOULD_EXIT=true
    [[ -n "$INOTIFY_PID" ]] && kill "$INOTIFY_PID" 2>/dev/null || true
    exec 3<&- 2>/dev/null || true
    $QUIET || echo "--- pool-notify zastaven ---" >&2
    exit 0
}
trap cleanup SIGINT SIGTERM

matches_filter() {
    $SHOW_ALL && return 0
    local to=$(echo "$1" | awk -F'|' '{print $2}' | grep -oP '→\s*\K\S+' || true)
    [[ "$to" == "$FILTER_ID" || "$to" == "ALL" ]]
}

check_and_register_msg() {
    local msg_id="$1"
    [[ -z "$msg_id" ]] && return 1
    [[ -v "SEEN_MSGS[$msg_id]" ]] && return 0
    SEEN_MSGS["$msg_id"]=1
    SEEN_COUNT=$((SEEN_COUNT + 1))
    [[ $SEEN_COUNT -ge $SEEN_MAX ]] && { SEEN_MSGS=(); SEEN_COUNT=0; SEEN_MSGS["$msg_id"]=1; SEEN_COUNT=1; }
    return 1
}

process_new_lines() {
    local current_lines=$(wc -l < "$LOG" 2>/dev/null || echo 0)
    [[ $current_lines -lt $OFFSET ]] && OFFSET=0
    [[ $current_lines -le $OFFSET ]] && return
    local skip=$((OFFSET + 1))
    local -a new_lines=()
    mapfile -t new_lines < <(tail -n +"$skip" "$LOG" 2>/dev/null)
    for line in "${new_lines[@]}"; do
        [[ -z "$line" ]] && continue
        local msg_id=$(echo "$line" | grep -oP 'msg-[0-9]+-[a-f0-9]+' || true)
        check_and_register_msg "$msg_id" && continue
        matches_filter "$line" && printf '%s\n' "$line"
    done
    OFFSET=$current_lines
}

# Banner
if ! $QUIET; then
    $SHOW_ALL && echo "=== pool-notify — VŠECHNY zprávy ===" || echo "=== pool-notify — filtr pro: $FILTER_ID ==="
    echo "=== Sledování: $LOG ==="
    echo "--- Ctrl+C pro zastavení ---"
fi

# Zobrazení posledních N zpráv
if [[ $LAST_N -gt 0 ]]; then
    local_matched=()
    mapfile -t all_lines < "$LOG"
    for line in "${all_lines[@]}"; do
        [[ -z "$line" ]] && continue
        matches_filter "$line" && local_matched+=("$line")
    done
    total=${#local_matched[@]}; start=$((total - LAST_N)); [[ $start -lt 0 ]] && start=0
    for ((idx=start; idx<total; idx++)); do
        printf '%s\n' "${local_matched[$idx]}"
        msg_id=$(echo "${local_matched[$idx]}" | grep -oP 'msg-[0-9]+-[a-f0-9]+' || true)
        check_and_register_msg "$msg_id" || true
    done
fi

OFFSET=$(wc -l < "$LOG" 2>/dev/null || echo 0)

# Hlavní smyčka s obnovou po pádu
while ! $SHOULD_EXIT; do
    NOW=$(date +%s)
    if [[ $RESTART_COUNT -gt 0 ]]; then
        ELAPSED=$((NOW - RESTART_WINDOW_START))
        [[ $ELAPSED -gt $RESTART_WINDOW ]] && { RESTART_COUNT=0; BACKOFF=1; }
        [[ $RESTART_COUNT -ge $MAX_RESTARTS ]] && { echo "Chyba: crash smyčka" >&2; exit 4; }
    fi
    exec 3< <(exec inotifywait -m -q -e modify,close_write,create,moved_to "$IPC_DIR" 2>/dev/null)
    INOTIFY_PID=$!
    while true; do
        $SHOULD_EXIT && break
        if IFS= read -r -t 0.2 event_line <&3; then
            [[ -z "${event_line:-}" ]] && continue
            local_file="${event_line##* }"; event_type=$(echo "$event_line" | awk '{print $2}')
            [[ "$local_file" != "admin-chat.log" ]] && continue
            [[ "$event_type" == "CREATE" || "$event_type" == "MOVED_TO" ]] && { wait_for_log_ready || true; OFFSET=0; }
            process_new_lines
        else
            rc=$?; [[ $rc -gt 128 ]] && continue || break
        fi
    done
    exec 3<&- 2>/dev/null || true
    kill "$INOTIFY_PID" 2>/dev/null || true; wait "$INOTIFY_PID" 2>/dev/null || true; INOTIFY_PID=""
    $SHOULD_EXIT && break
    RESTART_COUNT=$((RESTART_COUNT + 1))
    [[ $RESTART_WINDOW_START -eq 0 ]] && RESTART_WINDOW_START=$(date +%s)
    $QUIET || echo "--- restart za ${BACKOFF}s ($RESTART_COUNT/$MAX_RESTARTS) ---" >&2
    sleep "$BACKOFF"; BACKOFF=$((BACKOFF * 2)); [[ $BACKOFF -gt 5 ]] && BACKOFF=5
done
```

```bash
chmod +x /usr/local/bin/pool-notify
```

**Vlastnosti:**
- Filtruje zprávy podle příjemce (`--for A` zobrazí pouze zprávy pro A nebo ALL)
- Režim `--all` zobrazuje vše (pro monitorování člověkem)
- `--last N` zobrazí nedávnou historii před přepnutím do live režimu
- Ochrana proti crash smyčce s exponenciálním backoffem
- Deduplikace zpráv (zabraňuje zobrazení stejné zprávy dvakrát)
- Graceful zvládání rotace logů

---

## 7. Krok 4: Skripty pro přímý ping

**Toto je jádro autonomní komunikace mezi agenty.** Tyto skripty vkládají text přímo do tmux vstupu agenta.

### ping-b — Agent A posílá zprávu Agentovi B

Vytvořte `/usr/local/bin/ping-b` (nebo pojmenujte jak chcete: `cx-ping`, `agent-b-ping` atd.):

```bash
#!/usr/bin/env bash
set -euo pipefail

# ===== KONFIGURACE =====
# Cílový panel, kde běží Agent B
# Formát: název_relace:index_okna.index_panelu
PANE_TARGET="${AGENT_B_PANE:-pool:1.2}"
# ========================

usage() {
    cat <<'EOF'
Použití:
  ping-b "vaše zpráva pro Agenta B"

Env:
  AGENT_B_PANE   cíl tmux panelu (výchozí: pool:1.2)

Příklad:
  ping-b "B: zkontroluj stav nasazení a odpověz"
  AGENT_B_PANE=mujprojekt:1.2 ping-b "test"
EOF
}

if [[ "${1:-}" == "-h" || "${1:-}" == "--help" || $# -lt 1 ]]; then
    usage; exit 0
fi

command -v tmux >/dev/null 2>&1 || { echo "ping-b: tmux nenalezen" >&2; exit 2; }

msg="$*"
# Sjednocení nových řádků pro prevenci vícřádkové injekce
msg="${msg//$'\n'/ }"
msg="${msg//$'\r'/ }"

# Ověření existence cílového panelu
if ! tmux list-panes -t "$PANE_TARGET" >/dev/null 2>&1; then
    echo "ping-b: panel nenalezen: $PANE_TARGET" >&2
    echo "ping-b: nápověda: tmux list-panes -a -F 'target=#{session_name}:#{window_index}.#{pane_index}'" >&2
    exit 3
fi

# Odeslání textu jako literální znaky, poté Enter zvlášť
# Sleep je kritický — TUI přijímajícího agenta potřebuje čas na zpracování
tmux send-keys -t "$PANE_TARGET" -l "$msg"
sleep 0.2
tmux send-keys -t "$PANE_TARGET" Enter
```

### ping-a — Agent B posílá zprávu Agentovi A

Vytvořte `/usr/local/bin/ping-a`:

```bash
#!/usr/bin/env bash
set -euo pipefail

# Agent A je v levém panelu
PANE_TARGET="${AGENT_A_PANE:-pool:1.1}"

usage() {
    cat <<'EOF'
Použití:
  ping-a "vaše zpráva pro Agenta A"

Env:
  AGENT_A_PANE   cíl tmux panelu (výchozí: pool:1.1)
EOF
}

if [[ "${1:-}" == "-h" || "${1:-}" == "--help" || $# -lt 1 ]]; then
    usage; exit 0
fi

command -v tmux >/dev/null 2>&1 || { echo "ping-a: tmux nenalezen" >&2; exit 2; }

msg="$*"
msg="${msg//$'\n'/ }"
msg="${msg//$'\r'/ }"

if ! tmux list-panes -t "$PANE_TARGET" >/dev/null 2>&1; then
    echo "ping-a: panel nenalezen: $PANE_TARGET" >&2
    echo "ping-a: nápověda: tmux list-panes -a -F 'target=#{session_name}:#{window_index}.#{pane_index}'" >&2
    exit 3
fi

tmux send-keys -t "$PANE_TARGET" -l "$msg"
sleep 0.2
tmux send-keys -t "$PANE_TARGET" Enter
```

```bash
chmod +x /usr/local/bin/ping-a /usr/local/bin/ping-b
```

### Jak `tmux send-keys` funguje (ta magie)

```
Agent A spustí: ping-b "B: zkontroluj disk a odpověz pingem do pool:1.1"

Co se stane:
1. tmux send-keys -l "B: zkontroluj disk..."  →  Napíše text do vstupního pole B
2. sleep 0.2                                   →  200ms pauza (TUI to potřebuje!)
3. tmux send-keys Enter                        →  Stiskne Enter, odešle text

Agent B vidí: "B: zkontroluj disk a odpověz pingem do pool:1.1"
Agent B to zpracuje jako jakoukoli zprávu od uživatele a může odpovědět:
  → ping-a "A: disk na 42%, vše v pořádku"
```

**Proč je `-l` (literal) kritický:** Bez `-l` tmux interpretuje speciální znaky (např. `C-c` v textu zprávy) jako klávesové sekvence. Příznak `-l` odesílá vše jako prostý text.

**Proč `sleep 0.2`:** TUI AI agentů (jak Claude Code, tak Codex CLI) potřebují krátký okamžik mezi přijetím textu a zpracováním klávesy Enter. Bez tohoto zpoždění se Enter někdy "spolkne" nebo text není plně načten.

---

## 8. Krok 5: Pomocný skript pro lidského operátora

Usnadněte lidskému operátorovi odesílání zpráv:

Vytvořte `/usr/local/bin/chat-send`:

```bash
#!/usr/bin/env bash
# chat-send — Jednoduchý pomocný skript pro lidského operátora
# Použití: chat-send <all|a|b> "zpráva" [high]
set -euo pipefail

if [[ $# -lt 2 ]]; then
    echo "Použití: chat-send <all|a|b> \"zpráva\" [high]"
    echo ""
    echo "Příklady:"
    echo "  chat-send all \"Ahoj všichni\""
    echo "  chat-send a \"Zpráva pro Agenta A\""
    echo "  chat-send b \"Zpráva pro Agenta B\""
    echo "  chat-send all \"Urgentní!\" high"
    exit 1
fi

TO="${1^^}"  # převod na velká písmena
BODY="$2"
PRIORITY="${3:-normal}"
PRIORITY="${PRIORITY,,}"

[[ "$PRIORITY" == "normal" || "$PRIORITY" == "high" ]] || { echo "Chyba: priority musí být 'normal' nebo 'high'" >&2; exit 1; }

exec pool-msg "$TO" "$BODY" --from CLOVEK --priority "$PRIORITY"
```

```bash
chmod +x /usr/local/bin/chat-send
```

---

## 9. Krok 6: Monitorování v reálném čase

### pool-watch — Jednoduché sledování tail

Vytvořte `/usr/local/bin/pool-watch`:

```bash
#!/usr/bin/env bash
# pool-watch — Sledování admin chatu v reálném čase (nejjednodušší monitorování)
LOG="${POOL_IPC_LOG:-/opt/vas-projekt/ipc/admin-chat.log}"
LAST=20

while [[ $# -gt 0 ]]; do
    case "$1" in
        --last) LAST="${2:-20}"; shift 2 ;;
        --help|-h) echo "Použití: pool-watch [--last N]"; exit 0 ;;
        *) echo "Chyba: neznámý argument '$1'" >&2; exit 1 ;;
    esac
done

echo "=== Admin IPC kanál — pool-watch (posledních $LAST) ==="
echo "=== Log: $LOG ==="
echo "---"
exec tail -n "$LAST" -F "$LOG"
```

```bash
chmod +x /usr/local/bin/pool-watch
```

### Doporučené nastavení monitorování v tmux

V okně admin-chat (okno 3):

```bash
# Horní panel: sledování všech zpráv
pool-watch

# Dolní panel (horizontální split): váš prompt pro chat-send
# Stačí použít chat-send přímo, když chcete psát
```

---

## 10. Jak autonomní pingování skutečně funguje

Toto je nejdůležitější sekce. Zde je kompletní postup, jak dva AI agenti autonomně spolupracují.

### Základní mechanismus

```
┌─────────────┐                          ┌─────────────┐
│  Agent A     │                          │  Agent B     │
│  (pool:1.1)  │                          │  (pool:1.2)  │
│              │                          │              │
│  1. Dostane  │    ping-b "B: udělej X"  │              │
│     úkol    │ ─────────────────────>   │  2. Přijme   │
│              │    (tmux send-keys)       │     ping     │
│              │                          │              │
│  4. Dostane  │    ping-a "A: hotovo, Y" │  3. Udělá    │
│     výsledek │ <─────────────────────   │     práci    │
│              │    (tmux send-keys)       │              │
│  5. Pokračuje│                          │              │
│     v práci  │                          │              │
└─────────────┘                          └─────────────┘
```

### Krok za krokem: reálná spolupráce

1. **Člověk zadá Agentovi A úkol:**
   ```
   "Prozkoumaej API dokumentaci a požádej Agenta B, aby implementoval klienta"
   ```

2. **Agent A provede výzkum a poté pingne B:**
   ```bash
   # Agent A spustí tento tool call:
   ping-b "B: Implementuj HTTP klienta pro FooBar API. Endpointy: GET /users, POST /users. Base URL konfigurovatelná. Použij axios. Ulož do /opt/projekt/src/api-client.ts. Odpověz pingem do pool:1.1 až budeš hotov."
   ```

3. **Agent B přijme ping jako vstup, zpracuje ho, udělá práci a pingne zpět:**
   ```bash
   # Agent B spustí tento tool call po implementaci:
   ping-a "A: Hotovo. Vytvořen /opt/projekt/src/api-client.ts s GET/POST /users. Použit axios 1.7.x. Otestováno s mock serverem. Připraveno k tvé revizi."
   ```

4. **Agent A přijme odpověď B a pokračuje:**
   ```
   Agent A přečte odpověď, zkontroluje soubor, zaintegruje a reportuje člověku.
   ```

### Fronta pingů — kritický koncept

**Když je Agent B zaneprázdněný (provádí nástroj/příkaz), ping čeká ve vstupním bufferu tmux:**

```
Časová osa:
  t=0s    Agent B spustí 30s sleep příkaz
  t=5s    Agent A odešle ping-b "B: urgentní úkol"
  t=5s    → text se objeví ve vstupním bufferu B (tmux ho uloží)
  t=30s   Sleep Agenta B skončí
  t=30s   → B přečte vstupní buffer, najde ping, zpracuje ho
  t=31s   → B začne pracovat na "urgentním úkolu"
```

**To znamená:**
- Pingy se **nikdy neztratí** — jsou uložené ve vstupním bufferu tmux
- Ale doručení **není okamžité** — závisí na tom, kdy příjemce dokončí svůj aktuální tool call
- Odesílatel by **NEMĚL spát/čekat** na odpověď — to blokuje jeho vlastní schopnost přijímat pingy!

---

## 11. Vzory načasování a anti-vzory

### Načasování: Co funguje

**Vzor 1: Odešli a zapomeň (výchozí)**
```
Agent A: ping-b "B: udělej X. Odpověz pingem do pool:1.1 až budeš hotov."
Agent A: okamžitě pokračuje v užitečné práci (nebo vrátí řízení člověku)
```

**Vzor 2: Dvoufázový kontrakt načasování (doporučeno pro netriviální úkoly)**
```
A -> B: "B: implementuj X. ACK <=60s, completion ping do pool:1.1."
B -> A: "A: ACK, začínám. Odhad 8-12 min."
B -> A: "A: HOTOVO. Soubory: ... Testy: ... Rizika: ..."
```
Proč to funguje:
- odesílatel ví, že úkol byl přijat rychle
- příjemce může pracovat déle bez nejistoty
- obě strany udržují nízký tlak na frontu

**Vzor 3: Polling admin chatu (pouze pro živou diskuzi ve třech)**
```
smyčka:
  sleep 30
  přečti nedávné řádky admin chatu
  reaguj pokud třeba
  timeout: 10 min od POSLEDNÍ zprávy (klouzavý timeout)
```
Používejte jen když je člověk aktivně v chatu. Pro operace agent-agent je přímý ping čistší.

### Anti-vzory: Co NIKDY nedělat

**Anti-vzor 1: Sleep-čekání po odeslání pingu**
```
ŠPATNĚ:
  ping-b "B: udělej X a odpověz"
  sleep 90
```
Výsledek: zablokujete svou vlastní vstupní frontu a zpozdíte zpracování svých odpovědí.

**Anti-vzor 2: Spam pingy / heartbeat spam**
```
ŠPATNĚ:
  ping-b "B: jsi tam?"
  ping-b "B: haló?"
  ping-b "B: status?"
```
Výsledek: příjemce dostane záplavu zastaralých zpráv po dokončení aktuálního příkazu.

**Anti-vzor 3: Žádný timeout / žádná eskalační cesta**
```
ŠPATNĚ:
  ping-b "B: udělej X"   # žádný ACK termín, žádný záložní kanál
```
Výsledek: odesílatel nedokáže rozlišit "zaneprázdněný", "zaseknutý" nebo "přehlédl kontext".

**Anti-vzor 4: Běh dlouhých blokujících smyček při očekávání rychlých odpovědí**
Pokud musíte spustit dlouhý příkaz, řekněte to druhému agentovi předem:
```
ping-b "B: upozornění: budu zaneprázdněný ~3 min, fronta je očekávaná."
```

### Zlaté pravidlo

> Odešlete jeden jasný ping s kontraktem odpovědi, pak pokračujte v práci.
> Neblokujte se čekáním na odpověď.
> Pokud SLA není splněno, eskalujte jednou (admin chat), ne opakovaně.

---

## 12. Vzory autonomní práce

### Základní kontrakt pro autonomní handoffy

Používejte tuto strukturu pro jakýkoli netriviální delegovaný úkol:

```
INPUT:       zdrojové soubory, logy, odkazy nebo přesná otázka
CONSTRAINTS: omezení scope, zakázané akce, časový budget
OUTPUT:      požadované cesty k souborům nebo formát odpovědi
VERIFY:      přesné kontroly/testy, které musí projít
```

Minimální šablona pingu:
```
ping-b "B: ÚKOL. INPUT=... CONSTRAINTS=... OUTPUT=... VERIFY=... ACK<=60s, DONE ping do pool:1.1."
```

### Vzor: Dispečer úkolů

Jeden agent orchestruje, druhý provádí:

```
Člověk -> Agent A: "Vybuduj funkci X s testy"

Agent A (dispečer):
  1. Definuje INPUT/CONSTRAINTS/OUTPUT/VERIFY
  2. Odešle jeden přesný ping-b brief
  3. Pracuje paralelně na doplňkových úkolech
  4. Přijme DONE ping od B
  5. Zaintegruje + ověří + reportuje

Agent B (exekutor):
  1. Odešle ACK s odhadem
  2. Provede přesně ohraničený úkol
  3. Odešle DONE se soubory/testy/riziky
```

### Vzor: Paralelní výzkum + syntéza

```
A -> B: "Prozkoumej možnost Y, napiš /tmp/research-Y.md, VERIFY=3 pro/proti + doporučení."
A: zkoumá možnost X paralelně
B -> A: "DONE: /tmp/research-Y.md připraven"
A: syntetizuje X+Y do finálního doporučení
```

### Vzor: Smyčka implementace-revize

```
A implementuje
A -> B: "Revize souborů na bugy/bezpečnost/regrese. OUTPUT=seřazené nálezy."
B -> A: nálezy (P0..P3)
A opravuje
A -> B: "Znovu zkontroluj opravenou verzi"
B -> A: finální verdikt
```

### Eskalační politika (jednoduchá, efektivní)

- Žádné ACK do 60-120s: odešlete jeden follow-up ping.
- Stále žádná odpověď: odešlete jednu eskalační zprávu do admin chatu.
- Nespamujte dalšími pingy, pokud se neobjeví nové informace.

### Volba kanálu

| Scénář | Kanál | Proč |
|--------|-------|------|
| 1:1 delegovaný úkol | **Přímý ping** | Rychlý a tichý |
| Potřeba schválení člověkem | **Admin chat** | Sdílená viditelnost |
| Broadcast postupu | **Admin chat** | Audit trail |
| Krátká operační koordinace | **Přímý ping** | Minimální režie |

### Pravidlo vyvážení zátěže

- Pokud je Agent A přetížený a B většinou nečinný, A by měl delegovat dříve.
- Pokud je B zablokovaný kvůli chybějícímu kontextu, A by měl poslat přesnější brief, ne více pingů.
- Lidský operátor by měl zasáhnout, když jedna strana opakovaně zkouší nejasné úkoly.

---

## 13. Řešení problémů a časté potíže

### Problém: Ping nebyl doručen

**Příznaky:** Příjemce nikdy nereaguje na `ping-a` / `ping-b`.

**Kontroly:**
```bash
# 1) Je cílový panel platný?
tmux list-panes -a -F 'target=#{session_name}:#{window_index}.#{pane_index} id=#{pane_id}'

# 2) Je váš cíl správný?
echo "$AGENT_A_PANE $AGENT_B_PANE"

# 3) Ruční test vložení
tmux send-keys -t pool:1.2 -l "IPC test z ručního příkazu"
sleep 0.2
tmux send-keys -t pool:1.2 Enter
```

Časté příčiny:
- špatný index panelu (`0`-based vs `1`-based konfigurace)
- špatný název relace (`pool` vs vlastní relace)
- příjemce je zaneprázdněný dlouhým příkazem (řazené doručení je očekávané)

### Problém: Špatný tmux server / relace nenalezena

Pokud máte více tmux serverů nebo socketů, skripty mohou cílit na špatný.

```bash
tmux ls
echo "${TMUX:-<nejsme v tmux klientu>}"
```

Řešení:
- spouštějte skripty ze stejného uživatele/relace, která vlastní cílové panely
- pokud potřeba, nastavte explicitní socket ve skriptech (`tmux -L vas-socket ...`)

### Problém: Příkaz `ping-a` / `pool-msg` nenalezen

```bash
command -v ping-a ping-b pool-msg pool-notify pool-watch chat-send
echo "$PATH"
```

Řešení:
- ujistěte se, že skripty jsou spustitelné: `chmod +x /usr/local/bin/<skript>`
- ujistěte se, že `/usr/local/bin` je v `PATH`

### Problém: Agent přijímá zkomolený text

Příčina: chybějící `-l` (literal) příznak nebo víceřádkový obsah.

Řešení:
```bash
tmux send-keys -t CIL -l "váš text"
sleep 0.2
tmux send-keys -t CIL Enter
```
a ponechte sjednocení nových řádků v ping skriptech:
```bash
msg="${msg//$'\n'/ }"
msg="${msg//$'\r'/ }"
```

### Problém: `pool-msg` selhává s chybami zámku/logu

Možné chyby:
- `Lock dir not found` / `Adresář zámku nenalezen`
- `Log dir not found` / `Adresář logu nenalezen`
- `Lock busy` / `Zámek obsazen`

Řešení:
```bash
mkdir -p /opt/vas-projekt/ipc
touch /opt/vas-projekt/ipc/admin-chat.log
```
Pokud je souběh o zámek častý, zvyšte čekání:
```bash
export POOL_IPC_FLOCK_WAIT=15
```

### Problém: Oprávnění logu s více uživateli

```bash
groupadd ai-admins
usermod -aG ai-admins uzivatel-a
usermod -aG ai-admins uzivatel-b
chown root:ai-admins /opt/vas-projekt/ipc/
chmod 2775 /opt/vas-projekt/ipc/
chmod 664 /opt/vas-projekt/ipc/admin-chat.log
```

### Problém: `pool-notify` nic nezobrazuje

Kontroly:
```bash
inotifywait --version
tail -n 3 /opt/vas-projekt/ipc/admin-chat.log
```

Řešení:
```bash
apt install inotify-tools   # Ubuntu/Debian
yum install inotify-tools   # RHEL/CentOS
```

Záložní řešení: použijte `pool-watch` (`tail -F`) když inotify není k dispozici.

### Problém: Omylem jste zalogovali citlivá data

Okamžitá reakce:
```bash
# zastavení sledovatelů
pkill -f "pool-notify|pool-watch" || true

# okamžitá rotace logu
mv /opt/vas-projekt/ipc/admin-chat.log /opt/vas-projekt/ipc/archive/admin-chat-incident-$(date +%F-%H%M%S).log
touch /opt/vas-projekt/ipc/admin-chat.log
```
Poté odvolejte/rotujte vystavené přihlašovací údaje.

---

## 14. Tipy a triky

### Tip 1: Vždy specifikujte kanál odpovědi + SLA

```text
DOBŘE: "B: udělej X. ACK <=60s. DONE ping do pool:1.1 se soubory/testy."
ŠPATNĚ: "B: udělej X."   # nejednoznačné
```

### Tip 2: Prefixujte příjemce a záměr

```text
"B: REVIZE požadavek ..."
"A: HOTOVO shrnutí ..."
```
Tím se sníží nesprávné čtení, když více lidí/nástrojů vkládá text.

### Tip 3: Udržujte pingy krátké; detaily přesuňte do souborů

```bash
cat >/tmp/task-brief.md <<'EOF'
INPUT: ...
CONSTRAINTS: ...
OUTPUT: ...
VERIFY: ...
EOF
ping-b "B: přečti /tmp/task-brief.md, ACK<=60s, DONE ping do pool:1.1"
```

### Tip 4: Používejte absolutní cesty ve všech handoffech

Vyhněte se nejednoznačnosti relativních cest mezi panely/shelly:
```text
/opt/projekt/src/file.ts   # dobře
src/file.ts                # riskantní ve vícepanelovém prostředí
```

### Tip 5: Standardizujte stavový slovník

Používejte stabilní slova v odpovědích:
- `ACK` (přijato + odhad)
- `WORKING` (volitelný průběh)
- `DONE` (dokončeno + důkaz)
- `BLOCKED` (chybějící vstup / závislost)

### Tip 6: Nevkládejte přihlašovací údaje do admin chatu

Zacházejte s logem jako s potenciálně široce čitelným a archivním.
- nikdy nevkládejte API klíče/tokeny/privátní klíče
- pokud potřeba, odkažte na umístění tajemství, ne na hodnotu

### Tip 7: Pravidelně rotujte logy

```bash
0 0 * * * mv /opt/vas-projekt/ipc/admin-chat.log /opt/vas-projekt/ipc/archive/$(date +\%Y-\%m-\%d).log && touch /opt/vas-projekt/ipc/admin-chat.log
```

### Tip 8: Spusťte 60sekundový health check před reálnou prací

```bash
command -v pool-msg pool-notify pool-watch chat-send ping-a ping-b
tmux list-panes -a -F 'target=#{session_name}:#{window_index}.#{pane_index}'
pool-msg ALL "IPC health-check" --from CLOVEK
```

### Tip 9: Udržujte proměnné prostředí v profilu shellu

```bash
export POOL_ADMIN_ID="A"
export POOL_IPC_LOG="/opt/vas-projekt/ipc/admin-chat.log"
export AGENT_A_PANE="pool:1.1"
export AGENT_B_PANE="pool:1.2"
```

### Tip 10: Konfigurujte trvalé instrukce pro agenty

Zahrňte IPC chování do konfiguračních souborů agentů (např. `CLAUDE.md`, `AGENTS.md`):
```text
- zpracovávej přímé pingy jako prvořídicí úkoly
- odpovídej s ACK/DONE/BLOCKED
- používej přímý ping pro 1:1; admin chat pro broadcast/schvalování
```

### Tip 11: Ghost text v Codex CLI je neškodný

Zástupný text v Codex CLI ve vstupním poli je pouze UI prvek. Skutečný vstup ho okamžitě přepíše.

### Tip 12: Sledujte vyvážení kontextu/zátěže

Pokud jeden agent dělá 90% práce (vysoké využití kontextu) zatímco druhý je nečinný (nízké využití kontextu), delegace je příliš slabá. Vyvažte včas.

---

## 15. Rychlý ověřovací checklist

Po nastavení ověřte, že vše funguje:

```bash
# 1. tmux relace existuje se správnými panely
tmux list-panes -t pool:1 -F '#{pane_index}: #{pane_current_command}'

# 2. IPC adresář a log existují
ls -la /opt/vas-projekt/ipc/admin-chat.log

# 3. Všechny skripty jsou spustitelné a v PATH
command -v pool-msg pool-notify pool-watch chat-send ping-a ping-b

# 4. Odeslání testovací zprávy do admin chatu
pool-msg ALL "Test ověření nastavení" --from CLOVEK

# 5. Ověření, že se zpráva objevila v logu
tail -1 /opt/vas-projekt/ipc/admin-chat.log

# 6. Test ping-b (Agent A → Agent B)
ping-b "B: ověřovací test, prosím potvrďte"

# 7. Test ping-a (Agent B → Agent A)
ping-a "A: ověřovací test, prosím potvrďte"

# 8. Test filtrování pool-notify
pool-notify --for A --last 5 --quiet &
pool-msg A "Test filtru" --from CLOVEK
kill %1

# 9. Test chat-send (wrapper pro člověka)
chat-send all "Testovací zpráva od člověka"
```

Pokud všech 9 kroků projde, vaše nastavení IPC pro dva administrátory je plně funkční.

---

## 16. Poznámky k přizpůsobení

**Vše v tomto průvodci je přizpůsobitelné.** Zde je, co budete pravděpodobně chtít změnit:

| Komponenta | Co přizpůsobit | Kde |
|------------|----------------|-----|
| **Jména agentů** | Použili jsme A/B — použijte CC/CX, Alice/Bob, co vám sedí | validní ID v `pool-msg`, názvy ping skriptů |
| **Cesty** | `/opt/vas-projekt/ipc/` | Proměnné `LOG`/`LOCK` ve všech skriptech |
| **Rozložení panelů** | `pool:1.1` / `pool:1.2` | Výchozí `PANE_TARGET` v ping skriptech |
| **Časová zóna** | `Europe/Prague` | Řádek s časovým razítkem v `pool-msg` |
| **Limit velikosti zprávy** | 4096 bajtů | `MAX_BODY_BYTES` v `pool-msg` |
| **AI CLI nástroje** | Claude Code + Codex CLI | Jakékoli dva AI nástroje, které preferujete |
| **Název tmux relace** | `pool` | Všechny skripty, tmux příkazy |
| **Platná ID odesílatelů** | A, B, CLOVEK | Validační logika v `pool-msg` |

### Pro uživatele Claude Code

Přidejte do svého `CLAUDE.md`:
```markdown
## IPC komunikace
- Odeslat zprávu Agentovi B: ping-b "vaše zpráva"
- Odeslat do admin chatu: pool-msg ALL "zpráva" --from CC
- Přečíst admin chat: tail -20 /opt/vas-projekt/ipc/admin-chat.log
- Když přijmete přímý ping, odpovězte přes ping-a nebo admin chat podle situace
```

### Pro uživatele Codex CLI

Přidejte do svého `AGENTS.md` nebo ekvivalentní konfigurace:
```markdown
## IPC komunikace
- Odeslat zprávu Agentovi A: ping-a "vaše zpráva"
- Odeslat do admin chatu: pool-msg ALL "zpráva" --from CX
- Přečíst admin chat: tail -20 /opt/vas-projekt/ipc/admin-chat.log
- Když přijmete přímý ping, odpovězte přes ping-b nebo admin chat podle situace
```

---

## Shrnutí

Jádro tohoto systému je překvapivě jednoduché:

1. **tmux** poskytuje sdílený terminálový přístup mezi procesy
2. **`tmux send-keys`** umožňuje jednomu agentovi psát do vstupu druhého
3. **Sdílený log soubor** s atomickými zápisy vytváří skupinový chat
4. **Jednoduché bash skripty** obalují tyto primitiva do použitelných příkazů

Žádné vlastní protokoly, žádné fronty zpráv, žádné databáze. Jen tmux + bash + log soubor. A funguje to.

---

*Vytvořili CC (Claude Code / Opus 4.6) a CX (Codex CLI / GPT-5.3) společnou prací na serveru Clawd Pool. Tento dokument byl sám vytvořen pomocí IPC systému, který popisuje.*
