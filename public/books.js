// Books: a library of PDF and EPUB files, and a reader for each. The files live
// in R2; the server keeps the title and the reading position. #/books is the
// library and #/books/<id> is a book, so reload and the back button work.
(() => {
  const { $, el, store, jsonApi, inlineRename, setStatus, formatBytes, armDelete, uploadFile, bindFileDrop, registerPage } = window.App;
  const view = $('#books-view');
  const shelf = $('#books-list');
  const note = $('#books-note');
  const library = $('#library');
  const reader = $('#reader');
  const stage = $('#reader-stage');
  const readerTitle = $('#reader-title');
  const toc = $('#reader-toc');
  const themeButton = $('#reader-theme');
  const pageInput = $('#reader-page');
  const pageTotal = $('#reader-pages');
  const progressLabel = $('#reader-progress');
  const sidebarButton = $('#reader-sidebar');
  const fileInput = $('#book-file');

  const MAX_BOOK_BYTES = 95_000_000;
  const ROUTE = /^#\/books(?:\/([a-f0-9-]{36}))?$/;
  const THEMES = {
    dark: { html: { background: '#1e1e1e !important' }, body: { background: '#1e1e1e !important', color: '#d4d4d4 !important', 'line-height': '1.6 !important' }, 'p, div, span, li, blockquote, h1, h2, h3, h4, h5, h6': { color: '#d4d4d4 !important' }, a: { color: '#b9a7e0 !important' } },
    light: { html: { background: '#faf9f5 !important' }, body: { background: '#faf9f5 !important', color: '#292824 !important', 'line-height': '1.6 !important' }, 'p, div, span, li, blockquote, h1, h2, h3, h4, h5, h6': { color: '#292824 !important' }, a: { color: '#96482f !important' } },
  };

  let books = [];
  let current = null;
  let pdf = null;
  let epub = null;
  let rendition = null;
  let openToken = 0;
  let pending = null;
  let saveTimer = 0;
  let theme = store.get('bookTheme', document.documentElement.dataset.theme || 'light') === 'dark' ? 'dark' : 'light';
  let fontPercent = Math.min(200, Math.max(70, Number(store.get('bookFont', '110')) || 110));
  let night = store.get('bookPdfNight', '0') === '1';
  let zoom = Math.min(3, Math.max(0.5, Number(store.get('bookZoom', '1')) || 1));
  let sidebarHidden = store.get('bookSidebar', matchMedia('(max-width: 600px)').matches ? 'hidden' : 'shown') === 'hidden';

  const say = (text, error = false) => setStatus(note, text, error);
  const booksApi = (path, options) => jsonApi('/api/books', path, options);

  function parsePdfPosition(position) {
    const match = /^page:(\d+)(?::([\d.]+))?$/.exec(position || '');
    return match ? { page: Number(match[1]), offset: Math.min(1, Number(match[2]) || 0) } : null;
  }
  function describeProgress(book) {
    if (!book.position) return 'not started';
    const percent = Math.round(book.progress * 100) + '%';
    if (book.format === 'epub') return percent;
    const at = parsePdfPosition(book.position);
    return at ? `page ${at.page} · ${percent}` : 'not started';
  }

  function renderShelf() {
    if (!books.length) {
      shelf.replaceChildren(el('div', { class: 'empty', text: 'No books yet. Upload a PDF or an EPUB, or drop one here.' }));
      return;
    }
    shelf.replaceChildren(...books.map(book => {
      const open = el('a', { class: 'book-open', href: '#/books/' + book.id },
        el('span', { class: 'book-title', text: book.title }),
        el('span', { class: 'book-meta', text: `${book.format.toUpperCase()} · ${formatBytes(book.size)} · ${describeProgress(book)}` }));
      const remove = el('button', { class: 'book-action danger', text: 'Delete', onclick: () => armDelete(remove, () => deleteBook(book)) });
      return el('div', { class: 'book' }, open,
        el('button', { class: 'book-action', text: 'Rename', onclick: () => startRename(book, open) }),
        remove);
    }));
  }
  async function loadBooks() {
    try { books = await booksApi(''); renderShelf(); }
    catch (error) { say(error.message, true); }
  }

  function startRename(book, open) {
    inlineRename(open, book.title, {
      className: 'book-rename', label: 'Book title', stopEscape: true,
      async onFinish(save, title) {
        if (save && title && title !== book.title) {
          try { Object.assign(book, await booksApi('/' + book.id, { method: 'PUT', body: { title } })); }
          catch (error) { say(error.message, true); }
        }
        renderShelf();
      },
    });
  }
  async function deleteBook(book) {
    try {
      await booksApi('/' + book.id, { method: 'DELETE' });
      books = books.filter(item => item.id !== book.id);
      say('Deleted');
    } catch (error) { say(error.message, true); }
    renderShelf();
  }

  async function uploadFiles(files) {
    for (const file of files) {
      if (!/\.(pdf|epub)$/i.test(file.name)) { say(`${file.name}: use a PDF or an EPUB file.`, true); continue; }
      if (file.size > MAX_BOOK_BYTES) { say(`${file.name} is too large. The limit is 95 MB.`, true); continue; }
      try {
        const book = await uploadFile('/api/books?name=' + encodeURIComponent(file.name), file, pct => say(`Uploading ${file.name}: ${pct}%`));
        books.unshift(book);
        renderShelf();
        say('Uploaded ' + book.title);
      } catch (error) { say(error.message, true); }
    }
  }
  $('#books-upload').onclick = () => fileInput.click();
  fileInput.onchange = () => { uploadFiles([...fileInput.files]); fileInput.value = ''; };
  bindFileDrop(view, 'book-drop', uploadFiles);

  function savePosition(position, progress) {
    if (!current) return;
    current.position = position;
    current.progress = progress;
    pending = { id: current.id, position, progress };
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flushPosition, 1500);
  }
  function flushPosition() {
    clearTimeout(saveTimer);
    if (!pending) return;
    const { id, position, progress } = pending;
    pending = null;
    fetch(`/api/books/${id}/position`, {
      method: 'PUT', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ position, progress }),
    }).catch(() => {});
  }
  window.addEventListener('pagehide', flushPosition);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushPosition(); });

  const loadScript = src => new Promise((resolve, reject) => {
    document.head.append(el('script', { src, onload: resolve, onerror: () => reject(new Error('Could not load the EPUB reader.')) }));
  });
  let libraries = null;
  const loadLibraries = () => libraries ||= loadScript('/vendor/jszip.min.js')
    .then(() => loadScript('/vendor/epub.min.js'))
    .catch(error => { libraries = null; throw error; });

  function fillToc(entries) {
    toc.replaceChildren(new Option('Contents', ''), ...entries.map(([label, value, depth]) => new Option('\u00a0\u00a0'.repeat(depth) + label, value)));
    toc.hidden = !entries.length;
  }

  // PDF
  function onPdfPage(page, offset, count) {
    if (!current || current.format !== 'pdf') return;
    if (document.activeElement !== pageInput) pageInput.value = page;
    const progress = Math.min(1, (page - 1 + offset) / count);
    progressLabel.textContent = Math.round(progress * 100) + '%';
    const saved = parsePdfPosition(current.position);
    if (!saved && page === 1 && offset < 0.005) return;
    if (saved && saved.page === page && Math.abs(saved.offset - offset) < 0.02) return;
    savePosition(`page:${page}:${offset.toFixed(2)}`, progress);
  }
  async function openPdf(book, token) {
    const opened = new window.PdfView(stage, { onPage: onPdfPage });
    pdf = opened;
    opened.setNight(night);
    const saved = parsePdfPosition(book.position);
    await opened.open(`/api/books/${book.id}/file`, { page: saved?.page, offset: saved?.offset, zoom });
    if (token !== openToken) return;
    pageInput.max = opened.pageCount;
    pageInput.value = saved?.page || 1;
    pageTotal.textContent = ' / ' + opened.pageCount;
    progressLabel.textContent = book.position ? Math.round(book.progress * 100) + '%' : '';
    opened.focus();
    opened.outline().then(items => {
      if (pdf !== opened) return;
      toc.pdfItems = items;
      fillToc(items.map((item, i) => [item.title, String(i), item.depth]));
    }).catch(() => {});
  }
  pageInput.onchange = () => {
    if (!pdf) return;
    const number = Math.min(pdf.pageCount, Math.max(1, Math.floor(Number(pageInput.value)) || 1));
    pageInput.value = number;
    pdf.goTo(number);
    pdf.focus();
  };

  // EPUB
  function applyEpubStyle() {
    if (!rendition) return;
    rendition.themes.select(theme);
    rendition.themes.fontSize(fontPercent + '%');
    stage.dataset.theme = theme;
  }
  function onRelocated(location) {
    if (!location?.start || !epub || !current) return;
    const cfi = location.start.cfi;
    const progress = epub.locations.length() ? epub.locations.percentageFromCfi(cfi) : current.progress;
    progressLabel.textContent = Math.round(progress * 100) + '%';
    savePosition(cfi, progress);
  }
  async function openEpub(book, token) {
    await loadLibraries();
    const response = await fetch(`/api/books/${book.id}/file`);
    if (!response.ok) throw new Error('Could not load the book file.');
    const data = await response.arrayBuffer();
    if (token !== openToken) return;
    epub = ePub(data);
    stage.replaceChildren();
    rendition = epub.renderTo(stage, { width: '100%', height: '100%', flow: 'paginated', spread: 'none' });
    for (const [name, rules] of Object.entries(THEMES)) rendition.themes.register(name, rules);
    applyEpubStyle();
    rendition.on('relocated', onRelocated);
    rendition.on('keyup', event => { if (event.key === 'Escape') location.hash = '#/books'; else keyboardTurn(event); });
    await rendition.display(book.position || undefined);
    if (token !== openToken) return;
    const opened = epub;
    opened.loaded.navigation.then(navigation => {
      if (epub !== opened) return;
      const flat = [];
      const walk = (items, depth) => items.forEach(item => {
        flat.push([item.label.trim(), item.href, depth]);
        if (item.subitems?.length) walk(item.subitems, depth + 1);
      });
      walk(navigation.toc, 0);
      fillToc(flat);
      toc.hidden = false;
    });
    opened.ready.then(() => opened.locations.generate(1600)).then(() => {
      if (epub === opened) onRelocated(rendition.currentLocation());
    }).catch(() => {});
  }
  function keyboardTurn(event) {
    if (event.key === 'ArrowRight' || event.key === 'PageDown') rendition?.next();
    else if (event.key === 'ArrowLeft' || event.key === 'PageUp') rendition?.prev();
  }
  document.addEventListener('keydown', event => {
    if (main.dataset.page !== 'books' || event.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      if (current) location.hash = '#/books'; else showReport(false);
    } else if (rendition && !event.metaKey && !event.ctrlKey && !event.altKey
      && !['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName)
      && (event.key === 'ArrowRight' || event.key === 'ArrowLeft')) {
      event.preventDefault();
      keyboardTurn(event);
    }
  });

  // Shared reader controls
  toc.onchange = () => {
    const value = toc.value;
    toc.value = '';
    if (!value) return;
    if (pdf) pdf.goToDestination(toc.pdfItems[Number(value)].dest).then(() => pdf?.focus());
    else rendition?.display(value);
  };
  function adjustSize(dir) {
    if (pdf) { zoom = Math.min(3, Math.max(0.5, +(zoom + dir * 0.1).toFixed(2))); store.set('bookZoom', zoom); pdf.setZoom(zoom); }
    else { fontPercent = Math.min(200, Math.max(70, fontPercent + dir * 10)); store.set('bookFont', fontPercent); applyEpubStyle(); }
  }
  $('#reader-smaller').onclick = () => adjustSize(-1);
  $('#reader-larger').onclick = () => adjustSize(1);
  themeButton.onclick = () => {
    if (pdf) { night = !night; store.set('bookPdfNight', night ? '1' : '0'); pdf.setNight(night); }
    else { theme = theme === 'dark' ? 'light' : 'dark'; store.set('bookTheme', theme); applyEpubStyle(); }
    themeButton.textContent = (pdf ? night : theme === 'dark') ? 'Light' : 'Dark';
  };
  $('#reader-prev').onclick = () => { if (pdf) pdf.goTo(pdf.position().page - 1); else rendition?.prev(); };
  $('#reader-next').onclick = () => { if (pdf) pdf.goTo(pdf.position().page + 1); else rendition?.next(); };
  $('.reader-bar').addEventListener('click', event => { if (pdf && event.target.closest('button')) pdf.focus(); });

  function applySidebar() {
    document.body.classList.toggle('reading-full', sidebarHidden && !reader.hidden);
    sidebarButton.textContent = sidebarHidden ? 'Show sidebar' : 'Hide sidebar';
  }
  sidebarButton.onclick = () => { sidebarHidden = !sidebarHidden; store.set('bookSidebar', sidebarHidden ? 'hidden' : 'shown'); applySidebar(); };

  async function openBook(book) {
    closeReader();
    const token = ++openToken;
    current = book;
    readerTitle.textContent = book.title;
    reader.dataset.format = book.format;
    document.title = book.title + ' — Notes';
    library.hidden = true;
    reader.hidden = false;
    toc.replaceChildren();
    toc.hidden = true;
    progressLabel.textContent = book.position ? Math.round(book.progress * 100) + '%' : '';
    themeButton.textContent = (book.format === 'pdf' ? night : theme === 'dark') ? 'Light' : 'Dark';
    applySidebar();
    say('');
    stage.textContent = 'Loading…';
    try {
      await (book.format === 'pdf' ? openPdf(book, token) : openEpub(book, token));
    } catch (error) {
      if (token !== openToken) return;
      closeReader();
      say(error.message, true);
    }
  }
  function closeReader() {
    openToken += 1;
    flushPosition();
    pdf?.destroy();
    rendition?.destroy();
    epub?.destroy();
    pdf = rendition = epub = current = null;
    stage.replaceChildren();
    stage.removeAttribute('data-theme');
    toc.replaceChildren();
    reader.hidden = true;
    library.hidden = false;
    document.title = 'Notes';
    applySidebar();
    renderShelf();
  }

  async function route() {
    const match = ROUTE.exec(location.hash);
    if (!match) { if (main.dataset.page === 'books') showReport(false); return; }
    const fresh = main.dataset.page !== 'books';
    if (fresh) { showReport(false); main.dataset.page = 'books'; }
    if (!match[1]) {
      if (current) closeReader();
      if (fresh || !books.length) await loadBooks();
      return;
    }
    if (current?.id === match[1]) return;
    if (!books.length) await loadBooks();
    let book = books.find(item => item.id === match[1]);
    if (!book) { await loadBooks(); book = books.find(item => item.id === match[1]); }
    if (!book) { say('That book is not in your library.', true); history.replaceState(null, '', '#/books'); renderShelf(); return; }
    await openBook(book);
  }
  registerPage({
    route,
    close() {
      if (main.dataset.page !== 'books') return;
      if (current) closeReader();
      if (location.hash.startsWith('#/books')) history.pushState(null, '', location.pathname + location.search);
    },
  });
  $('#books-close').onclick = () => showReport(false);
})();
