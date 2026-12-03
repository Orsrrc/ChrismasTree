import { build } from 'esbuild';
import { copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const vendor = path.join(root, 'vendor');
const mediaPipeVendor = path.join(vendor, 'mediapipe');
const mediaPipePackage = path.join(root, 'node_modules', '@mediapipe', 'tasks-vision');
const modelPath = path.join(mediaPipeVendor, 'hand_landmarker.task');
const modelUrl = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';
const expectedModelBytes = 7819105;
const expectedModelSha256 = 'fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1';
const expectedWasmSha256 = {
  vision_wasm_internal: '0431b3bacfcb26d91d800450216b305b9378f4e063d78c2e85a944aba432e0dd',
  vision_wasm_nosimd_internal: '737830aab48e77ff5e6c1826f15801cfb2d68dbb622b3b39c3d7528334b73f94'
};

await mkdir(mediaPipeVendor, { recursive: true });

async function exists(file) {
  try { await stat(file); return true; } catch { return false; }
}

if (!(await exists(modelPath))) {
  console.log('Downloading the hand model (build time only)...');
  const response = await fetch(modelUrl, { signal: AbortSignal.timeout(120000) });
  if (!response.ok) throw new Error(`Model download failed: HTTP ${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength !== expectedModelBytes) {
    throw new Error(`Unexpected model size: ${bytes.byteLength}; expected ${expectedModelBytes}`);
  }
  await writeFile(modelPath, bytes);
}

const modelBytes = await readFile(modelPath);
if (modelBytes.byteLength !== expectedModelBytes) {
  throw new Error(`Unexpected local model size: ${modelBytes.byteLength}; expected ${expectedModelBytes}`);
}
const modelSha256 = createHash('sha256').update(modelBytes).digest('hex');
if (modelSha256 !== expectedModelSha256) {
  throw new Error(`Unexpected model SHA-256: ${modelSha256}; expected ${expectedModelSha256}`);
}
console.log(`Model SHA-256 verified: ${modelSha256}`);

await build({
  entryPoints: [path.join(root, 'src', 'main.js')],
  outfile: path.join(vendor, 'app.js'),
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: ['chrome110', 'edge110'],
  minify: true,
  sourcemap: false,
  legalComments: 'eof'
});

await copyFile(path.join(root, 'src', 'offline-runtime.js'), path.join(vendor, 'offline-runtime.js'));
await copyFile(path.join(root, 'node_modules', 'three', 'LICENSE'), path.join(vendor, 'THREE-LICENSE.txt'));

for (const variant of ['internal', 'nosimd_internal']) {
  const base = `vision_wasm_${variant}`;
  const wasmGlobal = variant === 'internal' ? '__MP_WASM_INTERNAL__' : '__MP_WASM_NOSIMD__';
  const loaderGlobal = variant === 'internal' ? '__MP_LOADER_INTERNAL__' : '__MP_LOADER_NOSIMD__';
  const loaderBytes = await readFile(path.join(mediaPipePackage, 'wasm', `${base}.js`));
  await writeFile(path.join(mediaPipeVendor, `${base}.js`), loaderBytes);
  await copyFile(
    path.join(mediaPipePackage, 'wasm', `${base}.wasm`),
    path.join(mediaPipeVendor, `${base}.wasm`)
  );
  const wasmBytes = await readFile(path.join(mediaPipePackage, 'wasm', `${base}.wasm`));
  const wasmSha256 = createHash('sha256').update(wasmBytes).digest('hex');
  if (wasmSha256 !== expectedWasmSha256[base]) {
    throw new Error(`Unexpected ${base}.wasm SHA-256: ${wasmSha256}`);
  }
  await writeFile(
    path.join(mediaPipeVendor, `${base}.embedded.js`),
    `window.${loaderGlobal}=${JSON.stringify(loaderBytes.toString('base64'))};\n` +
    `window.${wasmGlobal}=${JSON.stringify(wasmBytes.toString('base64'))};\n`
  );
}

await writeFile(
  path.join(mediaPipeVendor, 'hand_landmarker.embedded.js'),
  `window.__MP_HAND_MODEL__=${JSON.stringify(modelBytes.toString('base64'))};\n`
);

console.log('Offline bundle generated in vendor/. Runtime pages require no network access.');
