# Agent Identity Cards

Status: planned (2026-05-12). Trigger: DASHBOARD modern-UX backlog
default after refactor (no priority pick received).

## Why

Agent rows in pool detail currently render as plain text rows with action
buttons. There is nothing visually distinguishing CC from CX from ORCH at a
glance, and "last action" lives somewhere in the messages panel rather than
next to the agent name. The Work Lens stale dot helps but is only one
pixel of identity. A small identity card per agent makes the pool detail
scannable.

## Scope

### In
- A hash-derived accent color per agent ID (deterministic, same agent →
  same color across reloads).
- Two-letter initials badge using the accent as background.
- Pulsing dot when the agent has activity in the last 60 s (separate from
  the Work Lens stale state; this is "voice", not "freshness").
- Human-formatted "last action" timestamp (e.g. `2 m ago`, `1 h ago`,
  `3 d ago`) next to the badge.
- One-click "Attach terminal" button per agent — already exists indirectly
  via the Terminal panel selector, but exposed inline as a small icon.

### Out
- Per-user avatar customisation (no upload, no emoji picker in v1).
- Replacing the existing stale dot from Work Lens (the two coexist).
- Backend changes — everything lives in the frontend layer.
- Layout overhaul of pool detail. Identity cards slot into the existing
  agent row container.

## Design

### Hash → color

`computeAgentAccent(id)` runs djb2 over the agent ID (lowercased) and indexes
into a 12-color palette (the same palette already used for pool accents).
Returns `{accent, accentSoft}`; `accentSoft` is the same hue at 18 %
opacity for the badge background contrast.

### Initials

`agentInitials(id)` returns up to two characters: first letter of each word
(`CC` → `CC`, `ORCH` → `OR`, `Agent-Alpha` → `AA`). Always upper-case.

### Pulsing voice dot

A 6 px dot to the right of the initials. CSS keyframe pulses
opacity 1 → 0.3 → 1 over 1.4 s when `data-voice="active"`. Set when any
of: latest IPC message timestamp for this agent is < 60 s old, OR the
Work Lens `stale` field is `active` from the last probe.

### Last action

`humanizeAge(ms)` — `< 60 s` → `Ns`, `< 60 m` → `Nm`, `< 24 h` → `Nh`,
otherwise `Nd`. Tooltip shows the absolute ISO timestamp.

### Attach terminal icon

Small icon button (≣) next to the existing Lens/Restart buttons. Clicking
sets the terminal selector to this agent and scrolls the terminal panel
into view. No new endpoint.

### Card markup (rendered by app.js)

```
[ AB ]   ORCH   ·   2 m ago   ●         [Lens] [≣] [Restart]
  ^      ^         ^          ^
  badge  id        last        voice dot
```

The badge uses inline `background: accentSoft; color: accent; border:
1px solid accent`. Existing `agent-stale-dot` from Work Lens stays where
it is.

## Files to touch

- `dashboard/static/css/app.css` — `.agent-identity-card`, `.agent-badge`,
  `.agent-voice-dot`, pulse keyframes.
- `dashboard/static/js/app.js` — `computeAgentAccent`, `agentInitials`,
  `humanizeAge`, update the agent-row render to inject the card,
  `attachTerminalForAgent`.

## Implementation steps

Single slice (2 files). One commit.

1. Add CSS in `app.css` for `.agent-identity-card`, `.agent-badge`,
   `.agent-voice-dot`, and the pulse keyframe.
2. Add helpers (`computeAgentAccent`, `agentInitials`, `humanizeAge`,
   `attachTerminalForAgent`) and update the agent-row render block in
   `app.js`. Wire voice-dot data attribute from the existing per-agent
   work-context cache plus the most recent IPC message for the agent.

## Validation

- Manual: reload dashboard, agent rows render with badge + initials +
  age + voice dot. Same agent renders the same color on next reload.
- Manual: send a fresh message to CC, confirm the voice dot for CC pulses
  for ~60 s, then stops.
- Manual: click the attach-terminal icon next to ORCH, terminal selector
  jumps to ORCH and panel scrolls into view.
- `python3 -m pytest dashboard/` stays green (no backend touch).

## Out of scope / next slice

- Persisting a chosen custom color per agent (per-user override).
- Avatar shapes other than a square badge.
- Voice dot driven by terminal output instead of just IPC + Work Lens.
