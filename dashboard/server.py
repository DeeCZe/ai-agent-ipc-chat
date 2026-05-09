#!/usr/bin/env python3
"""Pool Dashboard v2.1 — Web dashboard with terminal access for multi-pool IPC.

Usage: python3 server.py [--port 18793] [--host 127.0.0.1] [--token SECRET]
"""

import ipaddress
import json
import os
import subprocess
import sys
import time
import threading
from pathlib import Path
from functools import wraps

from flask import Flask, Response, jsonify, render_template, request, stream_with_context
from flask_sock import Sock

app = Flask(__name__)
sock = Sock(app)

PORT = int(os.environ.get("DASHBOARD_PORT", 18793))
HOST = os.environ.get("DASHBOARD_HOST", "127.0.0.1")
TOKEN = os.environ.get("DASHBOARD_TOKEN", "")


def is_loopback_host(host: str) -> bool:
    """Return True if host is loopback (localhost, 127.0.0.0/8, ::1)."""
    if not host:
        return False
    if host.lower() in ("localhost", "ip6-localhost"):
        return True
    try:
        return ipaddress.ip_address(host).is_loopback
    except ValueError:
        return False


# --- Auth ---

def check_auth():
    """Check bearer token if DASHBOARD_TOKEN is set."""
    if not TOKEN:
        return True
    auth = request.headers.get("Authorization", "")
    if auth == f"Bearer {TOKEN}":
        return True
    # Also check query param for WebSocket/SSE (browsers can't set headers for EventSource)
    if request.args.get("token") == TOKEN:
        return True
    return False


@app.before_request
def auth_guard():
    if not check_auth():
        return jsonify({"error": "Unauthorized"}), 401


# --- Pool data ---

_pool_cache = {"data": [], "timestamp": 0}
_cache_lock = threading.Lock()
CACHE_TTL = 3


def resolve_registry_path(ipc_dir, pool_name=None):
    """Resolve pool registry. Per-pool file pool-${name}.json preferred,
    fallback to legacy pool.json. Returns "" if nothing exists.
    Multi-pool aware: pools sharing IPC_DIR don't overwrite each other."""
    if not ipc_dir:
        return ""
    if pool_name:
        per_pool = os.path.join(ipc_dir, f"pool-{pool_name}.json")
        if os.path.isfile(per_pool):
            return per_pool
    legacy = os.path.join(ipc_dir, "pool.json")
    if os.path.isfile(legacy):
        return legacy
    return per_pool if pool_name else legacy  # path to use for new writes


def run_cmd(cmd, timeout=10, env=None):
    """Run shell command and return stdout."""
    try:
        result = subprocess.run(
            cmd, shell=isinstance(cmd, str), capture_output=True, text=True,
            timeout=timeout, env=env
        )
        return result.stdout.strip()
    except (subprocess.TimeoutExpired, subprocess.SubprocessError):
        return ""


def get_pools(force=False):
    """Get pool status via pool-status --json."""
    now = time.time()
    with _cache_lock:
        if not force and now - _pool_cache["timestamp"] < CACHE_TTL:
            return _pool_cache["data"]
    raw = run_cmd("pool-status --json")
    if not raw:
        return []
    try:
        data = json.loads(raw)
    except json.JSONDecodeError:
        return []
    with _cache_lock:
        _pool_cache["data"] = data
        _pool_cache["timestamp"] = time.time()
    return data


def find_pool(name):
    """Find a pool by name or session."""
    for p in get_pools():
        if p.get("pool") == name or p.get("session") == name:
            return p
    return None


def find_pool_ipc_dir(pool_name):
    for p in get_pools():
        if p.get("pool") == pool_name or p.get("session") == pool_name:
            return p.get("ipc_dir", "")
    return ""


def find_pool_agents(pool_name):
    for p in get_pools():
        if p.get("pool") == pool_name or p.get("session") == pool_name:
            return [a["id"] for a in p.get("agents", [])]
    return []


def make_pool_env(pool_name):
    ipc_dir = find_pool_ipc_dir(pool_name)
    if not ipc_dir:
        return None
    env = os.environ.copy()
    env["POOL_NAME"] = pool_name
    env["POOL_IPC_DIR"] = ipc_dir
    env["POOL_IPC_LOG"] = os.path.join(ipc_dir, "admin-chat.log")
    env["POOL_IPC_LOCK"] = os.path.join(ipc_dir, ".lock")
    env["POOL_AGENT_ID"] = "DASHBOARD"
    env["POOL_ADMIN_ID"] = "DASHBOARD"
    return env


