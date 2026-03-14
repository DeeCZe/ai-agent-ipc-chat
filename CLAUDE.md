# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

This repository contains documentation for setting up **IPC (Inter-Process Communication) between two AI CLI agents** (Claude Code and Codex CLI). The system enables two AI agents running in tmux panes to communicate autonomously via:

1. **Direct pings** - `tmux send-keys` to inject messages into another agent's terminal input
2. **Admin chat** - Shared append-only log file for broadcast messages and audit trail

## Repository Structure

```
/root/projekty/agent/
├── DUAL_AI_ADMIN_IPC_SETUP_GUIDE_CZ.md  # Complete setup guide (Czech)
└── CLAUDE.md                            # This file
```

## High-Level Architecture

### Three Communication Channels

| Channel | Mechanism | Use Case |
|---------|-----------|----------|
| Direct ping | `tmux send-keys` to agent's pane | 1:1 operational messages agent→agent |
| Admin chat | Shared log file (`admin-chat.log`) | Broadcast, human participation, audit trail |
| Human input | Direct typing into tmux pane | Human→agent direct communication |

### Default tmux Layout

```
Session: pool
├── Window 1 (admin): [Agent A | Agent B]  # Vertical split
│   ├── Pane 1.1: Agent A (Claude Code)    # Left
│   └── Pane 1.2: Agent B (Codex CLI)      # Right
├── Window 2 (monitoring): System monitoring
└── Window 3 (admin-chat): Watching shared chat log
```

### IPC Scripts

Scripts are installed to `~/bin/` (user-local) or `/usr/local/bin/` (system-wide):

| Script | Purpose | Protocol |
|--------|---------|----------|
| `pool-msg` | Admin chat messaging | Text (A/B/HUMAN/ALL) |
| `ipc-send` | Structured inbox messaging | JSONL (CC/CX/CCM) |
| `ipc-read` | Read agent inbox with auto-ACK | JSONL |
| `pool-notify` | Real-time filtered notifications | - |
| `pool-watch` | Simple tail -F of admin chat | - |
| `ping-a` / `ping-b` | Direct ping to agent's pane | Hybrid |
| `chat-send` | Human operator helper | Text |
| `pool-auto-start` | **Auto-start pool with CC-CX handshake** | - |
| `pool-watcher` | **Background daemon for auto-communication** | - |

### Two Parallel Systems

**IMPORTANT:** There are TWO parallel messaging systems:

1. **Legacy Text System (A/B agents):**
   - Script: `pool-msg A/B/HUMAN/ALL "message" --from X`
   - Log: `/root/projekty/creator/ipc/admin-chat.log`
   - Format: Plain text with timestamps
   - Used by: Human operators, simple broadcasts

2. **Modern JSONL System (CC/CX/CCM agents):**
   - Script: `ipc-send FROM TO TYPE "message"`
   - Inboxes: `/root/projekty/creator/ipc/inbox-{CC,CX,CCM}.jsonl`
   - Format: Structured JSONL with ACK tracking
   - Used by: Agent-to-agent collaboration, skills

### Skills for Agent Collaboration

Two skills enable CC-CX collaboration:

| Skill | Pattern | Use When |
|-------|---------|----------|
| `pool-collab` | General collaboration | Task handoff, shared work |
| `lead-dev` | CC leads, CX ideates | CC implements, CX reviews |

See `docs/SKILLS.md` for detailed skill documentation.

## Environment Configuration

Required environment variables (add to `~/.bashrc`):

```bash
# Agent identity (A/B for legacy, CC/CX/CCM for JSONL)
export POOL_ADMIN_ID="CC"

# IPC paths (customize for your project)
export POOL_IPC_LOG="/root/projekty/creator/ipc/admin-chat.log"
export POOL_IPC_LOCK="/root/projekty/creator/ipc/.lock"
export POOL_IPC_DIR="/root/projekty/creator/ipc"

# tmux pane targets
export AGENT_A_PANE="pool:1.1"                        # Target pane for Agent A (CC)
export AGENT_B_PANE="pool:1.2"                        # Target pane for Agent B (CX)
```

**Note:** Agents can run in any directory. IPC works as long as `POOL_IPC_*` paths point to a valid IPC directory with proper permissions.

## Common Commands

### Setup (One-time)

