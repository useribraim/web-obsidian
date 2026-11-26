// Files: upload up to 1 MB to R2 and download from any signed-in device. #/files.
(() => {
  const { $, el, jsonApi, setStatus, formatBytes, armDelete, uploadFile, bindFileDrop, registerPage } = window.App;
  const view = $('#files-view');
  const shelf = $('#files-list');
  const note = $('#files-note');
  const input = $('#file-input');

  const MAX_FILE_BYTES = 1_000_000;
  let files = [];

  const say = (text, error = false) => setStatus(note, text, error);
  const filesApi = (path, options) => jsonApi('/api/files', path, options);
  const formatDate = iso => new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

  function render() {
    if (!files.length) {
      shelf.replaceChildren(el('div', { class: 'empty', text: 'No files yet. Upload one, or drop it here.' }));
      return;
    }
    shelf.replaceChildren(...files.map(file => {
      const remove = el('button', { class: 'book-action danger', text: 'Delete', onclick: () => armDelete(remove, () => removeFile(file)) });
      return el('div', { class: 'book' },
        el('a', { class: 'book-open', href: '/api/files/' + file.id, download: file.name },
          el('span', { class: 'book-title', text: file.name }),
          el('span', { class: 'book-meta', text: `${formatBytes(file.size, 2)} · ${formatDate(file.created_at)} · click to download` })),
        remove);
    }));
  }
  async function load() {
    try { files = await filesApi(''); render(); }
    catch (error) { say(error.message, true); }
  }
  async function removeFile(file) {
    try {
      await filesApi('/' + file.id, { method: 'DELETE' });
      files = files.filter(item => item.id !== file.id);
      say('Deleted');
    } catch (error) { say(error.message, true); }
    render();
  }
  async function uploadFiles(list) {
    for (const file of list) {
      if (file.size === 0) { say(`${file.name} is empty.`, true); continue; }
      if (file.size > MAX_FILE_BYTES) { say(`${file.name} is too large. The limit is 1 MB.`, true); continue; }
      try {
        const saved = await uploadFile('/api/files?name=' + encodeURIComponent(file.name), file, pct => say(`Uploading ${file.name}: ${pct}%`));
        files.unshift(saved);
        render();
        say('Uploaded ' + saved.name);
      } catch (error) { say(error.message, true); }
    }
  }
  $('#files-upload').onclick = () => input.click();
  input.onchange = () => { uploadFiles([...input.files]); input.value = ''; };
  bindFileDrop(view, 'book-drop', uploadFiles);

  registerPage({
    route() {
      if (location.hash !== '#/files') { if (main.dataset.page === 'files') showReport(false); return; }
      if (main.dataset.page === 'files') return;
      showReport(false);
      main.dataset.page = 'files';
      say('');
      load();
    },
    close() {
      if (main.dataset.page === 'files' && location.hash === '#/files') history.pushState(null, '', location.pathname + location.search);
    },
  });
  $('#files-close').onclick = () => showReport(false);
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && main.dataset.page === 'files' && !event.isComposing) { event.preventDefault(); showReport(false); }
  });
})();
