// A single navigation drawer on phones; the existing sidebar stays intact on desktop.
(() => {
  const { $ } = window.App;
  const phone = matchMedia('(max-width: 600px)');
  const sidebar = $('#sidebar');
  const header = $('.mobile-header');
  const main = $('#app-main');
  const openButton = $('#mobile-nav');
  const closeButton = $('#mobile-nav-close');
  const backdrop = $('#nav-backdrop');
  const title = $('#mobile-title');
  const more = $('.more');
  const toolbar = $('.toolbar');
  const moreMenu = $('#more-menu');
  const image = $('#add-image');
  const format = $('#format-group');
  const unravel = $('#unravel');
  const timer = $('#mobile-timer');
  const PAGE_TITLES = { books: 'Books', files: 'Files', report: 'Time report', interview: 'Interview prep' };
  let open = false;

  function setOpen(value, restoreFocus = true) {
    open = phone.matches && value;
    document.body.classList.toggle('mobile-nav-open', open);
    backdrop.hidden = !open;
    openButton.setAttribute('aria-expanded', String(open));
    sidebar.inert = phone.matches && !open;
    main.inert = header.inert = open;
    for (const [attr, val] of [['role', 'dialog'], ['aria-modal', 'true'], ['aria-labelledby', 'sidebar-title']]) {
      if (open) sidebar.setAttribute(attr, val); else sidebar.removeAttribute(attr);
    }
    if (open) closeButton.focus({ preventScroll: true });
    else if (restoreFocus && phone.matches) openButton.focus({ preventScroll: true });
  }
  window.mobileNavigation = { open: () => setOpen(true), close: (restoreFocus = true) => setOpen(false, restoreFocus) };
  openButton.addEventListener('click', () => setOpen(true));
  closeButton.addEventListener('click', () => setOpen(false));
  backdrop.addEventListener('click', () => setOpen(false));
  sidebar.addEventListener('keydown', event => {
    if (!open) return;
    if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); setOpen(false); }
    else if (event.key === 'Tab') {
      const controls = [...sidebar.querySelectorAll('button, input, a[href], [tabindex="0"]')]
        .filter(node => !node.disabled && node.getClientRects().length && !node.closest('[hidden]'));
      if (event.shiftKey && document.activeElement === controls[0]) { event.preventDefault(); controls.at(-1).focus(); }
      else if (!event.shiftKey && document.activeElement === controls.at(-1)) { event.preventDefault(); controls[0].focus(); }
    }
  });
  document.addEventListener('note-shown', () => { if (open) setOpen(false); });

  function updateTitle() {
    const page = main.dataset.page;
    more.hidden = phone.matches && page !== 'notes';
    const label = page === 'notes' ? main.dataset.noteTitle || 'New note' : PAGE_TITLES[page] || 'Notes';
    if (title.textContent !== label) title.textContent = label;
    title.title = label;
  }
  new MutationObserver(records => {
    updateTitle();
    if (open && main.dataset.page !== 'notes' && records.some(record => record.attributeName === 'data-page')) setOpen(false);
  }).observe(main, { attributes: true, attributeFilter: ['data-page', 'data-note-title'] });

  function updateTimer() {
    timer.hidden = !$('#toggle-timer').classList.contains('running');
    timer.textContent = '● ' + $('#clock').textContent;
  }
  new MutationObserver(updateTimer).observe($('.timer'), { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class'] });
  timer.addEventListener('click', () => { setOpen(true); $('#toggle-timer').focus(); });

  function layout() {
    setOpen(false, false);
    if (phone.matches) { header.append(more); moreMenu.prepend(image, unravel); }
    else { toolbar.append(more); toolbar.insertBefore(unravel, format); format.append(image); }
    updateTitle();
    updateTimer();
  }
  phone.addEventListener('change', layout);
  layout();
})();
