#!/usr/bin/env bash
set -euo pipefail

# Dual AI Admin IPC — Installation Script
# Version: 1.3.0

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INSTALL_DIR="${HOME}/bin"
IPC_DIR="${POOL_IPC_DIR:-/root/projekty/creator/ipc}"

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

    if ! $deps_ok; then
        log_error "Některé závislosti chybí. Nainstaluj je a spusť znovu."
        exit 1
    fi
}

# Install scripts
install_scripts() {
    header "Instalace skriptů"

    mkdir -p "$INSTALL_DIR"

    for script in "$SCRIPT_DIR"/scripts/*; do
        if [[ -f "$script" ]]; then
            local name=$(basename "$script")
            cp "$script" "$INSTALL_DIR/"
            chmod +x "$INSTALL_DIR/$name"
            log_ok "Nainstalováno: $name"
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

    echo ""
    log_info "Pro nastavení environment proměnných přidej do ~/.bashrc:"
    echo ""
    cat "$SCRIPT_DIR/config/.bashrc.example"
    echo ""
}

# Add to PATH
setup_path() {
    header "Nastavení PATH"

    if [[ ":$PATH:" != *":$INSTALL_DIR:"* ]]; then
        echo "export PATH=\"$INSTALL_DIR:\$PATH\"" >> ~/.bashrc
        log_ok "PATH aktualizován v ~/.bashrc"
    else
        log_ok "PATH již obsahuje $INSTALL_DIR"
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

# Main
main() {
    header "Dual AI Admin IPC — Instalace"
    echo "Verze: 1.3.0"
    echo ""

    check_deps
    install_scripts
    setup_ipc
    install_configs
    setup_path
    test_install

    header "Instalace dokončena!"

    echo "Další kroky:"
    echo ""
    echo "1. Načti nové nastavení:"
    echo "   source ~/.bashrc"
    echo ""
    echo "2. Spusť pool s automatickou komunikací:"
    echo "   pool-auto-start /cesta/k/projektu"
    echo ""
    echo "3. Nebo připoj se k existujícímu poolu:"
    echo "   tmux attach -t pool"
    echo ""
    echo "4. Dokumentace:"
    echo "   cat README.md"
    echo "   cat docs/DUAL_AI_ADMIN_IPC_SETUP_GUIDE_CZ.md"
    echo ""
}

main "$@"
