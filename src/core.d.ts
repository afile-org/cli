// Types for the aFile module the CLI reaches through core.js. It is plain JavaScript checked by
// aFile's own tests, so the CLI's type check stops at this boundary.

export function toBase64url(bytes: Uint8Array): string;
export function fromBase64url(text: string): Uint8Array;
export function newKey(): string;
export function sha256Hex(bytes: Uint8Array): Promise<string>;
export function newReceiveKeys(): Promise<{ public: string; private: string }>;
export function fingerprint(publicKey: string): Promise<string>;
export function sealToReceiveKey(publicKey: string, bytes: Uint8Array): Promise<string>;
export function wrapItemKey(agentKey: string, itemKey: Uint8Array): Promise<string>;
export function itemKeyOf(item: { wrap: string; wrapped_key: string }, keys: { agentKey?: string; receivePrivate?: string; receivePublic?: string }): Promise<Uint8Array>;
export function sealMeta(itemKey: Uint8Array, meta: unknown): Promise<string>;
export function openMeta(itemKey: Uint8Array, sealedMeta: string): Promise<any>;
export function sealContent(itemKey: Uint8Array, bytes: Uint8Array): Promise<Uint8Array>;
export function openContent(itemKey: Uint8Array, sealedBytes: Uint8Array): Promise<Uint8Array>;
export function sealItem(agentKey: string, meta: unknown, bytes: Uint8Array): Promise<{ itemKey: Uint8Array; wrap: "agent"; wrapped_key: string; meta: string; content: Uint8Array }>;
export function sealForReceiver(receivePublic: string, meta: unknown, bytes: Uint8Array): Promise<{ wrap: "receive"; wrapped_key: string; meta: string; content: Uint8Array }>;
export function sealShare(meta: unknown, bytes: Uint8Array): Promise<{ key: string; meta: string; content: Uint8Array }>;
export const ITEM_TYPE: string;
export function frameItem(fields: Record<string, unknown>, content: Uint8Array): Uint8Array;
export function unframeItem(bytes: Uint8Array): { fields: any; content: Uint8Array };
export function openShare(key: string, sealedMeta: string, sealedBytes?: Uint8Array): Promise<{ meta: any; content: Uint8Array | undefined }>;
