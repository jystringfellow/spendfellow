<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## UI SDK

Before using UI SDK, follow its `ui-sdk` skill and read `node_modules/@ui-sdk/react/docs/llms.txt` plus the relevant component docs. Keep category picker changes compatible with transaction draft and save behavior.

## Public Repository

This is the public, open-source Spendfellow repository; changes here are merged into downstream private deployments. Keep all code, defaults, copy, tests, and migrations generic and public-friendly—never hardcode personal household names, account or institution names, credentials, or personal data, and keep database migrations backward-compatible with existing deployed instances.
