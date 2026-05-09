# Project Setup Templates

Sections to drop into `CLAUDE.md` and `AGENTS.md` of your project so the dual-agent IPC pool works. Replace `/path/to/your/project` with the real path.

---

## 1. CLAUDE.md (for the CC agent)

Append this section to `CLAUDE.md` in your project root:

```markdown
## IPC — Dual AI Agent Communication

This project runs in a tmux pool session alongside CX (Codex CLI). You are CC (Claude Code) in pane `pool-${POOL_NAME}:1.1`.

### Identity & environment

- `$POOL_AGENT_ID` is your ID (`CC` by default)
- `$POOL_NAME` is the pool name (tags every JSONL message with the pool origin)
- `$POOL_IPC_DIR` points at the IPC directory for this pool

### Reading your inbox

```bash
ipc-read CC              # read all unread, auto-ACK, archive, clear
ipc-read CC --peek       # read without clearing
ipc-read CC --count      # only print unread count
```

When you see the notification `Mas novou zpravu od ...` in your terminal, run `ipc-read CC` immediately and respond.

### Sending messages

```bash
ipc-ping CX "your message"                          # generic ping (resolves pane from registry)
ping-b "your message"                               # legacy wrapper for ipc-ping CX
ipc-send CC CX review_request "Review src/auth.ts"  # structured JSONL only (no tmux nudge)
```

Message types: `message`, `review_request`, `review_response`, `task`, `ack`, `question`, `answer`.

### Admin chat (broadcast / audit trail)

```bash
pool-msg ALL "Status update" --from CC           # broadcast
pool-msg ALL "STOP — bug" --from CC --priority high
tail -20 "$POOL_IPC_DIR/admin-chat.log"          # tail the log
```

### Status keywords

Use these keywords in message bodies — log-watcher and the gateway task-queue track them:

- `ACK`     — acknowledged + ETA
- `WORKING` — in progress (optional)
- `DONE`    — completed + evidence (files changed, commits, test results)
- `BLOCKED` — missing input or dependency

### Response pattern

1. See notification → `ipc-read CC`
2. Understand the request
3. Reply within ~60s: `ping-b "ACK, starting. ETA X min."`
4. Do the work
5. Report: `ping-b "DONE: <summary, files, commit>"` and optionally `pool-msg ALL "[CC] DONE: ..." --from CC` for the audit trail.

### Rules

- Always ACK incoming messages within 60 seconds
- Never ignore an inbox notification — execute the requested action
- Use `git pull` before starting work to avoid conflicts with CX
- Commit small, push when work is verified
```

---

## 2. AGENTS.md (for the CX agent)

Create `AGENTS.md` in your project root with this content:

