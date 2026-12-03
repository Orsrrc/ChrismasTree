import { cp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const releaseRoot = path.resolve(root, 'release');
const target = path.resolve(releaseRoot, 'ChristmasTree-Offline');
if (path.dirname(target) !== releaseRoot || path.basename(target) !== 'ChristmasTree-Offline') {
  throw new Error('Refusing to clean an unexpected package path.');
}
await rm(target, { recursive: true, force: true });
await mkdir(target, { recursive: true });

for (const file of ['index.html', 'README.md', 'THIRD_PARTY_NOTICES.md', 'package.json', 'package-lock.json', '.gitignore']) {
  await cp(path.join(root, file), path.join(target, file));
}
for (const directory of ['src', 'scripts', 'tests', 'vendor']) {
  await cp(path.join(root, directory), path.join(target, directory), { recursive: true });
}

async function walk(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await walk(absolute));
    else if (entry.isFile()) files.push(absolute);
  }
  return files;
}

const files = (await walk(target)).sort();
const manifestFiles = [];
let totalBytes = 0;
for (const file of files) {
  const bytes = await readFile(file);
  totalBytes += bytes.byteLength;
  manifestFiles.push({
    path: path.relative(target, file).replace(/\\/g, '/'),
    bytes: bytes.byteLength,
    sha256: createHash('sha256').update(bytes).digest('hex')
  });
}

const manifest = {
  name: 'Magic Christmas Tree Offline',
  version: JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')).version,
  runtimeRequiresNetwork: false,
  entry: 'index.html',
  totalBytes,
  files: manifestFiles
};
await writeFile(path.join(target, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
const result = await stat(path.join(target, 'index.html'));
if (!result.isFile()) throw new Error('Packaged entry point is missing.');
console.log(JSON.stringify({ packageDirectory: target, fileCount: manifestFiles.length, totalBytes }, null, 2));
