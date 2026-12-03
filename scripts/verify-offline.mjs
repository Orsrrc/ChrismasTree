import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const browserName = process.env.BROWSER_NAME || 'chrome';
const forceNoSimd = process.env.FORCE_NOSIMD === '1';
const forceCpu = process.env.FORCE_CPU === '1';
const viewportWidth = Number(process.env.VIEWPORT_WIDTH || 1057);
const viewportHeight = Number(process.env.VIEWPORT_HEIGHT || 706);
const browser = process.env.BROWSER_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'tree-offline-'));
const child = spawn(browser, [
  '--headless=new', '--remote-debugging-port=0', '--remote-allow-origins=*',
  `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
  '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
  '--enable-unsafe-swiftshader', 'about:blank'
], { stdio: 'ignore' });

let ws;
try {
  const portFile = path.join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 200 && !fs.existsSync(portFile); i++) await delay(50);
  if (!fs.existsSync(portFile)) throw new Error(`Cannot start browser: ${browser}`);
  const port = fs.readFileSync(portFile, 'utf8').split(/\r?\n/)[0];

  let targets;
  for (let i = 0; i < 100; i++) {
    try {
      targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      if (targets.find(target => target.type === 'page')) break;
    } catch {}
    await delay(50);
  }

  ws = new WebSocket(targets.find(target => target.type === 'page').webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });

  let id = 0;
  const pending = new Map();
  const errors = [], consoleMessages = [], requests = [], failures = [];
  ws.addEventListener('message', event => {
    const message = JSON.parse(event.data);
    if (message.id) {
      const item = pending.get(message.id);
      if (item) {
        pending.delete(message.id);
        message.error ? item.reject(message.error) : item.resolve(message.result);
      }
    } else if (message.method === 'Runtime.exceptionThrown') {
      errors.push(message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text);
    } else if (message.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(message.params.type)) {
      consoleMessages.push(message.params.args.map(arg => arg.value || arg.description).join(' '));
    } else if (message.method === 'Network.requestWillBeSent') {
      requests.push(message.params.request.url);
    } else if (message.method === 'Network.loadingFailed') {
      failures.push(message.params.errorText);
    }
  });

  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const requestId = ++id;
    pending.set(requestId, { resolve, reject });
    ws.send(JSON.stringify({ id: requestId, method, params }));
  });

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', {
    width: viewportWidth, height: viewportHeight, deviceScaleFactor: 1, mobile: false
  });
  await send('Network.enable');
  await send('Network.emulateNetworkConditions', {
    offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0
  });
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `
    ${forceCpu ? `
      if (typeof OffscreenCanvas === 'function') {
        const originalGetContext = OffscreenCanvas.prototype.getContext;
        let failedGpuContexts = 0;
        OffscreenCanvas.prototype.getContext = function(type, ...args) {
          const isWebGl = type === 'webgl' || type === 'webgl2' || type === 'experimental-webgl';
          // MediaPipe tries WebGL2 then WebGL1 for the first (GPU) creation.
          // Fail only those two calls, then let the CPU retry initialize.
          if (isWebGl && failedGpuContexts++ < 2) return null;
          return originalGetContext.call(this, type, ...args);
        };
      }
    ` : ''}
    ${forceNoSimd ? `
      const originalInstantiate = WebAssembly.instantiate;
      WebAssembly.instantiate = function(input, ...args) {
        if (input && input.byteLength === 31 && input[3] === 109) {
          return Promise.reject(new Error('SIMD disabled for fallback verification'));
        }
        return originalInstantiate.call(this, input, ...args);
      };
    ` : ''}
    window.__longTasks=[];
    try {
      new PerformanceObserver(list => {
        for (const entry of list.getEntries()) window.__longTasks.push({
          start: Math.round(entry.startTime), duration: Math.round(entry.duration)
        });
      }).observe({ type: 'longtask', buffered: true });
    } catch {}
  ` });

  const started = performance.now();
  await send('Page.navigate', { url: `file:///${path.join(root, 'index.html').replace(/\\/g, '/')}` });
  let ready = false;
  for (let i = 0; i < 240; i++) {
    await delay(250);
    const response = await send('Runtime.evaluate', {
      expression: `({
        status: document.getElementById('status-msg')?.textContent || '',
        notice: document.getElementById('notice')?.classList.contains('visible') || false
      })`,
      returnByValue: true
    });
    const value = response.result.value;
    if (value && (value.status.includes('系统就绪') || value.notice)) {
      ready = value.status.includes('系统就绪');
      break;
    }
  }
  await delay(1000);

  const result = await send('Runtime.evaluate', {
    expression: `({
      secure: isSecureContext,
      status: document.getElementById('status-msg')?.textContent,
      loading: document.getElementById('loading')?.style.display,
      diagnostics: window.ChristmasTree?.getDiagnostics(),
      layout: (() => {
        const wrapper = document.getElementById('canvas-wrapper').getBoundingClientRect();
        const canvas = document.querySelector('#canvas-container canvas')?.getBoundingClientRect();
        const ui = document.getElementById('ui-layer').getBoundingClientRect();
        const preview = document.getElementById('video-container').getBoundingClientRect();
        const video = document.getElementById('input-video');
        return {
          viewport: [innerWidth, innerHeight],
          wrapper: [wrapper.left, wrapper.top, wrapper.width, wrapper.height],
          canvas: canvas ? [canvas.left, canvas.top, canvas.width, canvas.height] : null,
          fullViewport: Math.abs(wrapper.left) < 1 && Math.abs(wrapper.top) < 1 &&
            Math.abs(wrapper.width - innerWidth) < 1 && Math.abs(wrapper.height - innerHeight) < 1,
          uiWithinViewport: ui.left >= 0 && ui.top >= 0 && ui.right <= innerWidth && ui.bottom <= innerHeight,
          previewMatchesCamera: video.videoWidth > 0 &&
            Math.abs(preview.width / preview.height - video.videoWidth / video.videoHeight) < 0.02,
          removedTechnicalCopy: !document.body.innerText.includes('所有模型与运行库均已内置')
        };
      })(),
      longTasks: window.__longTasks,
      resources: performance.getEntriesByType('resource').map(entry => entry.name)
    })`,
    returnByValue: true
  });

  fs.mkdirSync(path.join(root, 'artifacts'), { recursive: true });
  const screenshot = await send('Page.captureScreenshot', { format: 'png' });
  const screenshotPath = path.join(root, 'artifacts', `offline-${browserName}.png`);
  fs.writeFileSync(screenshotPath, Buffer.from(screenshot.data, 'base64'));
  const externalRequests = requests.filter(url => /^https?:/.test(url));
  console.log(JSON.stringify({
    browser: browserName,
    camera: 'Chromium fake camera with automatic permission',
    networkMode: 'offline',
    forceNoSimd,
    forceCpu,
    ready,
    elapsedMs: Math.round(performance.now() - started),
    page: result.result.value,
    externalRequests,
    requestCount: requests.length,
    failures,
    errors,
    consoleMessages,
    screenshot: path.relative(root, screenshotPath)
  }, null, 2));

  const layout = result.result.value?.layout;
  if (!ready || externalRequests.length || errors.length ||
      !layout?.fullViewport || !layout?.uiWithinViewport || !layout?.previewMatchesCamera || !layout?.removedTechnicalCopy ||
      (forceNoSimd && result.result.value?.diagnostics?.wasmVariant !== 'vision_wasm_nosimd_internal') ||
      (forceCpu && result.result.value?.diagnostics?.delegate !== 'CPU')) {
    process.exitCode = 1;
  }
} finally {
  if (ws) ws.close();
  child.kill();
  await delay(500);
  const safeTempRoot = path.resolve(os.tmpdir());
  const safeProfile = path.resolve(profile);
  if (safeProfile.startsWith(safeTempRoot + path.sep) && path.basename(safeProfile).startsWith('tree-offline-')) {
    try { fs.rmSync(safeProfile, { recursive: true, force: true }); } catch {}
  }
}
