import { authenticateMcp, mcpAuthResponse } from './mcp-auth.js';
import { mcpResponse } from './mcp.js';
import { interviewResponse } from './interview-api.js';
import { busResponse } from './bus-api.js';
import { dailyResponse } from './daily-api.js';
import { cookieValue, equalBytes, fromBase64Url, hmacBytes, json, likePattern, readBytes, readJson, sameOrigin, toBase64Url } from './http.js';

const SESSION_COOKIE = 'obsidian_session';
const SESSION_TTL_SECONDS = 60 * 60 * 12; // 12 hours, matching tether.ibraim.ie
const COOKIE_FLAGS = 'Path=/; HttpOnly; Secure; SameSite=Strict';
const noteQuery = 'SELECT id, title, content, version, updated_at, deleted_at FROM notes WHERE id = ?';

// Slow repeated failed sign-ins so the password cannot be guessed at network
// speed. Same policy as tether.ibraim.ie: the first few attempts are free, then
// every further failure doubles the delay, capped at ten seconds.
const FREE_ATTEMPTS = 3;
const MAX_DELAY_MS = 10_000;
const STEP_MS = 500;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let loginFailures = 0;
const loginDelayMs = () => (loginFailures <= FREE_ATTEMPTS ? 0 : Math.min(MAX_DELAY_MS, STEP_MS * 2 ** (loginFailures - FREE_ATTEMPTS - 1)));
const safeNext = (value) => (typeof value === 'string' && value.startsWith('/') && !value.startsWith('//') ? value : '/');

function loginPage({ failed = false, next = '/' } = {}) {
  const notice = failed ? '<p id="error" role="alert">That password did not match.</p>' : '<div id="error" role="alert"></div>';
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#191919">
  <script>
    document.documentElement.dataset.theme = 'dark';
    try {
      const theme = localStorage.getItem('noteTheme') === 'light' ? 'light' : 'dark';
      document.documentElement.dataset.theme = theme;
      document.querySelector('meta[name="theme-color"]').content = theme === 'dark' ? '#191919' : '#f0eee6';
    } catch {}
  </script>
  <title>Notes — Sign in</title>
  <style>
    :root {
      color-scheme: light;
      --page: #faf9f5; --surface: #f0eee6; --input: #faf9f5;
      --text: #292824; --muted: #6b685f; --border: #d4cfc3;
      --accent: #a34f35; --button: #292824; --button-text: #faf9f5;
      --button-hover: #46433c; --danger: #a1332b;
      --heading-font: Georgia, "Times New Roman", serif;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      color: var(--text); background: var(--page);
    }
    :root[data-theme="dark"] {
      color-scheme: dark;
      --page: #1e1e1e; --surface: #191919; --input: #232323;
      --text: #d4d4d4; --muted: #999; --border: #3a3a3a;
      --accent: #a899ce; --button: #302a3b; --button-text: #c9bcdf;
      --button-hover: #40354f; --danger: #e7a39c;
      --heading-font: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }
    * { box-sizing: border-box; }
    body { margin: 0; min-height: 100dvh; display: grid; place-items: center; }
    form { width: min(360px, calc(100% - 40px)); padding: 28px; background: var(--surface); border: 1px solid var(--border); border-radius: 10px; }
    h1 { margin: 0 0 22px; font: 500 30px var(--heading-font); }
    label { display: block; margin-bottom: 8px; color: var(--muted); font-size: 13px; }
    input { width: 100%; padding: 11px 12px; font: inherit; color: var(--text); background: var(--input); border: 1px solid var(--border); border-radius: 5px; outline: none; }
    input:focus { border-color: var(--accent); box-shadow: 0 0 0 2px var(--accent); }
    button { width: 100%; margin-top: 16px; padding: 10px 13px; font: inherit; color: var(--button-text); background: var(--button); border: 0; border-radius: 5px; cursor: pointer; }
    button:hover { background: var(--button-hover); }
    button:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }
    #error { min-height: 18px; margin: 12px 0 0; color: var(--danger); font-size: 12px; }
  </style>
