import { followsLink } from '../../lib/ui-controls.js';

const $ = (id) => document.getElementById(id);

// Reading and search share the same page.
export function showView(view) {
  window.dispatchEvent(new Event('reader:viewchange'));
  document.documentElement.dataset.view = view;
  $('readerView').hidden = view !== 'reader';
  $('searchView').hidden = view !== 'search';
  $('readerNav').ariaCurrent = view === 'reader' ? 'page' : null;
  $('openGlobalSearch').ariaCurrent = view === 'search' ? 'page' : null;
}

export function initReaderNavigation({ read, search, leave }) {
  $('readerNav').addEventListener('click', (event) => {
    if (!followsLink(event)) return;
    event.preventDefault();
    read();
  });
  $('readerSiteNav').addEventListener('click', (event) => {
    const link = event.target.closest('a');
    if (!link || !followsLink(event)) return;
    if (link.id === 'readerSiteSearch') {
      event.preventDefault();
      search();
    } else leave();
  });
  $('openGlobalSearch').addEventListener('click', (event) => {
    if (!followsLink(event)) return;
    event.preventDefault();
    if (document.documentElement.dataset.view !== 'search') return search();
    const pair = $('searchPairMode').getAttribute('aria-pressed') === 'true';
    (pair ? $('pairFirst') : $('globalQuery')).focus();
  });
}
