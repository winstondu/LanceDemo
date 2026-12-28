// Expo's default Metro config already understands npm workspaces (packages/shared is bundled from source).
const { getDefaultConfig } = require("expo/metro-config");

module.exports = getDefaultConfig(__dirname);
