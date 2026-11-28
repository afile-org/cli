import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import schema from '../spec/0.1/messages.schema.json' with { type: 'json' };

export const detailTypes = Object.freeze([...schema.definitions.saveRequest.properties.detail_type.enum]);
export const orderStatuses = Object.freeze([
  ...schema.definitions.orderStatusConfirmed.properties.result.properties.order_status.enum,
]);

export function saveIntent(detailType) {
  return detailType === 'payment_method'
    ? { operation: 'payments.save_method' }
    : { operation: 'vault.save_detail', detail_type: detailType };
}
export function requestShape(operation) {
  switch (operation) {
    case 'vault.request_setup':
      return 'setupRequest';
    case 'orders.get_status':
      return 'orderStatusRequest';
    case 'vault.save_detail':
      return 'saveRequest';
    case 'payments.save_method':
      return 'paymentSetupRequest';
    case 'orders.set_delivery_address':
      return 'addressRequest';
  }
}

const ajv = new Ajv();
addFormats(ajv);
ajv.addSchema(schema, 'avault-wire');
const validators = Object.fromEntries(
  Object.keys(schema.definitions).map((name) => [name, ajv.getSchema('avault-wire#/definitions/' + name)]),
);

export function conforms(shape, value) {
  return validators[shape](value);
}

export function check(shape, value) {
  if (!conforms(shape, value)) throw new Error('Invalid aVault message: ' + shape);
  return value;
}

export function httpsURL(value, expectedOrigin) {
  const url = new URL(value);
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.hash ||
    (expectedOrigin && url.origin !== expectedOrigin)
  ) {
    throw new Error('Invalid vault URL');
  }
  return url;
}

export async function readJSON(response, maxBytes = 64 * 1024) {
  if (response.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') {
    throw new Error('Vault returned an unexpected content type');
  }
  const chunks = [];
  let length = 0;
  for await (const chunk of response.body ?? []) {
    length += chunk.length;
    if (length > maxBytes) throw new Error('Vault response is too large');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new Error('Vault returned invalid JSON');
  }
}
