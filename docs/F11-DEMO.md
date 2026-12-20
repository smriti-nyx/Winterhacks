# Fog Mode | Three-minute demo

## Submission summary

A train delay in isolation tells passengers little about whether they can still make a connection. Fog Mode checks the time between trains against the time a passenger needs to transfer. It identifies the connection at risk, explains the shortfall and ranks alternative services. A deterministic simulator makes severe delays, missing estimates and stale information repeatable for judges. The demo uses simulated train data and does not sell tickets or confirm availability.

## Before presenting

Run `bash scripts/f11-check.sh` from the integration root with ports 3001 and 5173 free, Node 24, npm and the SAM CLI. It runs the local checks first, then validates and builds the template in a temporary directory. A missing SAM CLI exits with code 2 after local checks. Four 401 warnings in the final bundle test are expected. The script never deploys. Start the app with `bash demo.sh` and open http://localhost:5173.

Rehearse the builder path before recording. Choose Plan a journey, Load sample journey, Review journey, Create demo journey, Assess connection risk and View journey on dashboard. Confirm that the delay simulator appears and that the source panel no longer says local demo fixtures. If the shortcut fails, use the builder. If neither works, resolve the browser issue before presenting the demo as integrated.

## 0:00–0:35 | The passenger

“Imagine travelling from Delhi to Mumbai through Kota. Your second train leaves at 11:45. Your first train should arrive at 11:00. That sounds comfortable, but you need 15 minutes to change trains. How late can your first train be before you lose the connection?”

Show the route and identify the scheduled 45-minute gap. Explain that the working margin is 30 minutes. All times below are IST for this simulated itinerary.

## 0:35–1:35 | The decision

Run the first three scenarios. The transfer window is departure minus arrival. The margin subtracts the transfer requirement once.

| Simulation | Arrival | Window | Margin | Expected risk |
| --- | --- | ---: | ---: | --- |
| On time | 11:00 | 45 min | +30 min | LOW |
| Delayed incoming | 11:22 | 23 min | +8 min | MEDIUM |
| Sudden delay | 11:35 | 10 min | −5 min | CRITICAL |
| Severe delay | 11:55 | −10 min | −25 min | CRITICAL |

Pause on sudden delay. “The next train is still here for ten minutes. We need fifteen. We can warn the passenger before the train leaves.”

## 1:35–2:20 | Recovery

Run severe delay. Show the three simulated options from KOTA to BCT. The earliest reachable departure is 12:10. Expand one option and point to the departure, destination and simulation label. Explain that the passenger must verify availability and ticket rules with the operator. A repeated severe assessment should not add another identical alert.

## 2:20–3:00 | Trust and implementation

Run stale data and then missing data. Show the source age and unavailable estimates. “No arrival estimate does not mean zero delay.” Return to on time. Close with “Fog Mode turns a delay into a decision. Can I make my connection, and what can I take next?”

The React client calls a TypeScript API. A deterministic risk engine and recovery planner share the same itinerary. The local demo stores journeys in memory and logs alerts locally. The AWS template defines API Gateway, Lambda, DynamoDB, EventBridge and SNS. The local demo does not establish cloud delivery or prediction accuracy.

## Before a hosted submission

- Verify credits and permitted services with the event organizer. Review the stack changes and costs before provisioning. Keep scheduled monitoring disabled during initial checks.
- Configure an existing Cognito pool and public client, hosted sign-in, callback and logout URLs, API origin and Amplify variables as described in F10.md.
- Confirm a signed-in user can create and retrieve a journey and a second account cannot retrieve it. Check the browser preflight from the deployed origin.
- Verify persistence across invocations. Test scheduling and delivery separately with a controlled test subscription and explicit opt-in. The default browser payload disables SNS delivery. A dashboard alert alone is not evidence of email delivery.
- Record the actual commit, test results and working URL. Include the simulation disclosure in the video and submission.
