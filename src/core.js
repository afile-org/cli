// The part of aFile this CLI shares with aFile's server, its share and receive pages and the
// protocol: the encryption. It lives in cli/core, copied from aFile's own server, so cli/ stands
// on its own.

export * from "../core/src/agent-crypto.js";
