# PayPower — personal Labs MVP (0.2.0 RC2)

Static, modular, JSON-first browser workspace. Overview: issuer balances, lifecycle and reconciliation. Planner: conditional payment dates, funding, unresolved notices and manual plans/resolutions. Records: filter canonical events. Workspace: preview, merge and export JSON.

No runtime dependencies, backend, Gmail, payment execution or sync. Use a trusted browser/profile and trusted owner-controlled Labs sibling apps; standard GitHub Pages shares an origin and does not isolate storage. Keep private JSON backups outside source control. See [import/export policy](docs/import-export-policy.md).

Local development: Node 22+, `npm test`; `npm run serve` then open http://127.0.0.1:8765. Do not use file:// or place private files in the server directory. Synthetic fixture: docs/examples/synthetic-records.json. Canonical extraction contract: docs/data-contract.md. Current acceptance/release status: docs/validation.md. Legacy Apps Script remains unchanged.
