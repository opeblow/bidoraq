# Changelog

All notable changes to this project are documented in this file.

The format follows Keep a Changelog, and versions follow Semantic Versioning where applicable.

## Unreleased

### Security

- Sealed price, document hash and salt are no longer stored in the shared workspace before reveal. Suppliers download a reveal key at commit time and load it to reveal. Bid views show "Sealed" until reveal.
- Lifecycle rules are enforced in the store, not only in pages: reveals open only after commitments close; commitments close early only when every invitee has committed; evaluation waits for every reveal or the reveal deadline; attestation is only possible on revealed bids during evaluation; awards are blocked while any revealed bid is unattested.
- The store enforces the invite list and the buyer, supplier, reviewer and approver roles.
- Receipts are now version 3: they carry each revealed bid's eligibility inputs and list unrevealed commitments. The verifier adds an "All revealed bids" check that recomputes every commitment, every circuit output and commit timeliness.

### Added

- Open-source governance: `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `GOVERNANCE.md`, `PRIVACY.md`, `SECURITY.md`, `SUPPORT.md`, and MIT `LICENSE`.
- Architecture documentation, architecture decision records, roadmap, and this changelog.
- GitHub issue templates, pull request template, CI, CodeQL, screenshot, dependency review, release, and OSSF Scorecard workflows.
- Markdown link validation through `npm run check:links`.
- Mermaid architecture and evidence lifecycle diagrams in the README.
- Complete screenshot gallery generated through a real UI workflow.

### Changed

- README restructured around product rationale, problem statement, solution, evidence model, architecture, security, support, and governance.
- Repository file structure documented as a full tree.

## 0.1.0 - 2026-11-25

### Added

- Local-first React, TypeScript, Vite, and Tailwind application.
- Empty workspace with no seeded tenders, bids, awards, or receipts.
- Onboarding for role, injected wallet, manual address, and operator profile.
- Buyer workflow for creating and publishing RFQs with locked policy hashes.
- Supplier workflow for commitment, deadline enforcement, file hashing, and reveal verification.
- Reviewer workflow with four eligibility bits and a six-NAND circuit trace.
- Approver workflow with computed ranking and compliant award gate.
- Auditor receipt verifier with policy, commitment, and award rule checks.
- Local audit ledger with ledger and receipt JSON exports.
- Evidence Ledger design system with responsive public and workspace views.
- Vitest domain tests, strict typechecking, production build, and Playwright screenshot automation.