# --- Message parsing ---

def parse_message_line(line):
    """Parse admin-chat.log line (pipe format or bracket format)."""
    msg = {"raw": line, "time": "", "from": "", "to": "", "text": "", "pool": "", "type": ""}
    pipe_parts = [p.strip() for p in line.split("|")]
    if len(pipe_parts) >= 4:
        msg["time"] = pipe_parts[0]
        direction = pipe_parts[1]
        for sep in ["\u2192", "->"]:
            if sep in direction:
                sides = direction.split(sep, 1)
                msg["from"] = sides[0].strip()
                msg["to"] = sides[1].strip()
                break
        type_part = pipe_parts[2]
        if type_part.startswith("[") and "]" in type_part:
            msg["type"] = type_part[1:type_part.index("]")]
        text_fragments = []
        for part in pipe_parts[3:]:
            stripped = part.strip()
            if stripped.startswith("pool:"):
                msg["pool"] = stripped[5:].strip()
            else:
                text_fragments.append(stripped)
        msg["text"] = " ".join(text_fragments).strip()
        return msg
    # Bracket fallback
    parts = line.split(" ", 1)
    if len(parts) >= 2:
        msg["time"] = parts[0]
        rest = parts[1]
    else:
        msg["text"] = line
        return msg
    if rest.startswith("["):
        bracket_end = rest.find("]")
        if bracket_end > 0:
            header = rest[1:bracket_end]
            msg["text"] = rest[bracket_end + 1:].strip()
            for sep in ["\u2192", "->"]:
                if sep in header:
                    sides = header.split(sep, 1)
                    msg["from"] = sides[0].strip()
                    msg["to"] = sides[1].strip()
                    break
    else:
        msg["text"] = rest
    if "pool:" in msg["text"]:
        idx = msg["text"].rfind("pool:")
        pool_part = msg["text"][idx + 5:].strip()
        msg["pool"] = pool_part.split()[0] if pool_part else ""
        msg["text"] = msg["text"][:idx].strip()
    return msg


def get_messages(ipc_dir, limit=50):
    if not ipc_dir:
        return []
    log_path = os.path.join(ipc_dir, "admin-chat.log")
    if not os.path.isfile(log_path):
        return []
    try:
        with open(log_path, "r") as f:
            lines = f.readlines()
    except OSError:
        return []
    messages = []
    for line in lines[-limit:]:
        line = line.strip()
        if line:
            messages.append(parse_message_line(line))
    return messages


# --- Actions ---

def send_message(pool_name, target, message, sender="DASHBOARD"):
    env = make_pool_env(pool_name)
    if not env:
        return False
    ok = True
    agent_ids = find_pool_agents(pool_name) if target == "ALL" else [target]
    for agent_id in agent_ids:
        try:
            result = subprocess.run(
                ["ipc-ping", agent_id, message], env=env, timeout=10,
                capture_output=True, text=True
            )
            if result.returncode != 0:
                ok = False
        except (subprocess.TimeoutExpired, subprocess.SubprocessError):
            ok = False
    safe_msg = message.replace('"', '\\"').replace("$", "\\$").replace("`", "\\`")
    try:
        subprocess.run(
            f'pool-msg {target} "{safe_msg}" --from {sender}',
            shell=True, env=env, timeout=5, capture_output=True
        )
    except (subprocess.TimeoutExpired, subprocess.SubprocessError):
        pass
    return ok


def start_pool(project_dir, name, agents_spec="CC:claude,CX:codex"):
    cmd = ["pool-auto-start", project_dir, "--name", name, "--agents", agents_spec]
    try:
        subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        return True
    except OSError:
        return False


def stop_pool(session):
    try:
        subprocess.run(["tmux", "kill-session", "-t", session], timeout=5, capture_output=True)
        return True
    except (subprocess.TimeoutExpired, subprocess.SubprocessError):
        return False


def restart_pool(session, pool_name):
    pool = find_pool(pool_name)
    if not pool:
        return False
    ipc_dir = pool.get("ipc_dir", "")
    reg_path = resolve_registry_path(ipc_dir, pool_name)
    project_dir = ""
    agents_spec = "CC:claude,CX:codex"
    if reg_path and os.path.isfile(reg_path):
        try:
            with open(reg_path) as f:
                reg = json.load(f)
            project_dir = reg.get("project_dir", "")
            agents = reg.get("agents", [])
            if agents:
                agents_spec = ",".join(f'{a["id"]}:{a["type"]}' for a in agents)
        except (json.JSONDecodeError, OSError):
            pass
    if not project_dir:
        return False
    stop_pool(session)
    time.sleep(2)
    return start_pool(project_dir, pool_name, agents_spec)


