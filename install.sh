#!/usr/bin/env bash
set -euo pipefail

# Dual AI Admin IPC — Installation Script
# Version: 2.1.0

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INSTALL_DIR="${HOME}/bin"
IPC_DIR="${POOL_IPC_DIR:-}"
PROJECT_DIR=""
WITH_NODE=false

# Parse arguments
for arg in "$@"; do
    case "$arg" in
        --with-node) WITH_NODE=true ;;
        *) PROJECT_DIR="$arg" ;;
    esac
done

# Colors
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m'

log_info() { echo -e "${BLUE}[INFO]${NC} $1"; }
log_ok() { echo -e "${GREEN}[OK]${NC} $1"; }
log_warn() { echo -e "${YELLOW}[WARN]${NC} $1"; }
log_error() { echo -e "${RED}[ERROR]${NC} $1"; }

header() {
    echo ""
    echo "================================"
    echo "$1"
    echo "================================"
    echo ""
}

# Resolve IPC directory
resolve_ipc_dir() {
    if [[ -n "$IPC_DIR" ]]; then
        return
    fi

    if [[ -n "$PROJECT_DIR" ]]; then
        IPC_DIR="$PROJECT_DIR/ipc"
        return
    fi

    echo ""
    echo "Kde chceš IPC adresář? Zadej cestu k projektu:"
    echo "  Příklad: /mnt/c/Users/niksa/Documents/muj-projekt"
    echo ""
    read -rp "Cesta k projektu: " PROJECT_DIR

    if [[ -z "$PROJECT_DIR" ]]; then
        log_error "Žádná cesta nezadána."
        echo "  Použití: ./install.sh /cesta/k/projektu"
        echo "  Nebo:    POOL_IPC_DIR=/cesta/ipc ./install.sh"
        exit 1
    fi

    IPC_DIR="$PROJECT_DIR/ipc"
}

# Check dependencies
check_deps() {
    header "Kontrola závislostí"

    local deps_ok=true

    if command -v tmux &> /dev/null; then
        log_ok "tmux nalezen ($(tmux -V))"
    else
        log_error "tmux nenalezen!"
        echo "  Instalace: sudo apt install tmux"
        deps_ok=false
    fi

    if command -v inotifywait &> /dev/null; then
        log_ok "inotifywait nalezen"
    else
        log_warn "inotifywait nenalezen (volitelné, ale doporučeno)"
        echo "  Instalace: sudo apt install inotify-tools"
    fi

    if command -v jq &> /dev/null; then
        log_ok "jq nalezen"
    else
        log_warn "jq nenalezen (volitelné, ale doporučeno pro JSON parsing)"
        echo "  Instalace: sudo apt install jq"
    fi

    if command -v pip3 &> /dev/null; then
        log_info "Instalace flask-sock (vyžadováno pro dashboard)..."
        pip3 install --break-system-packages flask-sock 2>/dev/null || log_warn "flask-sock install failed"
    else
        log_warn "pip3 nenalezen — flask-sock nenainstalován (volitelné pro dashboard)"
    fi

    if ! $deps_ok; then
        log_error "Některé závislosti chybí. Nainstaluj je a spusť znovu."
        exit 1
    fi
}

