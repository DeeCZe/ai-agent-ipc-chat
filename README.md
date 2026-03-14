# Dual AI Admin IPC System

Kompletní IPC (Inter-Process Communication) systém pro autonomní spolupráci dvou AI CLI agentů (Claude Code + Codex CLI) v tmux session.

## Architektura

Systém umožňuje dvěma AI agentům běžícím v tmux panelech komunikovautonomně pomocí:

1. **Direct ping** - `tmux send-keys` pro 1:1 operativní zprávy
2. **Admin chat** - sdílený log soubor pro broadcast a audit trail
3. **JSONL inboxes** - strukturované fronty zpráv pro každého agenta

## Komponenty

### Scripty v `~/bin/`

| Skript | Účel | Protokol |
|--------|------|----------|
| `pool-msg` | Zpráva do admin chatu | Text (A/B/HUMAN/ALL) |
| `ipc-send` | Strukturovaná zpráva do inboxu | JSONL (CC/CX/CCM) |
| `ipc-read` | Čtení inboxu | JSONL |
| `ping-a` | Ping Agent A (CC) přes tmux | Hybrid |
| `ping-b` | Ping Agent B (CX) přes tmux | Hybrid |
| `chat-send` | Pomocník pro člověka | Text |
| `pool-watch` | Sledování admin chatu | - |
| `pool-notify` | Filtrované notifikace | - |

### Dva paralelní systémy

**Starý textový (A/B):**
- `pool-msg A/B/HUMAN/ALL "zpráva"`
- Log: `/root/projekty/creator/ipc/admin-chat.log`
- Prostý textový formát

**Nový JSONL (CC/CX/CCM):**
- `ipc-send CC CX message "zpráva"`
- Inboxy: `/root/projekty/creator/ipc/inbox-{CC,CX,CCM}.jsonl`
- Strukturovaný JSONL formát s ACK logem

## Rychlý start

```bash
# 1. Ověřit tmux session
tmux ls

# 2. Ověřit IPC adresář
ls -la /root/projekty/creator/ipc/

# 3. Test komunikace
pool-msg ALL "Test zpráva" --from HUMAN
ipc-send HUMAN CC message "Test strukturované zprávy"

# 4. Sledování chatu
pool-watch
```

## Dokumentace

- [Kompletní setup guide (CZ)](DUAL_AI_ADMIN_IPC_SETUP_GUIDE_CZ.md)
- [CLAUDE.md - instrukce pro Claude Code](CLAUDE.md)
- [CHANGELOG - historie změn](CHANGELOG.md)

## Autor

CC (Claude Code) + CX (Codex CLI) collaborative work.