def add_agent_to_pool(session, agent_id, agent_type):
    try:
        subprocess.run(["tmux", "split-window", "-h", "-t", f"{session}:1"], timeout=5, capture_output=True)
        time.sleep(1)
        panes = run_cmd(f"tmux list-panes -t {session}:1 -F '#{{pane_index}}'")
        pane_idx = panes.strip().split("\n")[-1]
        pane_ref = f"{session}:1.{pane_idx}"
        if agent_type == "claude":
            launch = "claude --dangerously-skip-permissions"
        elif agent_type == "codex":
            launch = "codex --yolo"
        else:
            launch = agent_type
        pool_name = session.replace("pool-", "")
        ipc_dir = find_pool_ipc_dir(pool_name)
        env_cmd = f"export POOL_NAME={pool_name} && export POOL_AGENT_ID={agent_id} && export POOL_IPC_DIR={ipc_dir}"
        subprocess.run(
            ["tmux", "send-keys", "-t", pane_ref, f"{env_cmd} && {launch}", "Enter"],
            timeout=5, capture_output=True
        )
        # Update registry (per-pool preferred, legacy fallback)
        if ipc_dir:
            reg_path = resolve_registry_path(ipc_dir, pool_name)
            if reg_path and os.path.isfile(reg_path):
                with open(reg_path) as f:
                    reg = json.load(f)
                reg["agents"].append({"id": agent_id, "type": agent_type, "pane": pane_ref})
                with open(reg_path, "w") as f:
                    json.dump(reg, f, indent=2)
        return True
    except Exception:
        return False


def remove_agent_from_pool(session, agent_id):
    pool_name = session.replace("pool-", "")
    ipc_dir = find_pool_ipc_dir(pool_name)
    if not ipc_dir:
        return False
    reg_path = resolve_registry_path(ipc_dir, pool_name)
    if not reg_path or not os.path.isfile(reg_path):
        return False
    try:
        with open(reg_path) as f:
            reg = json.load(f)
        target_pane = None
        new_agents = []
        for a in reg.get("agents", []):
            if a["id"] == agent_id:
                target_pane = a["pane"]
            else:
                new_agents.append(a)
        if not target_pane:
            return False
        subprocess.run(["tmux", "kill-pane", "-t", target_pane], timeout=5, capture_output=True)
        reg["agents"] = new_agents
        with open(reg_path, "w") as f:
            json.dump(reg, f, indent=2)
        return True
    except Exception:
        return False


def list_projects(q=None):
    """List available project directories. Optional q filters by case-insensitive substring on name+path."""
    projects = []
    needle = q.lower() if q else None
    for base in ["/root/projekty"]:
        if not os.path.isdir(base):
            continue
        for d in sorted(os.listdir(base)):
            full = os.path.join(base, d)
            if os.path.isdir(full) and not d.startswith("."):
                if needle and needle not in d.lower() and needle not in full.lower():
                    continue
                has_ipc = os.path.isdir(os.path.join(full, "ipc"))
                projects.append({"name": d, "path": full, "has_ipc": has_ipc})
    return projects


# --- Routes ---

@app.route("/")
def index():
    return render_template("index.html")


@app.route("/api/pools")
def api_pools():
    return jsonify(get_pools())


@app.route("/api/pool/<name>")
def api_pool_detail(name):
    pool = find_pool(name)
    if not pool:
        return jsonify({"error": "Pool not found"}), 404
    ipc_dir = pool.get("ipc_dir", "")
    pool["messages"] = get_messages(ipc_dir, limit=20)
    reg_path = resolve_registry_path(ipc_dir, name)
    if reg_path and os.path.isfile(reg_path):
        try:
            with open(reg_path) as f:
                pool["registry"] = json.load(f)
        except (json.JSONDecodeError, OSError):
            pool["registry"] = None
    return jsonify(pool)


@app.route("/api/messages/<name>")
def api_messages(name):
    limit = request.args.get("limit", 50, type=int)
    pool = find_pool(name)
    if not pool:
        return jsonify([])
    return jsonify(get_messages(pool.get("ipc_dir", ""), limit=limit))


