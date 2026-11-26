import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { CfWorkerJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/cfworker';
import { z } from 'zod';
import { json, likePattern, sameOrigin } from './http.js';

const MAX_CONTENT = 200_000;
const MAX_TITLE = 200;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const idSchema = z.string().regex(UUID, 'id must be a UUID');
const titleSchema = z.string().max(MAX_TITLE, `title must be at most ${MAX_TITLE} characters`);
const contentSchema = z.string().max(MAX_CONTENT, `content must be at most ${MAX_CONTENT} characters`);
const pageSchema = {
  limit: z.number().int().min(1).max(100).default(50),
  offset: z.number().int().min(0).max(1_000_000).default(0),
};

class ToolFailure extends Error {}

const noStore = (response) => {
  const headers = new Headers(response.headers);
  headers.set('Cache-Control', 'no-store');
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
};

const noteTitle = (title) => title.trim() || 'Untitled note';
const toolError = (text) => ({ isError: true, content: [{ type: 'text', text }] });
const hints = (readOnlyHint, destructiveHint, idempotentHint) => ({ readOnlyHint, destructiveHint, idempotentHint, openWorldHint: false });

const safeTool = (handler) => async (...args) => {
  try {
    return { content: [{ type: 'text', text: JSON.stringify(await handler(...args)) }] };
  } catch (error) {
    if (error instanceof ToolFailure) return toolError(error.message);
    console.error('MCP tool failed:', error);
    return toolError('Could not complete that note operation.');
  }
};

function auditStmt(env, principal, noteId, action) {
  const id = typeof principal?.id === 'string' ? principal.id.slice(0, 200) : 'unknown';
  const name = typeof principal?.name === 'string' ? principal.name.slice(0, 200) : 'unknown';
  return env.DB.prepare(
    `INSERT INTO mcp_note_events (id, connection_id, connection_name, note_id, action)
     SELECT ?, ?, ?, id, ? FROM notes WHERE id = ? AND deleted_at IS NULL AND changes() > 0`
  ).bind(crypto.randomUUID(), id, name, action, noteId);
}

async function appendNote(env, principal, id, content) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const existing = await env.DB.prepare('SELECT content, version FROM notes WHERE id = ? AND deleted_at IS NULL').bind(id).first();
    if (!existing) throw new ToolFailure('Note not found.');
    // SQLite length() counts code points and stops at NUL; the editor uses UTF-16 length.
    // Compare-and-swap keeps that same limit without losing a concurrent browser edit.
    if (existing.content.length + content.length > MAX_CONTENT) {
      throw new ToolFailure(`Appending would exceed ${MAX_CONTENT} characters.`);
    }
    const updated_at = new Date().toISOString();
    const writes = await env.DB.batch([
      env.DB.prepare('UPDATE notes SET content = content || ?, version = version + 1, updated_at = ? WHERE id = ? AND version = ? AND deleted_at IS NULL')
        .bind(content, updated_at, id, existing.version),
      auditStmt(env, principal, id, 'append'),
    ]);
    if (writes[0].meta.changes) return { id, version: existing.version + 1, updated_at };
  }
  throw new ToolFailure('This note is changing frequently. Retry the append.');
}

async function updateNote(env, principal, id, title, content, expectedVersion) {
  const updated_at = new Date().toISOString();
  const writes = await env.DB.batch([
    env.DB.prepare('UPDATE notes SET title = ?, content = ?, version = version + 1, updated_at = ? WHERE id = ? AND version = ? AND deleted_at IS NULL')
      .bind(title, content, updated_at, id, expectedVersion),
    auditStmt(env, principal, id, 'update'),
  ]);
  if (!writes?.[0]?.meta?.changes) {
    const existing = await env.DB.prepare('SELECT deleted_at FROM notes WHERE id = ?').bind(id).first();
    if (!existing || existing.deleted_at) throw new ToolFailure('Note not found.');
    throw new ToolFailure(`Note changed since version ${expectedVersion}; read it again before updating.`);
  }
  return { id, title, version: expectedVersion + 1, updated_at };
}

