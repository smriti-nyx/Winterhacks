# Fog Mode — F-06.5 through F-08 local verification

## Dependencies
Existing frontend dependencies, Node 24, the team's local demo backend on port 3001,
and shared TypeScript contracts. No new frontend dependency.

## Verification
Run in frontend/:
```sh
npm run build
npm run lint -- src tests
node --test tests/*.test.ts
FOG_MODE_INTEGRATION_URL=http://localhost:3001 node --test tests/*.test.ts
VITE_API_BASE_URL=http://localhost:3001 npm run dev -- --port 5173 --strictPort
```

The integration test creates a simulated journey in local memory. It is intentionally
skipped when FOG_MODE_INTEGRATION_URL is unset. It must not be pointed at production.

## Browser checklist
1. Create a sample multi-leg itinerary with a 45-minute scheduled connection.
2. Review, create, assess and view the journey. Verify that the selected ID agrees
   across the overview, route, connection details and provenance.
3. Run On time, Delayed incoming train, Sudden delay and Severe delay / missed
   connection. Confirm each successful run replaces the displayed assessment,
   itinerary, alternatives and provenance using backend responses.
4. Run Stale data and Missing data. Inspect per-train provenance, unavailable
   arrival times, delays and effective windows. Do not treat missing data as zero.
5. Expand recovery train details. Verify that options use the latest assessment.
6. Check alerts. These are the alerts returned in this browser session, not an
   authoritative history or proof of SNS delivery. Repeat a scenario and ensure
   duplicate alerts are not added locally.
7. Switch between samples and the assessed journey; return to the landing page.
8. Test a direct journey and a three-train journey; check narrow screen layout.
9. Stop local backend, try simulation, and check the error notice. The previous
   complete result stays visible; restart backend, create a new journey if
   memory state is lost, then retry.

## Commit checkpoint
After local verification, review the diff and update MASTER_PLAN.md,
PROJECT_STATUS.md, TASK_LEDGER.md, SESSION_HANDOFF.md, TROUBLESHOOTING.md and
SHARED_DATA_CONTRACT.md (no domain contract changes in this frontend batch).
Commit only reviewed files and push feature/frontend-ui.

## Remaining integration
- F-09: confirm teammate backend branch, final risk adapter, deployed API URL,
  CORS, authentication configuration and required AWS services.
- F-10: final accessibility, visual and failure-state review on integrated build.
- F-11: Amplify deployment and three-minute demo.
- No claim of live railway data, durable cloud storage, automatic monitoring or
  SNS delivery is made by this local frontend implementation.