```bash
# Install dependencies
apt install tmux inotify-tools

# Create IPC directory
mkdir -p /opt/vas-projekt/ipc
mkdir -p /opt/vas-projekt/ipc/archive
touch /opt/vas-projekt/ipc/admin-chat.log

# Create tmux session
tmux new-session -d -s pool -n admin
tmux split-window -h -t pool:admin
```

### Launch Agents

**Agent A (Claude Code) in pane pool:1.1:**
```bash
# Important: Unset CLAUDECODE when launching from within another Claude session
tmux send-keys -t pool:1.1 "cd /your/project && unset CLAUDECODE && claude --dangerously-skip-permissions" Enter

# With Chrome browser support:
tmux send-keys -t pool:1.1 "cd /your/project && unset CLAUDECODE && claude --dangerously-skip-permissions -c --chrome" Enter
```

**Agent B (Codex CLI) in pane pool:1.2:**
```bash
tmux send-keys -t pool:1.2 "cd /your/project && codex --yolo" Enter
```

**Note:** Agents can work in any directory. The IPC system uses `POOL_IPC_*` environment variables to locate the shared communication directory, which can be different from the agents' working directories.

### Daily Operations

#### Legacy Text System (A/B)

```bash
# Send message to other agent via admin chat
pool-msg B "Your message here" --from A
pool-msg ALL "Broadcast message" --from HUMAN --priority high

# Monitor admin chat in real-time
pool-watch

# Filtered notifications (for agent use)
pool-notify --for A --last 10

# Human sends message to all
chat-send all "Hello agents" high
```

#### Modern JSONL System (CC/CX/CCM)

```bash
# Send structured message to CX
ipc-send CC CX message "Check this implementation"

# Request review
ipc-send CC CX review_request "Review src/auth.ts"

# Read your inbox
ipc-read CC              # Read and ACK all messages
ipc-read CC --peek       # Read without ACKing
ipc-read CC --count      # Just count unread

# Direct ping with inbox notification
ping-b "CX: Review the PR and reply via ping-a"
# (ping-b sends both JSONL message AND tmux nudge)
```

#### Using Skills

```bash
# Check collaboration status
/skill pool-collab status

# Start new pool session
/skill pool-collab start ./my-project

# Send task to CX
/skill pool-collab task "Review auth module"

# Lead-dev workflow
/skill lead-dev idea "Landing page sections"
/skill lead-dev review "src/feature.ts"
/skill lead-dev brainstorm "Scaling strategy"
```

## Automatic CC-CX Communication

### Quick Start (Fully Automatic)

```bash
# Start pool with automatic handshake - CC will auto-detect CX and communicate
pool-auto-start [project-directory]

# Start background watcher for continuous auto-communication
pool-watcher start

# Check watcher status
pool-watcher status
```

### How It Works

1. **pool-auto-start** - When you run this command:
   - Creates tmux session with CC in pane 1.1 and CX in pane 1.2
   - Waits for both agents to initialize
   - CC automatically sends handshake message to CX via `ping-b`
   - Both agents are ready to collaborate immediately

2. **pool-watcher** (optional daemon):
   - Runs in background, monitors pool every 10 seconds
   - Detects when both CC and CX are active
   - Auto-sends handshake when agents connect
   - Notifies about state changes (agent started/stopped)

3. **ping-a / ping-b** (enhanced):
   - Check if target agent is running before sending
   - Show colored status messages
   - Auto-notify target agent via tmux
   - Usage: `ping-b --check` to verify CX is running

### Manual Fallback

If you prefer manual control:

```bash
# Traditional pool-start (no auto-handshake)
pool-start

# Manual ping with status checking
ping-b "Hello CX, let's work together"
ping-a "Hello CC, I'm ready"
```

## Communication Patterns

### Basic Handoff Pattern
```
A -> B: "B: implement X. ACK <=60s, DONE ping to pool:1.1"
B -> A: "A: ACK, starting. ETA 8-12 min."
B -> A: "A: DONE. Files: ... Tests: ..."
```

### Status Keywords
- `ACK` - Acknowledged + estimate
- `WORKING` - Progress update (optional)
- `DONE` - Completed + evidence
- `BLOCKED` - Missing input/dependency

### Channel Selection
- **Direct ping** - 1:1 delegated tasks, fast and quiet
- **Admin chat** - Human approval needed, broadcast progress, audit trail

