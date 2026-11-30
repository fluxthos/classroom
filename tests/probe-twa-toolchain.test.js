// tests/probe-twa-toolchain.test.js — probe-apk-twa: tools/probe-twa/toolchain.js finds keytool, java and apksigner.jar
// from env vars, bubblewrap's saved config, or PATH, and says so when they are absent (the build machine may have none).
// Offline: fake directories in os.tmpdir(); nothing is executed.
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const TC = require('../tools/probe-twa/toolchain.js');

describe('probe-apk-twa: toolchain discovery', () => {
  let root;
  const touch = (...parts) => { const p = path.join(root, ...parts); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, ''); return p; };
  before(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'probe-twa-tc-')); });
  after(() => fs.rmSync(root, { recursive: true, force: true }));

  it('JAVA_HOME wins; keytool gets the .exe suffix on Windows only', () => {
    const keytool = touch('jdk', 'bin', 'keytool');
    const keytoolExe = touch('jdkw', 'bin', 'keytool.exe');
    assert.equal(TC.findJdkTool('keytool', { env: { JAVA_HOME: path.join(root, 'jdk') }, homedir: root, platform: 'linux' }), keytool);
    assert.equal(TC.findJdkTool('keytool', { env: { JAVA_HOME: path.join(root, 'jdkw') }, homedir: root, platform: 'win32' }), keytoolExe);
  });

  it('falls back to the paths bubblewrap saved in ~/.bubblewrap/config.json', () => {
    const java = touch('bw-jdk', 'bin', 'java');
    const jar = touch('bw-sdk', 'build-tools', '34.0.0', 'lib', 'apksigner.jar');
    touch('home', '.bubblewrap', 'config.json');
    fs.writeFileSync(path.join(root, 'home', '.bubblewrap', 'config.json'),
      JSON.stringify({ jdkPath: path.join(root, 'bw-jdk'), androidSdkPath: path.join(root, 'bw-sdk') }));
    const ctx = { env: {}, homedir: path.join(root, 'home'), platform: 'linux' };
    assert.equal(TC.findJdkTool('java', ctx), java);
    assert.equal(TC.findApksignerJar(ctx), jar);
  });

  it('picks the newest build-tools by number (9.0.0 is older than 34.0.0)', () => {
    for (const v of ['9.0.0', '33.0.2', '34.0.0']) touch('sdk', 'build-tools', v, 'lib', 'apksigner.jar');
    const newest = path.join(root, 'sdk', 'build-tools', '34.0.0', 'lib', 'apksigner.jar');
    assert.equal(TC.findApksignerJar({ env: { ANDROID_HOME: path.join(root, 'sdk') }, homedir: root, platform: 'linux' }), newest);
  });

  it('finds a tool on PATH', () => {
    const java = touch('bin', 'java');
    assert.equal(TC.findJdkTool('java', { env: { PATH: path.join(root, 'bin') }, homedir: root, platform: 'linux' }), java);
  });

  it('returns null, not a guess, when nothing is installed', () => {
    const none = { env: {}, homedir: path.join(root, 'nobody'), platform: 'linux' };
    assert.equal(TC.findJdkTool('keytool', none), null);
    assert.equal(TC.findApksignerJar(none), null);
  });

  it('the missing-tool error names the tool and what to install', () => {
    const e = new TC.ToolMissing('keytool');
    assert.match(e.message, /keytool not found/);
    assert.match(e.message, /JDK 17/);
    assert.match(e.message, /bubblewrap/);
  });
});
