// Metro for an app that sits outside the repo's npm workspaces (T-0541).
//
// The app imports the shared API contract (`@made-of/contract`, a
// `file:../../packages/contract` link). Metro follows the symlink to the
// real files under the repo's packages/, so that folder has to be watched.
// Those files import `zod`; the repo root's node_modules is empty on the
// host (the Next app's deps live in a Docker volume), so modules fall back
// to this app's node_modules, where zod is installed.
const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const projectRoot = __dirname;
const packagesRoot = path.resolve(projectRoot, '../../packages');

const config = getDefaultConfig(projectRoot);

config.watchFolders = [...(config.watchFolders ?? []), packagesRoot];
config.resolver.nodeModulesPaths = [path.resolve(projectRoot, 'node_modules')];

module.exports = config;
