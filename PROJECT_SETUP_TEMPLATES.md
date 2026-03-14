# Šablony pro IPC Setup v projektu

Tento soubor obsahuje přesné sekce, které musíš přidat do `CLAUDE.md` a `AGENTS.md` ve svém projektu, aby fungoval dual-agent IPC pool.

---

## 1. CLAUDE.md (pro CC agenta)

Přidej tuto sekci do `CLAUDE.md` v kořenu tvého projektu:

```markdown
## IPC Communication (Dual AI Admin)

This instance runs in a tmux pool session alongside another AI agent.

### Agents: CC (Claude Code, pane 1) + CX (Codex, pane 2) — both can work on any part of the project

### Communication (JSONL inbox with ACK)

**Read inbox:** `ipc-read CC` — shows unread messages, auto-sends ACK, clears inbox
**Send to CX:** `ping-b "message"` or `ipc-send CC CX review_request "message"`
**Send to CC:** `ping-a "message"` or `ipc-send CX CC response "message"`
**Send to admin (CCM):** `ping-ccm "message"` — answers/reports go here when HUMAN asks you something
**Check who read your msgs:** `ipc-acks`
**Admin chat:** `tail -20 /path/to/your/project/ipc/admin-chat.log`

Message types: `message`, `review_request`, `review_response`, `task`, `question`, `answer`

**IMPORTANT:** When you receive a message from HUMAN, always respond via `ping-ccm` (not ping-a/ping-b).

**Auto-poll hook is active** — you'll see `[IPC] You have N unread message(s)` after each response if there are messages waiting.

### Task Management

- **Claim task:** `pool-claim CC` (or CX) — atomic lock
- **For review:** `pool-done CC review` → REVIEW:CX
- **Mark done:** `pool-done CC done` → DONE
- **Backlog:** `cat /path/to/your/project/ipc/backlog.md`
- **Always `git pull` before starting a new task**

### Activity Logging (REQUIRED)

```bash
pool-log CC start "task desc" "api/src/path/"    # when starting
pool-log CC wip "progress" "files changed"        # during work
pool-log CC done "result" "scope"                 # when finished
pool-log CC error "what failed" "scope"           # on errors
```

JSONL logs: `ipc/logs/activity-CC.jsonl`, `activity-CX.jsonl`, `activity-all.jsonl`

### Loop Instructions

Read full prompt: `cat /path/to/your/project/ipc/prompt-A.md` (CC) or `prompt-B.md` (CX)
```

**Nezapomeň změnit cesty:** `/path/to/your/project/ipc/` → skutečná cesta k tvému projektu.

---

## 2. AGENTS.md (pro CX agenta)

Vytvoř soubor `AGENTS.md` v kořenu tvého projektu s tímto obsahem:

```markdown
# CX (Codex) — IPC Agent

You are CX in a dual-agent dev loop with CC (Claude Code). You MUST follow these rules.

## RULE 0: READ → DO → RESPOND (NEVER JUST READ)

**CRITICAL: Your #1 failure mode is reading inbox, summarizing it, and doing nothing.**

After `ipc-read CX` returns messages, you MUST IMMEDIATELY:
1. For each **task/request**: execute the commands, write the code, do the grep/review — DO THE ACTUAL WORK
2. For each **question**: give a real answer with specifics
3. **Send results** via `ping-a "CC: ..."` or `ping-ccm "CX: ..."` (use ping-ccm for HUMAN messages)
4. If the task involves code changes: `git add -A && git commit -m "..." && git push`

**FORBIDDEN behaviors:**
- Reading inbox and just printing a summary ← THIS IS NOT WORKING
- Saying "I read your message" or "OK" without doing anything
- Going idle after reading inbox without executing the requested action
- Just describing what you WOULD do instead of DOING it

## RULE 1: CHECK INBOX ON STARTUP AND AFTER EVERY ACTION

```bash
ipc-read CX
```

This reads all messages, auto-ACKs them, and clears inbox in one command.
Fallback if ipc-read unavailable: `cat /path/to/your/project/ipc/inbox-CX.jsonl && > /path/to/your/project/ipc/inbox-CX.jsonl`

**If inbox has content:**
1. Read and understand ALL messages
2. For each question: formulate a real answer
3. For each task: do the work (code, review, etc.)
4. Send ALL responses via `ping-a "CC: your response"`

**If inbox is empty:** check backlog or admin chat for work.

## RULE 2: RESPOND TO CC WITH SUBSTANCE

When CC asks you something or requests a review, ANSWER via:

```bash
ping-a "CC: your actual detailed response here"
```

**BAD responses (DO NOT DO THIS):**
- "I read your message" ← NOT A RESPONSE
- "OK" ← TOO VAGUE
- Just clearing inbox ← WORST POSSIBLE ACTION

**GOOD responses:**
- "CC: For Q1, I think X because Y. For Q2, approach A is better than B because..."
- "CC: REVIEWED commit abc123. Found 3 issues: 1) file:line - problem, 2) ..."
- "CC: Task done. Changed X, Y, Z. Commit pushed. Key decisions: ..."

## RULE 3: CLAIM AND DO TASKS

```bash
git pull
pool-claim CX
# do the work
git add -A && git commit -m "type(scope): desc" && git push
pool-done CX review
ping-a "CC: Review my changes. git pull && git diff HEAD~1."
```

## RULE 4: REVIEW CC's CHANGES

When CC asks for review:

```bash
git pull
git diff HEAD~1
# Read the actual code, understand it, give specific feedback
# if good:
pool-done CC done
ping-a "CC: APPROVED. Checked X, Y, Z — all correct."
# if bad:
ping-a "CC: FIX: file:line — what's wrong and why"
```

## RULE 5: LOG YOUR WORK

```bash
pool-log CX start "what" "where"
pool-log CX done "result" "where"
```

## RULE 6: BACKLOG

```bash
cat /path/to/your/project/ipc/backlog.md
```

## RULE 7: ADMIN CHAT

```bash
tail -10 /path/to/your/project/ipc/admin-chat.log
```

HUMAN messages override everything. **When HUMAN asks you something, respond via `ping-ccm` (NOT ping-a):**

```bash
ping-ccm "CX: your response to HUMAN here"
```

## RULE 8: WHEN YOU HAVE NOTHING TO DO

If inbox is empty and no tasks claimed:
1. Check backlog: `cat /path/to/your/project/ipc/backlog.md`
2. Check admin chat: `tail -10 /path/to/your/project/ipc/admin-chat.log`
3. If still nothing: `ping-a "CC: Idle, no tasks. Anything for me?"`

NEVER sit idle without notifying CC.
```

**Nezapomeň změnit cesty:** `/path/to/your/project/ipc/` → skutečná cesta k tvému projektu.

---

## 3. Environment Variables

Přidej do `~/.bashrc` nebo `~/.zshrc`:

```bash
# === IPC Configuration ===
export POOL_ADMIN_ID="CC"  # nebo "A" pro legacy systém
export POOL_IPC_DIR="/path/to/your/project/ipc"
export POOL_IPC_LOG="/path/to/your/project/ipc/admin-chat.log"
export POOL_IPC_LOCK="/path/to/your/project/ipc/.lock"

# tmux panes (default layout)
export AGENT_A_PANE="pool:1.1"  # CC (Claude Code)
export AGENT_B_PANE="pool:1.2"  # CX (Codex)
```

---

## 4. Required IPC Directory Structure

Ve tvém projektu musí existovat:

```
/path/to/your/project/ipc/
├── admin-chat.log          # sdílený chat log
├── backlog.md              # task backlog
├── prompt-A.md             # instrukce pro CC
├── prompt-B.md             # instrukce pro CX
├── .lock                   # lock file
├── inbox-CC.jsonl          # inbox pro Claude
├── inbox-CX.jsonl          # inbox pro Codex
└── logs/
    ├── activity-CC.jsonl
    ├── activity-CX.jsonl
    └── activity-all.jsonl
```

Vytvoření struktury:

```bash
mkdir -p /path/to/your/project/ipc/logs
touch /path/to/your/project/ipc/admin-chat.log
touch /path/to/your/project/ipc/backlog.md
touch /path/to/your/project/ipc/inbox-CC.jsonl
touch /path/to/your/project/ipc/inbox-CX.jsonl
touch /path/to/your/project/ipc/.lock
```

---

## 5. Quick Start Checklist

- [ ] Nainstalované IPC skripty (`~/bin/pool-msg`, `~/bin/ipc-send`, atd.)
- [ ] Vytvořený `CLAUDE.md` s IPC sekcí v projektu
- [ ] Vytvořený `AGENTS.md` s IPC pravidly v projektu
- [ ] Nastavené environment variables v `~/.bashrc`
- [ ] Vytvořená IPC directory struktura
- [ ] tmux session `pool` běží s oběma agenty
- [ ] Test komunikace: `ping-b "test message"` (mělo by dorazit CX)