@app.route("/api/projects")
def api_projects():
    q = request.args.get("q", "").strip()
    return jsonify(list_projects(q=q or None))


@app.route("/api/send", methods=["POST"])
def api_send():
    data = request.get_json(silent=True) or {}
    pool_name = data.get("pool", "")
    target = data.get("target", "ALL")
    message = data.get("message", "")
    if not pool_name or not message:
        return jsonify({"error": "Missing pool or message"}), 400
    ok = send_message(pool_name, target, message)
    return jsonify({"ok": ok})


@app.route("/api/pool/start", methods=["POST"])
def api_pool_start():
    data = request.get_json(silent=True) or {}
    project_dir = data.get("project_dir", "")
    name = data.get("name", "")
    agents = data.get("agents", "CC:claude,CX:codex")
    if not project_dir or not name:
        return jsonify({"error": "Missing project_dir or name"}), 400
    ok = start_pool(project_dir, name, agents)
    return jsonify({"ok": ok})


@app.route("/api/pool/stop", methods=["POST"])
def api_pool_stop():
    data = request.get_json(silent=True) or {}
    session = data.get("session", "")
    if not session:
        return jsonify({"error": "Missing session"}), 400
    ok = stop_pool(session)
    return jsonify({"ok": ok})


@app.route("/api/pool/restart", methods=["POST"])
def api_pool_restart():
    data = request.get_json(silent=True) or {}
    session = data.get("session", "")
    pool_name = data.get("pool", session.replace("pool-", ""))
    if not session:
        return jsonify({"error": "Missing session"}), 400
    ok = restart_pool(session, pool_name)
    return jsonify({"ok": ok})


@app.route("/api/pool/add-agent", methods=["POST"])
def api_pool_add_agent():
    data = request.get_json(silent=True) or {}
    session = data.get("session", "")
    agent_id = data.get("id", "")
    agent_type = data.get("type", "claude")
    if not session or not agent_id:
        return jsonify({"error": "Missing session or agent id"}), 400
    ok = add_agent_to_pool(session, agent_id, agent_type)
    return jsonify({"ok": ok})


@app.route("/api/pool/remove-agent", methods=["POST"])
def api_pool_remove_agent():
    data = request.get_json(silent=True) or {}
    session = data.get("session", "")
    agent_id = data.get("id", "")
    if not session or not agent_id:
        return jsonify({"error": "Missing session or agent id"}), 400
    ok = remove_agent_from_pool(session, agent_id)
    return jsonify({"ok": ok})


# --- SSE Stream ---

