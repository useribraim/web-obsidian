// Line tokenizer for the live editor. Pure functions, so a Node script can test
// them without a browser. Every range is an offset into the original line; only
// fenced code carries state from one line to the next.
(function (root) {
  const FENCE_OPEN = /^```\w*\s*$/;
  const FENCE_CLOSE = /^```\s*$/;
  const HEADING = /^(#{1,6})(\s+)(.*?)(\s*#*\s*)$/;
  const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
  const QUOTE = /^(\s*>\s?)(.*)$/;
  const LIST = /^(\s*)([-*+]|\d+[.)])(\s+)(.*)$/;
  const CHECKBOX = /^\[([ xX])\](?=\s|$)/;
  const IMAGE_LINE = /^!\[([^\]]*)\]\(([^)\s]+)\)\s*$/;
  const MASK = '\u0000';
  const START = Object.freeze({ fence: false });
  const EMPHASIS = [
    ['strong-em', /\*\*\*([^*]+)\*\*\*/g, 3],
    ['strong-em', /(?<![\w])___([^_]+)___(?![\w])/g, 3],
    ['strong', /\*\*(?!\*)(.+?)\*\*(?!\*)/g, 2],
    ['strong', /(?<![\w])__(?!_)(.+?)__(?![\w])/g, 2],
    ['em', /\*([^*]+)\*/g, 1],
    ['em', /(?<![\w])_([^_]+)_(?![\w])/g, 1],
    ['del', /~~([^~]+)~~/g, 2],
  ];

  const mask = (text, start, end) => text.slice(0, start) + MASK.repeat(end - start) + text.slice(end);

  // Inline spans of one run of text. Spans may nest; they never partly overlap.
  function tokenizeInline(text, base = 0) {
    const spans = [];
    let work = text;
    const find = (pattern, handle) => {
      for (const match of [...work.matchAll(pattern)]) handle(match, match.index, match.index + match[0].length);
    };

    // Code first: nothing inside backticks is Markdown.
    find(/`([^`]+)`/g, (_, start, end) => {
      spans.push({ type: 'code', start: base + start, end: base + end, marks: [[base + start, base + start + 1], [base + end - 1, base + end]] });
      work = mask(work, start, end);
    });

    // Inline image: the whole syntax is hidden while the picture replaces it.
    find(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (match, start, end) => {
      spans.push({ type: 'image', start: base + start, end: base + end, alt: match[1], href: match[2], marks: [[base + start, base + end]] });
      work = mask(work, start, end);
    });

    // Link: hide "[" and "](url)"; the label stays and may hold emphasis.
    find(/\[([^\]]+)\]\(([^)\s]+)\)/g, (match, start, end) => {
      const labelEnd = start + 1 + match[1].length;
      spans.push({ type: 'link', start: base + start, end: base + end, href: match[2], marks: [[base + start, base + start + 1], [base + labelEnd, base + end]] });
      work = mask(mask(work, start, start + 1), labelEnd, end);
    });

    // Emphasis, longest marker first. Underscores inside words stay literal.
    for (const [type, pattern, width] of EMPHASIS) {
      find(pattern, (_, start, end) => {
        spans.push({ type, start: base + start, end: base + end, marks: [[base + start, base + start + width], [base + end - width, base + end]] });
        work = mask(mask(work, start, start + width), end - width, end);
      });
    }
    return spans.sort((a, b) => a.start - b.start || b.end - a.end);
  }

  function tokenizeLine(line, state = START) {
    if (state.fence) {
      if (FENCE_CLOSE.test(line.trim())) return { type: 'fence', state: START, marks: [[0, line.length]], spans: [] };
      return { type: 'code', state, marks: [], spans: [] };
    }
    if (FENCE_OPEN.test(line.trim())) {
      return { type: 'fence', state: { fence: true }, marks: [[0, line.length]], spans: [], language: line.trim().slice(3) };
    }
    if (line.trim() === '') return { type: 'blank', state: START, marks: [], spans: [] };

    const image = IMAGE_LINE.exec(line);
    if (image) return { type: 'image', state: START, marks: [], spans: [], alt: image[1], href: image[2] };

    const heading = HEADING.exec(line);
    if (heading) {
      const start = heading[1].length + heading[2].length;
      const end = start + heading[3].length;
      const marks = end < line.length ? [[0, start], [end, line.length]] : [[0, start]];
      return { type: 'heading', level: heading[1].length, state: START, marks, spans: tokenizeInline(heading[3], start) };
    }
    if (RULE.test(line)) return { type: 'rule', state: START, marks: [[0, line.length]], spans: [] };

    const quote = QUOTE.exec(line);
    if (quote) return { type: 'quote', state: START, marks: [[0, quote[1].length]], spans: tokenizeInline(quote[2], quote[1].length) };

    const list = LIST.exec(line);
    if (list) {
      const indent = list[1].replace(/\t/g, '  ').length;
      const ordered = /^\d/.test(list[2]);
      const start = list[1].length + list[2].length + list[3].length;
      const box = CHECKBOX.exec(list[4]);
      if (box) {
        const boxEnd = start + 3;
        const contentStart = Math.min(line.length, boxEnd + (/\s/.test(line[boxEnd] || '') ? 1 : 0));
        const shorthand = /^>(?:\s|$)/.test(line.slice(contentStart));
        return {
          type: 'task', indent, ordered, done: box[1] !== ' ', state: START,
          shorthand, secondary: indent > 0 || shorthand,
          checkbox: [start, boxEnd], marks: [[0, contentStart]],
          spans: tokenizeInline(line.slice(contentStart), contentStart),
        };
      }
      return { type: 'list', indent, ordered, state: START, marks: [[list[1].length, start]], spans: tokenizeInline(list[4], start) };
    }
    return { type: 'paragraph', state: START, marks: [], spans: tokenizeInline(line, 0) };
  }

  // Rescan from `from`, stopping past `from` once fence state matches the old token.
  function retokenize(lines, tokens, from) {
    tokens.length = lines.length;
    let state = from > 0 ? tokens[from - 1].state : START;
    let index = from;
    for (; index < lines.length; index += 1) {
      const old = tokens[index];
      if (index > from && old && old.before === state.fence) break;
      const token = tokenizeLine(lines[index], state);
      token.before = state.fence;
      tokens[index] = token;
      state = token.state;
    }
    return index;
  }

  function tokenizeDocument(lines) {
    const tokens = new Array(lines.length);
    retokenize(lines, tokens, 0);
    return tokens;
  }

  function revealedMarks(token, caret) {
    if (caret === null || caret === undefined) return [];
    const shown = token.marks.slice();
    for (const span of token.spans) if (caret >= span.start && caret <= span.end) shown.push(...span.marks);
    return shown.sort((a, b) => a[0] - b[0]);
  }

  // Subtasks of the task on `index`: deeper tasks or "> " tasks below a primary
  // task, stopping at a heading, rule, or next task/list item at parent's depth.
  function subtaskLines(lines, index) {
    const parent = tokenizeLine(lines[index]);
    const found = [];
    if (parent.type !== 'task') return found;
    let state = parent.state;
    for (let at = index + 1; at < lines.length; at += 1) {
      const token = tokenizeLine(lines[at], state);
      state = token.state;
      if (token.type === 'heading' || token.type === 'rule') break;
      if (token.type !== 'task' && token.type !== 'list') continue;
      if (token.type === 'task' && (token.indent > parent.indent || (token.shorthand && !parent.secondary))) found.push(at);
      else if (token.indent <= parent.indent) break;
    }
    return found;
  }

  function setTaskDone(line, done) {
    const token = tokenizeLine(line);
    if (token.type !== 'task' || token.done === done) return line;
    const at = token.checkbox[0] + 1;
    return line.slice(0, at) + (done ? 'x' : ' ') + line.slice(at + 1);
  }

  root.NoteTokenizer = { START, tokenizeInline, tokenizeLine, tokenizeDocument, retokenize, revealedMarks, subtaskLines, setTaskDone };
})(typeof window !== 'undefined' ? window : module.exports);
