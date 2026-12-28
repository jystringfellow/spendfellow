<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## UI SDK

Before using UI SDK, follow its `ui-sdk` skill and read `node_modules/@ui-sdk/react/docs/llms.txt` plus the relevant component docs. Keep category picker changes compatible with transaction draft and save behavior.

## Public Repository

This is the public, open-source Spendfellow repository; changes here are merged into downstream private deployments. Keep all code, defaults, copy, tests, and migrations generic and public-friendly—never hardcode personal household names, account or institution names, credentials, or personal data, and keep database migrations backward-compatible with existing deployed instances.

## Budgeting & Accounting Model

Spendfellow uses a **realized cash-flow and true-lifestyle-cost** budgeting model while tracking overall wealth separately in account balance buckets:

- **Income**: Recorded when spendable value is realized (net take-home paychecks, reimbursements such as HSA reimbursements deposited to checking, and gift card value), not when pre-tax payroll deductions (e.g., 401(k), HSA) or unrealized account growth occur.
- **Expenses**: Recorded at full purchase cost when spent (credit card, checking, debit, or HSA card) so budget categories reflect true spending trends—not when credit-card bills are later paid.
- **Linked pairs vs. single-sided exclusions**: Linked payment or transfer pairs always exclude *both* sides from budget actuals (e.g., credit-card payments and post-tax transfers between checking and savings). Single-sided budget exclusions remove non-budget ledger items (such as payroll contributions, interest/account growth, unmatched payments, or the withdrawal leg of a reimbursement whose deposit counts as income) from `Uncategorized` and budget actuals while keeping them in the ledger.
