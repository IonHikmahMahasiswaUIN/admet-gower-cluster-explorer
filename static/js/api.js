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
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
  return filename;
}
