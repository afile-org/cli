// Use on the agent host. Keep the returned finish function in private host state.
function providerOrigin(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.href !== url.origin + '/')
    throw new Error('Choose a vault HTTPS origin');
  return url.origin;
}

function endpoint(value, origin) {
  const url = new URL(value);
  if (url.origin !== origin || url.username || url.password || url.hash)
    throw new Error('Unexpected authorization endpoint');
  return url;
}

function callbackURL(input) {
  const url = new URL(input);
  const loopback = url.protocol === 'http:' && ['127.0.0.1', '[::1]'].includes(url.hostname);
  if ((!loopback && url.protocol !== 'https:') || url.username || url.password || url.hash || url.search) {
    throw new Error('Register an HTTPS or loopback callback without query parameters');
  }
  return url;
}

function base64url(bytes) {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
}

async function responseJSON(fetcher, url, options) {
  const response = await fetcher(url, {
    ...options,
    redirect: 'error',
    credentials: 'omit',
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok || response.headers.get('content-type')?.split(';')[0] !== 'application/json') {
    throw new Error('Vault authorization service unavailable');
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0,
    text = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 65536) {
        await reader.cancel();
        throw new Error('Oversized authorization response');
      }
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
  try {
    return JSON.parse(text + decoder.decode());
  } catch {
    throw Error('Invalid JSON from the vault authorization service');
  }
}

export function validateAgentName(name) {
  if (
    typeof name !== 'string' ||
    !name ||
    name.length > 80 ||
    name.trim() !== name ||
    /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(name)
  )
    throw Error('Choose an assistant name of 1 to 80 visible characters.');
  return name;
}
async function serverMetadata(origin, fetcher) {
  const metadata = await responseJSON(fetcher, origin + '/.well-known/oauth-authorization-server');
  if (
    metadata?.issuer !== origin ||
    !Array.isArray(metadata.code_challenge_methods_supported) ||
    !metadata.code_challenge_methods_supported.includes('S256')
  )
    throw Error('Incompatible vault authorization server');
  return metadata;
}
function supportsRenewal(metadata) {
  return (
    Array.isArray(metadata.grant_types_supported) &&
    metadata.grant_types_supported.includes('refresh_token') &&
    Array.isArray(metadata.scopes_supported) &&
    metadata.scopes_supported.includes('offline_access')
  );
}

export async function registerAgentClient(
  vaultOrigin,
  { name, redirectUri, persistent = true, fetcher = fetch },
) {
  const origin = providerOrigin(vaultOrigin);
  validateAgentName(name);
  const callback = callbackURL(redirectUri);
  if (
    callback.href !== redirectUri ||
    redirectUri.includes('?') ||
    redirectUri.includes('#') ||
    (callback.protocol === 'http:' && !callback.port)
  )
    throw Error('Choose an exact HTTPS or loopback callback with a loopback port.');
  const metadata = await serverMetadata(origin, fetcher);
  if (!metadata.registration_endpoint) {
    const error = Error(
      'This provider requires a registered client ID and callback. Configure the issued client ID and exact return address.',
    );
    error.code = 'registration_unavailable';
    throw error;
  }
  const registration = endpoint(metadata.registration_endpoint, origin),
    ongoing = persistent && supportsRenewal(metadata);
  const result = await responseJSON(fetcher, registration, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      client_name: name,
      redirect_uris: [redirectUri],
      token_endpoint_auth_method: 'none',
      grant_types: ongoing ? ['authorization_code', 'refresh_token'] : ['authorization_code'],
      response_types: ['code'],
      scope: ongoing ? 'avault.request offline_access' : 'avault.request',
    }),
  });
  if (
    typeof result?.client_id !== 'string' ||
    !result.client_id ||
    result.client_id.length > 1024 ||
    /[\p{Cc}\p{Cf}]/u.test(result.client_id) ||
    result.token_endpoint_auth_method !== 'none' ||
    ['client_secret', 'access_token', 'refresh_token'].some((key) => Object.hasOwn(result, key)) ||
    !Array.isArray(result.redirect_uris) ||
    result.redirect_uris.length !== 1 ||
    result.redirect_uris[0] !== redirectUri
  )
    throw Error('Unexpected public-client registration.');
  return result.client_id;
}