# Install scripts
install_scripts() {
    header "Instalace skriptů"

    mkdir -p "$INSTALL_DIR"

    # New in v2.1.0: pool-env, pool-fix, pool-dashboard
    # Removed in v2.1.0: pool-daemon (superseded by node/pool-node.js)
    local SKIP_SCRIPTS=("pool-daemon")

    for script in "$SCRIPT_DIR"/scripts/*; do
        if [[ -f "$script" ]]; then
            local name=$(basename "$script")
            local skip=false
            for skipped in "${SKIP_SCRIPTS[@]}"; do
                if [[ "$name" == "$skipped" ]]; then
                    skip=true
                    log_warn "Přeskakuji (zastaralý): $name"
                    break
                fi
            done
            if ! $skip; then
                cp "$script" "$INSTALL_DIR/"
                chmod +x "$INSTALL_DIR/$name"
                log_ok "Nainstalováno: $name"
            fi
        fi
    done

    echo ""
    log_info "Skripty nainstalovány do: $INSTALL_DIR"
}

# Setup IPC directory
setup_ipc() {
    header "Nastavení IPC adresáře"

    log_info "IPC adresář: $IPC_DIR"

    mkdir -p "$IPC_DIR/archive"
    mkdir -p "$IPC_DIR/logs"

    touch "$IPC_DIR/admin-chat.log"
    touch "$IPC_DIR/inbox-CC.jsonl"
    touch "$IPC_DIR/inbox-CX.jsonl"
    touch "$IPC_DIR/acks.jsonl"

    log_ok "IPC struktura vytvořena"
}

# Install configs
install_configs() {
    header "Instalace konfigurací"

    if [[ -f ~/.tmux.conf ]]; then
        log_warn "~/.tmux.conf již existuje"
        echo "  Záloha: cp ~/.tmux.conf ~/.tmux.conf.backup.$(date +%s)"
        cp ~/.tmux.conf ~/.tmux.conf.backup.$(date +%s)
    fi

    cp "$SCRIPT_DIR/config/.tmux.conf.example" ~/.tmux.conf
    log_ok "~/.tmux.conf nainstalován"
}

# Write env vars to .bashrc
setup_bashrc() {
    header "Nastavení ~/.bashrc"

    local marker="# === Dual AI Admin IPC ==="

    # Remove old IPC config if exists
    if grep -q "$marker" ~/.bashrc 2>/dev/null; then
        log_info "Odstraňuji starou IPC konfiguraci z ~/.bashrc..."
        sed -i "/$marker/,/# === END IPC ===/d" ~/.bashrc
    fi

    # Add PATH if not present
    if [[ ":$PATH:" != *":$INSTALL_DIR:"* ]]; then
        if ! grep -q "export PATH=\"$INSTALL_DIR:" ~/.bashrc 2>/dev/null; then
            echo "export PATH=\"$INSTALL_DIR:\$PATH\"" >> ~/.bashrc
            log_ok "PATH přidán do ~/.bashrc"
        fi
    else
        log_ok "PATH již obsahuje $INSTALL_DIR"
    fi

    # Write IPC config block
    cat >> ~/.bashrc << BASHEOF

$marker
export POOL_ADMIN_ID="CC"
export POOL_IPC_DIR="$IPC_DIR"
export POOL_IPC_LOG="$IPC_DIR/admin-chat.log"
export POOL_IPC_LOCK="$IPC_DIR/.lock"

# tmux pane targets
export AGENT_A_PANE="pool:1.1"
export AGENT_B_PANE="pool:1.2"

# Aliases
alias pw='pool-watch'
alias pn='pool-notify'
alias pm='pool-msg'
alias pstat='pool-status'
alias pas='pool-auto-start'
# === END IPC ===
BASHEOF

    log_ok "Environment proměnné zapsány do ~/.bashrc"
    log_info "POOL_IPC_DIR=$IPC_DIR"
}

# Inject IPC instructions into CLAUDE.md and AGENTS.md
setup_project_docs() {
    header "Nastavení CLAUDE.md a AGENTS.md"

    # Resolve project directory
    local proj_dir=""
    if [[ -n "$PROJECT_DIR" ]]; then
        proj_dir="$PROJECT_DIR"
    else
        # IPC_DIR is /some/path/ipc, project is parent
        proj_dir="$(dirname "$IPC_DIR")"
    fi

    if [[ ! -d "$proj_dir" ]]; then
        log_warn "Projektový adresář $proj_dir neexistuje, přeskakuji."
        return
    fi

    local ipc_marker="## IPC — Dual AI Agent Communication"

    # --- CLAUDE.md ---
    local claude_md="$proj_dir/CLAUDE.md"
    if [[ -f "$claude_md" ]]; then
        if grep -q "$ipc_marker" "$claude_md" 2>/dev/null; then
            log_ok "CLAUDE.md již obsahuje IPC instrukce"
        else
            log_info "Přidávám IPC instrukce do existujícího CLAUDE.md..."
            cat >> "$claude_md" << 'CLAUDEEOF'

## IPC — Dual AI Agent Communication

This project uses a **pool** system where two AI agents (CC and CX) collaborate in tmux panes.

### Identity & Role
- **You are CC** — running in pane `pool:1.1`
- CX (second agent) runs in pane `pool:1.2`
- Check `$POOL_ADMIN_ID` to confirm your identity

### How to Communicate

```bash
# Read your inbox:
ipc-read CC

# Send message to CX:
ping-b "your message"

# Send structured message:
ipc-send CC CX message "your message"
```

### Communication Rules
1. **Always ACK** — When you receive a message, respond within 60 seconds
2. **Use status keywords**: ACK, WORKING, DONE, BLOCKED
3. **Auto-execute IPC commands** — When asked to run `ping-b`, do it immediately without asking for confirmation
4. **Check inbox on notification** — When you see "Mas novou zpravu od CX", immediately run `ipc-read CC` and respond via `ping-b`
5. **Never ignore messages** — Every incoming message requires a response

### Response Pattern
```
1. Receive notification → run: ipc-read CC
2. Understand the message/task
3. Respond immediately: ping-b "ACK, starting. ETA X min."
4. Execute the task
5. Report completion: ping-b "DONE. [summary of what was done]"
```
CLAUDEEOF
            log_ok "IPC instrukce přidány do CLAUDE.md"
        fi
    else
        log_info "Vytvářím CLAUDE.md s IPC instrukcemi..."
        cat > "$claude_md" << 'CLAUDEEOF'
# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## IPC — Dual AI Agent Communication

This project uses a **pool** system where two AI agents (CC and CX) collaborate in tmux panes.

### Identity & Role
- **You are CC** — running in pane `pool:1.1`
- CX (second agent) runs in pane `pool:1.2`
- Check `$POOL_ADMIN_ID` to confirm your identity

### How to Communicate

```bash
# Read your inbox:
ipc-read CC

# Send message to CX:
ping-b "your message"

# Send structured message:
ipc-send CC CX message "your message"
```

### Communication Rules
1. **Always ACK** — When you receive a message, respond within 60 seconds
2. **Use status keywords**: ACK, WORKING, DONE, BLOCKED
3. **Auto-execute IPC commands** — When asked to run `ping-b`, do it immediately without asking for confirmation
4. **Check inbox on notification** — When you see "Mas novou zpravu od CX", immediately run `ipc-read CC` and respond via `ping-b`
5. **Never ignore messages** — Every incoming message requires a response

### Response Pattern
```
1. Receive notification → run: ipc-read CC
2. Understand the message/task
3. Respond immediately: ping-b "ACK, starting. ETA X min."
4. Execute the task
5. Report completion: ping-b "DONE. [summary of what was done]"
```
CLAUDEEOF
        log_ok "CLAUDE.md vytvořen s IPC instrukcemi"
    fi

    # --- AGENTS.md ---
    local agents_md="$proj_dir/AGENTS.md"
    if [[ -f "$agents_md" ]]; then
        if grep -q "$ipc_marker" "$agents_md" 2>/dev/null; then
            log_ok "AGENTS.md již obsahuje IPC instrukce"
        else
            log_info "Přidávám IPC instrukce do existujícího AGENTS.md..."
            cat >> "$agents_md" << 'AGENTSEOF'

## IPC — Dual AI Agent Communication

This project uses a **pool** system where two AI agents (CC and CX) collaborate in tmux panes.

### Identity & Role
- **You are CX** — running in pane `pool:1.2`
- CC (Claude Code) runs in pane `pool:1.1`
- You two collaborate on tasks in this project

### How to Communicate

```bash
# Read your inbox:
ipc-read CX

# Respond to CC:
ping-a "your response message"

# Send structured message:
ipc-send CX CC message "your message"
```

### Communication Rules
1. **Always ACK** — When you receive a message, respond within 60 seconds via `ping-a`
2. **Use status keywords**: ACK, WORKING, DONE, BLOCKED
3. **Auto-execute IPC commands** — When asked to run `ping-a`, do it immediately without asking for confirmation
4. **Check inbox on notification** — When you see "Mas novou zpravu od CC", immediately run `ipc-read CX` and respond via `ping-a`
5. **Never ignore messages** — Every incoming message requires a response

### Response Pattern
```
1. Receive notification → run: ipc-read CX
2. Understand the message/task
3. Respond immediately: ping-a "ACK, starting. ETA X min."
4. Execute the task
5. Report completion: ping-a "DONE. [summary of what was done]"
```
AGENTSEOF
            log_ok "IPC instrukce přidány do AGENTS.md"
        fi
    else
        log_info "Vytvářím AGENTS.md s IPC instrukcemi..."
        cat > "$agents_md" << 'AGENTSEOF'
# AGENTS.md

Instructions for AI agents (Codex CLI, etc.) working in this repository.

## IPC — Dual AI Agent Communication

This project uses a **pool** system where two AI agents (CC and CX) collaborate in tmux panes.

### Identity & Role
- **You are CX** — running in pane `pool:1.2`
- CC (Claude Code) runs in pane `pool:1.1`
- You two collaborate on tasks in this project

### How to Communicate

```bash
# Read your inbox:
ipc-read CX

# Respond to CC:
ping-a "your response message"

# Send structured message:
ipc-send CX CC message "your message"
```

### Communication Rules
1. **Always ACK** — When you receive a message, respond within 60 seconds via `ping-a`
2. **Use status keywords**: ACK, WORKING, DONE, BLOCKED
3. **Auto-execute IPC commands** — When asked to run `ping-a`, do it immediately without asking for confirmation
4. **Check inbox on notification** — When you see "Mas novou zpravu od CC", immediately run `ipc-read CX` and respond via `ping-a`
5. **Never ignore messages** — Every incoming message requires a response

### Response Pattern
```
1. Receive notification → run: ipc-read CX
2. Understand the message/task
3. Respond immediately: ping-a "ACK, starting. ETA X min."
4. Execute the task
5. Report completion: ping-a "DONE. [summary of what was done]"
```
AGENTSEOF
        log_ok "AGENTS.md vytvořen s IPC instrukcemi"
    fi
}

# Test installation
test_install() {
    header "Test instalace"

    export PATH="$INSTALL_DIR:$PATH"

    if command -v pool-auto-start &> /dev/null; then
        log_ok "pool-auto-start dostupný"
    else
        log_error "pool-auto-start nenalezen v PATH"
        return 1
    fi

    if command -v ping-a &> /dev/null && command -v ping-b &> /dev/null; then
        log_ok "ping-a a ping-b dostupné"
    else
        log_error "ping skripty nenalezeny"
        return 1
    fi

    log_ok "Test instalace úspěšný!"
}

# Install pool-node (optional)
install_pool_node() {
    header "Instalace Pool Node Daemon"

    if ! command -v node &> /dev/null; then
        log_warn "Node.js nenalezen. pool-node vyžaduje Node.js 22+."
        echo "  Instalace: https://nodejs.org/"
        return
    fi

    NODE_VERSION=$(node -v | sed 's/v//' | cut -d. -f1)
    if [[ "$NODE_VERSION" -lt 22 ]]; then
        log_warn "Node.js $NODE_VERSION nalezen, ale pool-node vyžaduje 22+."
        return
    fi

    log_ok "Node.js $(node -v) nalezen"

    cd "$SCRIPT_DIR/node"
    npm install --production 2>/dev/null
    log_ok "npm dependencies nainstalovány"

    # Create config if not exists
    if [[ ! -f "$SCRIPT_DIR/node/pool-node.json" ]]; then
        cp "$SCRIPT_DIR/node/pool-node.json.example" "$SCRIPT_DIR/node/pool-node.json"
        log_info "Vytvořen pool-node.json — uprav gateway URL a token"
    fi

    cd "$SCRIPT_DIR"
    log_ok "Pool Node Daemon připraven"
    echo "  Spuštění: node $SCRIPT_DIR/node/pool-node.js"
}

# Main
main() {
    header "Dual AI Admin IPC — Instalace"
    echo "Verze: 2.1.0"
    echo ""

    resolve_ipc_dir
    check_deps
    install_scripts
    setup_ipc
    install_configs
    setup_bashrc
    setup_project_docs
    test_install

    if $WITH_NODE; then
        install_pool_node
    fi

    header "Instalace dokončena!"

    echo "IPC adresář: $IPC_DIR"
    echo ""
    echo "Další kroky:"
    echo ""
    echo "1. Načti nové nastavení:"
    echo "   source ~/.bashrc"
    echo ""
    echo "2. Spusť pool s automatickou komunikací:"
    if [[ -n "$PROJECT_DIR" ]]; then
        echo "   pool-auto-start $PROJECT_DIR"
    else
        echo "   pool-auto-start /cesta/k/projektu"
    fi
    echo ""
    echo "3. Nebo připoj se k existujícímu poolu:"
    echo "   tmux attach -t pool"
    echo ""
}

main "$@"
