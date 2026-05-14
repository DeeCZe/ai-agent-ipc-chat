.PHONY: help test test-dashboard test-node doctor install-local

help:
	@echo "Targets:"
	@echo "  make test            Run dashboard + node tests"
	@echo "  make test-dashboard  Run Python dashboard tests"
	@echo "  make test-node       Run Node pool-node tests"
	@echo "  make doctor          Read-only local health checks"
	@echo "  make install-local   Dry-run script upgrade into ~/bin"

test: test-dashboard test-node

test-dashboard:
	python -m pytest -q dashboard

test-node:
	cd node && npm test

doctor:
	@echo "== commands =="
	@command -v tmux || true
	@command -v jq || true
	@command -v node || true
	@command -v python3 || true
	@echo "== pool status =="
	@pool-status --json 2>/dev/null || pool-status || true
	@echo "== dashboard port =="
	@ss -ltnp 2>/dev/null | grep -E ':(18790|18793)\b' || true

install-local:
	./scripts/pool-upgrade --dry-run
