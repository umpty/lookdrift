BROWSERS ?= chromium firefox webkit

.PHONY: browsers

test: browsers

browsers:
	node node_modules/playwright-core/cli.js install --only-shell $(if $(CI),--with-deps) $(BROWSERS)

.PHONY: lint-bench

lint: lint-bench

lint-bench:
	npx --no -- tsc -p bench
