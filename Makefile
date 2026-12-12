.DEFAULT_GOAL := help
.PHONY: help dev stop deploy test

help:
	@printf '%s\n' \
	  'make dev     Start the isolated local gateway rehearsal' \
	  'make stop    Stop the local rehearsal' \
	  'make test    Run fixtures and syntax checks' \
	  'make deploy  Manually update an existing Compose deployment'

dev:
	bash deploy/container/dev

stop:
	bash deploy/container/dev stop

deploy:
	bash deploy/container/deploy

test:
	@set -eu; \
	state="$$PWD/.pantheon-dev"; \
	fixture_path="$$PATH"; \
	if ! command -v restic >/dev/null 2>&1; then \
	  if [ ! -f "$$state/bin/restic" ] || [ ! -x "$$state/bin/restic" ]; then \
	    printf '%s\n' 'restic is required: install it on PATH or put a trusted executable at .pantheon-dev/bin/restic.' >&2; \
	    exit 1; \
	  fi; \
	  fixture_path="$$fixture_path:$$state/bin"; \
	fi; \
	if [ -L "$$state" ]; then \
	  printf '%s\n' '.pantheon-dev must be a real directory, not a symlink.' >&2; \
	  exit 1; \
	fi; \
	mkdir -p -m 0700 -- "$$state"; \
	TMPDIR=$$(mktemp -d "$$state/test.XXXXXXXX"); \
	trap 'rm -rf -- "$$TMPDIR"' EXIT; \
	export TMPDIR PYTHONDONTWRITEBYTECODE=1; \
	PATH="$$fixture_path" python3 -m unittest discover -s tests -p '*_test.py'; \
	python3 -m unittest discover -s bin/pantheon_ops -p '*_test.py'; \
	bun test plugins/pantheon-message-guard; \
	bash bin/remind.test.sh; \
	bash bin/standup-intake.test.sh; \
	bash laptop/seneca-standup.test.sh; \
	bash bin/install-pantheon-helpers.test.sh; \
	for f in bin/install-pantheon-helpers bin/install-pantheon-helpers.test.sh \
	  bin/standup-intake bin/standup-container-intake laptop/seneca-standup \
	  deploy/container/dev deploy/container/deploy deploy/container/deploy-remote; do bash -n "$$f"; done; \
	for f in deploy/container/openclaw deploy/container/gateway-entrypoint; do sh -n "$$f"; done; \
	git diff --check