</head>
<body>
  <form method="post" action="/api/auth/login">
    <h1>Notes</h1>
    <input type="hidden" name="next" value="${safeNext(next).replace(/"/g, '&quot;')}">
    <label for="password">Password</label>
    <input id="password" name="password" type="password" autocomplete="current-password" required autofocus>
    <button type="submit">Sign in</button>
    ${notice}
  </form>
</body>
</html>`;
}

const htmlResponse = (body, status = 200, extra = {}) => new Response(body, {
  status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', ...extra },
});

async function isAuthenticated(request, env) {
  if (!env.PASSWORD) return false;
  const [expires, nonce, encodedSignature] = cookieValue(request, SESSION_COOKIE).split('.');
  if (!expires || !nonce || !encodedSignature || Number(expires) < Math.floor(Date.now() / 1000)) return false;
  try {
    return equalBytes(fromBase64Url(encodedSignature), await hmacBytes(`${expires}.${nonce}`, env.PASSWORD));
  } catch { return false; }
}

async function sessionCookie(env) {
  const payload = `${Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS}.${crypto.randomUUID()}`;
  const signed = toBase64Url(await hmacBytes(payload, env.PASSWORD));
  return `${SESSION_COOKIE}=${payload}.${signed}; Max-Age=${SESSION_TTL_SECONDS}; ${COOKIE_FLAGS}`;
}

async function authResponse(request, env, url) {
  if (!env.PASSWORD) return json({ error: 'Password protection is not configured.' }, 503);
  if (url.pathname === '/api/auth/session' && request.method === 'GET') {
    return json({ authenticated: await isAuthenticated(request, env) });
  }
  if (url.pathname === '/api/auth/logout' && request.method === 'POST') {
    if (!sameOrigin(request, url)) return json({ error: 'Invalid origin.' }, 403);
    return json({ ok: true }, 200, { 'Set-Cookie': `${SESSION_COOKIE}=; Max-Age=0; ${COOKIE_FLAGS}` });
  }
  if (url.pathname === '/api/auth/login' && request.method === 'POST') {
    if (!sameOrigin(request, url)) return json({ error: 'Invalid origin.' }, 403);
    const isForm = !(request.headers.get('Content-Type') || '').includes('application/json');
    const text = await request.text();
    if (text.length > 8192) return json({ error: 'Invalid sign-in request.' }, 400);
    let password;
    let next = '/';
    if (isForm) {
      const params = new URLSearchParams(text);
      password = params.get('password');
      next = safeNext(params.get('next'));
    } else {
      try { password = JSON.parse(text)?.password; } catch { return json({ error: 'Invalid sign-in request.' }, 400); }
    }
    const retry = (message) => isForm ? htmlResponse(loginPage({ failed: true, next }), 401) : json({ error: message }, 401);
    if (typeof password !== 'string' || password.length === 0 || password.length > 500) {
      return isForm ? retry('Enter your password.') : json({ error: 'Enter your password.' }, 400);
    }
    const delay = loginDelayMs();
    if (delay) await sleep(delay);
    if (!equalBytes(await hmacBytes(password, env.PASSWORD), await hmacBytes(env.PASSWORD, env.PASSWORD))) {
      loginFailures += 1;
      return retry('Incorrect password.');
    }
    loginFailures = 0;
    const cookie = await sessionCookie(env);
    if (isForm) return new Response(null, { status: 303, headers: { Location: next, 'Set-Cookie': cookie, 'Cache-Control': 'no-store' } });
    return json({ ok: true }, 200, { 'Set-Cookie': cookie });
  }
  return null;
}

// Time entries. One entry can run at a time: starting a new one stops the
// running one first, the way a single stopwatch would. Timestamps are stored
// as ISO strings in UTC so string order equals time order.
const entryQuery = 'SELECT id, description, started_at, stopped_at FROM time_entries WHERE id = ?';
const HEARTBEAT_TIMEOUT_MS = 15 * 60 * 1000;
const isoTime = (value) => {
  if (typeof value !== 'string' || value.length > 40) return null;
  const time = Date.parse(value);
  return Number.isNaN(time) ? null : new Date(time).toISOString();
};

async function parseEntry(request) {
  const parsed = await readJson(request, 4096, { large: 'This time entry is too large.', invalid: 'Invalid time entry.' });
  if (parsed.error) return { response: parsed.error };
  const data = parsed.value;
  if (!data || typeof data.description !== 'string' || data.description.length > 200) {
    return { response: json({ error: 'Use a description under 200 characters.' }, 400) };
  }
  return { description: data.description.trim(), started_at: data.started_at, stopped_at: data.stopped_at };
}

async function timeResponse(request, env, url) {
  if (!url.pathname.startsWith('/api/time')) return null;
  if (request.method !== 'GET' && !sameOrigin(request, url)) return json({ error: 'Invalid origin.' }, 403);
  const now = new Date().toISOString();
  // Stop any running entry whose heartbeat stopped (e.g. laptop slept).
  await env.DB.prepare('UPDATE time_entries SET stopped_at = seen_at WHERE stopped_at IS NULL AND seen_at IS NOT NULL AND seen_at < ?')
    .bind(new Date(Date.parse(now) - HEARTBEAT_TIMEOUT_MS).toISOString()).run();

  if (url.pathname === '/api/time' && request.method === 'GET') {
    const since = isoTime(url.searchParams.get('since') || '1970-01-01T00:00:00.000Z');
    if (!since) return json({ error: 'Invalid since date.' }, 400);
    const { results } = await env.DB.prepare(
      'SELECT id, description, started_at, stopped_at FROM time_entries WHERE stopped_at IS NULL OR stopped_at >= ? ORDER BY started_at DESC'
    ).bind(since).all();
    return json(results);
  }

  if (url.pathname === '/api/time' && request.method === 'POST') {
    const data = await parseEntry(request);
    if (data.response) return data.response;
    const newId = crypto.randomUUID();
    await env.DB.batch([
      env.DB.prepare('UPDATE time_entries SET stopped_at = ? WHERE stopped_at IS NULL').bind(now),
      env.DB.prepare('INSERT INTO time_entries (id, description, started_at, seen_at) VALUES (?, ?, ?, ?)').bind(newId, data.description, now, now),
    ]);
    return json(await env.DB.prepare(entryQuery).bind(newId).first(), 201);
  }

  const match = url.pathname.match(/^\/api\/time\/([a-f0-9-]{36})(\/stop|\/heartbeat)?$/);
  if (!match) return json({ error: 'Not found.' }, 404);
  const [, id, action] = match;
  const getEntry = () => env.DB.prepare(entryQuery).bind(id).first();

  if (request.method === 'POST' && (action === '/heartbeat' || action === '/stop')) {
    const column = action === '/stop' ? 'stopped_at' : 'seen_at';
    await env.DB.prepare(`UPDATE time_entries SET ${column} = ? WHERE id = ? AND stopped_at IS NULL`).bind(now, id).run();
    const entry = await getEntry();
    return entry ? json(entry) : json({ error: 'Time entry not found.' }, 404);
  }

  if (request.method === 'PUT' && !action) {
    const data = await parseEntry(request);
    if (data.response) return data.response;
    let result;
    if (data.started_at === undefined && data.stopped_at === undefined) {
      result = await env.DB.prepare('UPDATE time_entries SET description = ? WHERE id = ?').bind(data.description, id).run();
    } else {
      const startedAt = isoTime(data.started_at);
      const stoppedAt = isoTime(data.stopped_at);
      if (!startedAt || !stoppedAt) return json({ error: 'Give the entry a valid start and stop time.' }, 400);
      if (stoppedAt < startedAt) return json({ error: 'The stop time must come after the start time.' }, 400);
      if (stoppedAt > now) return json({ error: 'The stop time cannot be in the future.' }, 400);
      result = await env.DB.prepare('UPDATE time_entries SET description = ?, started_at = ?, stopped_at = ? WHERE id = ?')
        .bind(data.description, startedAt, stoppedAt, id).run();
    }
    return result.meta.changes ? json(await getEntry()) : json({ error: 'Time entry not found.' }, 404);
  }

  if (request.method === 'DELETE' && !action) {
    const result = await env.DB.prepare('DELETE FROM time_entries WHERE id = ?').bind(id).run();
    return result.meta.changes ? json({ ok: true }) : json({ error: 'Time entry not found.' }, 404);
  }

  return json({ error: 'Not found.' }, 404);
}

const IMAGE_LIMIT = 1_500_000;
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

// Shared R2 upload validation for books (95 MB) and files (1 MB).
async function putUpload(request, env, prefix, limit, limitLabel) {
  const length = Number(request.headers.get('Content-Length'));
  if (!Number.isInteger(length) || length <= 0) return { error: json({ error: 'Choose a file to upload.' }, 411) };
  if (length > limit) return { error: json({ error: `This file is too large. The limit is ${limitLabel}.` }, 413) };
  if (!request.body) return { error: json({ error: 'Choose a file to upload.' }, 400) };
  const id = crypto.randomUUID();
  const key = prefix + id;
  const stored = await env.BOOKS.put(key, request.body);
  if (stored.size > limit) {
    await env.BOOKS.delete(key);
    return { error: json({ error: `This file is too large. The limit is ${limitLabel}.` }, 413) };
  }
  return { id, key, stored };
}

// Books live in R2 and stream in/out; D1 keeps title, size, and reading position.
const BOOK_LIMIT = 95_000_000;
const BOOK_TYPES = { pdf: 'application/pdf', epub: 'application/epub+zip' };
const bookQuery = 'SELECT id, title, format, size, position, progress, created_at, read_at FROM books WHERE id = ?';
function bookFormat(bytes) {
  const text = new TextDecoder('latin1').decode(bytes);
  if (text.includes('%PDF-')) return 'pdf';
  if (text.startsWith('PK\x03\x04') && text.slice(30, 100).includes('mimetypeapplication/epub+zip')) return 'epub';
  return null;
}
const bookTitle = (name) => (typeof name === 'string' ? name : '').replace(/\.(pdf|epub)$/i, '').split(' -- ')[0].trim().slice(0, 200) || 'Untitled book';

async function bookFileResponse(request, env, book) {
  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('Range') || '');
  let start = 0;
  let end = book.size - 1;
  if (range && (range[1] || range[2])) {
    if (range[1]) {
      start = Number(range[1]);
      if (range[2]) end = Math.min(end, Number(range[2]));
    } else {
      start = Math.max(0, book.size - Number(range[2]));
    }
    if (start > end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${book.size}` } });
  }
  const partial = Boolean(range) && (start !== 0 || end !== book.size - 1);
  const object = await env.BOOKS.get('books/' + book.id, partial ? { range: { offset: start, length: end - start + 1 } } : undefined);
  if (!object) return json({ error: 'The book file is missing.' }, 404);
  const headers = {
    'Content-Type': BOOK_TYPES[book.format], 'Content-Length': String(end - start + 1),
    'Accept-Ranges': 'bytes', 'Cache-Control': 'private, max-age=86400',
    'ETag': object.httpEtag, 'X-Content-Type-Options': 'nosniff',
    ...(partial ? { 'Content-Range': `bytes ${start}-${end}/${book.size}` } : {}),
  };
  return new Response(request.method === 'HEAD' ? null : object.body, { status: partial ? 206 : 200, headers });
}

