// electron-builder afterPack hook: verify what is actually in the package.
// Release 1.0.0 once shipped WITHOUT our embedded-postgres patch although CI
// was green, because the packaged copy came from somewhere else.
const fs = require('node:fs');
const path = require('node:path');
const sources = require('./sources.cjs');

const PATCHED = ['node_modules/embedded-postgres/dist/index.js'];

module.exports = async function afterPack(context) {
  const app = path.join(context.appOutDir, 'resources', 'app');
  for (const file of PATCHED) {
    if (!fs.readFileSync(path.join(app, file), 'utf8').includes('PartEngine patch')) {
      throw new Error(`${file} was packaged without its pnpm patch (see patches/)`);
    }
  }
  // The installer templates come from app-builder-lib itself, also patched.
  const lib = path.dirname(require.resolve('app-builder-lib/package.json', { paths: [process.cwd(), __dirname] }));
  for (const file of ['multiUser.nsh', 'installSection.nsh', 'include/extractAppPackage.nsh']) {
    if (!fs.readFileSync(path.join(lib, 'templates', 'nsis', file), 'utf8').includes('PartEngine patch')) {
      throw new Error(`app-builder-lib ${file} is missing its pnpm patch (see patches/)`);
    }
  }
  // The releases are public, the code is not: up to 1.0.5 the API sources were inside.
  const leaked = sources.find(path.join(context.appOutDir, 'resources'));
  if (leaked.length) throw new Error(`source files in the package:\n  ${leaked.slice(0, 10).join('\n  ')}`);
  console.log('  ✓ no source files in the package');
  console.log('  ✓ pnpm patches verified in the package and installer templates');
};
