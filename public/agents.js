const $ = selector => document.querySelector(selector);
const form = $('#agent-form');
const status = $('#agent-status');
const connections = $('#agent-connections');
const secret = $('#agent-secret');
const token = $('#agent-token');
const endpoint = location.origin + '/mcp';
$('#mcp-url').textContent = endpoint;

const say = (message, error = false) => { status.textContent = message; status.classList.toggle('error', error); };
const clearToken = () => { token.value = ''; secret.hidden = true; };
const element = (tag, text) => { const node = document.createElement(tag); node.textContent = text; return node; };
const date = value => value ? new Date(value).toLocaleDateString() : 'Not used yet';

async function api(path = '', options) {
  const response = await fetch('/api/agent-connections' + path, options);
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Could not manage connections. Please try again.');
  return result;
}

async function load() {
  const refresh = $('#agent-refresh');
  refresh.disabled = true;
  try {
    const rows = await api();
    connections.replaceChildren(...rows.map(connection => {
      const row = document.createElement('div');
      row.className = 'agent-connection';
      const info = document.createElement('div');
      const revoked = Boolean(connection.revoked_at);
      const expired = connection.expires_at && Date.parse(connection.expires_at) <= Date.now();
      info.append(
        element('h3', connection.name),
        element('p', connection.scopes.map(s => s.replace('notes:', '')).join(' / ')),
        element('p', connection.kind === 'oauth' ? 'OAuth connection' : 'Personal token'),
        element('p', revoked ? 'Revoked' : expired ? 'Expired' : 'Expires ' + date(connection.expires_at)),
        element('p', 'Last used: ' + date(connection.last_used_at)),
      );
      row.append(info);
      if (revoked) row.classList.add('revoked');
      else {
        const button = element('button', 'Revoke');
        button.className = 'tool';
        button.type = 'button';
        button.setAttribute('aria-label', 'Revoke ' + connection.name);
        button.addEventListener('click', async () => {
          if (!confirm(`Revoke access for "${connection.name}"? Its next request will be blocked.`)) return;
          button.disabled = true;
          try {
            await api('/' + connection.id, { method: 'DELETE' });
            clearToken();
            await load();
            say('Connection revoked.');
          } catch (error) { say(error.message, true); button.disabled = false; }
        });
        row.append(button);
      }
      return row;
    }));
    say(rows.length ? 'Each connection can be revoked independently.' : 'No connections yet.');
  } catch (error) { say(error.message, true); }
  finally { refresh.disabled = false; }
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  const scopes = [...form.querySelectorAll('[name="scope"]:checked')].map(input => input.value);
  if (!scopes.length) { say('Choose at least one permission.', true); return; }
  const button = $('#agent-create');
  button.disabled = true;
  clearToken();
  try {
    const result = await api('', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: $('#agent-name').value.trim(),
        scopes,
        grant: 'whole_notebook',
        consent: $('#agent-consent').checked,
        expires_in: Number($('#agent-expiry').value) * 86400,
      }),
    });
    await load();
    token.value = result.token;
    secret.hidden = false;
    token.focus();
    token.select();
    say('Token created. It will not be shown again.');
  } catch (error) { say(error.message, true); }
  finally { button.disabled = false; }
});

async function copy(text, description) {
  try { await navigator.clipboard.writeText(text); say(description + ' copied.'); }
  catch { say('Clipboard unavailable. Select the text and copy it manually.', true); }
}
$('#copy-url').addEventListener('click', () => copy(endpoint, 'Endpoint URL'));
$('#copy-token').addEventListener('click', () => copy(token.value, 'Token'));
$('#hide-token').addEventListener('click', () => { clearToken(); $('#agent-create').focus(); });
$('#agent-refresh').addEventListener('click', load);
window.addEventListener('pagehide', clearToken);
load();
