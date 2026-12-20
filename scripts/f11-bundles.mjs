// Load only local build outputs. No request is sent to a cloud endpoint.
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
const require = createRequire(import.meta.url)
assert(process.argv[2], 'Specify the SAM build folder')
Object.assign(process.env, {
  AUTH_MODE:'required', PERSISTENCE_MODE:'memory', TRAIN_DATA_PROVIDER:'simulator',
  NOTIFICATION_MODE:'local', NODE_ENV:'test', AWS_EC2_METADATA_DISABLED:'true',
  ALLOWED_ORIGIN:'http://localhost:5173'
})
const names = {
  Health:'health', CreateJourney:'create-journey', GetJourney:'get-journey',
  AssessJourney:'assess-journey', GetRecovery:'get-recovery', MonitorJourneys:'monitor-journeys'
}
for (const [name,file] of Object.entries(names)) {
  const { handler } = require(resolve(process.argv[2],name+'Function',file+'.cjs'))
  assert.equal(typeof handler,'function',file)
  if (name === 'MonitorJourneys') {
    console.log(file,'export ready (schedule not invoked)')
    continue
  }
  const response = await handler({headers:{},requestContext:{},pathParameters:{journeyId:'demo-journey-01'},body:'{}'})
  assert.equal(response.headers['Access-Control-Allow-Origin'],process.env.ALLOWED_ORIGIN)
  if (name === 'Health') {
    assert.equal(response.statusCode,200)
    const info = JSON.parse(response.body)
    assert.equal(info.riskEngine,'external')
    assert.equal(info.authMode,'required')
  } else {
    assert.equal(response.statusCode,401,file+' should require an authenticated caller')
  }
  console.log(file,'expected HTTP',response.statusCode)
}
console.log('All six local Lambda bundles loaded. No deployment performed.')
