# Troubleshooting Log (TROUBLESHOOTING.md)

Record resolved errors, environment quirks, and AWS deployment issues here to avoid repeating investigations.

---

## 1. Sandbox / Local CLI Access
- **Observation (2026-12-18):** Running `aws --version` and `sam --version` inside the default terminal sandbox returned `operation not permitted: aws` / `not installed`.
- **Impact:** Local Node.js (`v24.15.0`), npm (`11.12.1`), and Git (`2.54.0`) work normally inside the workspace. AWS CLI / SAM CLI commands must either be run by the user in their local terminal during Phase 9 or with explicit setup instructions documented in `docs/DEPLOYMENT_GUIDE.md`.
- **Resolution:** Build and test all TypeScript code and AWS SAM templates locally; verify live AWS deployment in Phase 9 via guided user terminal commands or authenticated environment.

## F-04.1 — Local frontend verification
- Previous symptom: dashboard header appeared clipped when arriving from a scrolled landing page. Root cause: scrolling before React had committed the view change. App now resets scroll in a layout effect after the view changes. Confirmed in headless Chromium using the bottom landing CTA.
- Previous symptom: selecting Mumbai–Pune left Delhi–Kota–Mumbai details on screen. Demo data now drives the route; direct journeys show no transfer assessment, alert or recovery options.
- The supplied ZIP has no Git metadata. Apply the provided patch with `git apply --check` first. Do not force-apply if teammates have modified the same files.
- This environment's system Chromium wrapper lacked the actual binary. Temporary headless Chromium outside the project enabled the browser checks; no new project dependencies were added.


## Fog Mode · Final frontend review · bb4d068

If the demo fails, inspect localhost:3001/health. Expect simulator, external engine and local notifications. Restart Vite with VITE_API_BASE_URL=http://localhost:3001 if it targets a different server.