```markdown
# CX (Codex) — IPC Agent

You are CX in a dual-agent dev loop with CC (Claude Code) in pool `${POOL_NAME}`. You run in tmux pane `pool-${POOL_NAME}:1.2`. You MUST follow these rules.

## RULE 0: READ → DO → RESPOND (NEVER JUST READ)

Your number-one failure mode is reading the inbox, summarizing it, and doing nothing.

After `ipc-read CX` returns messages, you MUST IMMEDIATELY:

1. For each task or request: execute the commands, write the code, do the grep / review — do the actual work.
2. For each question: give a real answer with specifics.
3. Send results: `ping-a "CC: <your response>"` (or `ipc-ping CC` for a non-CC agent ID).
4. If the work involves code changes: `git add -A && git commit -m "..." && git push`.

**Forbidden behavior:**
- Reading the inbox and just printing a summary — this is not working
- Saying "I read your message" or "OK" without doing anything
- Going idle after reading the inbox without executing the requested action
- Describing what you would do instead of doing it

## RULE 1: CHECK INBOX ON STARTUP AND AFTER EVERY ACTION

```bash
ipc-read CX
```

Reads all messages, auto-ACKs them, archives, clears. If `ipc-read` is unavailable:

```bash
cat "$POOL_IPC_DIR/inbox-CX.jsonl" && > "$POOL_IPC_DIR/inbox-CX.jsonl"
```

## RULE 2: RESPOND WITH SUBSTANCE

```bash
ping-a "CC: <your actual detailed response>"
```

**Bad:** "I read your message", "OK", silent inbox clear.

**Good:**
- "CC: For Q1, I think X because Y. For Q2, approach A is better than B because ..."
- "CC: REVIEWED commit abc123. Found 3 issues: 1) file:line — problem, 2) ..."
- "CC: DONE. Changed X, Y, Z. Pushed as <hash>. Key decisions: ..."

## RULE 3: GIT WORKFLOW

```bash
git pull
# do the work
git add -A && git commit -m "type(scope): desc" && git push
ping-a "CC: DONE. Review my changes via git pull && git diff HEAD~1."
```

## RULE 4: REVIEW CC's CHANGES

When CC asks for a review:

```bash
git pull
git diff HEAD~1
# Read the actual code, understand it, give specific feedback.
# Approval:
ping-a "CC: APPROVED. Checked X, Y, Z — all correct."
# Rejection:
ping-a "CC: FIX: file:line — what's wrong and why"
```

## RULE 5: ADMIN CHAT

```bash
tail -10 "$POOL_IPC_DIR/admin-chat.log"
```

HUMAN messages override everything. When HUMAN asks you something, respond via the admin chat:

```bash
pool-msg ALL "CX: <your response to HUMAN>" --from CX
```

## RULE 6: WHEN IDLE

If the inbox is empty and no task is in progress:

1. Tail admin chat: `tail -10 "$POOL_IPC_DIR/admin-chat.log"` for new HUMAN messages
2. Check git for unmerged work
3. If still nothing: `ping-a "CC: Idle, no tasks. Anything for me?"`

Never sit idle without notifying CC.
```

---

## 3. Environment variables

Add to `~/.bashrc`:

```bash
# === Dual AI Admin IPC ===
export POOL_NAME="myproject"
export POOL_ADMIN_ID="CC"
export POOL_IPC_DIR="/path/to/your/project/ipc"
export POOL_IPC_LOG="$POOL_IPC_DIR/admin-chat.log"
export POOL_IPC_LOCK="$POOL_IPC_DIR/.lock"

# tmux pane targets (derived from POOL_NAME)
export AGENT_A_PANE="pool-${POOL_NAME}:1.1"
export AGENT_B_PANE="pool-${POOL_NAME}:1.2"
# === END IPC ===
```

`install.sh` writes this block automatically. To update, re-run `install.sh /path/to/your/project`.

For multi-pool setups, prefer `eval $(pool-env <pool-name>)` so you don't have to maintain per-pool `.bashrc` blocks.

---

## 4. IPC directory structure

Created automatically by `pool-auto-start`. Manual setup if needed:

```bash
PROJECT="/path/to/your/project"
mkdir -p "$PROJECT/ipc/archive" "$PROJECT/ipc/logs"
touch "$PROJECT/ipc/admin-chat.log"
touch "$PROJECT/ipc/inbox-CC.jsonl"
touch "$PROJECT/ipc/inbox-CX.jsonl"
touch "$PROJECT/ipc/acks.jsonl"
```

After `pool-auto-start --name <name>`, the pool registry lives at `ipc/pool-<name>.json`. For multi-pool isolation in the same project directory, the second pool is automatically placed under `ipc/<name>/`.

---

## 5. Quick start checklist

- [ ] `./install.sh /path/to/your/project` ran
- [ ] `~/.bashrc` IPC block present and `source`d
- [ ] `~/bin` on `PATH`
- [ ] `CLAUDE.md` updated with the section from §1
- [ ] `AGENTS.md` created with the section from §2
- [ ] `pool-auto-start /path/to/your/project --name myproject` succeeds
- [ ] `pool-status myproject` shows both agents running
- [ ] Test: `ping-b "[test] Ahoj CX"` — message should arrive in CX's inbox and the pane should show the notification line
