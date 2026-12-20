import type { UserManager } from 'oidc-client-ts'

let manager: UserManager | undefined
let logoutUrl = ''
let api = ''
export function signedInMode() { return Boolean(manager) }

export async function startSession() {
  const env = import.meta.env
  const authority = env.VITE_COGNITO_ISSUER?.trim()
  const client = env.VITE_COGNITO_CLIENT_ID?.trim()
  const domain = env.VITE_COGNITO_DOMAIN?.trim()
  if (!authority && !client && !domain) return true
  if (!authority || !client || !domain || !env.VITE_API_BASE_URL)
    throw new Error('Incomplete Cognito configuration')
  api = env.VITE_API_BASE_URL.trim().replace(/\/+$/, '')
  for (const address of [api, domain, authority]) {
    if (new URL(address).protocol !== 'https:') throw new Error('HTTPS required')
  }
  const redirect = location.origin + '/'
  const { UserManager, WebStorageStateStore } = await import('oidc-client-ts')
  manager = new UserManager({
    authority, client_id: client, redirect_uri: redirect, response_type: 'code',
    scope: 'openid', loadUserInfo: false, automaticSilentRenew: false,
    userStore: new WebStorageStateStore({ store: sessionStorage }),
  })
  logoutUrl = new URL('/logout', domain).href + '?' +
    new URLSearchParams({ client_id: client, logout_uri: redirect })
  const query = new URLSearchParams(location.search)
  if (query.has('state') && (query.has('code') || query.has('error'))) {
    try { await manager.signinRedirectCallback() }
    finally { history.replaceState({}, '', '/') }
  }
  const user = await manager.getUser()
  return Boolean(user?.id_token && user.expired === false)
}

export async function signIn() { await manager?.signinRedirect() }
export async function signOut() {
  await manager?.removeUser()
  location.assign(logoutUrl)
}

export async function authHeaders(base: string): Promise<Record<string, string>> {
  if (!manager) return {}
  if (base.replace(/\/+$/, '') !== api) throw new Error('Unexpected API destination')
  const user = await manager.getUser()
  if (!user?.id_token || user.expired !== false)
    throw new Error('Session expired. Reload to sign in again.')
  return { Authorization: user.id_token }
}
