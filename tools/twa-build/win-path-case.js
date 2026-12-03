'use strict';
// Preloaded into bubblewrap by build.sh (NODE_OPTIONS=--require ...). Windows only.
// Git Bash exports the search path as `PATH`. bubblewrap copies process.env into a plain object, then writes the JDK into a
// key named `Path` (value "<jdk>\bin;undefined") and hands both keys to its children. The child reads the broken `Path`,
// so `jarsigner` is "not recognized". Renaming the variable to `Path` up front leaves one key and bubblewrap's edit works.
if (process.platform === 'win32' && Object.prototype.hasOwnProperty.call(process.env, 'PATH')) {
  const value = process.env.PATH;
  delete process.env.PATH;
  process.env.Path = value;
}
