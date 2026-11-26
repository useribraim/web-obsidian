// The daily note floats above the page and stays open across reloads.
// Ticks belong to one day and clear on the next; the list lives on the server.
(() => {
  const { $, el, store, jsonApi } = window.App;
  const OPEN_KEY = 'dailyNoteOpen';
  const POSITION_KEY = 'dailyNotePosition';
  const panel = $('#daily-note');
  const head = $('.daily-head', panel);
  const listView = $('#daily-items', panel);
  const count = $('#daily-count', panel);
  const status = $('#daily-status', panel);
  const input = $('#daily-input', panel);
  const openButton = $('#daily-open');
  let list = { items: [], done: [], done_on: '' };
  let loaded = false;
  let edits = 0;
  let saving = Promise.resolve();
  let returnFocus = null;

  const today = () => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  };
  const newId = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
  const doneToday = () => (list.done_on === today() ? list.done : []);

  function render() {
    const done = new Set(doneToday());
    const rows = list.items.map(item => el('li', { class: 'daily-item' + (done.has(item.id) ? ' done' : '') },
      el('label', {},
        el('input', { type: 'checkbox', checked: done.has(item.id), dataset: { id: item.id } }),
        el('span', { text: item.text })),
      el('button', { type: 'button', class: 'daily-remove', dataset: { id: item.id }, 'aria-label': 'Remove ' + item.text, title: 'Remove from the daily list', text: '×' })));
    if (!rows.length && loaded) rows.push(el('li', { class: 'daily-empty', text: 'Add the things you do every day.' }));
    listView.replaceChildren(...rows);
    count.textContent = list.items.length ? `${done.size}/${list.items.length}` : '';
    panel.classList.toggle('complete', list.items.length > 0 && done.size === list.items.length);
  }
  function showStatus(text) { status.textContent = text; status.hidden = !text; }

  async function load() {
    const startedAt = edits;
    try {
      await saving;
      const fetched = await jsonApi('/api/daily');
      if (edits !== startedAt) return;
      list = fetched;
      loaded = true;
      showStatus('');
    } catch { showStatus('Could not load the daily list.'); }
    render();
  }
  function save() {
    const payload = { ...list, items: [...list.items], done: [...list.done] };
    saving = saving.then(() => jsonApi('/api/daily', '', { method: 'PUT', body: payload })
      .then(() => showStatus(''))
      .catch(error => showStatus(error.message || 'Could not save the daily list.')));
  }
  function change(update) {
    edits += 1;
    if (list.done_on !== today()) list = { ...list, done: [], done_on: today() };
    update();
    render();
    save();
  }

  listView.addEventListener('change', event => {
    const id = event.target.dataset.id;
    if (!id) return;
    change(() => {
      list.done = event.target.checked ? [...new Set([...list.done, id])] : list.done.filter(other => other !== id);
    });
  });
  listView.addEventListener('click', event => {
    const button = event.target.closest('.daily-remove');
    if (!button) return;
    const index = list.items.findIndex(item => item.id === button.dataset.id);
    change(() => {
      list.items = list.items.filter(item => item.id !== button.dataset.id);
      list.done = list.done.filter(id => id !== button.dataset.id);
    });
    const rows = listView.querySelectorAll('.daily-remove');
    (rows[Math.min(index, rows.length - 1)] || input).focus();
  });
  $('#daily-form', panel).addEventListener('submit', async event => {
    event.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    if (!loaded) await load();
    if (!loaded) { if (!input.value) input.value = text; return; }
    if (list.items.length >= 50) { showStatus('The daily list holds up to 50 tasks.'); return; }
    change(() => { list.items = [...list.items, { id: newId(), text }]; });
  });

  function place(left, top) {
    const x = Math.min(Math.max(8, left), Math.max(8, window.innerWidth - panel.offsetWidth - 8));
    const y = Math.min(Math.max(8, top), Math.max(8, window.innerHeight - panel.offsetHeight - 8));
    panel.style.left = x + 'px';
    panel.style.top = y + 'px';
  }
  function restorePosition() {
    let saved = null;
    try { saved = JSON.parse(store.get(POSITION_KEY)); } catch {}
    if (saved && Number.isFinite(saved.left) && Number.isFinite(saved.top)) place(saved.left, saved.top);
    else place(window.innerWidth - panel.offsetWidth - 28, 80);
  }
  head.addEventListener('pointerdown', event => {
    if (event.button !== 0 || event.target.closest('button')) return;
    event.preventDefault();
    const start = panel.getBoundingClientRect();
    const offsetX = event.clientX - start.left;
    const offsetY = event.clientY - start.top;
    head.setPointerCapture(event.pointerId);
    panel.classList.add('dragging');
    const move = moveEvent => place(moveEvent.clientX - offsetX, moveEvent.clientY - offsetY);
    head.addEventListener('pointermove', move);
    head.addEventListener('lostpointercapture', () => {
      head.removeEventListener('pointermove', move);
      panel.classList.remove('dragging');
      store.set(POSITION_KEY, JSON.stringify({ left: parseFloat(panel.style.left), top: parseFloat(panel.style.top) }));
    }, { once: true });
  });
  window.addEventListener('resize', () => { if (!panel.hidden) place(parseFloat(panel.style.left) || 0, parseFloat(panel.style.top) || 0); });

  function setOpen(open, focus = true) {
    panel.hidden = !open;
    openButton.setAttribute('aria-expanded', String(open));
    store.set(OPEN_KEY, open ? '1' : '0');
    if (open) {
      restorePosition();
      load();
      if (focus) { returnFocus = document.activeElement; input.focus(); }
    } else if (focus && panel.contains(document.activeElement)) {
      (returnFocus && returnFocus !== document.body && document.contains(returnFocus) ? returnFocus : $('#content')).focus();
    }
  }
  openButton.addEventListener('click', () => setOpen(panel.hidden));
  $('#daily-close', panel).addEventListener('click', () => setOpen(false));
  panel.addEventListener('keydown', event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setOpen(false); } });
  document.addEventListener('keydown', event => {
    if (!(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey || event.key.toLowerCase() !== 'j') return;
    event.preventDefault();
    if (panel.hidden) setOpen(true);
    else if (!panel.contains(document.activeElement)) input.focus();
    else setOpen(false);
  });
  window.addEventListener('focus', () => { if (!panel.hidden) load(); });
  setInterval(() => { if (!panel.hidden && list.done_on && list.done_on !== today()) render(); }, 60_000);

  if (store.get(OPEN_KEY) === '1') setOpen(true, false);
})();
