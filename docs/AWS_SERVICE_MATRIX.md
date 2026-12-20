# AWS verification · pending cloud evidence

| Service | Intended job | Evidence to record before claiming success |
|---|---|---|
| Amplify | Build and host Vite | HTTPS URL, branch, commit, successful build |
| API Gateway | Route browser requests | Allowed-origin preflight, authorized create and read |
| Lambda | Handle journey requests and assessments | Successful invocation and matching journey ID |
| DynamoDB | Persist journey and monitoring state | Record and independent read after a new invocation |
| EventBridge | Trigger scheduled monitoring | Scheduled invocation log with timestamp |
| SNS | Deliver warnings | Confirmed test subscription and received test alert |

Record redacted evidence only. A passing local test or a resource declaration alone cannot establish cloud delivery.
