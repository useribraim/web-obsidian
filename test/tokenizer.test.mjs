import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

const { tokenizeLine, tokenizeDocument, tokenizeInline, retokenize, revealedMarks, subtaskLines, setTaskDone } =
  createRequire(import.meta.url)('../public/tokenizer.js').NoteTokenizer;
const slice = (line, range) => line.slice(range[0], range[1]);

test('tokenizes headings, lists, quotes, rules, images, and code fences', () => {
  const heading = tokenizeLine('## Plan **now** ##');
  assert.equal(heading.type, 'heading');
  assert.equal(heading.level, 2);
  assert.deepEqual(heading.marks.map(m => slice('## Plan **now** ##', m)), ['## ', ' ##']);
  assert.equal(tokenizeLine('\t2. second').ordered, true);
  assert.equal(tokenizeLine('> said').type, 'quote');
  assert.equal(tokenizeLine('---').type, 'rule');
  assert.equal(tokenizeLine('![cap](/i/1)').type, 'image');
  assert.equal(tokenizeLine('   ').type, 'blank');
  assert.deepEqual(tokenizeDocument(['```js', '# not a heading', '```', '# heading']).map(t => t.type), ['fence', 'code', 'fence', 'heading']);
});

test('tokenizes tasks, subtasks, and setTaskDone', () => {
  assert.equal(tokenizeLine('- [ ] parent').secondary, false);
  assert.equal(tokenizeLine('  - [ ] child').secondary, true);
  assert.equal(tokenizeLine('- [ ] > child').secondary, true);
  assert.equal(tokenizeLine('- [ ] >5 items').secondary, false);
  assert.equal(tokenizeLine('- [link](x)').type, 'list');
  assert.deepEqual(subtaskLines(['- [ ] p', '  - [ ] c1', '    - [x] gc', '  - plain', '  - [ ] c2', '- [ ] next'], 0), [1, 2, 4]);
  assert.deepEqual(subtaskLines(['- [ ] p', '', 'note', '- [ ] > s1', '# heading', '- [ ] > s2'], 0), [3]);
  assert.equal(setTaskDone('  - [ ] child', true), '  - [x] child');
  assert.equal(setTaskDone('  - [x] child', false), '  - [ ] child');
});

test('tokenizes nested inline spans and reveals marks only at the caret', () => {
  const text = 'a `x*y*` **b *c*** ~~d~~ [e](https://h) f_g_h';
  const spans = tokenizeInline(text);
  const kinds = spans.map(s => s.type + ':' + text.slice(s.start, s.end));
  for (const expected of ['code:`x*y*`', 'strong:**b *c***', 'em:*c*', 'del:~~d~~', 'link:[e](https://h)']) assert.ok(kinds.includes(expected));
  assert.equal(spans.filter(s => s.type === 'em').length, 1);

  const line = 'x **bold** y';
  const token = tokenizeLine(line);
  assert.deepEqual(revealedMarks(token, 0), []);
  assert.deepEqual(revealedMarks(token, 5).map(m => slice(line, m)), ['**', '**']);
});

test('retokenize rescans one line or propagates fence changes', () => {
  const lines = ['a', 'b', 'c'];
  const tokens = tokenizeDocument(lines);
  const keep = tokens[2];
  lines[1] = '# b';
  tokens[1] = undefined;
  assert.equal(retokenize(lines, tokens, 1), 2);
  assert.equal(tokens[2], keep);
  lines[0] = '```';
  tokens[0] = undefined;
  assert.equal(retokenize(lines, tokens, 0), 3);
  assert.deepEqual(tokens.map(t => t.type), ['fence', 'code', 'code']);
});
