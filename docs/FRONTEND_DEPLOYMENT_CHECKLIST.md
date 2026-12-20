# Deployment handoff

- [ ] Backend owner validates infrastructure/template.yaml and checks the packaged engine, access controls, permissions and budget before any approved deployment.
- [ ] Obtain the deployed ApiBaseUrl output and agreed authentication flow. Check that the frontend supports it. Never put credentials into VITE variables.
- [ ] In Amplify select the reviewed branch and frontend app root. Check amplify.yml, Node compatibility, npm ci, npm run build and dist output.
- [ ] Set VITE_API_BASE_URL to the HTTPS API base and rebuild. Configure the backend to allow the exact hosted origin. Verify preflight and authenticated requests from a browser.
- [ ] Run the demo from the hosted site and record evidence in AWS_SERVICE_MATRIX.md. Keep simulation labels visible. Roll back to the previous verified build if necessary.