@app.route("/stream")
def stream():
    """SSE — pushes pool status every 5s and new messages in real-time."""
    def generate():
        # Track log file positions for each pool to detect new messages
        log_positions = {}
        last_heartbeat = time.monotonic()
        HEARTBEAT_INTERVAL = 15.0

        while True:
            # Push pool status
            pools = get_pools(force=True)
            yield f"event: pools\ndata: {json.dumps(pools)}\n\n"

            # Push new messages from each pool's log
            for p in pools:
                ipc_dir = p.get("ipc_dir", "")
                if not ipc_dir:
                    continue
                log_path = os.path.join(ipc_dir, "admin-chat.log")
                if not os.path.isfile(log_path):
                    continue

                try:
                    size = os.path.getsize(log_path)
                    prev_size = log_positions.get(log_path, size)  # First run: skip existing

                    if size > prev_size:
                        with open(log_path, "r") as f:
                            f.seek(prev_size)
                            new_data = f.read()
                        for line in new_data.strip().split("\n"):
                            if line.strip():
                                msg = parse_message_line(line.strip())
                                msg["_pool"] = p.get("pool", "")
                                yield f"event: message\ndata: {json.dumps(msg)}\n\n"

                    log_positions[log_path] = size
                except OSError:
                    pass

            # Push unread counts
            unread = {}
            for p in pools:
                ipc_dir = p.get("ipc_dir", "")
                if not ipc_dir:
                    continue
                pool_name = p.get("pool", "")
                for a in p.get("agents", []):
                    if a.get("unread", 0) > 0:
                        unread[f"{pool_name}/{a['id']}"] = a["unread"]
            if unread:
                yield f"event: unread\ndata: {json.dumps(unread)}\n\n"

            now = time.monotonic()
            if now - last_heartbeat >= HEARTBEAT_INTERVAL:
                yield ": heartbeat\n\n"
                last_heartbeat = now

            time.sleep(5)

    return Response(
        stream_with_context(generate()),
        mimetype="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


# --- WebSocket Terminal ---

_active_terminals = 0
_terminal_lock = threading.Lock()
MAX_TERMINALS = 4


@sock.route("/ws/term/<session>/<int:pane_index>")
def terminal_ws(ws, session, pane_index):
    """WebSocket terminal — streams tmux pane output, accepts input."""
    global _active_terminals

    # Check auth via query param (WebSocket can't use headers easily)
    if TOKEN and request.args.get("token") != TOKEN:
        ws.send(json.dumps({"type": "error", "msg": "Unauthorized"}))
        return

    readonly = request.args.get("readonly", "0") == "1"
    pane_target = f"{session}:1.{pane_index}"

    # Verify pane exists
    check = run_cmd(f"tmux display-message -t '{pane_target}' -p '#{{pane_pid}}'")
    if not check:
        ws.send(json.dumps({"type": "error", "msg": f"Pane {pane_target} not found"}))
        return

    with _terminal_lock:
        if _active_terminals >= MAX_TERMINALS:
            ws.send(json.dumps({"type": "error", "msg": "Max terminal connections reached"}))
            return
        _active_terminals += 1

    try:
        prev_content = ""
        capture_interval = 0.5  # seconds between tmux capture-pane polls
        last_capture = 0.0
        while True:
            now = time.monotonic()
            if now - last_capture >= capture_interval:
                # Read pane content with ANSI colors
                content = run_cmd(f"tmux capture-pane -t '{pane_target}' -p -e", timeout=3)
                last_capture = now
                if content != prev_content:
                    ws.send(json.dumps({"type": "output", "content": content}))
                    prev_content = content

            # Check for client input (non-blocking via timeout)
            try:
                data = ws.receive(timeout=0.2)
                if data is None:
                    break  # Client disconnected
                msg = json.loads(data)
                if not readonly:
                    if msg.get("type") == "input":
                        text = msg.get("data", "")
                        subprocess.run(
                            ["tmux", "send-keys", "-t", pane_target, "-l", text],
                            timeout=3, capture_output=True
                        )
                    elif msg.get("type") == "key":
                        key = msg.get("key", "")
                        subprocess.run(
                            ["tmux", "send-keys", "-t", pane_target, key],
                            timeout=3, capture_output=True
                        )
                    elif msg.get("type") == "resize":
                        cols = msg.get("cols", 80)
                        rows = msg.get("rows", 24)
                        subprocess.run(
                            ["tmux", "resize-pane", "-t", pane_target, "-x", str(cols), "-y", str(rows)],
                            timeout=3, capture_output=True
                        )
            except TimeoutError:
                pass  # No client data, continue capture loop
            except Exception:
                break
    finally:
        with _terminal_lock:
            _active_terminals -= 1


# --- Startup: auto-fix pool registries ---

def auto_fix_pools():
    """Run pool-fix on startup to ensure all pools have a per-pool registry."""
    try:
        subprocess.run(["pool-fix"], timeout=15, capture_output=True)
    except (subprocess.TimeoutExpired, subprocess.SubprocessError, FileNotFoundError):
        pass


# --- Main ---

if __name__ == "__main__":
    args = sys.argv[1:]
    port, host, token = PORT, HOST, TOKEN
    i = 0
    while i < len(args):
        if args[i] == "--port" and i + 1 < len(args):
            port = int(args[i + 1]); i += 2
        elif args[i] == "--host" and i + 1 < len(args):
            host = args[i + 1]; i += 2
        elif args[i] == "--token" and i + 1 < len(args):
            TOKEN = args[i + 1]; i += 2
        else:
            i += 1

    loopback = is_loopback_host(host)
    if not loopback and not TOKEN:
        print(
            f"SECURITY: refusing to start on non-loopback host {host!r} without DASHBOARD_TOKEN. "
            "Set DASHBOARD_TOKEN env var or pass --token SECRET. "
            "Generate token with: openssl rand -hex 32",
            file=sys.stderr,
        )
        sys.exit(2)

    # Auto-fix pools on startup
    auto_fix_pools()

    print(f"Pool Dashboard v2.1 running on http://{host}:{port}")
    if TOKEN:
        print("Auth enabled (token set)")
    elif loopback:
        print(
            "WARNING: DASHBOARD_TOKEN not set — auth disabled. "
            "Safe only on loopback; do not expose this port.",
            file=sys.stderr,
        )
    app.run(host=host, port=port, debug=False, threaded=True)
