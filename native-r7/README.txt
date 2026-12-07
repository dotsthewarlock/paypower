R7 NATIVE TRANSPORT PROBE — SYNTHETIC ONLY
Protected application source aa28cfb97f2118ef7751fde940fc07200972c101.
No actual provider access, no production use, no automatic acquisition.

Requires Python 3, desktop browser and existing Tampermonkey.
1. Extract ZIP. Windows: double-click START-WINDOWS.cmd. Other OS: python3 serve.py. Keep terminal open. Open http://127.0.0.1:8766/ if needed. Use clean trusted profile, never import real records.
2. Workspace > Native R7 transport probe > Install synthetic Tampermonkey script. Review only two loopback matches. If install link does not trigger Tampermonkey, paste app/r7-native.user.js into its editor and save. Reload local app.
3. Load synthetic seed. Tampermonkey menu > Prepare synthetic pairing. Copy synthetic key into Companion setup > Pair session. Do not share key. Refresh records with Normal selected.
4. Expect 4 new records, 1 exclusion, 5 total, fingerprint parity true. Verify actual Tampermonkey runtime, worker inactive and closed, cleanup cleared. Repeat Normal: 0 new, 4 duplicates.
5. Simulated failure: rejected; no change. Stalled worker: wait until worker opened, then Cancel refresh. No change; worker closes. Stop if any test fails.
6. Save test report; return it and whether background tab stayed inactive/closed. Disable/remove the synthetic userscript and Ctrl+C terminal.

This is a transport/API probe, not the exact original companion runner or a provider DOM test. It reuses the actual candidate protocol and importer with isolated loopback target. Hosted tests mock GM methods; actual Tampermonkey acceptance requires owner results. The worker returns canned canonical records, no email parsing or account access. Failure code simulated. No external endpoints in script. MANIFEST verifies packaged file bytes. After server restart fixture timestamps change; use fresh profile or clear ONLY this synthetic workspace via existing clear action. Never clear production. 
