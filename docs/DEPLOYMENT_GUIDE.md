# Fog Mode — Deployment Guide

> **Implementation Status:** Local frontend initialization occurs in Phase 0; AWS SAM & Amplify deployment occur in Phase 9.

## Local Prerequisites
- Node.js `20+` (verified `v24.15.0`)
- npm `10+` (verified `11.12.1`)
- Git

## AWS Deployment Prerequisites (Phase 9)
- AWS Account with IAM permissions for CloudFormation/SAM, API Gateway, Lambda, DynamoDB, EventBridge, SNS, CloudWatch, and Amplify.
- AWS CLI v2 (`aws --version`)
- AWS SAM CLI (`sam --version`)

Exact step-by-step AWS Console and CLI instructions will be added here as `infrastructure/template.yaml` and `amplify.yml` are created and verified.
