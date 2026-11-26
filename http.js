export const json = (body, status = 200, extra = {}) => Response.json(body, {
  status,
  headers: { 'Cache-Control': 'no-store', ...extra },
});

export const sameOrigin = (request, url) => !request.headers.get('Origin') || request.headers.get('Origin') === url.origin;

export const likePattern = (query) => `%${query.replace(/[\\%_]/g, '\\$&')}%`;

export function cookieValue(request, name) {
  for (const part of (request.headers.get('Cookie') || '').split(';')) {
    const [key, ...value] = part.trim().split('=');
    if (key === name) return value.join('=');
  }
  return '';
}

export function toBase64Url(bytes) {
  let binary = '';
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromBase64Url(value) {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((value.length + 3) % 4);
  return Uint8Array.from(atob(padded), (char) => char.charCodeAt(0));
}

export function equalBytes(left, right) {
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let i = 0; i < left.length; i += 1) diff |= left[i] ^ right[i];
  return diff === 0;
}

export async function hmacBytes(value, secret) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(value)));
}

export async function readBytes(request, limit) {
  const length = Number(request.headers.get('Content-Length'));
  if (Number.isFinite(length) && length > limit) return null;
  if (!request.body) return new Uint8Array(0);
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) { await reader.cancel(); return null; }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes;
}

export async function readText(request, limit) {
  const bytes = await readBytes(request, limit);
  return bytes === null ? null : new TextDecoder().decode(bytes);
}

export async function readJson(request, limit, { large = 'Request body is too large.', invalid = 'Invalid JSON request.' } = {}) {
  const text = await readText(request, limit);
  if (text === null) return { error: json({ error: large }, 413) };
  try { return { value: JSON.parse(text) }; }
  catch { return { error: json({ error: invalid }, 400) }; }
}
