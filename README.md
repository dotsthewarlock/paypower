# PayPower Dashboard — JSON-first candidate 0.2.0 RC1

Source-only review candidate, not deployed. No Gmail/OAuth integration, payment execution, companion or automation. The old Apps Script deployment is unchanged. Use a trusted local browser profile; financial data remains in browser storage and manually exported files.

## Run locally
`npm test` (Node 22+, no npm dependencies). `npm run serve`, then open `http://127.0.0.1:8765` in Chromium. Do not open index.html via file://. Select Workspace, choose JSON, preview, then Merge import. A synthetic fixture is under `docs/examples/`. Export JSON for portable backup. For ChromeOS, use Linux terminal if enabled or another trusted HTTPS/local host; no published host supplied. Do not expose the private data file via the server directory.

Overview shows per-card issuer balances, lifecycle, discrepancy details and paired transfer evidence. Planner provides two conditional $1,000 projections, funding estimate, known commitments and unresolved creation notices, manual match/cancel/nonpending actions and locally saved plans. Records lists/filter canonical observations. Workspace imports/exports additively with conflict preview.

Read docs/data-contract.md, fingerprint-spec.md, transaction-schema.json, bill-pay-velocity-rules.json, import-export-policy.md, migration-rollback.md, library-adoption.md, roadmap.json and validation.md. The data contract is the handoff for future ChatGPT extraction. No actual financial records in this source package. Private historical validation data must remain separate. Publication, live migration and companion explicitly require separate authorization.
