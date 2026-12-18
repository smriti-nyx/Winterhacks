# Troubleshooting Log (TROUBLESHOOTING.md)

Record resolved errors, environment quirks, and AWS deployment issues here to avoid repeating investigations.

---

## 1. Sandbox / Local CLI Access
- **Observation (2026-12-18):** Running `aws --version` and `sam --version` inside the default terminal sandbox returned `operation not permitted: aws` / `not installed`.
- **Impact:** Local Node.js (`v24.15.0`), npm (`11.12.1`), and Git (`2.54.0`) work normally inside the workspace. AWS CLI / SAM CLI commands must either be run by the user in their local terminal during Phase 9 or with explicit setup instructions documented in `docs/DEPLOYMENT_GUIDE.md`.
- **Resolution:** Build and test all TypeScript code and AWS SAM templates locally; verify live AWS deployment in Phase 9 via guided user terminal commands or authenticated environment.
