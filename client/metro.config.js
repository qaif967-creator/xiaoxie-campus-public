const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

const extraBlocks = [
  /[/\\]android[/\\].*/,
  /[/\\]dist-web[/\\].*/,
  /[/\\]test-results[/\\].*/,
  /[/\\]e2e[/\\].*/,
];

const existing = config.resolver.blockList;
const list = Array.isArray(existing) ? existing : existing ? [existing] : [];
config.resolver.blockList = [...list, ...extraBlocks];

module.exports = config;
