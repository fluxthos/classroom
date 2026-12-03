'use strict';
// tools/twa-build/twa-config.js — turns twa.config.json into one bubblewrap twa-manifest.json per variant.
// Pure: the environment and home directory are arguments. Tests: tests/probe-twa-config.test.js.
//
// Everything except packageId, name and launcherName comes from config.manifest. The probe variants share all of it, so a
// difference in how the board treats two probe APKs is attributable to the package id. A variant that wraps another page
// (the canvas) lists the fields it changes (start URL, scope, icon, colours) in its own "manifest" object.

const os = require('node:os');
const path = require('node:path');
const { PACKAGE_ID } = require('./assetlinks.js');

const DEFAULT_KEYSTORE = ['.classroom-probe-keys', 'probe-twa.jks'];

// Keystore location, outside the repository: PROBE_TWA_KEYSTORE, else <home>/.classroom-probe-keys/probe-twa.jks.
function resolveKeystorePath({ env = process.env, homedir = os.homedir() } = {}) {
  return env.PROBE_TWA_KEYSTORE ? path.resolve(env.PROBE_TWA_KEYSTORE) : path.join(homedir, ...DEFAULT_KEYSTORE);
}

function findVariant(config, variantId) {
  const variant = config.variants.find((v) => v.id === variantId);
  if (!variant) throw new Error(`unknown variant "${variantId}" (have: ${config.variants.map((v) => v.id).join(', ')})`);
  for (const field of ['packageId', 'name', 'launcherName']) {
    if (typeof variant[field] !== 'string' || variant[field] === '') throw new Error(`variant "${variantId}" has no ${field}`);
  }
  if (!PACKAGE_ID.test(variant.packageId)) throw new Error(`variant "${variantId}": not a package id: ${variant.packageId}`);
  return variant;
}

// -> the twa-manifest.json object bubblewrap reads (fields as in @bubblewrap/core TwaManifestJson).
function buildTwaManifest(config, variantId, { env, homedir } = {}) {
  const variant = findVariant(config, variantId);
  return Object.assign({}, config.manifest, variant.manifest, {
    packageId: variant.packageId,
    name: variant.name,
    launcherName: variant.launcherName,
    signingKey: { path: resolveKeystorePath({ env, homedir }), alias: config.signingKeyAlias },
    generatorApp: 'classroom-probe-twa'
  });
}

module.exports = { resolveKeystorePath, buildTwaManifest };
