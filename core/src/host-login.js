import { createServer } from 'node:http';
import { once } from 'node:events';
import { beginAgentConnection, registerAgentClient, validateAgentName } from './authorization.js';
import { localRegistration } from './credentials.js';

export function loopbackCallback(address) {
  const url = new URL(address);
  if (
    url.protocol !== 'http:' ||
    url.hostname !== '127.0.0.1' ||
    !url.port ||
    url.href !== address ||
    url.username ||
    url.password ||
    address.includes('?') ||
    address.includes('#')
  )
    throw Error('Use the exact registered 127.0.0.1 callback URL with a port');
  return url;
}

export async function login(
  origin,
  { clientId, redirectUri, name, file, showURL, fetcher = fetch, timeout = 300000 },
) {
  const provider = new URL(origin);
  if (provider.protocol !== 'https:' || provider.href !== provider.origin + '/')
    throw Error('Choose a vault HTTPS origin');
  if (name !== undefined) {
    validateAgentName(name);
    if (!file || clientId !== undefined || redirectUri !== undefined)
      throw Error('Choose a named assistant or a registered client ID and callback.');
  } else if (!clientId || !redirectUri) throw Error('A registered client ID and callback are required.');
  let accept, callback, state, timer;
  const received = new Promise((resolve) => {
    accept = resolve;
  });
  const server = createServer((req, res) => {
    let url;
    try {
      if (callback) url = new URL(req.url, callback.origin);
    } catch {}
    if (
      !state ||
      !url ||
      req.method !== 'GET' ||
      req.headers.host !== callback.host ||
      url.origin !== callback.origin ||
      url.pathname !== callback.pathname ||
      url.searchParams.getAll('state').length !== 1 ||
      url.searchParams.get('state') !== state ||
      (!url.searchParams.get('code') && !url.searchParams.get('error'))
    ) {
      res.writeHead(400);
      res.end('Invalid callback');
      return;
    }
    res.writeHead(200, {
      'content-type': 'text/plain',
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
    });
    res.end('You may return to your agent.');
    accept(url.href);
  });
  async function listen(port) {
    server.listen(port, '127.0.0.1');
    try {
      await once(server, 'listening');
    } catch (error) {
      if (error.code === 'EADDRINUSE')
        throw Error(
          'The registered local callback is busy. Finish the open connection attempt or close the application using port ' +
            port +
            '.',
        );
      throw error;
    }
  }
  try {
    if (name !== undefined) {
      const registered = await localRegistration(file, provider.origin, name, async () => {
        await listen(0);
        const redirectUri = 'http://127.0.0.1:' + server.address().port + '/callback';
        const clientId = await registerAgentClient(provider.origin, { name, redirectUri, fetcher });
        return { clientId, redirectUri };
      });
      clientId = registered.clientId;
      redirectUri = registered.redirectUri;
    }
    callback = loopbackCallback(redirectUri);
    if (!server.listening) await listen(Number(callback.port));
    const flow = await beginAgentConnection(provider.origin, { clientId, redirectUri, fetcher });
    state = new URL(flow.authorizationURL).searchParams.get('state');
    showURL(flow.authorizationURL);
    const result = await Promise.race([
      received,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error('Pairing expired')), timeout);
      }),
    ]);
    return await flow.finish(result);
  } finally {
    clearTimeout(timer);
    if (server.listening) {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  }
}
