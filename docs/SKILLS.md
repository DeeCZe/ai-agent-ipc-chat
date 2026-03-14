# IPC Skilly - Dokumentace

Tento dokument popisuje skilly `pool-collab` a `lead-dev` používané pro komunikaci mezi CC (Claude Code) a CX (Codex CLI).

## Přehled

| Skill | Role | Kdy použít |
|-------|------|-----------|
| `pool-collab` | Obecný collaboration | Spolupráce na úkolech, task handoff |
| `lead-dev` | Lead developer pattern | CC vede vývoj, CX generuje nápady |

## Skill: pool-collab

### Popis
Základní skill pro spolupráci dvou agentů v tmux pool session. Umožňuje posílat zprávy, tasky a notifikace mezi agenty.

### Příkazy

#### `/pool-collab status`
Zobrazení stavu pool session a dostupnosti CX.

```bash
# Kontroluje:
- Je aktivní tmux session "pool"?
- Běží CX v panelu 1.2?
- Fungují IPC kanály?
```

#### `/pool-collab start [directory]`
Vytvoření nové pool session.

```bash
/pool-collab start          # Start v aktuálním adresáři
/pool-collab start ./myproj # Start v konkrétním adresáři
```

**Co udělá:**
1. Vytvoří tmux session "pool"
2. Rozdělí okno vertikálně (CC vlevo, CX vpravo)
3. Spustí Claude Code v panelu 1.1
4. Spustí Codex CLI v panelu 1.2
5. Nastaví IPC prostředí

#### `/pool-collab ping [message]`
Odeslání testovacího ping CX.

```bash
/pool-collab ping         # Default ping
/pool-collab ping "hello" # Vlastní zpráva
```

#### `/pool-collab task "description"`
Vytvoření tasku pro CX.

```bash
/pool-collab task "Review auth module for security issues"
```

### Protokol

Skill očekává tyto skripty v `~/bin/`:
- `ipc-send` - Odeslání JSONL zprávy
- `ipc-read` - Čtení inboxu
- `pool-status` - Kontrola stavu poolu

Formát zprávy:
```json
{
  "type": "task",
  "from": "CC",
  "task": "description",
  "id": "task-123",
  "timestamp": "..."
}
```

## Skill: lead-dev

### Popis
Advanced collaboration pattern kde CC je Lead Developer a CX je Ideamaker. CC píše veškerý kód, CX generuje nápady a review-je.

### Role

| CC (Lead Developer) | CX (Ideamaker) |
|--------------------|----------------|
| Píše veškerý kód | Generuje nápady |
| Dělá technická rozhodnutí | Review-je kód |
| Implementuje | Brainstormuje |
| Filtruje návrhy CX | Navrhuje vylepšení |

### Příkazy

#### `/lead-dev ping`
Ping CX pro ověření dostupnosti.

```bash
/skill lead-dev ping
```

#### `/lead-dev idea "topic"`
Žádost o nápady na konkrétní téma.

```bash
/skill lead-dev idea "Landing page sections"
# CX odpoví: "Suggest: Hero, Features, Pricing, Testimonials"
```

#### `/lead-dev review "files"`
Žádost o review kódu.

```bash
/skill lead-dev review "src/auth/login.ts"
# CX analyzuje a navrhne vylepšení
```

#### `/lead-dev brainstorm "challenge"`
Brainstorming session.

```bash
/skill lead-dev brainstorm "How to handle 10k concurrent users?"
# CX generuje přístupy
```

### Workflow Patterny

#### Pattern 1: Idea → Implementation
```
CC: /lead-dev idea "Landing page sections"
CX: "Suggest: Hero, Features, Pricing, Testimonials"
CC: [implementuje všechny sekce]
CC: /lead-dev review "src/landing/"
CX: "Good! Add animation to Hero"
CC: [přidá animaci]
```

#### Pattern 2: Problem → Solutions
```
CC: /lead-dev brainstorm "Slow database queries"
CX: "Ideas: 1) Redis cache 2) Indexing 3) Pagination"
CC: [implementuje Redis + indexing]
CC: "Done. Response time 200ms → 20ms"
CX: "Excellent! Consider connection pooling too"
```

#### Pattern 3: Code Review Loop
```
CC: [napíše feature]
CC: /lead-dev review "src/feature.ts"
CX: "3 suggestions: 1) Error handling missing..."
CC: [opraví všechny issues]
CC: /lead-dev review "src/feature.ts"
CX: "LGTM! Ship it"
```

### Protokol

Používá `ipc-nudge` pro odesílání zpráv:

```bash
# CC → CX: Žádost o nápady
ipc-nudge CC CX idearequest "Need ideas for: <topic>"

# CC → CX: Žádost o review
ipc-nudge CC CX reviewrequest "Review: <files>"

# CC → CX: Brainstorm
ipc-nudge CC CX brainstorm "<challenge>"

# CC → CX: Plán implementace
ipc-nudge CC CX plan "Plán: ..."

# CC → CX: Progress
ipc-nudge CC CX progress "<what you did>"

# CC → CX: Dokončení
ipc-nudge CC CX complete "<summary>"
```

Očekávané odpovědi od CX:
- `idea:` - Kreativní návrhy
- `suggestion:` - Vylepšení plánu
- `review:` - Analýza kódu
- `ack` - Potvrzení

### Pravidla

1. **CC píše veškerý kód** - CX nikdy nepíše produkční kód
2. **CX generuje nápady** - CC filtruje a implementuje
3. **CC rozhoduje** - finální technická rozhodnutí
4. **CX review-je** - ale CC si vybírá co opravit
5. **Pravidelné updaty** - posílat progress CX každých 10 min

## Problémy a řešení

### CX neodpovídá

```bash
# 1. Kontrola pool statusu
pool-status

# 2. Kontrola tmux session
tmux ls
tmux list-panes -t pool

# 3. Pokud CX není dostupný, restart:
pool-start
```

### Skill nenalezen

```bash
# Ověření instalace skillů
ls ~/.claude/skills/

# Pokud chybí, skill se musí nainstalovat
```

### IPC skripty chybí

```bash
# Ověření skriptů
ls ~/bin/ipc-* ~/bin/pool-* ~/bin/ping-*

# Pokud chybí, zkopírovat z jiného umístění
```

## Environment Variables

Pro správnou funkci skillů musí být nastaveny:

```bash
# V ~/.bashrc nebo při startu
export POOL_IPC_LOG="/root/projekty/creator/ipc/admin-chat.log"
export POOL_IPC_LOCK="/root/projekty/creator/ipc/.lock"
export AGENT_A_PANE="pool:1.1"
export AGENT_B_PANE="pool:1.2"
```

## Související dokumentace

- [IPC Setup Guide](../DUAL_AI_ADMIN_IPC_SETUP_GUIDE_CZ.md) - Kompletní setup
- [CLAUDE.md](../CLAUDE.md) - Instrukce pro Claude Code
- [README.md](../README.md) - Přehled architektury
