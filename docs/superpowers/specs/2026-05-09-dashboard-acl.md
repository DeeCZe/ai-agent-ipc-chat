# Dashboard Terminal ACL Design

Date: 2026-05-09
Status: Design only
Scope: `/ws/term/<session>/<pane>` authorization for the pool dashboard

## Problem

The dashboard currently uses one `DASHBOARD_TOKEN` as a host-wide bearer secret. Once a browser has that token, it can open any terminal pane exposed by the server. That includes write-capable tmux access through `/ws/term`, which is high impact because pane input can execute commands inside agent shells.

S0 makes unauthenticated public startup impossible. S1 adds auditability. S2 should reduce blast radius when a valid dashboard token is shared, leaked, or issued to a user who only needs a subset of pools.

## Goals

- Authorize terminal websocket access per pool.
- Preserve the current single-token behavior for existing operators.
- Support read-only terminal access separately from write access.
- Keep operational setup simple enough for shell-script based deployments.
- Avoid putting secrets in logs, IPC messages, or committed config.

## Non-goals

- Full identity provider integration.
- Multi-tenant billing or organization management.
- ACL enforcement for every dashboard read endpoint in the first iteration.
- Replacing `DASHBOARD_TOKEN` as the emergency admin mechanism.

## Current Behavior

`dashboard/server.py` checks either `Authorization: Bearer <token>` or `?token=<token>`. The websocket path checks the query token directly because browser WebSocket clients cannot set arbitrary auth headers reliably. If the token matches, the connection can read pane output and, unless `readonly=1`, send input, key, and resize messages to tmux.

## Option A: Token With Prefix Claims

Define tokens that carry simple claims in their value or in an adjacent env var. Example format: `pool:<pool-name>:ro:<secret>` or `pool:<pool-name>:rw:<secret>`. The server parses the prefix, compares the secret, and checks that the requested session maps to the claimed pool.

Pros:
- Minimal storage: environment-only configuration can work.
- Easy to issue one token per pool or per access mode.
- Natural fit for query-token websocket auth.

Cons:
- Prefix tokens are awkward to rotate at scale.
- Claims embedded in bearer strings are easy to invent inconsistently.
- Hard to revoke one user without changing shared pool tokens.
- Prefix content may leak intent if copied into logs, so masking remains critical.

This option is acceptable for a small operator-only deployment, but it should not be the long-term model if multiple humans need distinct access.

## Option B: Per-user Role Mapping

Introduce a dashboard ACL config file, for example `dashboard-acl.json`, outside git or under the runtime IPC directory. It maps hashed token IDs to user labels and allowed pools:

```json
{
  "tokens": [
    {"name": "alice", "hash": "sha256:...", "pools": {"agent": "rw", "demo": "ro"}},
    {"name": "viewer", "hash": "sha256:...", "pools": {"*": "ro"}}
  ]
}
```

Pros:
- Clear revocation and rotation per user/token.
- Audit logs can include a non-secret principal name.
- Per-pool read/write policy is explicit.
- Compatible with future UI controls for role management.

Cons:
- Requires config loading, validation, and token hashing.
- Operators must manage another file securely.
- More edge cases: missing config, duplicate names, invalid roles.

This is the best long-term model because it separates identity, secret material, and authorization policy.

## Option C: Two-tier Admin/Readonly

Keep one admin token and add one readonly token, e.g. `DASHBOARD_TOKEN` and `DASHBOARD_READONLY_TOKEN`. The readonly token can open terminals only with `readonly=1` and cannot call mutating API endpoints.

Pros:
- Very small change to the current mental model.
- Useful immediately for demos and monitoring.
- Low implementation risk.

Cons:
- Not per-pool; a readonly token can observe every pane.
- No per-user revocation.
- Does not solve shared-token accountability.

This is a good interim hardening step, but it is not sufficient as the S2 final ACL if the requirement is truly per-pool isolation.

## Recommended Direction

Implement Option B as the target design, with Option C as an optional stepping stone only if delivery pressure requires a smaller first patch.

The ACL evaluator should return a principal and an access level: none, ro, or rw. Existing `DASHBOARD_TOKEN` remains a built-in admin principal with rw access to every pool. If no ACL config is present, behavior stays exactly as it is after S0: one token unlocks all dashboard features.

## Backward Compatibility

- `DASHBOARD_TOKEN` keeps current all-access behavior.
- Existing URLs using `?token=<DASHBOARD_TOKEN>` continue to work.
- If `dashboard-acl.json` is absent, no new authorization failure is introduced.
- Readonly query mode remains advisory for admin tokens but mandatory for ro principals.

## Enforcement Points

- `/ws/term/<session>/<pane>`: require ro for output access, rw for input/key messages and resize if resize is considered control.
- Mutating API endpoints: require rw for target pool.
- Pool start: require admin or explicit global permission because the pool does not exist yet.
- Pool stop/restart/add-agent/remove-agent: require rw/admin for that pool.

## Audit Impact

S1 audit records should gain optional fields once S2 exists: `principal`, `acl_role`, and `acl_decision`. These fields must never contain raw tokens. Failed authorization should be logged with the requested pool and a masked path.

## Open Questions

- Should readonly users see admin chat messages that may contain sensitive data?
- Should resize be allowed for readonly terminal viewers?
- Where should ACL config live by default: `$POOL_IPC_DIR/dashboard-acl.json`, `/etc/pool-dashboard/acl.json`, or `DASHBOARD_ACL_FILE` only?
- Should token hashes be plain SHA-256 with high-entropy tokens, or use a KDF?

## First Implementation Slice

1. Add ACL config loader with strict validation and no UI.
2. Add token-to-principal resolution that masks all token material in logs.
3. Add a pure function `authorize_terminal(principal, pool, requested_mode)`.
4. Enforce ro/rw in `/ws/term` before tmux access.
5. Add audit principal fields.
6. Keep `DASHBOARD_TOKEN` as all-access fallback throughout.
