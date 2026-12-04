# Candidate validation (2026-12-03)

## Results
- Node.js 22: 24/24 synthetic tests passed; six independent velocity limit boundaries covered.
- Draft 2020-12 JSON Schema: schema, synthetic fixture and private historical export validated using jsonschema.
- Private historical validation: performed separately; record-level data and private validation statistics are excluded from this repository.
- Chromium UI acceptance: attempted using tests/browser_smoke.py. Navigation blocked by execution environment (`net::ERR_BLOCKED_BY_ADMINISTRATOR` at http://127.0.0.1:8765/). Browser assertions did not run. This is not an application test failure, but browser acceptance is outstanding. Run the supplied script in an authorized local environment; do not bypass administrator policy.
- Legacy source preservation: three original archive references identified in the user's Library; raw-byte materialization refused. No independently verified backup or live-source parity claim. Existing deployment untouched.
- Candidate branch staging authorized for source-only CI. No production deployment, companion, Gmail authorization or automation.

## Remaining gates
1. Obtain the actual legacy source archive and verify the private backup if available; confirm whether any legacy-specific behavior must be migrated.
2. Run real Chromium desktop/mobile smoke (including import, persistence, export, manual resolution, plan save, overflow, failure rollback). Check actual private-host/Chromebook behavior separately if required.
3. Review unresolved creation notices, historical balance gaps, lifecycle annotations, and working assumptions (processing time, fee scope, account-level velocity) before relying on the planner. Historical notifications cannot certify coverage. No recommended payment is guaranteed accepted by issuer.
4. Require explicit release authorization; no deployment implied by candidate delivery.
