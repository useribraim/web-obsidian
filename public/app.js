const $ = (selector, root = document) => root.querySelector(selector);
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === false || value === null) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else if (key === 'style' && typeof value === 'object') Object.assign(node.style, value);
    else if (key.includes('-') || key === 'role') node.setAttribute(key, String(value));
    else node[key] = value;
  }
  for (const child of children) if (child !== null && child !== undefined && child !== false) node.append(child);
  return node;
}
const store = {
  get: (key, fallback = null) => { try { const v = localStorage.getItem(key); return v === null ? fallback : v; } catch { return fallback; } },
  set: (key, value) => { try { localStorage.setItem(key, String(value)); } catch {} },
};
async function jsonApi(base, path = '', options = {}) {
  const init = { ...options };
  if (init.body && typeof init.body === 'object' && !(init.body instanceof Blob)) {
    init.headers = { 'Content-Type': 'application/json', ...init.headers };
    init.body = JSON.stringify(init.body);
  }
  const response = await fetch(base + path, init);
  let result = {};
  try { result = await response.json(); } catch {}
  if (!response.ok) {
    const error = new Error(result.error || 'Something went wrong. Please try again.');
    error.status = response.status;
    throw error;
  }
  return result;
}
function inlineRename(target, currentValue, { className, label, stopEscape = false, onFinish }) {
  const input = el('input', { class: className, value: currentValue, maxLength: 200, 'aria-label': label });
  target.replaceWith(input);
  input.focus();
  input.select();
  let done = false;
  const finish = keep => {
    if (done) return;
    done = true;
    onFinish(keep, input.value.trim(), input);
  };
  input.onblur = () => finish(true);
  input.onkeydown = event => {
    if (event.key === 'Enter') { event.preventDefault(); finish(true); }
    else if (event.key === 'Escape') { event.preventDefault(); if (stopEscape) event.stopPropagation(); finish(false); }
  };
}
function setStatus(node, text, error = false) {
  node.textContent = text;
  node.classList.toggle('error', error);
}
function formatBytes(bytes, decimals = 1) {
  return bytes >= 1e6 ? (bytes / 1e6).toFixed(decimals) + ' MB' : Math.max(1, Math.round(bytes / 1e3)) + ' KB';
}
// Delete asks twice: the first click arms the button, the second one deletes.
function armDelete(button, onDelete) {
  if (button.dataset.armed) { onDelete(); return; }
  button.dataset.armed = '1';
  button.textContent = 'Delete forever?';
  button.classList.add('armed');
  const disarm = () => {
    clearTimeout(timer);
    delete button.dataset.armed;
    button.textContent = 'Delete';
    button.classList.remove('armed');
  };
  const timer = setTimeout(disarm, 4000);
  button.onblur = disarm;
}
function uploadFile(url, file, onProgress) {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open('POST', url);
    request.setRequestHeader('Content-Type', 'application/octet-stream');
    request.upload.onprogress = event => { if (event.lengthComputable) onProgress?.(Math.round(event.loaded / event.total * 100)); };
    request.onload = () => {
      let result = {};
      try { result = JSON.parse(request.responseText); } catch {}
      if (request.status >= 200 && request.status < 300) resolve(result);
      else reject(new Error(result.error || 'The upload failed. Please try again.'));
    };
    request.onerror = () => reject(new Error('The upload failed. Check your connection.'));
    request.send(file);
  });
}
function bindFileDrop(target, activeClass, onFiles, canDrop = () => true) {
  target.addEventListener('dragover', event => {
    if (![...(event.dataTransfer?.types || [])].includes('Files')) return;
    event.preventDefault();
    const ok = canDrop();
    event.dataTransfer.dropEffect = ok ? 'copy' : 'none';
    if (ok) target.classList.add(activeClass);
  });
  target.addEventListener('dragleave', event => { if (!target.contains(event.relatedTarget)) target.classList.remove(activeClass); });
  target.addEventListener('drop', event => {
    target.classList.remove(activeClass);
    const files = [...(event.dataTransfer?.files || [])];
    if (!files.length) return;
    event.preventDefault();
    onFiles(files);
  });
}

const content = $('#content');
const preview = $('#preview');
const editor = $('#editor');
// Live view edits the rendered note, as Obsidian does: the line with the caret
// shows its Markdown, and every other line shows the result. The textarea stays
// the source of the note so saving, folding and shortcuts work unchanged.
const live = LiveView.create($('#live'));
live.addEventListener('input', () => {
  content.value = live.value;
  content.setSelectionRange(live.selectionStart, live.selectionEnd);
  content.dispatchEvent(new Event('input', { bubbles: true }));
});
document.addEventListener('selectionchange', event => {
  if (event.target === document && document.activeElement === live) {
    content.setSelectionRange(live.selectionStart, live.selectionEnd);
  }
});
function syncLive() {
  if (editor.dataset.view !== 'live' || live.value === content.value) return;
  live.value = content.value;
  if (document.activeElement === live) {
    live.setSelectionRange(content.selectionStart, content.selectionEnd);
    window.getSelection().focusNode?.parentElement?.scrollIntoView({ block: 'nearest' });
  }
}

const pinnedNote = $('#pinned-note');
const pinnedText = $('#pinned-text');
const list = $('#notes');
const status = $('#status');
const newButton = $('#new');
const trashButton = $('#trash');
const trashLabel = $('#trash .bin-label');
const bin = $('#trash .bin');
const deleteButton = $('#delete');
const restoreButton = $('#restore');
const purgeButton = $('#purge');
const viewButtons = [...document.querySelectorAll('.view-option')];
const spellcheck = $('#spellcheck');
const themePicker = $('#theme');
const unravelButton = $('#unravel');
const size = $('#size');
const imageFile = $('#image-file');
const imageButton = $('#add-image');
const main = $('main');

const THEME_KEY = 'noteTheme';
const THEME_COLORS = { light: '#f0eee6', dark: '#191919', forest: '#141e18', nord: '#272c36' };
function applyTheme(theme) {
  const selected = Object.hasOwn(THEME_COLORS, theme) ? theme : 'dark';
  document.documentElement.dataset.theme = selected;
  $('meta[name="theme-color"]').content = THEME_COLORS[selected];
  themePicker.value = selected;
}
applyTheme(document.documentElement.dataset.theme);
themePicker.addEventListener('change', () => { applyTheme(themePicker.value); store.set(THEME_KEY, themePicker.value); });
window.addEventListener('storage', event => { if (event.key === THEME_KEY || event.key === null) applyTheme(event.newValue); });

// Notes open compact: the last day, and the rest behind a dropdown. Unravel is
// not remembered, so every visit starts compact.
let unraveled = false;
const AUTOSAVE_DELAY = 2500;
let current = null;
let notes = [];
let dirty = false;
let busy = false;
let blocked = false;
let mode = 'active';
let timer = null;
let savingPromise = null;
let blockedMessage = '';
let renaming = false;
let lastClick = { id: null, time: 0 };
const phoneLayout = window.matchMedia('(max-width: 600px)');
let view = phoneLayout.matches ? 'edit' : 'split';

$('#logout').onclick = async () => { await fetch('/api/auth/logout', { method: 'POST' }); location.reload(); };

const message = (text, error = false) => setStatus(status, text, error);
const api = (path, options) => jsonApi('/api/notes', path, options);

