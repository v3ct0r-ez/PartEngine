// Finds our own source files in a folder that is about to be shipped: TypeScript
// (type declarations included), source maps and .env files. Third-party packages
// are left alone, except for @partengine/*.
const fs = require('node:fs');
const path = require('node:path');

const SOURCE = /\.(ts|tsx|mts|cts|map|tsbuildinfo)$|^\.env/;

function find(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'node_modules') find(full, out);
      else if (fs.existsSync(path.join(full, '@partengine'))) find(path.join(full, '@partengine'), out);
    } else if (SOURCE.test(entry.name)) out.push(full);
  }
  return out;
}

module.exports = { find };
