// The live editor: one `contenteditable` element shows rendered lines, revealing
// raw Markdown on the active line/span. Exposes the textarea subset app.js uses.
(function (root) {
  const { tokenizeDocument, retokenize, revealedMarks, subtaskLines, setTaskDone } = root.NoteTokenizer;
  const HISTORY_LIMIT = 200;
  const TYPING_PAUSE = 1000;
  const safeUrl = href => (/^(https?:\/\/|\/)/i.test(href) ? href : null);

  function create(host) {
    let text = '';
    let lines = [''];
    let tokens = [];
    let starts = [0];
    let composing = false;
    let pointerDown = false;
    let tabMovesFocus = false;
    let activeLine = -1;
    let disabled = false;
    const undoStack = [];
    const redoStack = [];
    let lastKind = '';
    let lastTime = 0;
    let lastCaret = -1;

    function setEditable(on) {
      if (!on) { host.contentEditable = 'false'; return; }
      host.contentEditable = 'plaintext-only';
      if (host.contentEditable !== 'plaintext-only') host.contentEditable = 'true';
    }
    host.classList.add('live-view');
    host.setAttribute('role', 'textbox');
    host.setAttribute('aria-multiline', 'true');
    setEditable(true);

    // ---- Offsets -------------------------------------------------------

    function rebuildStarts() {
      starts = new Array(lines.length);
      let position = 0;
      for (let i = 0; i < lines.length; i += 1) { starts[i] = position; position += lines[i].length + 1; }
    }

    function lineAt(offset) {
      let low = 0;
      let high = lines.length - 1;
      while (low < high) {
        const mid = (low + high + 1) >> 1;
        if (starts[mid] <= offset) low = mid; else high = mid - 1;
      }
      return low;
    }

    function domToOffset(node, offset) {
      if (node === host) return offset >= lines.length ? text.length : starts[offset];
      let line = node;
      while (line && line.parentNode !== host) line = line.parentNode;
      if (!line) return null;
      const range = document.createRange();
      range.setStart(line, 0);
      range.setEnd(node, offset);
      return starts[Array.prototype.indexOf.call(host.children, line)] + range.toString().length;
    }

    function offsetToPoint(offset) {
      const index = lineAt(offset);
      const line = host.children[index];
      const column = offset - starts[index];
      const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
      let position = 0;
      let hiddenMatch = null;
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const end = position + node.data.length;
        if (column >= position && column <= end) {
          if (!node.parentNode.classList.contains('live-hide')) return [node, column - position];
          hiddenMatch ||= [node, column - position];
        }
        position = end;
      }
      return hiddenMatch || [line, 0];
    }

    function readSelection() {
      const selection = document.getSelection();
      if (!selection.rangeCount || !host.contains(selection.anchorNode)) return null;
      const anchor = domToOffset(selection.anchorNode, selection.anchorOffset);
      const focus = domToOffset(selection.focusNode, selection.focusOffset);
      return anchor === null || focus === null ? null : [anchor, focus];
    }

    function writeSelection(anchor, focus) {
      const [anchorNode, anchorOffset] = offsetToPoint(anchor);
      const [focusNode, focusOffset] = offsetToPoint(focus);
      document.getSelection().setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset);
    }

    // ---- Drawing -------------------------------------------------------

    const signature = (token, caret) => caret === null ? '-' : '+' + revealedMarks(token, caret).map(m => m[0] + ':' + m[1]).join(',');
    const hideableMarks = (token, line) => (token.type === 'fence' || (token.type === 'list' && token.ordered)) ? [] : token.type === 'image' ? [[0, line.length]] : token.marks;
    const inside = (ranges, start, end) => ranges.some(range => range[0] <= start && end <= range[1]);

    function imageWidget(href, alt, className) {
      const url = safeUrl(href);
      if (!url) return null;
      const holder = document.createElement('span');
      holder.className = className;
      holder.contentEditable = 'false';
      const image = document.createElement('img');
      Object.assign(image, { src: url, alt, loading: 'lazy' });
      holder.append(image);
      return holder;
    }

    function widgetFor(token) {
      if (token.type === 'task') {
        const box = document.createElement('input');
        Object.assign(box, { type: 'checkbox', className: 'live-box', checked: token.done, tabIndex: -1, contentEditable: 'false', disabled });
        return box;
      }
      return token.type === 'image' ? imageWidget(token.href, token.alt, 'live-image') : null;
    }

    function drawLine(index, caret) {
      const element = host.children[index];
      const line = lines[index];
      const token = tokens[index];
      const revealed = revealedMarks(token, caret);
      const allMarks = hideableMarks(token, line).concat(...token.spans.map(span => span.marks));

      const cuts = new Set([0, line.length]);
      for (const range of allMarks) { cuts.add(range[0]); cuts.add(range[1]); }
      for (const span of token.spans) { cuts.add(span.start); cuts.add(span.end); }
      const points = [...cuts].sort((a, b) => a - b);

      const nodes = [];
      for (let k = 0; k + 1 < points.length; k += 1) {
        const start = points[k];
        const end = points[k + 1];
        const piece = line.slice(start, end);
        const classes = [];
        let link = null;
        for (const span of token.spans) {
          if (span.start > start || end > span.end) continue;
          classes.push('s-' + span.type);
          if (span.type === 'link') link = span;
        }
        if (inside(allMarks, start, end)) classes.push(inside(revealed, start, end) ? 'live-mark' : 'live-hide');
        if (!classes.length) nodes.push(document.createTextNode(piece));
        else {
          const span = document.createElement('span');
          span.className = classes.join(' ');
          span.textContent = piece;
          if (link) span.dataset.href = link.href;
          nodes.push(span);
        }
        for (const span of token.spans) {
          if (span.type !== 'image' || span.end !== end || token.type === 'image') continue;
          const picture = imageWidget(span.href, span.alt, 'live-inline-image');
          if (picture) nodes.push(picture);
        }
      }
      if (!line) nodes.push(document.createElement('br'));

      const widget = widgetFor(token);
      if (widget) { if (token.type === 'task') nodes.unshift(widget); else nodes.push(widget); }

      element.className = ['ll', 'll-' + token.type, token.level && 'll-h' + token.level, token.ordered && 'll-ordered',
        token.done && 'll-done', token.secondary && 'll-subtask', caret !== null && 'll-active'].filter(Boolean).join(' ');
      element.style.setProperty('--indent', token.indent ? String(token.indent / 2) : '0');
      element.replaceChildren(...nodes);
      token.signature = signature(token, caret);
    }

    const drawRange = (from, to) => { for (let i = from; i < to; i += 1) drawLine(i, null); };
    const markEmpty = () => host.toggleAttribute('data-empty', text === '');

    function drawAll() {
      tokens = tokenizeDocument(lines);
      host.replaceChildren(...lines.map(() => document.createElement('div')));
      drawRange(0, lines.length);
      activeLine = -1;
      markEmpty();
    }

    function syncReveal() {
      if (composing || pointerDown) return;
      const selection = readSelection();
      const focus = selection ? selection[1] : null;
      const caretLine = focus === null ? -1 : lineAt(focus);
      let redrawn = false;
      for (const index of new Set([caretLine, activeLine])) {
        if (index < 0 || index >= lines.length) continue;
        const caret = index === caretLine ? focus - starts[index] : null;
        if (signature(tokens[index], caret) !== tokens[index].signature) { drawLine(index, caret); redrawn = true; }
      }
      activeLine = caretLine;
      if (redrawn && selection) writeSelection(selection[0], selection[1]);
    }

    // ---- Edits ---------------------------------------------------------

    function applyEdit(a, b, insert) {
      text = text.slice(0, a) + insert + text.slice(b);
      const before = lines;
      const after = text.split('\n');
      let first = 0;
      const shortest = Math.min(before.length, after.length);
      while (first < shortest && before[first] === after[first]) first += 1;
      let oldEnd = before.length;
      let newEnd = after.length;
      while (oldEnd > first && newEnd > first && before[oldEnd - 1] === after[newEnd - 1]) { oldEnd -= 1; newEnd -= 1; }

      lines = after;
      rebuildStarts();
      tokens = tokens.slice(0, first).concat(new Array(newEnd - first), tokens.slice(oldEnd));
      for (let i = oldEnd - 1; i >= first; i -= 1) host.children[i].remove();
      const reference = host.children[first] || null;
      for (let i = first; i < newEnd; i += 1) host.insertBefore(document.createElement('div'), reference);

      if (activeLine >= oldEnd) activeLine += newEnd - oldEnd;
      else if (activeLine >= first) activeLine = -1;
      drawRange(first, retokenize(lines, tokens, first));
      markEmpty();
    }

    function remember(kind) {
      const now = performance.now();
      const selection = readSelection() || [text.length, text.length];
      const continuing = kind === 'insertText' && lastKind === 'insertText' && now - lastTime < TYPING_PAUSE && selection[0] === lastCaret && selection[1] === lastCaret;
      if (!continuing) {
        undoStack.push({ text, selection });
        if (undoStack.length > HISTORY_LIMIT) undoStack.shift();
      }
      redoStack.length = 0;
      lastKind = kind;
      lastTime = now;
    }

    function announce(inputType) {
      host.dispatchEvent(new InputEvent('input', { bubbles: true, inputType }));
    }

    // One user edit: text[a, b) becomes `insert`, and the caret follows it.
    function commit(a, b, insert, kind, caret = a + insert.length) {
      remember(kind);
      applyEdit(a, b, insert);
      writeSelection(caret, caret);
      lastCaret = caret;
      syncReveal();
      announce(kind);
    }

    function travel(from, to) {
      const snapshot = from.pop();
      if (!snapshot) return;
      to.push({ text, selection: readSelection() || [text.length, text.length] });
      applyEdit(0, text.length, snapshot.text);
      writeSelection(snapshot.selection[0], snapshot.selection[1]);
      syncReveal();
      lastKind = '';
      announce('history');
    }

    function deletionRange(event, a, b) {
      if (a !== b) return [a, b];
      const target = event.getTargetRanges?.()[0];
      if (target) {
        const start = domToOffset(target.startContainer, target.startOffset);
        const end = domToOffset(target.endContainer, target.endOffset);
        if (start !== null && end !== null && start !== end) return [Math.min(start, end), Math.max(start, end)];
      }
      return event.inputType.includes('Forward') ? [a, Math.min(text.length, a + 1)] : [Math.max(0, a - 1), a];
    }

    function continueBlock(a, b) {
      if (a !== b) return false;
      const index = lineAt(a);
      const token = tokens[index];
      const line = lines[index];
      if (!['list', 'task', 'quote'].includes(token.type)) return false;
      const markerEnd = token.marks[0][1];
      if (a - starts[index] < markerEnd) return false;
      if (line.slice(markerEnd).trim() === '') {
        commit(starts[index], starts[index] + line.length, '', 'insertParagraph', starts[index]);
        return true;
      }
      let prefix = line.slice(0, markerEnd);
      if (token.type === 'task') prefix = line.slice(0, token.checkbox[0]) + '[ ] ';
      else if (token.ordered) prefix = prefix.replace(/\d+/, n => String(Number(n) + 1));
      commit(a, a, '\n' + prefix, 'insertParagraph');
      return true;
    }

    host.addEventListener('beforeinput', event => {
      if (composing || event.isComposing) return;
      event.preventDefault();
      if (disabled) return;
      const type = event.inputType;
      if (type === 'historyUndo') { travel(undoStack, redoStack); return; }
      if (type === 'historyRedo') { travel(redoStack, undoStack); return; }
      const selection = readSelection();
      if (!selection) return;
      const a = Math.min(selection[0], selection[1]);
      const b = Math.max(selection[0], selection[1]);

      if (type.startsWith('delete')) {
        const [start, end] = deletionRange(event, a, b);
        if (start !== end) commit(start, end, '', type, start);
        return;
      }
      if (!type.startsWith('insert') || type === 'insertFromDrop') return;
      let insert;
      if (type === 'insertParagraph' || type === 'insertLineBreak') {
        if (continueBlock(a, b)) return;
        insert = '\n';
      } else insert = event.data ?? (event.dataTransfer ? event.dataTransfer.getData('text/plain') : '');
      insert = (insert || '').replace(/\r\n?/g, '\n');
      if (insert) commit(a, b, insert, type);
    });

    host.addEventListener('keydown', event => {
      if (event.key === 'Escape') { tabMovesFocus = true; return; }
      if (event.key !== 'Tab') tabMovesFocus = false;
      if (event.key === 'Tab' && !event.metaKey && !event.ctrlKey && !event.altKey && !composing && !disabled && !tabMovesFocus) {
        event.preventDefault();
        const [start, end] = selectionRange();
        if (!event.shiftKey) commit(start, end, '\t', 'insertTab');
        else if (start === end && start > 0 && text[start - 1] === '\t') commit(start - 1, start, '', 'deleteTab', start - 1);
        return;
      }
      if (!(event.metaKey || event.ctrlKey) || event.altKey || composing || disabled) return;
      const key = event.key.toLowerCase();
      if (key === 'z' && !event.shiftKey) travel(undoStack, redoStack);
      else if ((key === 'z' && event.shiftKey) || (key === 'y' && event.ctrlKey)) travel(redoStack, undoStack);
      else return;
      event.preventDefault();
    });

    function onCopyCut(cut) {
      return event => {
        const [start, end] = selectionRange();
        if (cut) event.preventDefault();
        if (start === end || (cut && disabled)) return;
        event.clipboardData.setData('text/plain', text.slice(start, end));
        if (!cut) event.preventDefault();
        else commit(start, end, '', 'deleteByCut', start);
      };
    }
    host.addEventListener('copy', onCopyCut(false));
    host.addEventListener('cut', onCopyCut(true));

    // After composition the DOM holds the truth. Read it back into the string.
    function adoptDom() {
      const elements = Array.from(host.children);
      const clean = elements.every(element => element.classList.contains('ll'));
      const next = clean ? elements.map(element => element.textContent) : host.innerText.replace(/\n$/, '').split('\n');
      const changed = next.length !== lines.length || next.some((line, index) => line !== lines[index]);
      if (!changed) return;
      lines = next;
      text = lines.join('\n');
      rebuildStarts();
      const selection = clean ? readSelection() : null;
      drawAll();
      if (selection) writeSelection(selection[0], selection[1]);
      else writeSelection(text.length, text.length);
      lastKind = '';
      announce('insertCompositionText');
    }

    host.addEventListener('compositionstart', () => { if (!disabled) { remember('composition'); composing = true; } });
    host.addEventListener('compositionend', () => { composing = false; adoptDom(); syncReveal(); });

    // ---- Pointer and selection ----------------------------------------

    host.addEventListener('pointerdown', event => { if (!event.target.closest?.('.live-box')) pointerDown = true; });
    const release = () => { if (pointerDown) { pointerDown = false; syncReveal(); } };
    document.addEventListener('pointerup', release);
    document.addEventListener('pointercancel', release);
    document.addEventListener('selectionchange', syncReveal);
    host.addEventListener('blur', () => {
      tabMovesFocus = false;
      if (activeLine >= 0 && activeLine < lines.length) { drawLine(activeLine, null); activeLine = -1; }
    });
    host.addEventListener('mousedown', event => { if (event.target.closest?.('.live-box')) event.preventDefault(); });
    host.addEventListener('click', event => {
      const link = event.target.closest?.('[data-href]');
      if (link && (event.metaKey || event.ctrlKey)) {
        const url = safeUrl(link.dataset.href);
        if (url) window.open(url, '_blank', 'noopener,noreferrer');
        return;
      }
      const box = event.target.closest?.('.live-box');
      if (!box || disabled) return;
      const index = Array.prototype.indexOf.call(host.children, box.parentNode);
      const token = tokens[index];
      if (!token || token.type !== 'task') return;
      const done = !token.done;
      const changed = [index, ...subtaskLines(lines, index)];
      const last = changed.at(-1);
      const next = lines.slice(index, last + 1);
      for (const line of changed) next[line - index] = setTaskDone(lines[line], done);
      const from = starts[index];
      const at = from + token.checkbox[0] + 1;
      const selection = readSelection() || [at, at];
      commit(from, starts[last] + lines[last].length, next.join('\n'), 'toggleTask', selection[1]);
    });

    // ---- The textarea interface ---------------------------------------

    function setValue(value) {
      text = String(value).replace(/\r\n?/g, '\n');
      lines = text.split('\n');
      rebuildStarts();
      drawAll();
      undoStack.length = redoStack.length = 0;
      lastKind = '';
    }

    function selectionRange() {
      const selection = readSelection();
      return selection ? [Math.min(selection[0], selection[1]), Math.max(selection[0], selection[1])] : [text.length, text.length];
    }

    Object.defineProperties(host, {
      value: { configurable: true, get: () => text, set: setValue },
      selectionStart: {
        configurable: true,
        get: () => selectionRange()[0],
        set(value) { writeSelection(value, Math.max(value, selectionRange()[1])); },
      },
      selectionEnd: {
        configurable: true,
        get: () => selectionRange()[1],
        set(value) { writeSelection(Math.min(selectionRange()[0], value), value); },
      },
      disabled: {
        configurable: true,
        get: () => disabled,
        set(value) {
          disabled = Boolean(value);
          setEditable(!disabled);
          host.setAttribute('aria-disabled', String(disabled));
          for (const box of host.querySelectorAll('.live-box')) box.disabled = disabled;
        },
      },
      setSelectionRange: {
        configurable: true,
        value(start, end) { writeSelection(start, end); syncReveal(); },
      },
      setRangeText: {
        configurable: true,
        value(replacement, start, end, mode = 'preserve') {
          const [from, to] = start === undefined ? selectionRange() : [start, end];
          const before = selectionRange();
          remember('setRangeText');
          applyEdit(from, to, replacement);
          const endAt = from + replacement.length;
          const caret = { select: [from, endAt], end: [endAt, endAt], start: [from, from] }[mode] || before;
          writeSelection(Math.min(caret[0], text.length), Math.min(caret[1], text.length));
          syncReveal();
        },
      },
    });

    setValue('');
    return host;
  }

  root.LiveView = { create };
})(typeof window !== 'undefined' ? window : module.exports);
