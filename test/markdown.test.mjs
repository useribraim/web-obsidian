import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import test from 'node:test';

const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const renderer = app.slice(app.indexOf('function escapeHtml('), app.indexOf('function renderPreview('));
const render = runInNewContext(renderer + '\nrenderMarkdown;', { content: { disabled: false } });

test('renders aligned markdown tables with inline formatting and normalized rows', () => {
  const html = render('Name | Value | Status\n:--- | :---: | ---:\n**A** \\| B | `x` | [ok](https://example.com)\n| short |');
  assert.equal((html.match(/<th scope="col"/g) || []).length, 3);
  assert.match(html, /class="table-left"><strong>A<\/strong> \| B<\/td>/);
  assert.match(html, /class="table-center"><code>x<\/code><\/td>/);
  assert.match(html, /class="table-right"><a href="https:\/\/example.com"/);
  assert.equal((html.match(/<td /g) || []).length, 6);
});

test('escapes unsafe HTML/links in tables and ignores non-table pipes', () => {
  const html = render('| A | B |\n| --- | --- |\n| <script>alert(1)</script> | [click](javascript:alert) |');
  assert.doesNotMatch(html, /<script>|href="javascript:/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /href="#"/);
  for (const src of ['a | b', 'a | b\n--- | nope', '```\n| a | b |\n| --- | --- |\n```']) {
    assert.doesNotMatch(render(src), /<table>/);
  }
});

test('preserves snake_case, parenthesized URLs, and double-backtick code spans', () => {
  const html = render('foo_bar_baz [docs](https://example.com/a_(1)#f) `` code `tick` `` _em_');
  assert.match(html, /foo_bar_baz/);
  assert.match(html, /href="https:\/\/example\.com\/a_\(1\)#f"/);
  assert.match(html, /<code>code `tick`<\/code>/);
  assert.match(html, /<em>em<\/em>/);
});
