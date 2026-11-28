import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { open, readFile, link, rename, unlink, mkdir } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';
import { renewAgentConnection } from './authorization.js';

export async function readCredential(file, origin) {
  let text;
  try {
    text = await readFile(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  const value = JSON.parse(text);
  if (value.origin !== origin || typeof value.accessToken !== 'string' || !value.accessToken)
    throw new Error('Credential belongs to another provider or is incomplete');
  return value;
}

async function atomicWrite(file, value, create = false) {
  const tmp = file + '.' + randomUUID() + '.new';
  const output = await open(tmp, 'wx', 0o600);
  try {
    try {
      await output.writeFile(JSON.stringify(value));
      await output.sync();
    } finally {
      await output.close();
    }
    if (create) await link(tmp, file);
    else await rename(tmp, file);
  } finally {
    await unlink(tmp).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
    });
  }
}

// SQLite releases its process lock if the host exits mid-renewal. This companion file contains no credentials.
async function withCredentialLock(file, work) {
  const guard = new DatabaseSync(file + '.lock.sqlite');
  const until = Date.now() + 40000;
  try {
    for (;;) {
      try {
        guard.exec('BEGIN IMMEDIATE');
        break;
      } catch (error) {
        if (error.errcode !== 5 || Date.now() >= until) throw error;
        await wait(40);
      }
    }
    return await work();
  } finally {
    guard.close();
  }
}

export async function saveCredential(file, grant, previous = null) {
  return withCredentialLock(file, async () => {
    const found = await readCredential(file, grant.origin);
    if ((found?.accessToken ?? null) !== (previous?.accessToken ?? null))
      throw new Error('Host connection changed during pairing');
    await atomicWrite(file, grant, !found);
  });
}

export async function usableCredential(
  file,
  origin,
  { renew = renewAgentConnection, expectedClient } = {},
) {
  async function read() {
    const stored = await readCredential(file, origin);
    if (stored && expectedClient !== undefined && (!expectedClient || stored.clientId !== expectedClient))
      throw Error('Choose the credential file for this assistant.');
    return stored;
  }
  function due(value) {
    return value?.refreshToken && value.expiresAt <= Date.now() + 30000;
  }
  const session = await read();
  if (!due(session)) return session;
  return withCredentialLock(file, async () => {
    const current = await read();
    if (!due(current)) return current;
    const pending = { ...current, expiresAt: 0 };
    delete pending.refreshToken;
    // A crash or lost response must never replay a consumed refresh token.
    const next = await renew(current, { beforeExchange: () => atomicWrite(file, pending) });
    await atomicWrite(file, next);
    return next;
  });
}

export async function localRegistration(file, origin, name, create) {
  const path = file + '.client.json';
  async function read() {
    let raw;
    try {
      raw = await readFile(path, 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
    const cached = JSON.parse(raw);
    if (
      cached?.origin !== origin ||
      cached.name !== name ||
      typeof cached.clientId !== 'string' ||
      !cached.clientId ||
      typeof cached.redirectUri !== 'string'
    )
      throw Error(
        'This credential file belongs to a different assistant. Choose a separate file for this name and provider.',
      );
    return cached;
  }
  const existing = await read();
  if (existing || !create) return existing;
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  return withCredentialLock(file, async () => {
    const current = await read();
    if (current) return current;
    if (await readCredential(file, origin))
      throw Error(
        'This credential file already belongs to a registered assistant. Choose a separate file.',
      );
    const registered = { origin, name, ...(await create()) };
    await atomicWrite(path, registered, true);
    return registered;
  });
}

export async function clearDisconnectedCredential(file, session, { requireSameToken = false } = {}) {
  return withCredentialLock(file, async () => {
    const current = await readCredential(file, session.origin);
    if (!current) return true;
    if (
      current.connectionId !== session.connectionId ||
      (requireSameToken && current.accessToken !== session.accessToken)
    )
      return false;
    await unlink(file);
    return true;
  });
}
