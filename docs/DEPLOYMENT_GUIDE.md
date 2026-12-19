# Fog Mode — Deployment Guide

## Local Prerequisites
- Node.js `22.18+` / `24+` / `26+` (verified `v26.9.0`)
- npm `10+` (verified `11.19.1`)
- Git

## Local Development & Verification

```powershell
# 1. Install workspace dependencies (shared + backend)
npm install

# 2. Run unit + integration tests
npm test

# 3. Typecheck and compile backend
npm run typecheck:backend
npm run build:backend

# 4. Run local HTTP API server (http://localhost:3001)
npm run dev:api
```

## AWS Deployment Prerequisites
- AWS Account with IAM permissions for CloudFormation/SAM, API Gateway, Lambda, DynamoDB, EventBridge Scheduler, SNS, CloudWatch, and Amplify.
- AWS CLI v2 (`aws --version`)
- AWS SAM CLI (`sam --version`)

## Deploying Backend via AWS SAM

```powershell
sam validate --template-file infrastructure/template.yaml
sam build --template-file infrastructure/template.yaml
sam deploy --guided
```

Suggested SAM parameters:
- `StageName`: `dev` or `prod`
- `AllowedOrigin`: Amplify frontend URL (or `http://localhost:5173` for local testing)
- `TrainDataProvider`: `simulator` (default) or `live`
- `StaleDataThresholdMinutes`: `10`
- `MonitoringScheduleExpression`: `rate(5 minutes)`

## Deploying Frontend via AWS Amplify Hosting
1. Connect the GitHub repository in AWS Amplify Console.
2. Amplify automatically reads [`amplify.yml`](../amplify.yml) (`appRoot: frontend`).
3. Set `VITE_API_BASE_URL` in Amplify Environment Variables to the `ApiEndpoint` output from `sam deploy`.