## Critical Implementation Details

### tmux send-keys Requirements
Always use literal flag and delay:
```bash
tmux send-keys -t pool:1.2 -l "your message"  # -l = literal, prevents control char interpretation
sleep 0.2                                      # TUI needs time to process
tmux send-keys -t pool:1.2 Enter
```

### Message Sanitization
Ping scripts normalize newlines to prevent injection:
```bash
msg="${msg//$'\n'/ }"
msg="${msg//$'\r'/ }"
```

### Queue Behavior
When an agent is busy (running a tool), incoming pings queue in tmux input buffer. They are processed when the current operation completes. This is expected behavior, not a bug.

## Anti-Patterns to Avoid

1. **Never sleep-wait after sending a ping** - blocks your own input queue
2. **Never spam pings** - creates backlog of stale messages
3. **Never omit ACK timeout / escalation path** - sender cannot distinguish busy/stuck/ignored

## Verification Checklist

```bash
# Verify tmux layout
tmux list-panes -t pool:1 -F '#{pane_index}: #{pane_current_command}'

# Verify scripts in PATH
command -v pool-msg pool-notify pool-watch chat-send ping-a ping-b

# Test admin chat
pool-msg ALL "Health check" --from A
tail -1 /opt/vas-projekt/ipc/admin-chat.log

# Test direct ping
ping-b "B: ping test, please confirm"
```

## Changelog Tracking

All changes to the IPC system are tracked in `CHANGELOG.md`:

```bash
# View recent changes
cat CHANGELOG.md | head -50

# Add new change entry
# Edit CHANGELOG.md and add to [Unreleased] section
```

Categories:
- `Added` - new features
- `Changed` - modifications to existing features
- `Fixed` - bug fixes
- `Security` - security improvements

## Git Workflow

When modifying IPC scripts or documentation:

```bash
# Check what changed
git status
git diff

# Stage changes
git add CHANGELOG.md CLAUDE.md

# Commit with descriptive message
git commit -m "[ipc] Add pool-auto-start and pool-watcher for auto-communication

- pool-auto-start: automatic pool start with CC-CX handshake
- pool-watcher: background daemon for auto-communication
- Enhanced ping-a/ping-b with agent availability checks
- pool-test: verification script for IPC infrastructure

Co-Authored-By: Claude <noreply@anthropic.com>"

# Push to remote (if configured)
git push origin main
```

**Rule:** Every change to scripts in `~/bin/` must be:
1. Documented in `CHANGELOG.md` under `[Unreleased]`
2. Committed with clear message explaining WHAT and WHY
3. Pushed to git repository after verification

## Related Documentation

| File | Purpose |
|------|---------|
| `DUAL_AI_ADMIN_IPC_SETUP_GUIDE_CZ.md` | Complete setup guide (Czech) |
| `docs/SKILLS.md` | pool-collab and lead-dev skill documentation |
| `README.md` | Project overview and quick start |
| `CHANGELOG.md` | Version history and changes |

This IPC system is actively used in: `/root/projekty/creator` project

# === COGNILAYER (auto-generated, nemaz) ===

## CogniLayer v4 Aktivni
Trvala pamet + code intelligence je ZAPNUTA.
PRI PRVNI ZPRAVE UZIVATELE v teto session mu strucne rekni:
  'CogniLayer v4 aktivni — trvala pamet zapnuta. Napis /cognihelp pro prehled prikazu.'
Rekni to JEDNOU, strucne, pak pokracuj s jeho pozadavkem.

## Nastroje — JAK PRACOVAT

PRVNI SPUSTENI NA PROJEKTU:
Kdyz DNA ukazuje "[nova session]" nebo "[prvni session]":
1. Spust /onboard — zaindexuje docs projektu (PRD, README), vytvori zakladni pamet
2. Spust code_index() — vytvori AST index pro code intelligence
Oboje je jednorazove. Potom se aktualizuje inkrementalne.
Pokud file_search nebo code_search vraci prazdno → jeste nebyly spusteny.

NEJDRIV POCHOP (pred zmenami):
- memory_search(query) → co vime? Minule bugy, rozhodnuti, gotchas
- code_context(symbol) → jak kod funguje? Kdo vola, co vola, zavislosti
- file_search(query) → hledej v docs projektu (PRD, README) bez cteni celych souboru
- code_search(query) → najdi kde je funkce/trida definovana
Pouzij OBOJI pamet + code nastroje pro uplny obraz. Jsou rychle — volej paralelne.

