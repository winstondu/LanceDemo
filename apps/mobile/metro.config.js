// Expo's default Metro config already understands npm workspaces (packages/shared is bundled from source).
const { getDefaultConfig } = require("expo/metro-config");

const config = getDefaultConfig(__dirname);
// The QR decoder (src/features/access/admin/qr-decoder.web.ts) ships its WebAssembly module with the app.
config.resolver.assetExts.push("wasm");

module.exports = config;
