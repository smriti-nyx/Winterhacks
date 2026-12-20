# Fog Mode

**Will I make my next train?** Fog Mode helps passengers answer that question when winter fog delays part of a multi-train journey. It compares the time left between trains with the time needed to change platforms, flags the connection most at risk and suggests later services.

Built for Winter Hacks 2026. The working demo runs locally with simulated trains, in-memory storage and in-app alerts. No AWS account is needed for the local demo. Cloud deployment and live railway feeds are outside this demonstration.

## Try it locally

Use Node.js 24, npm, Bash and curl. From the repository root, run

```bash
bash demo.sh
```

The first run downloads dependencies. Open [localhost:5173](http://localhost:5173) and keep the terminal running. The API listens on [127.0.0.1:3001](http://127.0.0.1:3001/health). Stop with Control-C. Restarting clears local journeys.

1. Open the dashboard. The initial cards are illustrative samples.
2. Choose **Plan a journey → Load sample journey → Review journey → Create demo journey → Assess connection risk → View journey on dashboard**.
3. In the delay simulator, compare **On time**, **Sudden delay** and **Severe delay / missed connection**. Inspect the transfer window, risk explanation, alerts and suggested alternatives.
4. Try **Stale data** and **Missing data**. Check the source status and how the app handles unavailable estimates. Return to **On time**.

## Why a train can still be at the station and out of reach

On the simulated Delhi–Kota–Mumbai route, the connection leaves Kota at 11:45 IST. Changing trains takes 15 minutes. Arriving at 11:35 leaves ten minutes between trains, so the passenger is already five minutes short.

**Transfer window** = connecting departure − incoming arrival

**Usable margin** = transfer window − required transfer time

| Scenario | Arrival at Kota | Window | Usable margin | Risk |
| --- | --- | ---: | ---: | --- |
| On time | 11:00 | 45 min | +30 min | Low |
| Delayed incoming | 11:22 | 23 min | +8 min | Medium |
| Sudden delay | 11:35 | 10 min | −5 min | Critical |
| Severe delay | 11:55 | −10 min | −25 min | Critical |

The other two scenarios model stale and missing observations. Missing estimates stay unavailable. The engine uses deterministic rules. Its output is a simulation, and passengers should confirm schedules, seat availability and tickets with the operator.

## Architecture and AWS

The React and TypeScript dashboard calls a local HTTP server that invokes the same API handlers packaged for Lambda. Shared TypeScript contracts connect the two. A provider supplies simulated observations. The risk engine evaluates each transfer, the recovery planner ranks reachable options, and the alert service suppresses repeated warnings.

| Component | Local demo | AWS configuration |
| --- | --- | --- |
| Client | Vite, React and Tailwind CSS | [Amplify build configuration](amplify.yml) |
| API | Node.js with local identity | API Gateway and Lambda with an existing Cognito user pool |
| State | In memory | DynamoDB tables for journeys, snapshots, assessments and alerts |
| Monitoring | User-triggered assessments | EventBridge schedule, disabled by default |
| Alerts | In-app session history | SNS integration for opted-in notifications |

The [AWS SAM template](infrastructure/template.yaml) defines six Lambda functions for health, creation, retrieval, assessment, recovery and monitoring. The [bundle checks](scripts/f11-bundles.mjs) load the built handlers locally. They verify public health access and rejection of unauthenticated requests on four protected routes. The scheduled handler is checked for an export only. These checks do not establish cloud connectivity, actual sign-in or message delivery.

## Reproduce the checks

Stop the demo first so port 3001 is free. Run either command from the project root.

```bash
# TypeScript, builds, lint and tests including local API integration
bash demo.sh --check

# Repeat those checks, lint the SAM template, build and inspect the Lambda bundles
# Requires AWS SAM CLI and esbuild (available with the backend dependencies)
bash scripts/f11-check.sh
```

The integration build at `b6eecf3` passed **32 backend tests and 37 frontend tests**. The SAM template validated and all six bundles loaded locally. Four HTTP 401 responses are expected during the authentication checks. Neither command deploys resources.

## Further reading

- [Demo and expected results](docs/F11-DEMO.md)
- [Architecture](docs/FINAL_ARCHITECTURE.md)
- [API reference](docs/API_REFERENCE.md)
- [Database schema](docs/DATABASE_SCHEMA.md)
- [Cognito and hosting setup](F10.md)

## Development tools

We used ChatGPT and Codex for implementation assistance, debugging, regression tests and documentation. We used Antigravity as the development environment.
