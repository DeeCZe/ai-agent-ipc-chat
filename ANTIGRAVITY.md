# ANTIGRAVITY.md

This file provides development guidelines and instructions for **Antigravity** (Google DeepMind's coding assistant) when working on this repository.

## Project Overview

Dual AI Admin IPC is an orchestration and collaboration framework for multiple AI agents (Claude Code + Codex CLI + Gemini) running inside tmux sessions, backed by a Flask web dashboard and a Node.js WebSocket daemon.

## Role & Contributions

Antigravity operates as a senior full-stack AI developer and automation architect for the dashboard and daemon layers.

## Development Checklist & Rules

### 1. Verification & Testing

Always verify that your changes do not break the existing test suites.

*   **Python Dashboard Tests:**
    ```bash
    .venv/bin/python -m pytest -q dashboard
    ```
*   **Node.js Daemon Tests:**
    ```bash
    cd node && npm test
    ```
*   **General Health Checks:**
    ```bash
    make doctor
    ```

### 2. Frontend Development Rules

*   **Vanilla Stack:** Use pure HTML, Javascript (ES6), and Vanilla CSS. Do not introduce TailwindCSS or external UI frameworks unless explicitly requested by the operator.
*   **Design Aesthetics:** Maintain a premium, high-quality, modern appearance (dark mode, HSL tailored colors, glassmorphism, subtle micro-animations, and smooth transitions).
*   **Performance:** Keep assets lightweight and scripts responsive.

### 3. Coding Conventions & Style

*   **Link files and symbols:** Always create clickable GitHub-style markdown links with the `file://` scheme in your text responses (e.g. [server.py](file:///root/projekty/agent/dashboard/server.py)).
*   **No placeholders:** Never write placeholder code or half-implemented functions. Implement complete, drop-in replacements.
*   **Clean code edits:** Prefer using `replace_file_content` or `multi_replace_file_content` for surgical modifications rather than rewriting whole files.

### 4. Git & Release Workflow

*   **Changelog:** Document every feature, improvement, or bug fix in the `CHANGELOG.md` file under the `[Unreleased]` section.
*   **Synchronized Push:** Always push your committed changes to both remotes:
    ```bash
    git push origin master    # Private/internal server
    git push github master    # Public GitHub repository
    ```

## Related Files

*   [README.md](file:///root/projekty/agent/README.md) - Project overview & setup
*   [CLAUDE.md](file:///root/projekty/agent/CLAUDE.md) - Claude Code instructions
*   [docs/DEVELOPMENT.md](file:///root/projekty/agent/docs/DEVELOPMENT.md) - Deep dive into contributing
*   [docs/OPERATIONS.md](file:///root/projekty/agent/docs/OPERATIONS.md) - Operating & running pools
