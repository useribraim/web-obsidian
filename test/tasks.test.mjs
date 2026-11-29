import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import vm from 'node:vm';

const { NoteTokenizer } = createRequire(import.meta.url)('../public/tokenizer.js');
const source = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const renderer = source.slice(source.indexOf('function escapeHtml('), source.indexOf('function renderPreview('));
const offsets = source.slice(source.indexOf('function taskLineOffsets('), source.indexOf('// A click on a preview check box'));
const changes = source.slice(source.indexOf("preview.addEventListener('change'", source.indexOf('// A click on a preview check box')), source.indexOf('// ⌘L:'));

function harness(markdown = '', folded = '') {
  let change;
  const content = {
    value: markdown, disabled: false,
    setRangeText(text, start, end) { this.value = this.value.slice(0, start) + text + this.value.slice(end); },
    dispatchEvent() {},
  };
  const context = vm.createContext({
    content, foldedSource: folded, mode: 'active', Event, NoteTokenizer,
    preview: { addEventListener(_, handler) { change = handler; } },
    renderPreview() {},
  });
  context.noteText = () => context.foldedSource + content.value;
  vm.runInContext(renderer + '\n' + offsets + '\n' + changes, context);
  return {
    context, content,
    render(md) { context.markdown = md; return vm.runInContext('taskCount = 0; renderMarkdown(markdown)', context); },
    click(index) { change({ target: { dataset: { task: String(index) }, matches: () => true } }); },
    text: () => context.noteText(),
  };
}

test('escapes task HTML and keeps accessible names for empty tasks', () => {
  const html = harness().render('- [ ] > <script>alert(1)</script>\n- [ ] >\n- [ ]');
  assert.ok(!html.includes('<script>') && html.includes('&lt;script&gt;'));
  assert.ok(html.includes('aria-label="Subtask"') && html.includes('aria-label="Task"'));
});

test('toggles tasks across folded weeks and preserves visible editor content', () => {
  const app = harness('  - [ ] Visible child\n- [ ] Current task', '- [ ] Parent\n  - [ ] Folded child\n');
  app.click(0);
  assert.equal(app.context.foldedSource, '- [x] Parent\n  - [x] Folded child\n');
  assert.equal(app.content.value, '  - [x] Visible child\n- [ ] Current task');
});

test('task click indexes skip code fences and reach blockquoted tasks', () => {
  const text = '```\n- [ ] Not a task\n```\n> - [ ] Quoted parent\n\n- [ ] > Secondary';
  const app = harness(text);
  app.click(0);
  assert.equal(app.text(), text.replace('> - [ ] Quoted parent', '> - [x] Quoted parent'));
  app.click(1);
  assert.equal(app.text(), text.replace('> - [ ] Quoted parent', '> - [x] Quoted parent').replace('- [ ] > Secondary', '- [x] > Secondary'));
});