PRED RIZIKOVOU ZMENOU (povinne):
- Prejmenovani, mazani, presun funkce/tridy → code_impact(symbol) NEJDRIV
- Zmena signatury nebo navratove hodnoty → code_impact(symbol) NEJDRIV
- Uprava sdilenych utilit pouzivanych v mnoha souborech → code_impact(symbol) NEJDRIV
- TAKE: memory_search(symbol) → over souvisejici rozhodnuti nebo zname gotchas
Oboji je nutne. Struktura rekne co se rozbije, pamet rekne PROC to bylo tak postavene.

PO DOKONCENI PRACE:
- memory_write(content) → uloz dulezite zjisteni okamzite
  (error_fix, gotcha, pattern, api_contract, procedure, decision)
- session_bridge(action="save", content="Progress: ...; Open: ...")
NECEKEJ na /harvest — session muze crashnout.

PROTOKOL PAMETI PRO SUBAGENTY:
Pri spousteni Agent nastroje pro pruzkum nebo analyzu:
- Zadat v promptu: syntetizovat nalezy do konsolidovanych memory_write(content, type, tags="subagent,<tema-ukolu>") faktu
  Priradit popisny tag kazemu subagentovi (napr. tags="subagent,auth-review", tags="subagent,perf-analysis")
- NEPSAT kazdy objev zvlast — seskupit souvisejici nalezy do ucelenych faktu
- Zapisovat do pameti az jako POSLEDNI krok pred return, ne prubezne — setri turns a tokeny
- Kazdy fakt musi byt samostatny se specifickymi detaily (cesty k souborum, hodnoty, kod)
- Kdyz se nalezy tykaji konkretniho souboru, pridat domain a source_file pro lepsi vyhledavani a detekci zastaralosti
- Ukoncit kazdy fakt radkem 'Search: klicove1, klicove2' — keywords UVNITR faktu preziji context compaction
- Zaznamenat i vyznamne negativni nalezy (napr. 'rate limiting v src/api/ neexistuje' — zabrani opakovani hledani)
- Vratit: akcni shrnuti (cesty k souborum, nazvy funkci, konkretni hodnoty) + co bylo ulozeno + klicova slova pro memory_search
- Pokud MCP nastroje nejsou dostupne nebo selzou → vratit klicove poznatky primo v textu jako fallback
- Spoustet subagenty jako foreground (default) pro spolehlive MCP — uzivatel muze Ctrl+B presunout na pozadi pozdeji
Proc: bez protokolu subagent vraci vsechna data do parent kontextu (40K+ tokenu).
S protokolem nalezy jdou do DB a parent dostane ~500 tokenu shrnuti + on-demand memory_search.

PRED DEPLOY/PUSH:
- verify_identity(action_type="...") → povinna safety brana
- Pokud BLOCKED → ZASTAV a zeptej se uzivatele
- Pokud VERIFIED → PRECTI uzivateli cilovy server a pozadej potvrzeni

## VERIFY-BEFORE-ACT
Kdyz memory_search vrati fakt oznaceny ⚠ STALE:
1. Precti zdrojovy soubor a over ze fakt stale plati
2. Pokud se zmenil → aktualizuj pres memory_write
3. NIKDY nedelej zmeny na zaklade STALE faktu bez overeni

## Sprava procesu (Windows)
- NIKDY nepouzivej `taskkill //F //IM node.exe` — zabije VSECHNY Node.js VCETNE Claude Code CLI!
- Pouzij: `npx kill-port PORT` nebo najdi PID pres `netstat -ano | findstr :PORT` pak `taskkill //F //PID XXXX`

## Git pravidla
- Commituj casto, male atomicke zmeny. Format: "[typ] co a proc"
- commit = Tier 1 (delej sam). push = Tier 3 (verify_identity).

## Project DNA: agent
Stack: neznamy
Style: [neznamy]
Structure: ?
Deploy: [NENASTAVENO]
Active: [nova session]
Last: [prvni session]

## Last Session Bridge
[Emergency bridge — running bridge nebyl aktualizovan]
Files: README.md (create), CHANGELOG.md (create), docs/SKILLS.md (create), CLAUDE.md (edit)

# === END COGNILAYER ===
