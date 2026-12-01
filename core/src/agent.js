import {
  instructionsForProvider,
  ownerSetupLink,
  saveLinkTypes,
  websiteFormLink,
} from './assistant-instructions.js';
import { randomUUID } from 'node:crypto';
import { check, conforms, httpsURL, readJSON, saveIntent, requestShape } from './wire.js';

const operation = 'orders.set_delivery_address';
const knownErrors = new Set([
  'invalid_request',
  'unsupported_operation',
  'unsupported_version',
  'access_paused',
  'invalid_token',
  'insufficient_scope',
  'not_found',
  'idempotency_conflict',
  'rate_limited',
  'unsupported_recipient',
]);

export class ServerError extends Error {
  constructor(status, code) {
    super('Server request failed (' + status + ', ' + code + ')');
    this.status = status;
    this.code = code;
  }
}

async function call(fetcher, url, options = {}) {
  const response = await fetcher(url, {
    ...options,
    redirect: 'error',
    credentials: 'omit',
    signal: options.signal ?? AbortSignal.timeout(15000),
  });
  const message = await readJSON(response);
  if (!response.ok) {
    const code =
      conforms('error', message) && knownErrors.has(message.error) ? message.error : 'provider_error';
    throw new ServerError(response.status, code);
  }
  return message;
}

export async function discover(origin, { fetcher = fetch } = {}) {
  const url = httpsURL(origin);
  if (url.pathname !== '/' || url.search) throw new Error('Choose a server origin without a path or query');
  const data = check('discovery', await call(fetcher, new URL('/.well-known/afile', url)));
  const base = httpsURL(data.api_base, url.origin);
  if (base.search) throw new Error('Invalid API base');
  if (!data.versions.includes('0.2') || !data.profiles.includes('agent-http')) {
    throw new Error('Server does not support aFile 0.2 agent-http');
  }
  const ownerLinks = {};
  for (const field of ['owner_setup_url', 'private_form_url', 'server_info_url', 'directory_url']) {
    if (data[field] === undefined) continue;
    const link = httpsURL(data[field], url.origin);
    if (link.href !== link.origin + link.pathname) throw Error('Invalid owner URL');
    ownerLinks[field] = link.href;
  }
  // Discovery permits extensions. Only expose defined fields to callers.
  return {
    versions: data.versions,
    profiles: data.profiles,
    operations: data.operations,
    api_base: base.href,
    ...ownerLinks,
    ...(data.save_detail_types ? { save_detail_types: data.save_detail_types } : {}),
    ...(data.profiles.includes('mcp-http') && typeof data.mcp_endpoint === 'string'
      ? { mcp_endpoint: httpsURL(data.mcp_endpoint, url.origin).href }
      : {}),
  };
}

export async function getPublicDirectory(origin, options = {}) {
  const info = await discover(origin, options);
  if (!info.directory_url) throw Error('This server does not publish a directory');
  const directory = check('publicDirectory', await call(options.fetcher ?? fetch, info.directory_url));
  if (directory.operations.some((op) => !info.operations.includes(op)))
    throw Error('The directory includes an operation missing from discovery');
  const seen = new Set();
  for (const entry of directory.integrations) {
    const key = JSON.stringify([entry.kind, entry.id]);
    if (seen.has(key) || entry.operations.some((op) => !directory.operations.includes(op)))
      throw Error('Invalid public integration listing');
    seen.add(key);
  }
  return directory;
}

function resourceId(id) {
  if (typeof id !== 'string' || !id || id === '.' || id === '..') throw new Error('Invalid resource ID');
  return encodeURIComponent(id);
}

const receiptShapes = new Map([
  ['orders.set_delivery_address', 'addressConfirmed'],
  ['orders.get_status', 'orderStatusConfirmed'],
  ['details.save', 'saveConfirmed'],
  ['payments.save_method', 'saveConfirmed'],
  ['details.request_setup', 'setupConfirmed'],
]);
const confirmedShapes = [...new Set(receiptShapes.values())];

function expectedReceipt(expected) {
  if (expected === undefined) return;
  const shape = receiptShapes.get(expected?.operation);
  if (!shape) throw Error('Unknown receipt operation');
  const orderId = expected.orderId;
  if (shape === 'addressConfirmed' || shape === 'orderStatusConfirmed') {
    if (typeof orderId !== 'string' || !orderId.length) throw Error('Expected the original order identifier');
  } else if (orderId !== undefined) {
    throw Error('This operation has no order identifier');
  }
  return { shape, orderId };
}

export async function privateWebsiteFormLink(origin, options) {
  return websiteFormLink(await discover(origin, options));
}
export async function privateOwnerSetupLink(origin, options) {
  return ownerSetupLink(await discover(origin, options));
}

