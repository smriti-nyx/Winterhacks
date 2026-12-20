# Changelog

All notable changes to Fog Mode will be documented in this file.

## [Unreleased]

### Added
- Extracted original project documentation (`ARCHITECTURE.md`, `ARCHITECTURE.pdf`, `PROJECT_DETAILS.md`, `PROJECT_DETAILS.pdf`) into `docs/`.
- Created interruption-proof project management files: `MASTER_PLAN.md`, `TASK_LEDGER.md`, `PROJECT_STATUS.md`, `SESSION_HANDOFF.md`, `DECISIONS.md`, `TROUBLESHOOTING.md`, `CHANGELOG.md`, and `README.md`.
- Created `.env.example`, `.gitignore`, and initial `docs/API_REFERENCE.md`, `docs/DATABASE_SCHEMA.md`, and `docs/DEPLOYMENT_GUIDE.md`.
- Implemented Task F-04 cinematic winter landing page (`LandingPage.tsx`, `FrozenEntrance.tsx`, `JourneyScene.tsx`, `ControlCentre.tsx`, `landing.css`) with scroll-driven day-to-night crossfade, reduced-motion support, and state-preserving Landing ↔ Dashboard navigation in `App.tsx` and `Dashboard.tsx`.

### Changed — F-04.1 (2026-12-19)
- Replaced sidebar dashboard with a distinct winter glass workspace, horizontal navigation, photo-led journey selection, transfer/risk cards, station route and compact recovery/alert/provenance panels.
- Corrected direct-demo journey display and post-render view scroll reset; kept the dashboard mounted and its state intact.
- Kept the existing landing scenes, dependencies, winter images, shared contracts and backend unchanged.
- Build/lint and headless Chromium dashboard checks passed; local review and commit pending.
