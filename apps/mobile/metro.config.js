const { getDefaultConfig } = require("expo/metro-config");

// Expo automatically discovers pnpm workspaces and resolves linked packages.
module.exports = getDefaultConfig(__dirname);