export async function privateSaveLink(origin, detailType, options) {
  if (!saveLinkTypes(await discover(origin, options)).includes(detailType))
    throw new Error('This server does not offer a private save link for that type');
  return new URL('/save/' + detailType, origin).href;
}

export async function assistantInstructions(origin, options) {
  return instructionsForProvider(
    origin,
    origin === undefined ? undefined : await discover(origin, options),
  );
}

export async function connectServer(origin, { accessToken, fetcher = fetch } = {}) {
  const info = await discover(origin, { fetcher });
  if (typeof accessToken !== 'string' || !accessToken.trim())
    throw new Error('Connection access token required');
  const base = info.api_base.replace(/\/$/, '');
  async function send(path, method, { body, idempotencyKey } = {}) {
    const headers = { authorization: 'Bearer ' + accessToken, 'afile-version': '0.2' };
    if (body) headers['content-type'] = 'application/json';
    if (idempotencyKey) headers['idempotency-key'] = idempotencyKey;
    return call(fetcher, base + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  }
  function resource(value, expectedId, receipt) {
    if (Object.hasOwn(value ?? {}, 'review_url')) {
      check('created', value);
      httpsURL(value.review_url, new URL(origin).origin);
    } else if (value?.state === 'confirmed') {
      if (receipt) {
        check(receipt.shape, value);
        if (receipt.orderId !== undefined && value.result.order_id !== receipt.orderId)
          throw Error('Unexpected order identifier');
      } else if (!confirmedShapes.some((shape) => conforms(shape, value))) {
        throw Error('Invalid aFile message: confirmed receipt');
      }
    } else {
      check('stateOnly', value);
    }
    if (expectedId && value.request_id !== expectedId) throw new Error('Unexpected request identifier');
    return value;
  }
  async function create(body, idempotencyKey) {
    if (typeof idempotencyKey !== 'string' || !idempotencyKey.trim())
      throw Error('Expected an idempotency key');
    const receipt = expectedReceipt({ operation: body.operation, orderId: body.order_id });
    return resource(await send('/requests', 'POST', { body, idempotencyKey }), undefined, receipt);
  }
  return {
    websiteFormLink: () => websiteFormLink(info),
    ownerSetupLink: () => ownerSetupLink(info),
    async requestSetup({ idempotencyKey = randomUUID() } = {}) {
      if (!info.profiles.includes('setup-invitation') || !info.operations.includes('details.request_setup'))
        throw Error('This server does not support paired setup invitations');
      return create({ operation: 'details.request_setup' }, idempotencyKey);
    },
    async requestSave({ detailType, idempotencyKey = randomUUID() }) {
      const intent = saveIntent(detailType),
        payment = detailType === 'payment_method';
      if (
        !info.profiles.includes(payment ? 'payment-method-setup' : 'save-detail') ||
        !info.operations.includes(intent.operation)
      )
        throw new Error('Server does not support this private save invitation');
      if (!payment && !info.save_detail_types?.includes(detailType))
        throw new Error('This server does not support saving the requested detail type');
      const body = check(requestShape(intent.operation), intent);
      return create(body, idempotencyKey);
    },
    async requestOrderStatus({ recipient, orderId, idempotencyKey = randomUUID() }) {
      if (!info.profiles.includes('order-status') || !info.operations.includes('orders.get_status'))
        throw new Error('Server does not support order status requests');
      const body = check('orderStatusRequest', {
        operation: 'orders.get_status',
        recipient,
        order_id: orderId,
      });
      return create(body, idempotencyKey);
    },
    async requestAddress({ recipient, orderId, reference, idempotencyKey = randomUUID() }) {
      if (!info.profiles.includes('delivery-address') || !info.operations.includes(operation)) {
        throw new Error('Server does not support delivery addresses');
      }
      if (reference !== undefined && !info.profiles.includes('detail-reference'))
        throw new Error('Server does not support detail references');
      const body = check('addressRequest', {
        ...(reference === undefined ? {} : { reference }),
        operation,
        recipient,
        order_id: orderId,
        requested_fields: ['postal_address'],
      });
      return create(body, idempotencyKey);
    },
    async status(id, expected) {
      const receipt = expectedReceipt(expected);
      return resource(await send('/requests/' + resourceId(id), 'GET'), id, receipt);
    },
    async cancel(id, expected) {
      const receipt = expectedReceipt(expected);
      return resource(await send('/requests/' + resourceId(id) + '/cancel', 'POST'), id, receipt);
    },
    async disconnect(id) {
      const result = await send('/connections/' + resourceId(id) + '/disconnect', 'POST');
      if (result?.state !== 'disconnected' || Object.keys(result).length !== 1)
        throw new Error('Invalid disconnect response');
      return { state: 'disconnected' };
    },
  };
}