function escapeHtml(text) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function safeUrl(href) {
  return /^(https?:\/\/|mailto:|\/|#)/i.test(href) ? href : '#';
}
function renderImage(alt, src, escaped = false) {
  const url = escaped ? safeUrl(src) : escapeHtml(safeUrl(src));
  const label = escaped ? alt : escapeHtml(alt);
  const aria = escaped ? 'Enlarge image' : 'Enlarge image' + (alt ? ': ' + label : '');
  return `<button type="button" class="note-image" aria-label="${aria}"><img src="${url}" alt="${label}" loading="lazy"></button>`;
}
// Inline spans: code, images, links, emphasis and strikethrough. Input is a
// single line of raw Markdown; HTML is escaped first so note content can never inject markup.
function renderInline(text) {
  const codes = [];
  const stash = html => (codes.push(html), '\u0000' + (codes.length - 1) + '\u0000');
  let out = escapeHtml(text)
    .replace(/`([^`]+)`/g, (_, code) => stash('<code>' + code + '</code>'))
    .replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt, src) => stash(renderImage(alt, src, true)))
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, href) => '<a href="' + safeUrl(href) + '" target="_blank" rel="noopener noreferrer">' + label + '</a>');
  for (const [pattern, open, close] of [
    [/\*\*\*([^*]+)\*\*\*/g, '<strong><em>', '</em></strong>'],
    [/___([^_]+)___/g, '<strong><em>', '</em></strong>'],
    [/\*\*([^*]+)\*\*/g, '<strong>', '</strong>'],
    [/__([^_]+)__/g, '<strong>', '</strong>'],
    [/\*([^*]+)\*/g, '<em>', '</em>'],
    [/_([^_]+)_/g, '<em>', '</em>'],
    [/~~([^~]+)~~/g, '<del>', '</del>'],
  ]) out = out.replace(pattern, open + '$1' + close);
  return out.replace(/\u0000(\d+)\u0000/g, (_, index) => codes[Number(index)]);
}
// A list item that starts with [ ] or [x] is a task. Tasks are numbered in
// document order so a click in the preview can find its source line.
const TASK = /^(\s*(?:[-*+]|\d+[.)])\s+)\[([ xX])\](\s+.*|)$/;
let taskCount = 0;
function renderItem(item, nested = false) {
  const task = /^\[([ xX])\](?:\s+(.*)|)$/.exec(item);
  if (!task) return '<li>' + renderInline(item);
  const done = task[1] !== ' ';
  const index = taskCount++;
  const text = task[2] || '';
  // The > shorthand also works when a paragraph separates a subtask from its parent.
  const secondaryMarker = /^>(?:\s+(.*)|$)/.exec(text);
  const secondary = nested || Boolean(secondaryMarker);
  const label = secondaryMarker ? secondaryMarker[1] || '' : text;
  return '<li class="task task-' + (secondary ? 'secondary' : 'primary') + (done ? ' done' : '') + '">' +
    '<label class="task-label"><input type="checkbox" data-task="' + index + '"' +
    (label ? '' : ' aria-label="' + (secondary ? 'Subtask' : 'Task') + '"') +
    (done ? ' checked' : '') + (content.disabled ? ' disabled' : '') + '>' +
    '<span class="task-text">' + renderInline(label) + '</span></label>';
}
// A run of list lines. Deeper indentation (a tab, or two spaces) opens a nested list.
function renderList(lines) {
  let html = '';
  const open = [];
  for (const line of lines) {
    const [, indent, marker, body] = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(line);
    const depth = indent.replace(/\t/g, '  ').length;
    const tag = /^\d/.test(marker) ? 'ol' : 'ul';
    while (open.length && depth < open.at(-1).depth) html += '</li></' + open.pop().tag + '>';
    if (open.length && depth === open.at(-1).depth && tag !== open.at(-1).tag) html += '</li></' + open.pop().tag + '>';
    if (!open.length || depth > open.at(-1).depth) { html += '<' + tag + '>'; open.push({ depth, tag }); }
    else html += '</li>';
    html += renderItem(body, depth > 0);
  }
  while (open.length) html += '</li></' + open.pop().tag + '>';
  return html;
}
// Split only unescaped pipes; optional outer pipes are not cells.
function tableCells(line) {
  const cells = [''];
  const text = line.trim();
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === '\\' && i + 1 < text.length) cells[cells.length - 1] += text[i] + text[++i];
    else if (text[i] === '|') cells.push('');
    else cells[cells.length - 1] += text[i];
  }
  if (cells.length < 2) return null;
  if (cells[0] === '') cells.shift();
  if (cells.at(-1) === '') cells.pop();
  return cells.map(cell => cell.trim());
}
function tableHeader(lines, index) {
  const header = tableCells(lines[index] || '');
  const divider = tableCells(lines[index + 1] || '');
  if (!header || !divider || header.length !== divider.length || !divider.every(cell => /^:?-{3,}:?$/.test(cell))) return null;
  return { header, align: divider.map(cell => cell.startsWith(':') && cell.endsWith(':') ? 'center' : cell.endsWith(':') ? 'right' : 'left') };
}
function renderTableRow(cells, align, tag) {
  return '<tr>' + align.map((alignment, index) => '<' + tag +
    (tag === 'th' ? ' scope="col"' : '') + ' class="table-' + alignment + '">' +
    renderInline((cells[index] || '').replace(/\\\|/g, '|')) + '</' + tag + '>').join('') + '</tr>';
}
// Block-level Markdown. A line-based scan keeps headings, lists, quotes and fenced code separate.
function renderMarkdown(source) {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const isHeading = line => /^#{1,6}\s+/.test(line);
  const isList = line => /^\s*([-*+]|\d+[.)])\s+/.test(line);
  const imageLine = line => /^!\[([^\]]*)\]\(([^)\s]+)\)\s*$/.exec(line);
  let html = '';
  for (let i = 0; i < lines.length;) {
    const line = lines[i];
    const image = imageLine(line);
    if (image) {
      html += '<figure>' + renderImage(image[1], image[2]) + (image[1] ? '<figcaption>' + escapeHtml(image[1]) + '</figcaption>' : '') + '</figure>';
      i += 1;
      continue;
    }
    if (/^```\w*\s*$/.test(line.trim())) {
      const code = [];
      for (i += 1; i < lines.length && !/^```\s*$/.test(lines[i].trim()); i += 1) code.push(lines[i]);
      i += 1;
      html += '<pre><code>' + escapeHtml(code.join('\n')) + '</code></pre>';
      continue;
    }
    const heading = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading) {
      const level = heading[1].length;
      html += `<h${level}>${renderInline(heading[2])}</h${level}>`;
      i += 1;
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { html += '<hr>'; i += 1; continue; }
    if (/^\s*>/.test(line)) {
      const quote = [];
      for (; i < lines.length && /^\s*>/.test(lines[i]); i += 1) quote.push(lines[i].replace(/^\s*>\s?/, ''));
      html += '<blockquote>' + renderMarkdown(quote.join('\n')) + '</blockquote>';
      continue;
    }
    if (isList(line)) {
      const items = [];
      for (; i < lines.length && isList(lines[i]); i += 1) items.push(lines[i]);
      html += renderList(items);
      continue;
    }
    const table = tableHeader(lines, i);
    if (table) {
      html += '<div class="table-scroll" role="region" aria-label="Table" tabindex="0"><table><thead>' +
        renderTableRow(table.header, table.align, 'th') + '</thead><tbody>';
      for (i += 2; i < lines.length && lines[i].trim() !== '' && !isHeading(lines[i]) && !isList(lines[i]) &&
           !/^\s*>/.test(lines[i]) && !/^```/.test(lines[i].trim()); i += 1) {
        const cells = tableCells(lines[i]);
        if (!cells) break;
        html += renderTableRow(cells, table.align, 'td');
      }
      html += '</tbody></table></div>';
      continue;
    }
    if (line.trim() === '') { i += 1; continue; }
    const paragraph = [];
    for (; i < lines.length && lines[i].trim() !== '' && !isHeading(lines[i]) && !isList(lines[i]) && !imageLine(lines[i]) &&
         !/^\s*>/.test(lines[i]) && !/^```\w*\s*$/.test(lines[i].trim()) && !tableHeader(lines, i); i += 1) {
      paragraph.push(renderInline(lines[i]));
    }
    html += '<p>' + paragraph.join('<br>') + '</p>';
  }
  return html;
}
// The first explicit pinned callout stays outside both scrolling panes.
// Code examples containing the syntax must not become real reminders.
// The end is the offset just after the callout's last line, where an edit starts.
function pinnedReminder(source) { return pinnedReminderAt(source).text; }
function pinnedReminderAt(source) {
  const lines = source.split('\n');
  let fence = null;
  let offset = 0;
  for (let i = 0; i < lines.length; offset += lines[i].length + 1, i += 1) {
    const line = lines[i].replace(/\r$/, '');
    const marker = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && /^\s*$/.test(line.slice(marker[0].length))) fence = null;
      continue;
    }
    if (marker) { fence = marker[1]; continue; }
    const pin = /^\s{0,3}>\s*\[!pin\]\s*(.*)$/i.exec(line);
    if (!pin) continue;
    const start = offset;
    const text = [pin[1]];
    let end = offset + line.length;
    while (i + 1 < lines.length && /^\s{0,3}>/.test(lines[i + 1])) {
      offset += lines[i].length + 1;
      i += 1;
      const next = lines[i].replace(/\r$/, '');
      text.push(next.replace(/^\s{0,3}>\s?/, ''));
      end = offset + next.length;
    }
    return { text: text.join('\n').trim(), start, end };
  }
  return { text: '', end: -1 };
}
function renderPreview() {
  syncLive();
  const reminder = pinnedReminder(noteText());
  pinnedNote.hidden = !reminder;
  if (pinnedText.textContent !== reminder) pinnedText.textContent = reminder;
  if (editor.dataset.view === 'edit' || editor.dataset.view === 'live') return;
  taskCount = 0;
  preview.innerHTML = renderMarkdown(noteText());
  const nodes = [...preview.children];
  const headings = nodes.filter(node => /^H[1-6]$/.test(node.tagName));
  const dates = NoteWeeks.assignDates(headings.map(node => node.textContent));
  const dateOf = new Map(headings.map((node, index) => [node, dates[index]]));
  markMissedTasks(nodes, dateOf);
  if (!unraveled) foldEarlierWeeks(nodes, dates, dateOf);
}
// Open tasks under a past day heading are marked as missed; today's are never missed.
function startOfDay(date) { return new Date(date.getFullYear(), date.getMonth(), date.getDate()); }
function markMissedTasks(nodes, dateOf) {
  const today = startOfDay(new Date()).getTime();
  let past = false;
  for (const node of nodes) {
    if (dateOf.has(node)) { const date = dateOf.get(node); past = Boolean(date) && date.getTime() < today; continue; }
    if (past) for (const task of node.querySelectorAll('li.task:not(.done)')) task.classList.add('missed');
  }
}

// Compact mode shows the last day of a note, and puts every earlier day in a dropdown.
const WEEK_KEY = 'noteWeekPick';
let weekPick = '';
let weekPickNote;
let carryOpen = true;
const shortDay = ms => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
const monthName = ms => new Date(ms).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
const plural = (count, word) => count + ' ' + word + (count === 1 ? '' : 's');
function rememberWeekPick(value) {
  weekPick = value;
  try { sessionStorage.setItem(WEEK_KEY, JSON.stringify({ id: weekPickNote, pick: value })); } catch {}
}
function restoreWeekPick(id) {
  if (weekPickNote === id) return;
  weekPickNote = id;
  weekPick = '';
  try {
    const saved = JSON.parse(sessionStorage.getItem(WEEK_KEY) || 'null');
    if (saved?.id === id) weekPick = saved.pick || '';
  } catch {}
}
function foldEarlierWeeks(nodes, dates, dateOf) {
  const last = NoteWeeks.lastDay(dates);
  if (!last) return;
  const cutoff = NoteWeeks.shownFromDay(last);
  const byWeek = new Map();
  const intro = [];
  let seenDay = false;
  let group = null;
  for (const node of nodes) {
    const date = dateOf.get(node);
    if (date) {
      const week = NoteWeeks.mondayOf(date).getTime();
      if (date.getTime() >= cutoff) group = null;
      else {
        if (!byWeek.has(week)) byWeek.set(week, { week, nodes: [], days: 0, last: 0 });
        group = byWeek.get(week);
        group.last = Math.max(group.last, date.getTime());
        if (!seenDay) { group.nodes.push(...intro); intro.forEach(item => item.remove()); }
      }
      seenDay = true;
      if (group) group.days += 1;
    } else if (!seenDay) intro.push(node);
    if (group) { group.nodes.push(node); node.remove(); }
  }
  if (!byWeek.size) return;
  const groups = [...byWeek.values()].sort((a, b) => b.week - a.week);
  for (const earlier of groups) {
    earlier.open = earlier.nodes.flatMap(node => [...node.querySelectorAll('li.task:not(.done)')]).map(task => {
      const copy = task.cloneNode(true);
      copy.querySelectorAll('ul, ol').forEach(sub => sub.remove());
      return copy.textContent.trim() ? copy : null;
    }).filter(Boolean);
  }
  const top = el('div', { class: 'earlier' }, openTaskList(groups), weekPicker(groups));
  preview.prepend(top);
  const panel = weekPanel(groups);
  if (panel) top.after(panel);
}
function openTaskList(groups) {
  const items = [];
  for (const group of groups) {
    for (const copy of group.open) {
      copy.append(el('small', { class: 'carry-from', text: 'week of ' + shortDay(group.week) }));
      items.push(copy);
    }
  }
  if (!items.length) return document.createDocumentFragment();
  return el('details', { class: 'carry', open: carryOpen },
    el('summary', { text: 'Still open · ' + items.length }),
    el('ul', {}, ...items));
}
function weekPicker(groups) {
  const select = el('select', { class: 'week-select', 'aria-label': 'Earlier weeks' },
    new Option('Earlier weeks · ' + groups.length, ''));
  const months = new Map();
  for (const group of groups) {
    const key = NoteWeeks.monthKey(group.last);
    if (!months.has(key)) months.set(key, []);
    months.get(key).push(group);
  }
  for (const [key, list] of months) {
    const label = monthName(list[0].last);
    const optgroup = el('optgroup', { label },
      new Option(`All of ${label} · ${plural(list.length, 'week')}`, 'm:' + key),
      ...list.map(group => new Option(
        `Week of ${shortDay(group.week)} · ${plural(group.days, 'day')}${group.open.length ? ' · ' + plural(group.open.length, 'open task') : ''}`,
        'w:' + group.week
      )));
    select.append(optgroup);
  }
  if (![...select.options].some(option => option.value === weekPick)) weekPick = '';
  select.value = weekPick;
  return select;
}
function weekPanel(groups) {
  if (!weekPick) return null;
  const wholeMonth = weekPick.startsWith('m:');
  const chosen = groups
    .filter(group => wholeMonth ? NoteWeeks.monthKey(group.last) === weekPick.slice(2) : group.week === Number(weekPick.slice(2)))
    .sort((a, b) => a.week - b.week);
  if (!chosen.length) return null;
  const panel = el('section', { class: 'week-panel' },
    el('div', { class: 'week-panel-head' },
      el('b', { text: wholeMonth ? monthName(chosen[0].last) : 'Week of ' + shortDay(chosen[0].week) }),
      el('button', { type: 'button', class: 'week-close', text: 'Close' })));
  for (const group of chosen) {
    if (wholeMonth) panel.append(el('div', { class: 'week-sub', text: 'Week of ' + shortDay(group.week) }));
    panel.append(...group.nodes);
  }
  return panel;
}
preview.addEventListener('change', event => {
  if (!event.target.matches('.week-select')) return;
  rememberWeekPick(event.target.value);
  renderPreview();
  preview.querySelector('.week-select')?.focus();
});
preview.addEventListener('click', event => {
  if (!event.target.closest('.week-close')) return;
  rememberWeekPick('');
  renderPreview();
  preview.querySelector('.week-select')?.focus();
});
preview.addEventListener('toggle', event => {
  if (event.target.classList?.contains('carry')) carryOpen = event.target.open;
}, true);

// A textarea cannot fold, so compact mode keeps earlier weeks in foldedSource.
// noteText() joins them back for the preview and for every save.
let foldedSource = '';
const foldNote = $('#fold-note');
const foldText = $('#fold-text');
const foldToggle = $('#fold-toggle');
function noteText() { return foldedSource + content.value; }

function openFromOffset(text) {
  const headings = sourceHeadings(text);
  const dates = NoteWeeks.assignDates(headings.map(heading => heading.text));
  const last = NoteWeeks.lastDay(dates);
  if (!last) return -1;
  const cutoff = NoteWeeks.shownFromDay(last);
  if (!dates.some(date => date && date.getTime() < cutoff)) return -1;
  const idx = dates.findIndex(date => date && date.getTime() >= cutoff);
  return idx === -1 ? -1 : headings[idx].offset;
}
function sourceHeadings(text) {
  const headings = [];
  let offset = 0;
  let fenced = false;
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    const trimmed = line.trim();
    if (fenced) { if (/^```\s*$/.test(trimmed)) fenced = false; }
    else if (/^```\w*\s*$/.test(trimmed)) fenced = true;
    else {
      const heading = /^#{1,6}\s+(.*)$/.exec(line);
      if (heading) headings.push({ offset, text: heading[1] });
    }
    offset += line.length + 1;
  }
  return headings;
}
function latestDayIndex(texts) {
  const dates = NoteWeeks.assignDates(texts);
  let latest = -1;
  dates.forEach((date, index) => { if (date && (latest === -1 || date >= dates[latest])) latest = index; });
  return latest;
}
// Measure wrapped source lines without focusing the textarea (avoids opening mobile keyboard).
function sourceOffsetTop(offset) {
  const style = getComputedStyle(content);
  const mirrorStyle = { position: 'absolute', visibility: 'hidden', pointerEvents: 'none', boxSizing: 'border-box', width: content.clientWidth + 'px', whiteSpace: 'pre-wrap' };
  for (const prop of ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'lineHeight', 'letterSpacing', 'tabSize', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'wordBreak', 'overflowWrap']) {
    mirrorStyle[prop] = style[prop];
  }
  const marker = el('span', { style: { display: 'inline-block', height: style.lineHeight, verticalAlign: 'top' }, text: '\u200b' });
  const mirror = el('div', { style: mirrorStyle }, content.value.slice(0, offset), marker);
  document.body.append(mirror);
  const top = marker.getBoundingClientRect().top - mirror.getBoundingClientRect().top;
  mirror.remove();
  return top;
}
function scrollToLatestDay() {
  const headings = sourceHeadings(noteText());
  const latest = latestDayIndex(headings.map(heading => heading.text));
  const offset = latest === -1 ? 0 : Math.max(0, headings[latest].offset - foldedSource.length);
  content.setSelectionRange(offset, offset);
  for (const pane of [content, preview]) movedByCode.add(pane);
  if (content.clientWidth) content.scrollTop = latest === -1 ? 0 : sourceOffsetTop(offset);
  if (preview.clientWidth) {
    const shown = [...preview.children].filter(node => /^H[1-6]$/.test(node.tagName));
    const index = latestDayIndex(shown.map(node => node.textContent));
    preview.scrollTop = index === -1 ? 0 : preview.scrollTop + shown[index].getBoundingClientRect().top - preview.getBoundingClientRect().top;
  }
  requestAnimationFrame(() => requestAnimationFrame(() => { movedByCode.delete(content); movedByCode.delete(preview); }));
}
function updateFoldNote() {
  const hidden = foldedSource ? foldedSource.split('\n').length - 1 : 0;
  foldNote.hidden = !(hidden > 0 || (unraveled && openFromOffset(noteText()) > 0));
  if (foldNote.hidden) return;
  foldText.textContent = hidden ? plural(hidden, 'earlier line') + ' hidden' : 'Whole note shown';
  foldNote.title = hidden ? 'They stay in the note, and in the dropdown above the preview.' : '';
  foldToggle.textContent = hidden ? 'Show all' : 'Hide earlier lines';
}
function setNoteText(text) {
  text = text.replace(/\r\n?/g, '\n');
  const split = unraveled ? -1 : openFromOffset(text);
  foldedSource = split > 0 ? text.slice(0, split) : '';
  const shown = text.slice(foldedSource.length);
  if (content.value !== shown) content.value = shown;
  content.maxLength = Math.max(0, 200000 - foldedSource.length);
  updateFoldNote();
}
// Offsets of every task line, in the order the preview numbers them.
function taskLineOffsets(source) {
  const offsets = [];
  let offset = 0;
  let fenced = false;
  for (const line of source.replace(/\r\n?/g, '\n').split('\n')) {
    const trimmed = line.trim();
    if (fenced) { if (/^```\s*$/.test(trimmed)) fenced = false; }
    else if (/^```\w*\s*$/.test(trimmed)) fenced = true;
    else if (TASK.test(line.replace(/^(\s*>\s?)+/, ''))) offsets.push(offset);
    offset += line.length + 1;
  }
  return offsets;
}
function toggleTaskLine(line) {
  return line.replace(/\[([ xX])\]/, (_, state) => state === ' ' ? '[x]' : '[ ]');
}
// A click on a preview check box flips the matching source line without
// moving the editor's focus or scroll position.
preview.addEventListener('change', event => {
  const box = event.target;
  if (!box.matches('input[data-task]') || content.disabled || mode !== 'active') return;
  const text = noteText();
  const offset = taskLineOffsets(text)[Number(box.dataset.task)];
  if (offset === undefined) { renderPreview(); return; }
  const lines = text.slice(offset).split('\n');
  const done = /\[([ xX])\]/.exec(lines[0])[1] === ' ';
  lines[0] = toggleTaskLine(lines[0]);
  // A parent gives its new state to its subtasks.
  const subtasks = NoteTokenizer.subtaskLines(lines, 0);
  for (const at of subtasks) lines[at] = NoteTokenizer.setTaskDone(lines[at], done);
  const changed = lines.slice(0, (subtasks[subtasks.length - 1] || 0) + 1).join('\n');
  const end = offset + changed.length;
  // A task in a folded week lives outside the textarea, and its subtasks can
  // sit on the other side of the fold. Each part gets its share of the change.
  const fold = foldedSource.length;
  if (offset < fold) {
    const cut = Math.min(end, fold) - offset;
    foldedSource = foldedSource.slice(0, offset) + changed.slice(0, cut) + foldedSource.slice(offset + cut);
  }
  if (end > fold) {
    const start = Math.max(offset, fold);
    content.setRangeText(changed.slice(start - offset), start - fold, end - fold, 'preserve');
  }
  content.dispatchEvent(new Event('input', { bubbles: true }));
});
// ⌘L: turn the selected lines into tasks, or flip tasks between done and not done.
function toggleTasks() {
  if (content.disabled || busy || mode !== 'active') return;
  const value = content.value;
  const start = value.lastIndexOf('\n', content.selectionStart - 1) + 1;
  const stop = value.indexOf('\n', content.selectionEnd);
  const end = stop === -1 ? value.length : stop;
  const lines = value.slice(start, end).split('\n');
  const states = lines.map(line => { const task = TASK.exec(line); return task ? task[2] !== ' ' : null; });
  const allTasks = states.every(state => state !== null);
  const allDone = allTasks && states.every(Boolean);
  const changed = lines.map((line, index) => {
    if (states[index] !== null) return !allTasks ? line : allDone ? line.replace(/\[[xX]\]/, '[ ]') : line.replace(/\[ \]/, '[x]');
    const list = /^(\s*(?:[-*+]|\d+[.)])\s+)(.*)$/.exec(line);
    if (list) return list[1] + '[ ] ' + list[2];
    const indent = /^\s*/.exec(line)[0];
    return indent + '- [ ] ' + line.slice(indent.length);
  });
  const text = changed.join('\n');
  const single = lines.length === 1 && content.selectionStart === content.selectionEnd;
  const caret = content.selectionStart + (changed[0].length - lines[0].length);
  replaceSelection(text, start, end);
  if (single) content.setSelectionRange(Math.max(start, caret), Math.max(start, caret));
  else content.setSelectionRange(start, start + text.length);
}
function replaceSelection(text, start, end) {
  if (editor.dataset.view === 'live') {
    live.setRangeText(text, start, end, 'end');
    content.value = live.value;
    content.setSelectionRange(live.selectionStart, live.selectionEnd);
    content.dispatchEvent(new Event('input', { bubbles: true }));
    return;
  }
  content.focus();
  content.setSelectionRange(start, end);
  let ok = false;
  try { ok = document.execCommand('insertText', false, text); } catch {}
  if (!ok) {
    content.setRangeText(text, start, end, 'end');
    content.dispatchEvent(new Event('input', { bubbles: true }));
  }
}
function wrapSelection(marker) {
  if (content.disabled || busy) return;
  const start = content.selectionStart;
  const end = content.selectionEnd;
  const value = content.value;
  const selected = value.slice(start, end);
  const len = marker.length;
  if (!selected) {
    const open = value.lastIndexOf(marker, start - 1);
    const close = value.indexOf(marker, start);
    if (open !== -1 && close !== -1 && open !== close && open + len <= start && start <= close) {
      if (len === 1 && (value[open - 1] === '*' || value[close + len] === '*')) {
        replaceSelection('*' + value.slice(open - 1, close + len + 1) + '*', open - 1, close + len + 1);
        content.setSelectionRange(start + 1, start + 1);
      } else {
        replaceSelection(value.slice(open + len, close), open, close + len);
        content.setSelectionRange(start - len, start - len);
      }
      return;
    }
  }
  if (selected.length >= len * 2 && selected.startsWith(marker) && selected.endsWith(marker)
      && !(len === 1 && selected.startsWith('**') && selected.endsWith('**'))) {
    const inner = selected.slice(len, -len);
    replaceSelection(inner, start, end);
    content.setSelectionRange(start, start + inner.length);
    return;
  }
  const insideBold = len === 1 && value.slice(start - 2, start) === '**' && value.slice(end, end + 2) === '**';
  if (!insideBold && start >= len && value.slice(start - len, start) === marker && value.slice(end, end + len) === marker) {
    replaceSelection(selected, start - len, end + len);
    content.setSelectionRange(start - len, end - len);
    return;
  }
  replaceSelection(marker + selected + marker, start, end);
  content.setSelectionRange(start + len, end + len);
}

function updateControls() {
  const trashed = Boolean(current?.deleted_at);
  content.disabled = busy || trashed || (mode === 'trash' && !current);
  live.disabled = content.disabled;
  deleteButton.hidden = mode === 'trash';
  deleteButton.disabled = busy;
  restoreButton.hidden = !trashed;
  restoreButton.disabled = busy;
  purgeButton.hidden = !trashed;
  purgeButton.disabled = busy;
  newButton.hidden = mode === 'trash';
  newButton.disabled = busy;
  $('#mobile-rename').disabled = busy || !current || mode !== 'active';
  imageButton.hidden = mode === 'trash' || trashed;
  imageButton.disabled = busy;
  trashLabel.textContent = mode === 'trash' ? 'Back' : 'Trash';
  trashButton.title = mode === 'trash' ? 'Back to notes' : 'Trash';
  trashButton.setAttribute('aria-label', trashButton.title);
}
function noteDate(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  const days = Math.round((startOfDay(new Date()) - startOfDay(date)) / 86400000);
  if (days === 0) return date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  if (days === 1) return 'Yesterday';
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: days > 300 ? 'numeric' : undefined });
}

const searchBox = $('#search');
let searchQuery = '';
let searchResults = [];
let searchTimer = 0;
searchBox.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchQuery = searchBox.value.trim();
  if (!searchQuery) { render(); return; }
  searchTimer = setTimeout(async () => {
    const asked = searchQuery;
    try {
      const found = await api('?q=' + encodeURIComponent(asked));
      if (asked === searchQuery) { searchResults = found; render(); }
    } catch (error) { message(error.message, true); }
  }, 250);
});
searchBox.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || !searchBox.value) return;
  event.preventDefault();
  searchBox.value = searchQuery = '';
  render();
});
async function refreshBin() {
  try { bin.classList.toggle('full', (await api('?trash=1')).length > 0); } catch {}
}
function render() {
  main.dataset.noteTitle = current?.title || (mode === 'trash' ? 'Trash' : 'New note');
  if (renaming) return;
  list.replaceChildren();
  const shown = mode === 'active' && searchQuery ? searchResults : notes;
  for (const note of shown) {
    list.append(el('button', {
      class: 'note' + (note.id === current?.id ? ' active' : ''),
      dataset: { id: note.id },
      title: mode === 'active' ? note.title + ' — double-click to rename' : note.title,
      onclick: () => {
        const now = Date.now();
        if (lastClick.id === note.id && now - lastClick.time < 350) {
          lastClick = { id: null, time: 0 };
          if (mode === 'active') startRename(note.id);
          return;
        }
        lastClick = { id: note.id, time: now };
        openNote(note.id);
      },
    }, el('span', { class: 'note-title', text: note.title }), el('span', { class: 'note-date', text: noteDate(note.updated_at || note.deleted_at) })));
  }
  if (!shown.length) {
    list.append(el('div', { class: 'empty', text: mode === 'trash' ? 'Trash is empty.' : searchQuery ? 'No note matches.' : 'Your first page starts here.' }));
  }
}
async function startRename(id) {
  renaming = true;
  while (busy) await new Promise(resolve => setTimeout(resolve, 50));
  const button = [...list.querySelectorAll('.note')].find(item => item.dataset.id === id);
  const note = notes.find(item => item.id === id);
  if (!button || !note || mode !== 'active') { renaming = false; return; }
  inlineRename(button, note.title, {
    className: 'rename', label: 'Rename note',
    async onFinish(keep, value, input) {
      input.replaceWith(button);
      renaming = false;
      render();
      if (keep && value && value !== note.title) await renameNote(id, value);
    },
  });
}
$('#mobile-rename').addEventListener('click', () => {
  if (busy || !current || mode !== 'active') return;
  searchBox.value = searchQuery = '';
  render();
  window.mobileNavigation?.open();
  startRename(current.id);
});
async function renameNote(id, newTitle) {
  try {
    const note = await api('/' + id);
    const saved = await api('/' + id, { method: 'PUT', body: { title: newTitle, content: note.content, version: note.version } });
    notes = notes.map(item => item.id === saved.id ? { ...item, title: saved.title } : item);
    if (current?.id === saved.id) current = { ...current, title: saved.title, version: saved.version };
    message('Renamed');
    render();
  } catch (error) { message(error.message, true); }
}
function setBusy(value) { busy = value; updateControls(); render(); }
function resetDraft() {
  showReport(false);
  clearTimeout(timer);
  current = null;
  closePinnedEditor();
  restoreWeekPick(null);
  foldedSource = content.value = '';
  renderPreview();
  dirty = blocked = false;
  blockedMessage = '';
  updateControls();
  render();
}
function show(note) {
  showReport(false);
  current = note;
  restoreWeekPick(note.id);
  setNoteText(note.content);
  renderPreview();
  dirty = blocked = false;
  blockedMessage = '';
  updateControls();
  render();
  document.dispatchEvent(new Event('note-shown'));
  const text = noteText();
  requestAnimationFrame(() => { if (current === note && noteText() === text) scrollToLatestDay(); });
}
function schedule() {
  clearTimeout(timer);
  if (!blocked && mode !== 'trash') timer = setTimeout(saveNote, AUTOSAVE_DELAY);
}
async function flush() {
  clearTimeout(timer);
  if (savingPromise) { try { await savingPromise; } catch {} }
  if (!dirty) return true;
  if (await saveNote()) return true;
  return confirm('Your latest changes could not be saved. Leave and discard them?');
}
async function saveNote() {
  clearTimeout(timer);
  if (mode === 'trash') return false;
  while (savingPromise) { try { await savingPromise; } catch {} }
  if (!dirty) { if (current) message('Saved'); return true; }
  if (!current && !noteText()) { dirty = false; message('New note'); return true; }
  savingPromise = doSave();
  try {
    await savingPromise;
    blocked = false;
    blockedMessage = '';
    return true;
  } catch (error) {
    message(error.message, true);
    if (error.status === 409 || error.status === 410) {
      blocked = true;
      blockedMessage = error.message;
      if (error.status === 410 && current) { notes = notes.filter(item => item.id !== current.id); render(); }
    }
    return false;
  } finally { savingPromise = null; }
}
async function doSave() {
  message('Saving…');
  const sentTitle = current?.title || 'Untitled note';
  const sentContent = noteText();
  const saved = await api(current ? '/' + current.id : '', {
    method: current ? 'PUT' : 'POST',
    body: { title: sentTitle, content: sentContent, version: current?.version },
  });
  current = saved;
  notes = [saved, ...notes.filter(item => item.id !== saved.id)];
  if (noteText() === sentContent) {
    if (saved.content !== sentContent) setNoteText(saved.content);
    dirty = false;
    message('Saved');
  } else {
    dirty = true;
    message('Unsaved');
    schedule();
  }
  updateControls();
  render();
}
async function openNote(id, { active = false } = {}) {
  if (busy || !(await flush())) return;
  setBusy(true);
  message('Loading…');
  try {
    if (active && mode === 'trash') { notes = await api(''); mode = 'active'; }
    show(await api('/' + id));
    message(current.deleted_at ? 'In trash — restore it to edit.' : 'Saved');
  } catch (error) { message(error.message, true); }
  finally { setBusy(false); }
}
document.addEventListener('interview-note-saved', event => {
  if (mode !== 'active') return;
  const note = event.detail;
  notes = [note, ...notes.filter(item => item.id !== note.id)];
  render();
});
newButton.onclick = async () => {
  if (busy || mode === 'trash' || !(await flush())) return;
  resetDraft();
  message('New note');
  if (phoneLayout.matches) { view = 'edit'; applyView(); }
  window.mobileNavigation?.close(false);
  content.focus();
};
trashButton.onclick = async () => {
  if (busy || (mode === 'active' && !(await flush()))) return;
  mode = mode === 'active' ? 'trash' : 'active';
  resetDraft();
  setBusy(true);
  try {
    notes = await api(mode === 'trash' ? '?trash=1' : '');
    message(mode === 'trash' ? (notes.length ? 'Trash — select a note to restore.' : 'Trash is empty.') : 'Notes');
  } catch (error) { message(error.message, true); }
  finally { setBusy(false); }
  if (mode === 'active') {
    refreshBin();
    if (notes.length) await openNote(notes[0].id);
    else { message('New note'); content.focus(); }
  }
};
async function removeCurrent(query, confirmText, statusText, emptyText) {
  if (!confirm(confirmText)) return;
  clearTimeout(timer);
  setBusy(true);
  let moveOn = false;
  try {
    await api('/' + current.id + query, { method: 'DELETE' });
    notes = notes.filter(item => item.id !== current.id);
    current = null;
    dirty = false;
    message(statusText);
    refreshBin();
    moveOn = true;
  } catch (error) { message(error.message, true); }
  finally { setBusy(false); }
  if (moveOn) {
    if (notes.length) await openNote(notes[0].id);
    else { resetDraft(); message(emptyText); }
  }
}
deleteButton.onclick = async () => {
  if (busy || mode === 'trash') return;
  if (!current) {
    if (noteText() && !confirm('Discard this draft?')) return;
    resetDraft();
    message('New note');
    content.focus();
    return;
  }
  await removeCurrent('', `Move "${current.title}" to trash?`, 'Moved to trash', 'Moved to trash');
};
restoreButton.onclick = async () => {
  if (busy || !current?.deleted_at) return;
  const id = current.id;
  setBusy(true);
  try {
    const note = await api('/' + id + '/restore', { method: 'POST' });
    mode = 'active';
    notes = await api('');
    show(note);
    message('Restored');
    refreshBin();
  } catch (error) { message(error.message, true); }
  finally { setBusy(false); }
};
purgeButton.onclick = async () => {
  if (busy || !current?.deleted_at) return;
  await removeCurrent('?forever=1', `Delete "${current.title}" forever? This cannot be undone.`, 'Deleted forever', 'Trash is empty.');
};

const REFOLD_PAUSE = 800;
let refoldTimer;
content.addEventListener('input', () => {
  dirty = true;
  renderPreview();
  message(blocked ? blockedMessage : 'Unsaved', blocked);
  schedule();
  clearTimeout(refoldTimer);
  refoldTimer = setTimeout(refoldKeepingCaret, REFOLD_PAUSE);
});
// In split view the two panes scroll together, whichever one you scroll.
const movedByCode = new Set();
function followScroll(from, to) {
  from.addEventListener('scroll', () => {
    if (movedByCode.delete(from) || editor.dataset.view !== 'split') return;
    const fromRange = from.scrollHeight - from.clientHeight;
    const toRange = to.scrollHeight - to.clientHeight;
    if (fromRange <= 0 || toRange <= 0) return;
    const next = (from.scrollTop / fromRange) * toRange;
    if (Math.abs(to.scrollTop - next) < 1) return;
    movedByCode.add(to);
    to.scrollTop = next;
    requestAnimationFrame(() => requestAnimationFrame(() => movedByCode.delete(to)));
  }, { passive: true });
}
followScroll(content, preview);
followScroll(preview, content);

let tabMovesFocus = false;
content.addEventListener('keydown', event => {
  if (event.key === 'Escape') { tabMovesFocus = true; return; }
  if (event.key !== 'Tab') { tabMovesFocus = false; return; }
  if (tabMovesFocus || event.ctrlKey || event.metaKey || event.altKey) return;
  event.preventDefault();
  if (event.shiftKey) {
    const start = content.selectionStart;
    if (start > 0 && content.selectionEnd === start && content.value[start - 1] === '\t') {
      let ok = false;
      content.setSelectionRange(start - 1, start);
      try { ok = document.execCommand('delete'); } catch {}
      if (!ok) { content.setRangeText('', start - 1, start, 'end'); content.dispatchEvent(new Event('input', { bubbles: true })); }
    }
    return;
  }
  replaceSelection('\t', content.selectionStart, content.selectionEnd);
});
content.addEventListener('blur', () => { tabMovesFocus = false; clearTimeout(refoldTimer); refoldKeepingCaret(); });

const VIEW_KEY = 'noteView';
const savedView = store.get(VIEW_KEY);
if (savedView && ['edit', 'live', 'split', 'preview'].includes(savedView)) view = savedView;
function applyView() {
  const shown = phoneLayout.matches && view === 'split' ? 'edit' : view;
  editor.dataset.view = shown;
  for (const button of viewButtons) {
    const active = button.dataset.view === shown;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  }
  if (shown !== 'edit') renderPreview();
}
for (const button of viewButtons) {
  button.onclick = () => { view = button.dataset.view; applyView(); store.set(VIEW_KEY, view); };
}

const FOCUS_KEY = 'noteFocus';
const focusMode = $('#focus-mode');
focusMode.checked = store.get(FOCUS_KEY) === '1';
function applyFocus() {
  document.body.classList.toggle('focus', focusMode.checked);
  if (focusMode.checked && !phoneLayout.matches) { editor.dataset.view = 'split'; renderPreview(); }
  else applyView();
}
focusMode.addEventListener('change', () => {
  if (focusMode.checked) showReport(false);
  applyFocus();
  store.set(FOCUS_KEY, focusMode.checked ? '1' : '0');
});
applyFocus();
phoneLayout.addEventListener('change', applyFocus);

function resplitSource() {
  const folded = foldedSource.length;
  const start = content.selectionStart + folded;
  const end = content.selectionEnd + folded;
  const text = noteText();
  foldedSource = content.value = '';
  setNoteText(text);
  const shift = foldedSource.length;
  content.setSelectionRange(Math.max(0, start - shift), Math.max(0, end - shift));
  content.scrollTop = 0;
  renderPreview();
}
function showUnraveled() {
  unravelButton.dataset.mobileLabel = unraveled ? 'Fold earlier days' : 'Show whole note';
  unravelButton.setAttribute('aria-pressed', String(unraveled));
  unravelButton.textContent = unraveled ? '⤡' : '⤢';
  unravelButton.title = unraveled ? 'Fold the earlier weeks again' : 'Unravel: show every week and day';
  unravelButton.setAttribute('aria-label', unravelButton.title);
}
function toggleUnravel() { unraveled = !unraveled; showUnraveled(); resplitSource(); }
unravelButton.addEventListener('click', toggleUnravel);
foldToggle.addEventListener('click', toggleUnravel);
showUnraveled();

// Edit the pinned callout in place without unfolding history or moving either pane.
const pinnedForm = $('#pinned-form');
const pinnedInput = $('#pinned-input');
const pinnedEdit = $('#pinned-edit');
let pinnedDraft = null;
function closePinnedEditor() {
  pinnedDraft = null;
  pinnedForm.hidden = true;
  pinnedText.hidden = pinnedEdit.hidden = false;
}
pinnedEdit.addEventListener('click', () => {
  if (mode !== 'active' || !current || blocked || busy) return;
  const pin = pinnedReminderAt(noteText());
  if (pin.end < 0) return;
  pinnedDraft = { id: current.id, original: noteText().slice(pin.start, pin.end) };
  pinnedInput.value = pin.text;
  pinnedInput.setCustomValidity('');
  pinnedForm.hidden = false;
  pinnedText.hidden = pinnedEdit.hidden = true;
  pinnedInput.focus();
});
$('#pinned-cancel').addEventListener('click', () => { closePinnedEditor(); pinnedEdit.focus(); });
pinnedInput.addEventListener('input', () => pinnedInput.setCustomValidity(''));
pinnedForm.addEventListener('keydown', event => {
  if (event.key === 'Escape') { event.preventDefault(); closePinnedEditor(); pinnedEdit.focus(); }
});
pinnedForm.addEventListener('submit', event => {
  event.preventDefault();
  if (!pinnedDraft || current?.id !== pinnedDraft.id || mode !== 'active' || blocked || busy) return;
  const source = noteText();
  const pin = pinnedReminderAt(source);
  if (source.slice(pin.start, pin.end) !== pinnedDraft.original) {
    pinnedInput.setCustomValidity('The reminder changed. Cancel and reopen it to edit the latest text.');
    pinnedInput.reportValidity();
    return;
  }
  const text = pinnedInput.value.trim();
  const updated = source.slice(0, pin.start) + '> [!pin] ' + text.split('\n').join('\n> ') + source.slice(pin.end);
  if (!text || updated.length > 200000) {
    pinnedInput.setCustomValidity(text ? 'The note exceeds the 200,000 character limit.' : 'Enter a reminder.');
    pinnedInput.reportValidity();
    return;
  }
  const scroll = content.scrollTop;
  const selection = [content.selectionStart, content.selectionEnd];
  setNoteText(updated);
  content.setSelectionRange(...selection);
  closePinnedEditor();
  content.dispatchEvent(new Event('input', { bubbles: true }));
  content.scrollTop = scroll;
  pinnedEdit.focus();
});
document.addEventListener('note-shown', closePinnedEditor);

function refoldKeepingCaret() {
  if (unraveled || editor.dataset.view === 'live') return;
  const split = Math.max(0, openFromOffset(noteText()));
  if (split === foldedSource.length) return;
  const caret = content.selectionEnd + foldedSource.length;
  if ((document.activeElement === content || document.activeElement === live) && caret < split) return;
  const before = content.clientWidth ? sourceOffsetTop(content.selectionEnd) - content.scrollTop : 0;
  resplitSource();
  movedByCode.add(content);
  if (content.clientWidth) content.scrollTop = Math.max(0, sourceOffsetTop(content.selectionEnd) - before);
  requestAnimationFrame(() => movedByCode.delete(content));
}

const SPELL_KEY = 'noteSpellcheck';
if (store.get(SPELL_KEY) === '0') spellcheck.checked = false;
const applySpellcheck = () => { content.spellcheck = spellcheck.checked; };
spellcheck.addEventListener('change', () => { applySpellcheck(); store.set(SPELL_KEY, spellcheck.checked ? '1' : '0'); });
applySpellcheck();

document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && main.dataset.page === 'report' && !event.isComposing) {
    event.preventDefault();
    if (editingId) { editingId = null; renderReport(); return; }
    showReport(false);
    reportButton.focus();
    return;
  }
  if (!(event.metaKey || event.ctrlKey)) return;
  if (document.activeElement === live) content.setSelectionRange(live.selectionStart, live.selectionEnd);
  const key = event.key.toLowerCase();
  const inEditor = document.activeElement === content || document.activeElement === live;
  if (key === 's') { event.preventDefault(); if (!busy && mode === 'active') saveNote(); }
  else if ((key === 'b' || key === 'i') && inEditor) { event.preventDefault(); if (mode === 'active') wrapSelection(key === 'b' ? '**' : '*'); }
  else if (key === '\\' && !event.shiftKey && !event.altKey) { event.preventDefault(); applyCollapsed(!document.body.classList.contains('collapsed')); }
  else if (key === 'l' && inEditor && !event.shiftKey && !event.altKey) { event.preventDefault(); toggleTasks(); }
});
window.addEventListener('beforeunload', event => {
  if (dirty && mode === 'active') { event.preventDefault(); event.returnValue = ''; }
});
if (!/Mac|iPhone|iPad/.test(navigator.platform)) document.querySelectorAll('.menu-cheat kbd').forEach(key => { key.textContent = key.textContent.replace('⌘', 'Ctrl '); });

function bindPopup(container, trigger, menu, { onOpen, stopEscape = false } = {}) {
  const show = (open, restoreFocus = false) => {
    menu.hidden = !open;
    trigger.setAttribute('aria-expanded', String(open));
    if (open) onOpen?.();
    else if (restoreFocus) trigger.focus();
  };
  trigger.addEventListener('click', () => show(menu.hidden));
  document.addEventListener('click', event => { if (!container.contains(event.target)) show(false); });
  container.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !menu.hidden) { event.preventDefault(); if (stopEscape) event.stopPropagation(); show(false, true); }
  });
  return show;
}
const moreMenu = $('#more-menu');
const showMore = bindPopup($('.more'), $('#more'), moreMenu, { stopEscape: true });
moreMenu.addEventListener('click', event => { if (event.target.closest('button')) showMore(false); });

const sizeKey = () => phoneLayout.matches ? 'noteMobileSize' : 'noteSize';
const sizeOptions = $('#size-options');
const sizeChoices = [...sizeOptions.querySelectorAll('[data-size]')];
let noteSize = phoneLayout.matches ? '16' : '14';
function applySize() {
  document.documentElement.style.setProperty('--note-size', noteSize + 'px');
  size.textContent = noteSize + ' px ▾';
  size.setAttribute('aria-label', 'Text size: ' + noteSize + ' pixels');
  for (const choice of sizeChoices) choice.setAttribute('aria-pressed', String(choice.dataset.size === noteSize));
}
const showSizeOptions = bindPopup($('.size-picker'), size, sizeOptions, {
  onOpen: () => sizeChoices.find(choice => choice.dataset.size === noteSize)?.focus(),
});
function loadSize() {
  noteSize = phoneLayout.matches ? '16' : '14';
  const saved = store.get(sizeKey());
  if (sizeChoices.some(choice => choice.dataset.size === saved)) noteSize = saved;
  applySize();
}
loadSize();
phoneLayout.addEventListener('change', loadSize);
for (const choice of sizeChoices) {
  choice.onclick = () => { noteSize = choice.dataset.size; applySize(); store.set(sizeKey(), noteSize); showSizeOptions(false, true); };
}
$('.size-picker').addEventListener('keydown', event => {
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  if (sizeOptions.hidden) { showSizeOptions(true); return; }
  const index = sizeChoices.indexOf(document.activeElement);
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? sizeChoices.length - 1
    : (index + (event.key === 'ArrowDown' ? 1 : -1) + sizeChoices.length) % sizeChoices.length;
  sizeChoices[next].focus();
});

// Images live separately from note text. Insert links only after upload succeeds.
const MAX_IMAGE_BYTES = 1_500_000;
async function prepareImage(file) {
  if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(file.type)) throw new Error('Use a PNG, JPEG, WebP or GIF image.');
  if (file.size > 20_000_000) throw new Error('Choose an image smaller than 20 MB.');
  if (file.size <= MAX_IMAGE_BYTES) return file;
  if (file.type === 'image/gif') throw new Error('Animated GIFs must be smaller than 1.5 MB.');
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 2400 / Math.max(image.naturalWidth, image.naturalHeight));
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext('2d');
    for (let attempt = 0; attempt < 4; attempt += 1) {
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', attempt ? .8 : .92));
      if (blob && blob.size <= MAX_IMAGE_BYTES) return blob;
      canvas.width = Math.max(1, Math.round(canvas.width * .75));
      canvas.height = Math.max(1, Math.round(canvas.height * .75));
    }
    throw new Error('This image is too large. Try a smaller version.');
  } finally { URL.revokeObjectURL(url); }
}
async function uploadImages(files) {
  if (!files.length || busy || content.disabled || mode !== 'active') return;
  const start = content.selectionStart;
  const end = content.selectionEnd;
  const links = [];
  let failure = '';
  setBusy(true);
  try {
    for (let index = 0; index < files.length; index += 1) {
      message(`Uploading image ${index + 1} of ${files.length}…`);
      const image = await prepareImage(files[index]);
      const result = await jsonApi('/api/images', '', { method: 'POST', headers: { 'Content-Type': image.type }, body: image });
      const caption = files[index].name.replace(/\.[^.]+$/, '').replace(/[\[\]\\\r\n]/g, ' ').trim().slice(0, 120);
      links.push(`![${caption}](${result.url})`);
    }
  } catch (error) { failure = error.message || 'Image upload failed. Please try again.'; }
  finally { setBusy(false); }
  if (links.length) {
    const markdown = '\n\n' + links.join('\n\n') + '\n\n';
    if (noteText().length - (end - start) + markdown.length > content.maxLength) {
      message('This note is full. Make room before adding images.', true);
      return;
    }
    replaceSelection(markdown, start, end);
    if (view !== 'live') { view = phoneLayout.matches ? 'preview' : 'split'; applyView(); }
  }
  if (failure) message(failure, true);
}
imageButton.onclick = () => imageFile.click();
imageFile.onchange = () => { uploadImages([...imageFile.files]); imageFile.value = ''; };
for (const field of [content, live]) field.addEventListener('paste', event => {
  const files = [...(event.clipboardData?.files || [])];
  if (!files.length) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  uploadImages(files);
}, true);
bindFileDrop(editor, 'image-drop', uploadImages, () => !busy && !content.disabled);
for (const type of ['dragover', 'drop']) document.addEventListener(type, event => {
  if ([...event.dataTransfer.types].includes('Files')) event.preventDefault();
});
const imageViewer = $('#image-viewer');
const enlargedImage = $('#enlarged-image');
preview.addEventListener('click', event => {
  const image = event.target.closest('.note-image')?.querySelector('img');
  if (!image) return;
  enlargedImage.src = image.src;
  enlargedImage.alt = image.alt;
  $('#image-caption').textContent = image.alt;
  imageViewer.showModal();
});
$('#close-image').onclick = () => imageViewer.close();
imageViewer.addEventListener('click', event => { if (event.target === imageViewer) imageViewer.close(); });
imageViewer.addEventListener('close', () => enlargedImage.removeAttribute('src'));
preview.addEventListener('error', event => {
  const button = event.target.tagName === 'IMG' && event.target.closest('.note-image');
  if (button && !button.querySelector('.image-error')) button.append(el('span', { class: 'image-error', text: 'Image unavailable' }));
}, true);

// Time tracker. One entry runs at a time. Totals are computed in local time.
const task = $('#task');
const clock = $('#clock');
const toggleTimer = $('#toggle-timer');
const reportButton = $('#report');
const reportView = $('#report-view');
const weekChart = $('#week-chart');
const entriesView = $('#entries');
const sums = {
  today: [$('#sum-today'), $('#report-today')],
  week: [$('#sum-week'), $('#report-week')],
  month: [$('#sum-month'), $('#report-month')],
};
let entries = [];
let running = null;
let timerBusy = false;
let editingId = null;
let clockTick = null;

const timeApi = (path, options) => jsonApi('/api/time', path, options);
const startOfWeek = date => { const day = startOfDay(date); day.setDate(day.getDate() - ((day.getDay() + 6) % 7)); return day; };
const startOfMonth = date => new Date(date.getFullYear(), date.getMonth(), 1);
const addDays = (date, days) => { const next = new Date(date); next.setDate(next.getDate() + days); return next; };
const entryEnd = (entry, now) => entry.stopped_at ? Date.parse(entry.stopped_at) : now;
const overlap = (entry, from, to, now) => Math.max(0, Math.min(entryEnd(entry, now), to.getTime()) - Math.max(Date.parse(entry.started_at), from.getTime()));
const total = (from, to, now) => entries.reduce((sum, entry) => sum + overlap(entry, from, to, now), 0);
const pad2 = n => String(n).padStart(2, '0');
const formatHours = ms => { const m = Math.floor(ms / 60000); return `${Math.floor(m / 60)}:${pad2(m % 60)}`; };
const formatClock = ms => { const s = Math.floor(ms / 1000); return `${Math.floor(s / 3600)}:${pad2(Math.floor((s % 3600) / 60))}:${pad2(s % 60)}`; };
const formatTime = iso => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const formatDay = date => date.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });
const localInputValue = iso => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
};

function updateTotals() {
  const nowDate = new Date();
  const now = nowDate.getTime();
  const today = startOfDay(nowDate);
  const week = startOfWeek(nowDate);
  const values = {
    today: total(today, addDays(today, 1), now),
    week: total(week, addDays(week, 7), now),
    month: total(startOfMonth(nowDate), new Date(nowDate.getFullYear(), nowDate.getMonth() + 1, 1), now),
  };
  for (const [key, value] of Object.entries(values)) {
    for (const element of sums[key]) element.textContent = formatHours(value);
  }
}
function updateClock() {
  const elapsed = running ? Date.now() - Date.parse(running.started_at) : 0;
  clock.textContent = running ? formatClock(elapsed) : '0:00:00';
  updateTotals();
  if (running && main.dataset.page === 'report') {
    const duration = entriesView.querySelector(`[data-id="${running.id}"] .entry-duration`);
    if (duration) duration.textContent = formatClock(elapsed);
  }
}
function applyRunning() {
  running = entries.find(entry => !entry.stopped_at) || null;
  toggleTimer.textContent = running ? 'Stop' : 'Start';
  toggleTimer.classList.toggle('running', Boolean(running));
  toggleTimer.disabled = task.disabled = timerBusy;
  if (running) {
    if (document.activeElement !== task) task.value = running.description;
    document.title = 'Notes — ' + (running.description || 'Timer running');
    if (!clockTick) clockTick = setInterval(updateClock, 1000);
  } else {
    document.title = 'Notes';
    clearInterval(clockTick);
    clockTick = null;
  }
  updateClock();
}
async function loadEntries() {
  const now = new Date();
  const since = new Date(Math.min(startOfWeek(now).getTime(), startOfMonth(now).getTime()));
  entries = await timeApi('?since=' + encodeURIComponent(since.toISOString()));
  applyRunning();
  if (main.dataset.page === 'report' && !editingId) renderReport();
}
async function withTimer(action) {
  if (timerBusy) return;
  timerBusy = true;
  applyRunning();
  try { await action(); }
  catch (error) { message(error.message, true); }
  finally { timerBusy = false; applyRunning(); }
}
toggleTimer.onclick = () => withTimer(async () => {
  if (running) {
    const stopped = await timeApi('/' + running.id + '/stop', { method: 'POST' });
    entries = entries.map(entry => entry.id === stopped.id ? stopped : entry);
    task.value = stopped.description;
    message('Timer stopped');
  } else {
    const started = await timeApi('', { method: 'POST', body: { description: task.value.trim() } });
    entries = [started, ...entries.map(entry => entry.stopped_at ? entry : { ...entry, stopped_at: started.started_at })];
    message('Timer started');
  }
  if (main.dataset.page === 'report') renderReport();
});
task.addEventListener('keydown', event => {
  if (event.key === 'Enter' && !running) { event.preventDefault(); toggleTimer.click(); }
});
task.addEventListener('change', () => {
  if (!running || task.value.trim() === running.description) return;
  timeApi('/' + running.id, { method: 'PUT', body: { description: task.value.trim() } }).then(saved => {
    entries = entries.map(entry => entry.id === saved.id ? saved : entry);
    applyRunning();
    if (main.dataset.page === 'report') renderReport();
  }).catch(error => message(error.message, true));
});

function renderWeekChart() {
  const nowDate = new Date();
  const now = nowDate.getTime();
  const weekStart = startOfWeek(nowDate);
  const today = startOfDay(nowDate).getTime();
  const days = Array.from({ length: 7 }, (_, offset) => {
    const from = addDays(weekStart, offset);
    return { from, ms: total(from, addDays(from, 1), now) };
  });
  const max = Math.max(...days.map(day => day.ms), 1);
  weekChart.replaceChildren(...days.map(day => el('div', {
    class: 'bar' + (day.from.getTime() === today ? ' today' : ''),
    title: `${formatDay(day.from)}: ${formatHours(day.ms)}`,
  },
    el('span', { class: 'bar-value', text: day.ms ? formatHours(day.ms) : '' }),
    el('div', { class: 'bar-fill', style: { height: Math.round((day.ms / max) * 100) + '%' } }),
    el('span', { class: 'bar-label', text: day.from.toLocaleDateString([], { weekday: 'short' }) }),
  )));
}
function entryRow(entry) {
  const now = Date.now();
  if (editingId === entry.id) return el('div', { class: 'entry editing', dataset: { id: entry.id } }, entryForm(entry));
  return el('div', { class: 'entry', dataset: { id: entry.id } },
    el('span', { class: 'entry-desc' + (entry.description ? '' : ' empty'), text: entry.description || 'No description', title: entry.description }),
    el('span', { class: 'entry-range', text: `${formatTime(entry.started_at)} – ${entry.stopped_at ? formatTime(entry.stopped_at) : 'now'}` }),
    el('span', { class: 'entry-duration', text: entry.stopped_at ? formatHours(entryEnd(entry, now) - Date.parse(entry.started_at)) : formatClock(now - Date.parse(entry.started_at)) }),
    el('span', { class: 'entry-actions' },
      entry.stopped_at && el('button', { text: 'Edit', onclick: () => { editingId = entry.id; renderReport(); } }),
      el('button', { class: 'danger', text: 'Delete', onclick: () => deleteEntry(entry) }),
    ));
}
function entryForm(entry) {
  const description = el('input', { type: 'text', value: entry.description, maxLength: 200, placeholder: 'Description', 'aria-label': 'Description' });
  const started = el('input', { type: 'datetime-local', value: localInputValue(entry.started_at), required: true, 'aria-label': 'Start time' });
  const stopped = el('input', { type: 'datetime-local', value: localInputValue(entry.stopped_at), required: true, 'aria-label': 'Stop time' });
  const form = el('form', {
    class: 'entry-form',
    onsubmit: event => {
      event.preventDefault();
      const startedAt = new Date(started.value);
      const stoppedAt = new Date(stopped.value);
      if (Number.isNaN(startedAt.getTime()) || Number.isNaN(stoppedAt.getTime())) { message('Give the entry a valid start and stop time.', true); return; }
      if (stoppedAt < startedAt) { message('The stop time must come after the start time.', true); return; }
      withTimer(async () => {
        const saved = await timeApi('/' + entry.id, {
          method: 'PUT', body: { description: description.value.trim(), started_at: startedAt.toISOString(), stopped_at: stoppedAt.toISOString() },
        });
        entries = entries.map(item => item.id === saved.id ? saved : item);
        editingId = null;
        message('Entry saved');
        renderReport();
      });
    },
  }, description, started, stopped, el('span', { class: 'entry-form-actions' },
    el('button', { type: 'button', class: 'tool', text: 'Cancel', onclick: () => { editingId = null; renderReport(); } }),
    el('button', { type: 'submit', class: 'tool', text: 'Save' }),
  ));
  description.focus();
  return form;
}
async function deleteEntry(entry) {
  if (!confirm(`Delete ${entry.description ? `"${entry.description}"` : 'this entry'}? This cannot be undone.`)) return;
  await withTimer(async () => {
    await timeApi('/' + entry.id, { method: 'DELETE' });
    entries = entries.filter(item => item.id !== entry.id);
    if (editingId === entry.id) editingId = null;
    message('Entry deleted');
    renderReport();
  });
}
function renderReport() {
  updateTotals();
  renderWeekChart();
  const now = Date.now();
  const monthStart = startOfMonth(new Date());
  const shown = entries.filter(entry => entryEnd(entry, now) >= monthStart.getTime())
    .sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at));
  if (!shown.length) {
    entriesView.replaceChildren(el('div', { class: 'empty', text: 'No time tracked this month. Type a task and press Start.' }));
    return;
  }
  const groups = new Map();
  for (const entry of shown) {
    const key = startOfDay(new Date(entry.started_at)).getTime();
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(entry);
  }
  entriesView.replaceChildren(...[...groups].map(([key, group]) => {
    const day = new Date(key);
    return el('section', { class: 'day' },
      el('div', { class: 'day-head' }, el('span', { text: formatDay(day) }), el('b', { text: formatHours(total(day, addDays(day, 1), now)) })),
      ...group.map(entryRow));
  }));
}

const subpages = [];
function showReport(open) {
  for (const page of subpages) page.close?.();
  main.dataset.page = open ? 'report' : 'notes';
  reportView.hidden = !open;
  if (open) renderReport();
  else editingId = null;
}
function registerPage(page) {
  subpages.push(page);
  if (window.notesReady) page.route?.();
}
window.addEventListener('hashchange', () => { for (const page of subpages) page.route?.(); });
window.App = { $, el, store, jsonApi, inlineRename, setStatus, formatBytes, armDelete, uploadFile, bindFileDrop, registerPage };

reportButton.onclick = () => showReport(main.dataset.page !== 'report');
$('#close-report').onclick = () => showReport(false);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') loadEntries().catch(error => message(error.message, true));
});
setInterval(() => { if (document.visibilityState === 'visible') loadEntries().catch(() => {}); }, 60_000);
setInterval(() => {
  if (!running) return;
  timeApi('/' + running.id + '/heartbeat', { method: 'POST' })
    .then(updated => { if (updated.stopped_at) return loadEntries(); })
    .catch(() => {});
}, 5 * 60_000);
loadEntries().catch(error => message(error.message, true));

// Size the workspace to the visible viewport on phones without fighting Android's keyboard.
if (window.visualViewport) {
  const viewport = window.visualViewport;
  const fit = () => { if (phoneLayout.matches && viewport.scale === 1) document.documentElement.style.setProperty('--vvh', viewport.height + 'px'); };
  viewport.addEventListener('resize', fit);
  phoneLayout.addEventListener('change', () => { document.documentElement.style.removeProperty('--vvh'); fit(); });
  fit();
}

// The sidebar folds to a narrow rail with one button. The choice is remembered.
const COLLAPSE_KEY = 'noteSidebarCollapsed';
const collapseButton = $('#collapse');
function applyCollapsed(collapsed) {
  document.body.classList.toggle('collapsed', collapsed);
  collapseButton.textContent = collapsed ? '›' : '‹';
  const label = collapsed ? 'Show the sidebar (⌘\\)' : 'Collapse the sidebar (⌘\\)';
  collapseButton.title = label;
  collapseButton.setAttribute('aria-label', label);
  collapseButton.setAttribute('aria-expanded', String(!collapsed));
  store.set(COLLAPSE_KEY, collapsed ? '1' : '0');
}
collapseButton.addEventListener('click', () => applyCollapsed(!document.body.classList.contains('collapsed')));
applyCollapsed(store.get(COLLAPSE_KEY) === '1');
refreshBin();

async function init() {
  setBusy(true);
  try {
    notes = await api('');
    setBusy(false);
    if (notes.length) await openNote(notes[0].id);
    else { message('New note'); content.focus(); }
  } catch (error) { setBusy(false); message(error.message, true); }
}
init().then(() => {
  window.notesReady = true;
  for (const page of subpages) page.route?.();
});