async function bookResponse(request, env, url) {
  if (!url.pathname.startsWith('/api/books')) return null;
  if (request.method !== 'GET' && request.method !== 'HEAD' && !sameOrigin(request, url)) return json({ error: 'Invalid origin.' }, 403);

  if (url.pathname === '/api/books' && request.method === 'GET') {
    const { results } = await env.DB.prepare(
      'SELECT id, title, format, size, position, progress, created_at, read_at FROM books ORDER BY COALESCE(read_at, created_at) DESC'
    ).all();
    return json(results);
  }

  if (url.pathname === '/api/books' && request.method === 'POST') {
    const upload = await putUpload(request, env, 'books/', BOOK_LIMIT, '95 MB');
    if (upload.error) return upload.error;
    const { id, key, stored } = upload;
    const head = await env.BOOKS.get(key, { range: { offset: 0, length: 1024 } });
    const format = head ? bookFormat(new Uint8Array(await head.arrayBuffer())) : null;
    if (!format) {
      await env.BOOKS.delete(key);
      return json({ error: 'Use a PDF or an EPUB file.' }, 415);
    }
    const { results: sameSize } = await env.DB.prepare('SELECT id FROM books WHERE size = ?').bind(stored.size).all();
    for (const other of sameSize) {
      const existing = await env.BOOKS.head('books/' + other.id);
      if (existing && existing.etag === stored.etag) {
        await env.BOOKS.delete(key);
        const book = await env.DB.prepare(bookQuery).bind(other.id).first();
        return json({ error: `"${book.title}" is already in your library.`, existing: book }, 409);
      }
    }
    try {
      await env.DB.prepare('INSERT INTO books (id, title, format, size) VALUES (?, ?, ?, ?)')
        .bind(id, bookTitle(url.searchParams.get('name')), format, stored.size).run();
    } catch (error) { await env.BOOKS.delete(key); throw error; }
    return json(await env.DB.prepare(bookQuery).bind(id).first(), 201);
  }

  const match = /^\/api\/books\/([a-f0-9-]{36})(\/file|\/position)?$/.exec(url.pathname);
  if (!match) return json({ error: 'Not found.' }, 404);
  const [, id, action] = match;
  const book = await env.DB.prepare(bookQuery).bind(id).first();
  if (!book) return json({ error: 'Book not found.' }, 404);

  if (action === '/file' && (request.method === 'GET' || request.method === 'HEAD')) return bookFileResponse(request, env, book);

  if (action === '/position' && request.method === 'PUT') {
    const data = (await readJson(request, 2048)).value;
    if (!data || typeof data.position !== 'string' || data.position.length > 1000 || typeof data.progress !== 'number' || !Number.isFinite(data.progress)) {
      return json({ error: 'Invalid reading position.' }, 400);
    }
    await env.DB.prepare("UPDATE books SET position = ?, progress = ?, read_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?")
      .bind(data.position, Math.min(1, Math.max(0, data.progress)), id).run();
    return json(await env.DB.prepare(bookQuery).bind(id).first());
  }

  if (!action && request.method === 'PUT') {
    const data = (await readJson(request, 2048)).value;
    if (!data || typeof data.title !== 'string' || data.title.length > 200) return json({ error: 'Use a title under 200 characters.' }, 400);
    await env.DB.prepare('UPDATE books SET title = ? WHERE id = ?').bind(data.title.trim() || 'Untitled book', id).run();
    return json(await env.DB.prepare(bookQuery).bind(id).first());
  }

  if (!action && request.method === 'DELETE') {
    await env.BOOKS.delete('books/' + id);
    await env.DB.prepare('DELETE FROM books WHERE id = ?').bind(id).run();
    return json({ ok: true });
  }

  return json({ error: 'Not found.' }, 404);
}