function registerTools(server, env, principal) {
  const scopes = new Set(Array.isArray(principal?.scopes) ? principal.scopes : []);

  if (scopes.has('notes:read')) {
    server.registerTool('list_notes', {
      description: 'List active notes in updated order. Returns metadata only and supports pagination.',
      inputSchema: z.object(pageSchema),
      annotations: hints(true, false, true),
    }, safeTool(async ({ limit, offset }) => {
      const { results } = await env.DB.prepare(
        'SELECT id, title, version, updated_at FROM notes WHERE deleted_at IS NULL ORDER BY updated_at DESC, id ASC LIMIT ? OFFSET ?'
      ).bind(limit + 1, offset).all();
      const has_more = results.length > limit;
      return { notes: results.slice(0, limit), limit, offset, has_more, next_offset: has_more ? offset + limit : null };
    }));

    server.registerTool('search_notes', {
      description: 'Search active notes using a literal text query. Returns metadata and short snippets, never full note content.',
      inputSchema: z.object({ query: z.string().min(1).max(200), ...pageSchema }),
      annotations: hints(true, false, true),
    }, safeTool(async ({ query, limit, offset }) => {
      const pattern = likePattern(query);
      const { results } = await env.DB.prepare(
        `SELECT id, title, version, updated_at,
          CASE WHEN instr(lower(content), lower(?)) > 0
            THEN substr(content, max(1, instr(lower(content), lower(?)) - 80), 200)
            ELSE substr(content, 1, 200) END AS snippet
          FROM notes
          WHERE deleted_at IS NULL AND (title LIKE ? ESCAPE '\\' OR content LIKE ? ESCAPE '\\')
          ORDER BY updated_at DESC, id ASC LIMIT ? OFFSET ?`
      ).bind(query, query, pattern, pattern, limit + 1, offset).all();
      const has_more = results.length > limit;
      return { results: results.slice(0, limit), query, limit, offset, has_more, next_offset: has_more ? offset + limit : null };
    }));

    server.registerTool('read_note', {
      description: 'Read one active note, including its full Markdown content and current version.',
      inputSchema: z.object({ id: idSchema }),
      annotations: hints(true, false, true),
    }, safeTool(async ({ id }) => {
      const note = await env.DB.prepare('SELECT id, title, content, version, updated_at FROM notes WHERE id = ? AND deleted_at IS NULL').bind(id).first();
      if (!note) throw new ToolFailure('Note not found.');
      return note;
    }));
  }

  if (scopes.has('notes:create')) {
    server.registerTool('create_note', {
      description: 'Create a note. Returns metadata only; it never returns note content.',
      inputSchema: z.object({ title: titleSchema, content: contentSchema }),
      annotations: hints(false, false, false),
    }, safeTool(async ({ title, content }) => {
      const id = crypto.randomUUID();
      const cleanTitle = noteTitle(title);
      const updated_at = new Date().toISOString();
      await env.DB.batch([
        env.DB.prepare('INSERT INTO notes (id, title, content, updated_at) VALUES (?, ?, ?, ?)').bind(id, cleanTitle, content, updated_at),
        auditStmt(env, principal, id, 'create'),
      ]);
      return { id, title: cleanTitle, version: 1, updated_at };
    }));
  }

  if (scopes.has('notes:append')) {
    server.registerTool('append_to_note', {
      description: 'Atomically append Markdown to an active note and increment its version.',
      inputSchema: z.object({ id: idSchema, content: contentSchema }),
      annotations: hints(false, false, false),
    }, safeTool(({ id, content }) => appendNote(env, principal, id, content)));
  }

  if (scopes.has('notes:edit')) {
    server.registerTool('update_note', {
      description: 'Replace a note title and Markdown content only if expected_version is current.',
      inputSchema: z.object({
        id: idSchema, title: titleSchema, content: contentSchema,
        expected_version: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
      }),
      annotations: hints(false, true, true),
    }, safeTool(({ id, title, content, expected_version }) => updateNote(env, principal, id, noteTitle(title), content, expected_version)));
  }
}

export async function mcpResponse(request, env, principal) {
  if (!sameOrigin(request, new URL(request.url))) return json({ error: 'Invalid origin.' }, 403);

  let server;
  try {
    // No session ID generator is intentional: this server is rebuilt for every request.
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
      maxRequestBodySize: MAX_CONTENT * 6 + 16_384,
    });
    server = new McpServer({ name: 'obsidian-notes', version: '1.0.0' }, {
      jsonSchemaValidator: new CfWorkerJsonSchemaValidator(),
    });
    registerTools(server, env, principal);
    await server.connect(transport);
    const result = noStore(await transport.handleRequest(request));
    // A GET response owns a live SSE stream; closing it here would terminate it.
    if (request.method !== 'GET') await server.close();
    return result;
  } catch (error) {
    if (server) { try { await server.close(); } catch {} }
    console.error('MCP request failed:', error);
    return json({ error: 'Could not process the MCP request.' }, 500);
  }
}
