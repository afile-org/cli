// Types for the aFile modules the CLI reaches through core.js. Those modules are plain
// JavaScript checked by aFile's own tests, so the CLI's type check stops at this boundary.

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

export class ServerError extends Error {
  status: number;
  code: string;
}
type Lookup = { fetcher?: typeof fetch };
export function discover(origin: string, options?: Lookup): Promise<any>;
export function getPublicDirectory(origin: string, options?: Lookup): Promise<any>;
export function privateSaveLink(origin: string, detailType: string, options?: Lookup): Promise<string>;
export function privateWebsiteFormLink(origin: string, options?: Lookup): Promise<{ private_form_url: string }>;
export function privateOwnerSetupLink(origin: string, options?: Lookup): Promise<{ owner_setup_url: string }>;
export function assistantInstructions(origin?: string, options?: Lookup): Promise<string>;
type Expected = { operation: string; orderId?: string } | undefined;
export interface Server {
  requestSetup(options: { idempotencyKey?: string }): Promise<any>;
  requestSave(options: { detailType: string; idempotencyKey?: string }): Promise<any>;
  requestOrderStatus(options: { recipient: string; orderId: string; idempotencyKey?: string }): Promise<any>;
  requestAddress(options: { recipient: string; orderId: string; reference?: string; idempotencyKey?: string }): Promise<any>;
  status(id: string, expected?: Expected): Promise<any>;
  cancel(id: string, expected?: Expected): Promise<any>;
  disconnect(id: string): Promise<{ state: "disconnected" }>;
}
export function connectServer(origin: string, options: { accessToken: string; fetcher?: typeof fetch }): Promise<Server>;

export function validateAgentName(name: string): string;
export function loopbackCallback(address: string): URL;
export function login(
  origin: string,
  options: { name?: string; file?: string; clientId?: string; redirectUri?: string; showURL: (url: string) => void; fetcher?: typeof fetch; timeout?: number },
): Promise<any>;
export function readCredential(file: string, origin: string): Promise<any>;
export function saveCredential(file: string, grant: any, previous?: any): Promise<void>;
export function usableCredential(file: string, origin: string, options?: any): Promise<any>;
export function clearDisconnectedCredential(file: string, session: any, options?: { requireSameToken?: boolean }): Promise<boolean>;
export function registerServerTools(mcp: any, use: (action: (server: Server) => Promise<any>) => Promise<any>, options?: Record<string, unknown>): void;
export const detailTypes: readonly string[];