export async function beginAgentConnection(
  vaultOrigin,
  { clientId, redirectUri, fetcher = fetch, persistent = true, resource },
) {
  const origin = providerOrigin(vaultOrigin);
  if (
    resource !== undefined &&
    (typeof resource !== 'string' || endpoint(resource, origin).href !== resource)
  )
    throw new Error('Invalid protected resource');
  const callback = callbackURL(redirectUri);
  if (typeof clientId !== 'string' || !clientId)
    throw new Error('A registered agent client ID is required');
  const metadata = await serverMetadata(origin, fetcher);
  const authorization = endpoint(metadata.authorization_endpoint, origin);
  const token = endpoint(metadata.token_endpoint, origin);
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(48)));
  const state = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = base64url(
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))),
  );
  const parameters = {
    ...(resource ? { resource } : {}),
    response_type: 'code',
    client_id: clientId,
    redirect_uri: redirectUri,
    state,
    code_challenge_method: 'S256',
    code_challenge: challenge,
  };
  if (persistent && supportsRenewal(metadata)) parameters.scope = 'avault.request offline_access';
  for (const [key, value] of Object.entries(parameters)) authorization.searchParams.set(key, value);
  let consumed = false;
  const deadline = Date.now() + 300000;
  async function finish(callbackAddress) {
    const received = new URL(callbackAddress);
    if (
      consumed ||
      Date.now() >= deadline ||
      received.origin !== callback.origin ||
      received.pathname !== callback.pathname ||
      received.username ||
      received.password ||
      received.hash ||
      received.searchParams.getAll('state').length !== 1 ||
      received.searchParams.get('state') !== state
    )
      throw new Error('Invalid or expired vault return');
    consumed = true;
    if (received.searchParams.has('error')) throw new Error('Vault connection was declined');
    const codes = received.searchParams.getAll('code');
    if (codes.length !== 1 || !codes[0]) throw new Error('Missing authorization code');
    const form = new URLSearchParams({
      ...(resource ? { resource } : {}),
      grant_type: 'authorization_code',
      client_id: clientId,
      redirect_uri: redirectUri,
      code: codes[0],
      code_verifier: verifier,
    });
    const value = await responseJSON(fetcher, token, { method: 'POST', body: form });
    return hostGrant(value, origin, clientId, resource);
  }
  return { authorizationURL: authorization.href, finish };
}

function hostGrant(value, origin, clientId, resource) {
  if (
    value.token_type?.toLowerCase() !== 'bearer' ||
    typeof value.access_token !== 'string' ||
    !value.access_token.length ||
    typeof value.connection_id !== 'string' ||
    !value.connection_id.length ||
    !Number.isSafeInteger(value.expires_in) ||
    value.expires_in <= 0 ||
    !Number.isSafeInteger(Date.now() + value.expires_in * 1000)
  )
    throw new Error('Invalid token response');
  return {
    origin,
    clientId,
    ...(resource ? { resource } : {}),
    ...(typeof value.refresh_token === 'string' && value.refresh_token
      ? { refreshToken: value.refresh_token }
      : {}),
    accessToken: value.access_token,
    connectionId: value.connection_id,
    expiresAt: Date.now() + 1000 * value.expires_in,
  };
}
export async function renewAgentConnection(grant, { fetcher = fetch, beforeExchange } = {}) {
  const origin = providerOrigin(grant.origin);
  if (!grant.clientId || !grant.refreshToken || !grant.connectionId)
    throw new Error('This host connection requires pairing');
  const metadata = await responseJSON(fetcher, origin + '/.well-known/oauth-authorization-server');
  if (metadata.issuer !== origin || !metadata.grant_types_supported?.includes('refresh_token'))
    throw new Error('Vault does not support connection renewal');
  const tokenEndpoint = endpoint(metadata.token_endpoint, origin);
  if (grant.resource && endpoint(grant.resource, origin).href !== grant.resource)
    throw new Error('Invalid protected resource');
  await beforeExchange?.();
  const response = await responseJSON(fetcher, tokenEndpoint, {
    method: 'POST',
    body: new URLSearchParams({
      ...(grant.resource ? { resource: grant.resource } : {}),
      grant_type: 'refresh_token',
      client_id: grant.clientId,
      refresh_token: grant.refreshToken,
    }),
  });
  const next = hostGrant(response, origin, grant.clientId, grant.resource);
  if (
    next.connectionId !== grant.connectionId ||
    !next.refreshToken ||
    next.refreshToken === grant.refreshToken
  )
    throw new Error('Invalid renewed host credential');
  return next;
}
