# Labs Library adoption

Inspected canonical living library at `dotsthewarlock/labs-library@db01c47c64915556acfdd1db9fd938e095cb05b7`.

| Asset | Pinned source path / blob SHA | Local path / mode |
|---|---|---|
| storage.local-json | components/storage.js / b3242e391efffcd608db3d5ae8d19088da3c1b13 | lib/storage.js; adapt three helpers, omit optional file picker, own atomicity |
| diagnostics.foundation | components/diagnostics/validation.js / 4e54cbc01d6ca10120520e8e6c82778fb268ad15 | lib/validation.js; adapt integer and strict timestamp checks, restrict milliseconds to 3 digits |
| design.m3-foundation | design/m3.css / 5f2ee19cedb7554a4b9764be2a6f52bdf80f7acf | style.css; reference only, locally authored responsive tokens |
| recipe.local-first | recipes/local-first.md / b3b4b79e136d7fce79c92d644f7d02b94ff96923 | architecture reference |
| workflow.ai-first | workflow/STANDARD.md / 326452494624f45e25b5bf1311237ee2f3b08e1f | reference, bounded GO |

No live cross-repository runtime imports. No blanket adoption of UI primitives, toolkit or static starter: simple DOM controls and local Node/Chromium tests meet this narrow need with less integration. Library content is owner-controlled, but public distribution and any applicable rights review remain separate release gates. No upstream changes or automated contribution. No numerical savings claim: no benchmark of legacy refactor was run. Reuse avoids rebuilding basic storage, download and validation primitives; larger savings stem from eliminating Gmail/OAuth, cloud leases and server cache for this candidate. Domain semantics remain project-owned.

RC2: the model, financial engine and two adapted utility modules remain byte-identical to RC1. Local M3-inspired CSS and DOM presentation are newly authored. No additional Library asset or runtime dependency adopted.

Current governance reverified at [990e775](https://github.com/dotsthewarlock/labs-library/blob/990e775ceb1810f94921fe6c2fe01a72824b000e/workflow/STANDARD.md); AI-first entry point and module map are local project documents. Earlier adoption history above is not current scope or authorization.
