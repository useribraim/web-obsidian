import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import worker from '../worker.js';
import { mockD1 } from './d1-mock.mjs';

const schema = readFileSync(new URL('../schema.sql', import.meta.url), 'utf8');
const b64url = (bytes) => Buffer.from(bytes).toString('base64url');

function makeEnv(extra = {}) {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(schema);
  return {
    DB: mockD1(sqlite),
    ASSETS: { fetch: async (req) => new Response('asset:' + new URL(req.url).pathname) },
    ...extra,
  };
}

test('fails closed when Cloudflare Access env vars are missing', async () => {
  const res = await worker.fetch(new Request('https://obsidian.ibraim.ie/api/notes'), makeEnv());
  assert.equal(res.status, 503);
});

test('DEV_BYPASS_ACCESS only works on localhost/127.0.0.1', async () => {
  const env = makeEnv({ DEV_BYPASS_ACCESS: '1' });
  const prod = await worker.fetch(new Request('https://obsidian.ibraim.ie/api/notes'), env);
  assert.equal(prod.status, 503);
  const local = await worker.fetch(new Request('http://127.0.0.1:8787/api/notes'), env);
  assert.equal(local.status, 200);
  assert.deepEqual(await local.json(), []);
});

test('verifies RS256 Cloudflare Access JWTs and rejects forged or wrong-aud tokens', async () => {
  const { publicKey, privateKey } = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  );
  const jwk = { ...(await crypto.subtle.exportKey('jwk', publicKey)), kid: 'test-kid-1', use: 'sig', alg: 'RS256' };
  const teamDomain = 'https://ibraim-test.cloudflareaccess.com';
  const aud = 'test-aud-tag';
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    assert.equal(url, `${teamDomain}/cdn-cgi/access/certs`);
    return Response.json({ keys: [jwk] });
  };
  try {
    async function signJwt(payload, kid = 'test-kid-1') {
      const head = b64url(JSON.stringify({ alg: 'RS256', kid }));
      const body = b64url(JSON.stringify(payload));
      const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', privateKey, new TextEncoder().encode(`${head}.${body}`));
      return `${head}.${body}.${b64url(sig)}`;
    }
    const env = makeEnv({ ACCESS_TEAM_DOMAIN: teamDomain, ACCESS_AUD: aud });
    const now = Math.floor(Date.now() / 1000);

    const noToken = await worker.fetch(new Request('https://obsidian.ibraim.ie/api/notes'), env);
    assert.equal(noToken.status, 401);

    const wrongAud = await signJwt({ iss: teamDomain, aud: ['other'], exp: now + 300 });
    assert.equal((await worker.fetch(new Request('https://obsidian.ibraim.ie/api/notes', { headers: { 'Cf-Access-Jwt-Assertion': wrongAud } }), env)).status, 401);

    const expired = await signJwt({ iss: teamDomain, aud: [aud], exp: now - 10 });
    assert.equal((await worker.fetch(new Request('https://obsidian.ibraim.ie/api/notes', { headers: { 'Cf-Access-Jwt-Assertion': expired } }), env)).status, 401);

    const good = await signJwt({ iss: teamDomain, aud: [aud], exp: now + 300 });
    const ok = await worker.fetch(new Request('https://obsidian.ibraim.ie/api/notes', { headers: { 'Cf-Access-Jwt-Assertion': good } }), env);
    assert.equal(ok.status, 200);
    assert.deepEqual(await ok.json(), []);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('notes CRUD, search, trash, restore, and image upload work', async () => {
  const env = makeEnv({ DEV_BYPASS_ACCESS: '1' });
  const origin = 'http://127.0.0.1:8787';
  const req = (path, init = {}) => worker.fetch(new Request(origin + path, { headers: { Origin: origin, ...init.headers }, ...init }), env);

  const created = await (await req('/api/notes', { method: 'POST', body: JSON.stringify({ title: 'Daily', content: '> [!pin] Ship it' }) })).json();
  assert.equal(created.version, 1);

  const updated = await (await req(`/api/notes/${created.id}`, { method: 'PUT', body: JSON.stringify({ title: 'Daily', content: '> [!pin] Done', version: 1 }) })).json();
  assert.equal(updated.version, 2);

  const conflict = await req(`/api/notes/${created.id}`, { method: 'PUT', body: JSON.stringify({ title: 'Daily', content: 'stale', version: 1 }) });
  assert.equal(conflict.status, 409);

  const search = await (await req('/api/notes?q=Done')).json();
  assert.equal(search.length, 1);

  await req(`/api/notes/${created.id}`, { method: 'DELETE' });
  assert.equal((await (await req('/api/notes?trash=1')).json()).length, 1);

  await req(`/api/notes/${created.id}/restore`, { method: 'POST' });
  assert.equal((await (await req('/api/notes')).json()).length, 1);

  const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]);
  const imgRes = await req('/api/images', { method: 'POST', body: png });
  assert.equal(imgRes.status, 201);
  const { url } = await imgRes.json();
  const fetched = await req(url);
  assert.equal(fetched.headers.get('Content-Type'), 'image/png');
});
