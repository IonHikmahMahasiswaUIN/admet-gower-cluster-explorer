/** Small fetch wrapper for the FastAPI backend. */

async function handleJson(res) {
  const contentType = res.headers.get('content-type') || '';
  let data = null;
  if (contentType.includes('application/json')) {
    data = await res.json().catch(() => null);
  }
  if (!res.ok) {
    const detail = data && data.detail !== undefined ? data.detail : null;
    let message;
    if (typeof detail === 'string') message = detail;
    else if (detail && typeof detail === 'object' && detail.message) message = detail.message;
    else message = `Request failed (${res.status})`;
    const err = new Error(message);
    err.status = res.status;
    err.detail = detail;
    err.data = data;
    throw err;
  }
  return data;
}

export async function apiGet(path) {
  const res = await fetch(path, { headers: { Accept: 'application/json' } });
  return handleJson(res);
}

export async function apiPost(path, body) {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
  return handleJson(res);
}

export async function apiUpload(path, file) {
  const form = new FormData();
  form.append('file', file);
  const res = await fetch(path, { method: 'POST', body: form, headers: { Accept: 'application/json' } });
  return handleJson(res);
}

// ------------------------------------------------------------- Save As bridge
// In the desktop app (pywebview) the export bytes are handed to a native Save As
// dialog exposed by desktop.py. In a normal browser the anchor download stays.

function desktopSaveApi() {
  return window.pywebview && window.pywebview.api && typeof window.pywebview.api.save_file === 'function'
    ? window.pywebview.api
    : null;
}

function waitForDesktopApi(timeout = 5000) {
  return new Promise((resolve) => {
    const start = Date.now();
    const check = () => {
      if (desktopSaveApi()) { resolve(true); return; }
      if (Date.now() - start >= timeout) { resolve(false); return; }
      setTimeout(check, 60);
    };
    if (window.pywebview && typeof window.pywebview === 'object') {
      document.addEventListener('pywebviewready', () => resolve(true), { once: true });
    }
    check();
  });
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(reader.error || new Error('Could not read export data.'));
    reader.readAsDataURL(blob);
  });
}

function browserDownload(filename, blob) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}

/**
 * Save an exported file. Returns { filename, cancelled, path }.
 * Desktop: native Save As dialog. Browser: normal download.
 */
export async function saveFile(filename, blob) {
  if (typeof window !== 'undefined' && window.pywebview) {
    let api = desktopSaveApi();
    if (!api) {
      await waitForDesktopApi();
      api = desktopSaveApi();
    }
    if (api) {
      const dataBase64 = await blobToBase64(blob);
      const result = await api.save_file(filename, dataBase64);
      if (!result || result.ok !== true) {
        if (result && result.cancelled) return { filename, cancelled: true, path: null };
        throw new Error((result && result.error) || 'The file could not be saved.');
      }
      return { filename, cancelled: false, path: result.path || filename };
    }
  }
  browserDownload(filename, blob);
  return { filename, cancelled: false, path: null };
}

export async function apiDownload(path, body) {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
  if (!res.ok) {
    let message = `Export failed (${res.status})`;
    try {
      const data = await res.json();
      if (typeof data.detail === 'string') message = data.detail;
      else if (data.detail && data.detail.message) message = data.detail.message;
    } catch { /* keep default */ }
    throw new Error(message);
  }
  const blob = await res.blob();
  const disposition = res.headers.get('Content-Disposition') || '';
  const match = /filename="?([^";]+)"?/i.exec(disposition);
  const filename = match ? match[1] : 'export.xlsx';
  return saveFile(filename, blob);
}
