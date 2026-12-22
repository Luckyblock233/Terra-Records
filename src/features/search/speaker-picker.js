import { make } from '../../lib/ui-controls.js';

export function initSpeakerPickers(directory, first, second) {
  const { entries, resolve, sharedCounts } = directory;
  function suggestions(text, partner) {
    const query = text.trim();
    const needle = query.toLowerCase();
    const counts = partner ? sharedCounts(partner) : null;
    const matches = [];
    for (const { name, total } of entries) {
      if (name === partner || (!needle && !/\p{L}/u.test(name))) continue;
      const key = name.toLowerCase();
      if (!key.includes(needle)) continue;
      const rank = name === query ? 0 : key === needle ? 1 : key.startsWith(needle) ? 2 : 3;
      matches.push({ name, rank, count: counts ? (counts.get(name) ?? 0) : total, total });
    }
    matches.sort((a, b) => a.rank - b.rank || b.count - a.count || b.total - a.total);
    return matches.slice(0, 8);
  }

  function close() {
    for (const input of [first, second]) {
      input.setAttribute('aria-expanded', 'false');
      input.removeAttribute('aria-activedescendant');
      input.nextElementSibling.hidden = true;
    }
  }

  function setup(input, other) {
    const list = input.nextElementSibling;
    input.type = 'search';
    input.autocomplete = 'off';
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-autocomplete', 'list');
    input.setAttribute('aria-controls', list.id);
    let composing = false;

    function show() {
      if (composing || document.activeElement !== input) return;
      close();
      const partner = resolve(other.value);
      const items = suggestions(input.value, partner).map(({ name, count }, i) => {
        const item = make('li');
        item.id = `${list.id}-${i}`;
        item.setAttribute('role', 'option');
        item.setAttribute('aria-selected', 'false');
        item.append(make('span', '', name));
        if (count) item.append(make('small', '', `${partner ? '同篇发言 ' : ''}${count} 篇`));
        item.onclick = (event) => {
          event.preventDefault();
          input.value = name;
          close();
        };
        return item;
      });
      list.replaceChildren(...items);
      if (!items.length) return;
      list.hidden = false;
      list.scrollTop = 0;
      input.setAttribute('aria-expanded', 'true');
    }

    // Keep DOM focus in the combobox until the click has selected the option.
    list.addEventListener('pointerdown', (event) => event.preventDefault());
    input.addEventListener('focus', show);
    input.addEventListener('click', () => {
      if (list.hidden) show();
    });
    input.addEventListener('blur', close);
    input.addEventListener('compositionstart', () => {
      composing = true;
      close();
    });
    input.addEventListener('compositionend', () => {
      composing = false;
      show();
    });
    input.addEventListener('input', (event) => {
      if (!event.isComposing) show();
    });
    input.addEventListener('keydown', (event) => {
      if (composing || event.isComposing || event.keyCode === 229) return;
      const { key } = event;
      if (key === 'ArrowDown' || key === 'ArrowUp') {
        if (list.hidden) show();
        if (list.hidden) return;
        const active = list.querySelector('[aria-selected="true"]');
        const next =
          key === 'ArrowDown'
            ? (active?.nextElementSibling ?? list.firstElementChild)
            : (active?.previousElementSibling ?? list.lastElementChild);
        active?.setAttribute('aria-selected', 'false');
        next.setAttribute('aria-selected', 'true');
        input.setAttribute('aria-activedescendant', next.id);
        next.scrollIntoView({ block: 'nearest' });
      } else if (key === 'Escape' && !list.hidden) close();
      else if (key === 'Enter' && !list.hidden) {
        const active = list.querySelector('[aria-selected="true"]');
        if (!active) return;
        active.click();
      } else return;
      event.preventDefault();
      event.stopPropagation();
    });
  }

  setup(first, second);
  setup(second, first);
  close();
  window.addEventListener('reader:viewchange', close);
  return { close, resolve };
}
