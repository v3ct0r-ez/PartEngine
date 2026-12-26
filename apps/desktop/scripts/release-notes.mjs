// Extracts one version's section from CHANGELOG.md into static/release-notes.md.
// electron-builder embeds that file in latest.yml, so installed apps can show
// "what's new" in the update notice; the release workflow also uses it as the
// GitHub release text. Usage: node release-notes.mjs [version]
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const desktop = join(dirname(fileURLToPath(import.meta.url)), '..');
const version = process.argv[2] || JSON.parse(readFileSync(join(desktop, 'package.json'), 'utf8')).version;
const lines = readFileSync(join(desktop, '..', '..', 'CHANGELOG.md'), 'utf8').split(/\r?\n/);

const start = lines.findIndex((l) => l.startsWith(`## [${version}]`));
if (start < 0) {
  console.error(`CHANGELOG.md has no "## [${version}]" section: add it before releasing.`);
  process.exit(1);
}
const rest = lines.slice(start + 1);
const end = rest.findIndex((l) => l.startsWith('## [') || /^\[[^\]]+\]: /.test(l));
const notes = (end < 0 ? rest : rest.slice(0, end)).join('\n').trim();
writeFileSync(join(desktop, 'static', 'release-notes.md'), notes + '\n');
console.log(`✓ release notes for ${version} (${notes.length} chars)`);
