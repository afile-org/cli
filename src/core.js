// The parts of aVault this CLI shares with the SDK, the MCP adapter and the provider's pages.
// They live in cli/core, copied from aVault by scripts/split.mjs, so cli/ stands on its own.

export * from "../core/src/agent-crypto.js";
export {
  VaultError,
  assistantInstructions,
  connectVault,
  discover,
  getPublicDirectory,
  privateOwnerSetupLink,
  privateSaveLink,
  privateWebsiteFormLink,
} from "../core/src/agent.js";
export { validateAgentName } from "../core/src/authorization.js";
export { login, loopbackCallback } from "../core/src/host-login.js";
export { clearDisconnectedCredential, readCredential, saveCredential, usableCredential } from "../core/src/credentials.js";
export { registerVaultTools } from "../core/src/mcp-tools.js";
export { detailTypes } from "../core/src/wire.js";
