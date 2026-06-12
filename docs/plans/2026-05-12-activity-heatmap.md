# Activity heat map + agent timeline

Status: planned (2026-05-12). Trigger: DASHBOARD modern-UX backlog #4.

## Why

ORCH and operators currently grep `admin-chat.log` to see when an agent was
busy. There is no visual sense of "this pool was hot from 22:00 to 23:30,
mostly CC commits, one intervention". A small rolling 6 h heat map per pool
surfaces activity density at a glance and turns the messages panel into
a navigable timeline.

## Scope

### In
- New backend endpoint `GET /api/pool/<pool>/timeline?hours=6` returning
  per-agent activity buckets and event markers for the requested window.
- Bucket granularity: 5 minute bins. 6 h × 12 bins/h = 72 bins per row.
- Per-agent message count per bin (from IPC inboxes + admin chat).
- Commit markers (git log timestamps inside the window).
- Intervention markers (audit log `dashboard.intervene` rows inside window).
- Frontend canvas/svg heat row per agent under the pool detail panel.
  Click on a bin scrolls the messages panel to the first message inside
  that bin and flashes it.
- Hovering a bin shows a tooltip with count and timestamp range.

### Out
- Server-side aggregation across pools (heat map is per-pool only in v1).
- Real-time SSE push of new bins. Frontend re-fetches every 60 s while the
  pool is selected; cheap enough.
- Configurable window size beyond `?hours=6` (the parameter exists; UI
  toggle is out).
- Persisted user preferences (collapsed/expanded heat map).

## Design

### Backend

`GET /api/pool/<pool>/timeline?hours=6` (auth required) returns:

```
{
  "pool": "agent",
  "since": "2026-05-12T12:18:00Z",
  "until": "2026-05-12T18:18:00Z",
  "bin_minutes": 5,
  "bins": 72,
  "agents": ["CC", "CX", "ORCH"],
  "rows": [
    {"agent": "CC", "counts": [0, 0, 2, 1, …]},
    …
  ],
  "commits": [
    {"ts": "...", "sha": "75f94a8", "subject": "Work Lens step 1: …"},
    …
  ],
  "interventions": [
    {"ts": "...", "agent": "CC", "action": "retry"}, …
  ]
}
```

Implementation notes:
- Message counts from `inbox-<agent>.jsonl` + the per-pool `admin-chat.log`
  filtered to lines mentioning the pool. Bucket by floored 5 min boundaries
  in UTC.
- Commits via `git log --since=<since> --until=<until> --format='%H %ct %s'`
  inside `project_dir`. Cap at 100.
- Interventions via `dashboard-audit.log` filtered to
  `action == 'dashboard.intervene'` for this pool.
- Cap `hours` between 1 and 24.

### Frontend

Container `.timeline-panel` rendered under the pool detail when one is
selected. Layout:

```
[ CC   |  ▁▁▂▃▅▇█▆▄▂▁▁▁▁ … ]
[ CX   |  ▁▁▁▂▂▃▁▁▁▁▁▁▁ … ]
[ ORCH |  ▁▁▁▁▁▁▁▁▁▁▁▁▁ … ]
        ↑ commit  ↑ intervene
```

- One `<svg>` per agent row with 72 `<rect>` bars. Bar height ∝
  `bin_count / max_count_in_view`.
- Commit + intervention markers drawn as thin vertical lines spanning all
  rows beneath the bar grid, with type-specific colors.
- Tooltip via `<title>` element + a floating div for the active bin.
- Clicking a bar calls `jumpToMessagesAt(ts)` which scrolls the messages
  panel and highlights the first matching item.

### Update cadence

When a pool is selected, `wireTimelineRefresh()` fetches once and again
every 60 s. Aborted when the pool is deselected.

## Files to touch

- `dashboard/server.py` — `/api/pool/<pool>/timeline` endpoint + helpers
  (`bucket_messages`, `read_commits_in_range`, `read_interventions_in_range`).
- `dashboard/templates/index.html` — `.timeline-panel` placeholder inside
  the pool-detail markup.
- `dashboard/static/css/app.css` — timeline row layout, bar styles,
  marker colors, tooltip.
- `dashboard/static/js/app.js` — fetch, render SVG, tooltip handlers,
  click-jump, wire refresh on pool select.

Four files — too many for a single slice. Split into three slices:

1. **Slice A — Backend endpoint.** `dashboard/server.py` only.
2. **Slice B — Frontend render + CSS.** `app.js` + `app.css`. Renders bars
   and markers, no interactions yet beyond hover tooltip.
3. **Slice C — Interaction + template placeholder.** `index.html` (place
   `.timeline-panel` slot) + `app.js` (click-jump, refresh cadence).

## Implementation steps

1. **Slice A.** Add endpoint + helpers in `dashboard/server.py`. Verify
   manually with `curl` against the existing pool. 1 file.
2. **Slice B.** Add CSS (`.timeline-row`, `.timeline-bar`, `.timeline-mark`,
   `.timeline-tooltip`). Add JS (`fetchTimeline`, `renderTimeline`,
   tooltip handler). Render hidden until Slice C adds the slot.
3. **Slice C.** Add `.timeline-panel` placeholder in the pool-detail
   template. Wire `wireTimelineRefresh()` in `selectPool` / pool deselect.
   Add click-jump handler.

Each slice: 1-2 files, 1 commit, push, DONE with hash. Pytest stays green
throughout (no new tests).

## Validation

- After Slice A: `curl -H 'Authorization: Bearer …'
  'http://127.0.0.1:18793/api/pool/agent/timeline?hours=6'` returns valid
  JSON with non-zero counts for active agents and correct commit list.
- After Slice B: open browser console, call `fetchTimeline('agent')` and
  see bars draw into a manually-attached test div.
- After Slice C: select pool, timeline appears under detail panel, hover
  shows tooltip, click on a busy bin scrolls messages panel.
- Pytest stays green.

## Out of scope / next slice

- Per-event icons (different glyph for retry vs. abort vs. reprompt).
- Zoom / pan (drag to select range).
- Compare two pools side-by-side.
- Export timeline as SVG / PNG.
