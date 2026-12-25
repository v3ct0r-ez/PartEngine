// electron-builder afterPack hook: verify what is actually in the package.
// Release 1.0.0 once shipped WITHOUT our embedded-postgres patch although CI
// was green, because the packaged copy came from somewhere else.
const fs = require('node:fs');
const path = require('node:path');

const PATCHED = ['node_modules/embedded-postgres/dist/index.js'];

module.exports = async function afterPack(context) {
  const app = path.join(context.appOutDir, 'resources', 'app');
  for (const file of PATCHED) {
    if (!fs.readFileSync(path.join(app, file), 'utf8').includes('PartEngine patch')) {
      throw new Error(`${file} was packaged without its pnpm patch (see patches/)`);
    }
  }
  console.log(`  ✓ patched modules verified (${PATCHED.length})`);
};
