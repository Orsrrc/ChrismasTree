/* Decode embedded local binaries only when MediaPipe requests them. */
(() => {
  function take(name) {
    const encoded = window[name];
    if (typeof encoded !== 'string') return null;
    const binary = atob(encoded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    delete window[name];
    return bytes;
  }

  function takeUrl(name, mimeType) {
    const bytes = take(name);
    return bytes ? URL.createObjectURL(new Blob([bytes], { type: mimeType })) : null;
  }

  window.ChristmasTreeOffline = Object.freeze({ take, takeUrl });
})();
