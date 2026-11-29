const noteQuery = 'SELECT id, title, content, version, updated_at, deleted_at FROM notes WHERE id = ?';
const IMAGE_LIMIT = 1_500_000;
const JWKS_TTL_MS = 5 * 60 * 1000;
let jwksCache = { url: '', expiresAt: 0, keys: [] };

const json = (body, status = 200, extra = {}) => Response.json(body, {
  status,
  headers: { 'Cache-Control': 'no-store', ...extra },
});
const sameOrigin = (request, url) => !request.headers.get('Origin') || request.headers.get('Origin') === url.origin;
const likePattern = (query) => `%${query.replace(/[\\%_]/g, '\\$&')}%`;
const fromBase64Url = (value) => Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((value.length + 3) % 4)), (c) => c.charCodeAt(0));

async function readBytes(request, limit) {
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

async function readJson(request, limit, { large = 'Request body is too large.', invalid = 'Invalid JSON request.' } = {}) {
  const bytes = await readBytes(request, limit);
  if (bytes === null) return { error: json({ error: large }, 413) };
  try { return { value: JSON.parse(new TextDecoder().decode(bytes)) }; }
  catch { return { error: json({ error: invalid }, 400) }; }
}

async function accessKey(teamDomain, kid, forceRefresh = false) {
  const certsUrl = `${teamDomain}/cdn-cgi/access/certs`;
  if (forceRefresh || jwksCache.url !== certsUrl || jwksCache.expiresAt < Date.now()) {
    const res = await fetch(certsUrl);
    if (!res.ok) return null;
    const data = await res.json();
    jwksCache = { url: certsUrl, expiresAt: Date.now() + JWKS_TTL_MS, keys: Array.isArray(data.keys) ? data.keys : [] };
  }
  const jwk = jwksCache.keys.find((k) => k.kid === kid);
  if (!jwk && !forceRefresh) return accessKey(teamDomain, kid, true);
  if (!jwk) return null;
  return crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
}

export async function verifyAccess(request, env, url) {
  if (env.DEV_BYPASS_ACCESS === '1' && (url.hostname === '127.0.0.1' || url.hostname === 'localhost')) return { ok: true };
  const teamDomain = (env.ACCESS_TEAM_DOMAIN || '').replace(/\/+$/, '');
  const aud = env.ACCESS_AUD || '';
  if (!teamDomain || !aud) return { ok: false, status: 503, error: 'Cloudflare Access is not configured.' };
  const token = request.headers.get('Cf-Access-Jwt-Assertion') || '';
  const parts = token.split('.');
  if (parts.length !== 3) return { ok: false, status: 401, error: 'Sign in required.' };
  try {
    const header = JSON.parse(new TextDecoder().decode(fromBase64Url(parts[0])));
    const payload = JSON.parse(new TextDecoder().decode(fromBase64Url(parts[1])));
    const now = Math.floor(Date.now() / 1000);
    const validAud = Array.isArray(payload.aud) ? payload.aud.includes(aud) : payload.aud === aud;
    if (header.alg !== 'RS256' || !header.kid || !validAud || payload.iss !== teamDomain || typeof payload.exp !== 'number' || payload.exp <= now || (typeof payload.nbf === 'number' && payload.nbf > now + 60)) {
      return { ok: false, status: 401, error: 'Sign in required.' };
    }
    const key = await accessKey(teamDomain, header.kid);
    if (!key) return { ok: false, status: 401, error: 'Sign in required.' };
    const valid = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, fromBase64Url(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
    return valid ? { ok: true } : { ok: false, status: 401, error: 'Sign in required.' };
  } catch {
    return { ok: false, status: 401, error: 'Sign in required.' };
  }
}

function imageType(bytes) {
  const starts = (sig) => sig.every((value, index) => bytes[index] === value);
  if (starts([137, 80, 78, 71, 13, 10, 26, 10])) return 'image/png';
  if (starts([255, 216, 255])) return 'image/jpeg';
  const text = new TextDecoder().decode(bytes.slice(0, 12));
  if (/^GIF8[79]a/.test(text)) return 'image/gif';
  if (text.startsWith('RIFF') && text.slice(8, 12) === 'WEBP') return 'image/webp';
  return null;
}

async function imageResponse(request, env, url) {
  if (url.pathname === '/api/images' && request.method === 'POST') {
    if (!sameOrigin(request, url)) return json({ error: 'Invalid origin.' }, 403);
    if (!request.body) return json({ error: 'Choose an image to upload.' }, 400);
    const bytes = await readBytes(request, IMAGE_LIMIT);
    if (bytes === null) return json({ error: 'Image is too large. Please use a smaller image.' }, 413);
    const type = imageType(bytes);
    if (!type) return json({ error: 'Use a PNG, JPEG, WebP or GIF image.' }, 415);
    const id = crypto.randomUUID();
    await env.DB.prepare('INSERT INTO images (id, content_type, data) VALUES (?, ?, ?)').bind(id, type, bytes.buffer).run();
    return json({ url: '/api/images/' + id }, 201);
  }
  const match = /^\/api\/images\/([a-f0-9-]{36})$/.exec(url.pathname);
  if (match && (request.method === 'GET' || request.method === 'HEAD')) {
    const image = await env.DB.prepare('SELECT content_type, data FROM images WHERE id = ?').bind(match[1]).first();
    if (!image) return json({ error: 'Image not found.' }, 404);
    return new Response(request.method === 'HEAD' ? null : new Uint8Array(image.data), {
      headers: { 'Content-Type': image.content_type, 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff' },
    });
  }
  return null;
}

async function parseNote(request) {
  const parsed = await readJson(request, 220000, { large: 'This note is too large.', invalid: 'Invalid note.' });
  if (parsed.error) return { response: parsed.error };
  const data = parsed.value;
  if (!data || typeof data.title !== 'string' || typeof data.content !== 'string' || data.title.length > 200 || data.content.length > 200000) {
    return { response: json({ error: 'Use a title under 200 characters and a note under 200,000 characters.' }, 400) };
  }
  return { title: data.title.trim() || 'Untitled note', content: data.content, version: data.version };
}

async function noteResponse(request, env, url) {
  if (!url.pathname.startsWith('/api/notes')) return null;
  if (request.method !== 'GET' && !sameOrigin(request, url)) return json({ error: 'Invalid origin.' }, 403);

  if (url.pathname === '/api/notes' && request.method === 'GET') {
    const trash = url.searchParams.get('trash') === '1';
    const term = (url.searchParams.get('q') || '').trim().slice(0, 100);
    if (term && !trash) {
      const { results } = await env.DB.prepare(
        "SELECT id, title, updated_at, deleted_at FROM notes WHERE deleted_at IS NULL AND (title LIKE ?1 ESCAPE '\\' OR content LIKE ?1 ESCAPE '\\') ORDER BY updated_at DESC LIMIT 50"
      ).bind(likePattern(term)).all();
      return json(results);
    }
    const { results } = await env.DB.prepare(trash
      ? 'SELECT id, title, updated_at, deleted_at FROM notes WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC'
      : 'SELECT id, title, updated_at, deleted_at FROM notes WHERE deleted_at IS NULL ORDER BY updated_at DESC'
    ).all();
    return json(results);
  }

  if (url.pathname === '/api/notes' && request.method === 'POST') {
    const data = await parseNote(request);
    if (data.response) return data.response;
    const newId = crypto.randomUUID();
    await env.DB.prepare('INSERT INTO notes (id, title, content) VALUES (?, ?, ?)').bind(newId, data.title, data.content).run();
    return json(await env.DB.prepare(noteQuery).bind(newId).first(), 201);
  }

  const match = url.pathname.match(/^\/api\/notes\/([a-f0-9-]{36})(\/restore)?$/);
  if (!match) return json({ error: 'Not found.' }, 404);
  const [, id, restore] = match;

  if (request.method === 'GET' && !restore) {
    const note = await env.DB.prepare(noteQuery).bind(id).first();
    return note ? json(note) : json({ error: 'Note not found.' }, 404);
  }
  if (request.method === 'PUT' && !restore) {
    const data = await parseNote(request);
    if (data.response) return data.response;
    if (!Number.isInteger(data.version)) return json({ error: 'Missing note version.' }, 400);
    const result = await env.DB.prepare(
      "UPDATE notes SET title = ?, content = ?, version = version + 1, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ? AND version = ? AND deleted_at IS NULL"
    ).bind(data.title, data.content, id, data.version).run();
    if (!result.meta.changes) {
      const existing = await env.DB.prepare('SELECT deleted_at FROM notes WHERE id = ?').bind(id).first();
      if (!existing) return json({ error: 'Note not found.' }, 404);
      if (existing.deleted_at) return json({ error: 'This note was moved to trash.' }, 410);
      return json({ error: 'Someone else changed this note. Copy your text, then reopen the note to see the latest version.' }, 409);
    }
    return json(await env.DB.prepare(noteQuery).bind(id).first());
  }
  if (request.method === 'POST' && restore) {
    const existing = await env.DB.prepare('SELECT id, deleted_at FROM notes WHERE id = ?').bind(id).first();
    if (!existing) return json({ error: 'Note not found.' }, 404);
    if (existing.deleted_at) await env.DB.prepare('UPDATE notes SET deleted_at = NULL WHERE id = ?').bind(id).run();
    return json(await env.DB.prepare(noteQuery).bind(id).first());
  }
  if (request.method === 'DELETE' && !restore) {
    const existing = await env.DB.prepare('SELECT id, deleted_at FROM notes WHERE id = ?').bind(id).first();
    if (!existing) return json({ error: 'Note not found.' }, 404);
    if (url.searchParams.get('forever') === '1') {
      if (!existing.deleted_at) return json({ error: 'Move the note to trash before deleting it forever.' }, 409);
      await env.DB.prepare('DELETE FROM notes WHERE id = ?').bind(id).run();
      return json({ ok: true });
    }
    if (!existing.deleted_at) await env.DB.prepare("UPDATE notes SET deleted_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?").bind(id).run();
    return json(await env.DB.prepare(noteQuery).bind(id).first());
  }
  return json({ error: 'Not found.' }, 404);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      const auth = await verifyAccess(request, env, url);
      if (!auth.ok) return json({ error: auth.error }, auth.status);
      if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
      return (await imageResponse(request, env, url))
        || (await noteResponse(request, env, url))
        || json({ error: 'Not found.' }, 404);
    } catch (error) {
      console.error(error);
      return json({ error: 'Could not save or load data. Please try again.' }, 500);
    }
  },
};
