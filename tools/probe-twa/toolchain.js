#!/usr/bin/env node
'use strict';
// tools/probe-twa/toolchain.js — finds the JDK tools and the Android build-tools that the probe-twa scripts shell out to,
// and fails with an install hint when they are absent. Glue (IO on purpose): the logic they feed is in assetlinks.js.
//
// Search order for each tool: explicit env var, JAVA_HOME / ANDROID_HOME / ANDROID_SDK_ROOT, the paths bubblewrap saved in
// ~/.bubblewrap/config.json (jdkPath, androidSdkPath), then PATH. Nothing is installed or configured here.
//
// CLI: node toolchain.js keytool | java | apksigner-jar   prints the path; exit 3 with a hint when it is missing.

const nodeFs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { parseApksignerCerts, parseKeytoolSha256 } = require('./assetlinks.js');

const INSTALL_HINT = [
  'The Android toolchain is not installed. The APK build needs:',
  '  - JDK 17 (keytool, java)',
  '  - Android SDK command-line tools + build-tools (apksigner)',
  '  - bubblewrap:  npm i -g @bubblewrap/cli',
  'bubblewrap offers to download its own JDK 17 and Android SDK into ~/.bubblewrap on first run (about 1 GB);',
  'after that this script finds them through ~/.bubblewrap/config.json. Or set JAVA_HOME and ANDROID_HOME.'
].join('\n');

class ToolMissing extends Error {
  constructor(what) {
    super(`${what} not found.\n${INSTALL_HINT}`);
    this.name = 'ToolMissing';
  }
}

const defaults = () => ({ env: process.env, homedir: os.homedir(), platform: process.platform, fs: nodeFs });
const ctxOf = (ctx) => Object.assign(defaults(), ctx);
const exe = (name, platform) => (platform === 'win32' ? name + '.exe' : name);
const isFile = (fs, p) => { try { return fs.statSync(p).isFile(); } catch (_) { return false; } };

function bubblewrapConfig({ homedir, fs }) {
  try { return JSON.parse(fs.readFileSync(path.join(homedir, '.bubblewrap', 'config.json'), 'utf8')); } catch (_) { return {}; }
}

function onPath(file, { env, fs }) {
  const dirs = String(env.PATH || env.Path || '').split(path.delimiter).filter(Boolean);
  for (const d of dirs) { const p = path.join(d, file); if (isFile(fs, p)) return p; }
  return null;
}

// A JDK tool: keytool or java. Returns an absolute path, or null.
function findJdkTool(name, ctx) {
  const c = ctxOf(ctx);
  const homes = [c.env.JAVA_HOME, bubblewrapConfig(c).jdkPath].filter(Boolean);
  for (const home of homes) {
    for (const root of [home, path.join(home, 'Contents', 'Home')]) {
      const p = path.join(root, 'bin', exe(name, c.platform));
      if (isFile(c.fs, p)) return p;
    }
  }
  return onPath(exe(name, c.platform), c);
}

function versionParts(v) { return v.split('.').map((n) => parseInt(n, 10) || 0); }
function byVersionDesc(a, b) {
  const x = versionParts(a); const y = versionParts(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (y[i] || 0) - (x[i] || 0); if (d) return d; }
  return 0;
}

// apksigner.jar from the newest Android build-tools. Run it with `java -jar`: apksigner.bat cannot be spawned directly on Windows.
function findApksignerJar(ctx) {
  const c = ctxOf(ctx);
  if (c.env.APKSIGNER_JAR && isFile(c.fs, c.env.APKSIGNER_JAR)) return c.env.APKSIGNER_JAR;
  const roots = [c.env.ANDROID_HOME, c.env.ANDROID_SDK_ROOT, bubblewrapConfig(c).androidSdkPath].filter(Boolean);
  for (const root of roots) {
    const bt = path.join(root, 'build-tools');
    let versions = [];
    try { versions = c.fs.readdirSync(bt); } catch (_) { continue; }
    for (const v of versions.sort(byVersionDesc)) {
      const jar = path.join(bt, v, 'lib', 'apksigner.jar');
      if (isFile(c.fs, jar)) return jar;
    }
  }
  return null;
}

function need(found, what) {
  if (!found) throw new ToolMissing(what);
  return found;
}

function run(cmd, args, what) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  if (r.error) throw new Error(`${what} could not start: ${r.error.message}`);
  if (r.status !== 0) throw new Error(`${what} failed (exit ${r.status}): ${(r.stderr || r.stdout || '').trim()}`);
  return r.stdout;
}

// SHA-256 of every signer certificate of a signed APK, via apksigner (authoritative: this is what Chrome compares).
function apkCertFingerprints(apkPath, ctx) {
  const c = ctxOf(ctx);
  const java = need(findJdkTool('java', c), 'java');
  const jar = need(findApksignerJar(c), 'apksigner.jar (Android build-tools)');
  const out = run(java, ['-jar', jar, 'verify', '--print-certs', apkPath], 'apksigner verify');
  const fps = parseApksignerCerts(out);
  if (fps.length === 0) throw new Error(`apksigner printed no signer certificate for ${apkPath}`);
  return fps;
}

// SHA-256 of the certificate for `alias` in a keystore. The store password is read from the named env var, never from a file.
function keystoreFingerprint(keystore, alias, passwordEnvVar, ctx) {
  const c = ctxOf(ctx);
  if (!c.env[passwordEnvVar]) throw new Error(`set ${passwordEnvVar} (the keystore password) in the shell`);
  const keytool = need(findJdkTool('keytool', c), 'keytool');
  const args = ['-list', '-v', '-keystore', keystore, '-alias', alias, '-storepass:env', passwordEnvVar];
  const fp = parseKeytoolSha256(run(keytool, args, 'keytool -list'));
  if (!fp) throw new Error(`keytool printed no SHA256 fingerprint for alias "${alias}" in ${keystore}`);
  return fp;
}

module.exports = { ToolMissing, INSTALL_HINT, findJdkTool, findApksignerJar, apkCertFingerprints, keystoreFingerprint };

if (require.main === module) {
  const what = process.argv[2];
  const finders = {
    keytool: () => findJdkTool('keytool'),
    java: () => findJdkTool('java'),
    'apksigner-jar': () => findApksignerJar()
  };
  if (!finders[what]) {
    process.stderr.write('usage: node toolchain.js keytool | java | apksigner-jar\n');
    process.exit(2);
  }
  const found = finders[what]();
  if (!found) { process.stderr.write(new ToolMissing(what).message + '\n'); process.exit(3); }
  process.stdout.write(found + '\n');
}
