.PHONY: install frontend build verify

install:
	cd frontend && npm ci

frontend:
	cd frontend && npm run dev

build:
	cd frontend && npm run build

# 点位编号命中与路线改址的端到端校验：先打包再用 Node 运行（产物不进版本库）。
verify:
	cd frontend && ./node_modules/.bin/esbuild ../scripts/verify-workflow.mjs \
		--bundle --platform=node --format=esm \
		--alias:@=./src \
		--outfile=../.verify-build/verify.mjs
	node .verify-build/verify.mjs