// File exchange: stored in R2 under files/, always downloaded as a neutral attachment.
const FILE_LIMIT = 1_000_000;
const fileQuery = 'SELECT id, name, size, created_at FROM files WHERE id = ?';
const fileName = (name) => (typeof name === 'string' ? name : '').replace(/[\\/\u0000-\u001f\u007f]/g, '_').trim().slice(0, 200) || 'file';

async function fileResponse(request, env, url) {
  if (!url.pathname.startsWith('/api/files')) return null;
  if (request.method !== 'GET' && request.method !== 'HEAD' && !sameOrigin(request, url)) return json({ error: 'Invalid origin.' }, 403);

  if (url.pathname === '/api/files' && request.method === 'GET') {
    const { results } = await env.DB.prepare('SELECT id, name, size, created_at FROM files ORDER BY created_at DESC').all();
    return json(results);
  }

  if (url.pathname === '/api/files' && request.method === 'POST') {
    const upload = await putUpload(request, env, 'files/', FILE_LIMIT, '1 MB');
    if (upload.error) return upload.error;
    const { id, key, stored } = upload;
    try {
      await env.DB.prepare('INSERT INTO files (id, name, size) VALUES (?, ?, ?)').bind(id, fileName(url.searchParams.get('name')), stored.size).run();
    } catch (error) { await env.BOOKS.delete(key); throw error; }
    return json(await env.DB.prepare(fileQuery).bind(id).first(), 201);
  }

  const match = /^\/api\/files\/([a-f0-9-]{36})$/.exec(url.pathname);
  if (!match) return json({ error: 'Not found.' }, 404);
  const file = await env.DB.prepare(fileQuery).bind(match[1]).first();
  if (!file) return json({ error: 'File not found.' }, 404);

  if (request.method === 'GET' || request.method === 'HEAD') {
    const object = await env.BOOKS.get('files/' + file.id);
    if (!object) return json({ error: 'The file is missing.' }, 404);
    const fallback = file.name.replace(/[^\x20-\x7e]|["\\]/g, '_');
    return new Response(request.method === 'HEAD' ? null : object.body, {
      headers: {
        'Content-Type': 'application/octet-stream', 'Content-Length': String(file.size),
        'Content-Disposition': `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(file.name)}`,
        'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
      },
    });
  }
  if (request.method === 'DELETE') {
    await env.BOOKS.delete('files/' + file.id);
    await env.DB.prepare('DELETE FROM files WHERE id = ?').bind(file.id).run();
    return json({ ok: true });
  }
  return json({ error: 'Not found.' }, 404);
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

const API_HANDLERS = [interviewResponse, busResponse, dailyResponse, imageResponse, timeResponse, bookResponse, fileResponse, noteResponse];

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      const auth = await authResponse(request, env, url);
      if (auth) return auth;
      if (url.pathname === '/mcp') {
        const principal = await authenticateMcp(request, env);
        if (!principal) {
          return json({ error: 'A notebook MCP access token is required.' }, 401, {
            'WWW-Authenticate': `Bearer resource_metadata="${url.origin}/.well-known/oauth-protected-resource/mcp"`,
          });
        }
        return await mcpResponse(request, env, principal);
      }
      const authenticated = await isAuthenticated(request, env);
      if (url.pathname === '/oauth/authorize' && request.method === 'GET' && !authenticated) {
        return htmlResponse(loginPage({ next: url.pathname + url.search }), 200, {
          'X-Frame-Options': 'DENY', 'Content-Security-Policy': "frame-ancestors 'none'",
        });
      }
      if (url.pathname.startsWith('/oauth/') || url.pathname.startsWith('/.well-known/') || url.pathname.startsWith('/api/agent-connections')) {
        return (await mcpAuthResponse(request, env, { authenticated })) || json({ error: 'Not found.' }, 404);
      }
      if (!authenticated) {
        return url.pathname.startsWith('/api/')
          ? json({ error: 'Sign in required.' }, 401)
          : htmlResponse(loginPage({ next: url.pathname + url.search }));
      }
      if (!url.pathname.startsWith('/api/')) {
        if (url.hostname === 'prep.ibraim.ie' && url.pathname === '/') {
          return env.ASSETS.fetch(new Request(new URL('/prep.html', url), request));
        }
        const response = await env.ASSETS.fetch(request);
        if (url.pathname !== '/agents' && url.pathname !== '/agents.html') return response;
        const headers = new Headers(response.headers);
        headers.set('Cache-Control', 'no-store');
        headers.set('X-Frame-Options', 'DENY');
        headers.set('Content-Security-Policy', "default-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
        return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
      }
      for (const handle of API_HANDLERS) {
        const response = await handle(request, env, url);
        if (response) return response;
      }
      return json({ error: 'Not found.' }, 404);
    } catch (error) {
      console.error(error);
      return json({ error: 'Could not save or load data. Please try again.' }, 500);
    }
  },
};
