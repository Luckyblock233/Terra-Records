import { createIcon, make } from '../../lib/ui-controls.js';
import { initOperatorFilters } from '../operators/operator-filters.js';
import { speakerOptions, speakerStories } from './speaker-options.js';

const $ = (id) => document.getElementById(id);
const pageSize = 36;

export function initSpeakerChooser(catalog, directory, confirm) {
  const dialog = $('pairChooser');
  const slots = [...dialog.querySelectorAll('[data-slot]')];
  const remove = [...dialog.querySelectorAll('[data-remove]')];
  const labels = slots.map((button) => button.textContent.trim());
  const operatorTab = $('pairTabOperators');
  const otherTab = $('pairTabOthers');
  const query = $('pairNameQuery');
  const type = $('pairStoryType');
  const eventSelect = $('pairStoryEvent');
  const frequency = $('pairFrequency');
  const namedOnly = $('pairNamedOnly');
  const sharedOnly = $('pairSharedOnly');
  const choices = $('pairChoices');
  const pageSelect = $('pairChoicePage');
  const previous = $('pairChoicePrev');
  const next = $('pairChoiceNext');
  const submit = $('pairConfirm');
  const names = new Set(catalog.characterNames);
  const { stories, groups } = speakerStories(catalog);
  let operators = true;
  let people;
  let active;
  let shared;
  let options;
  let page;

  const filters = initOperatorFilters({
    panel: $('pairOperatorFilters'),
    toggle: $('pairOperatorToggle'),
    tags: $('pairTags'),
    clear: $('pairClearTags'),
    summary: $('pairTagSummary'),
    rosterQuery: query,
    onChange: refresh,
  });
  filters.setData(directory.operators, catalog.events, catalog.operatorTagInitials);

  type.replaceChildren(
    new Option('全部类型', ''),
    ...groups.map((group) => new Option(group.label, group.type)),
  );
  function updateEvents() {
    eventSelect.replaceChildren(new Option('全部剧情', ''));
    for (const group of groups) {
      if (type.value && group.type !== type.value) continue;
      const section = make('optgroup');
      section.label = group.label;
      for (const story of group.events) section.append(new Option(story.label, story.id));
      eventSelect.append(section);
    }
  }

  function showPage(index) {
    page = index;
    pageSelect.value = String(page);
    previous.disabled = page === 0;
    next.disabled = (page + 1) * pageSize >= options.length;
    const items = options.slice(page * pageSize, (page + 1) * pageSize);
    choices.replaceChildren(
      ...items.map(({ name, total, detail, count }) => {
        const button = make('button', 'speakerOption');
        const selected = people[active] === name;
        button.type = 'button';
        button.dataset.speaker = name;
        button.setAttribute('aria-pressed', String(selected));
        const summary = shared ? '同篇 ' + count : total + ' 篇';
        button.title = [name, detail, '全库 ' + total + ' 篇', shared && '同篇 ' + count + ' 篇']
          .filter(Boolean)
          .join(' · ');
        button.append(
          make('strong', '', name),
          createIcon(selected ? 'check' : 'plus'),
          make('span', 'speakerDetail', detail),
          make('span', count ? 'speakerShared' : '', summary),
        );
        return button;
      }),
    );
    choices.parentElement.scrollTop = 0;
  }

  function refresh() {
    options = speakerOptions(directory.entries, {
      operators,
      query: query.value,
      matchesOperator: filters.matches,
      partner: people[1 - active],
      shared,
      sharedOnly: sharedOnly.checked,
      stories,
      type: type.value,
      event: eventSelect.value,
      frequency: frequency.value,
      names: namedOnly.checked ? names : null,
    });
    if (operators) filters.setResultCount(options.length, '项');
    $('pairChoiceCount').textContent = options.length.toLocaleString() + ' 个发言标签';
    $('pairNoChoices').hidden = options.length > 0;
    const pages = Math.ceil(options.length / pageSize);
    $('pairChoicePager').hidden = pages < 2;
    if (pageSelect.length !== pages) {
      pageSelect.replaceChildren(
        ...Array.from({ length: pages }, (_, i) => new Option(i + 1 + ' / ' + pages, String(i))),
      );
    }
    showPage(0);
  }

  function showTab(isOperator) {
    operators = isOperator;
    operatorTab.setAttribute('aria-pressed', String(operators));
    otherTab.setAttribute('aria-pressed', String(!operators));
    $('pairOperatorTags').hidden = $('pairOperatorToggle').hidden = !operators;
    $('pairOtherFilters').hidden = operators;
    query.placeholder = operators ? '名称、别名或职业' : '角色名、称呼或剧情名';
  }

  function updateSlots() {
    const partner = people[1 - active];
    shared = partner ? directory.sharedCounts(partner) : null;
    sharedOnly.parentElement.hidden = !partner;
    for (const [i, button] of slots.entries()) {
      button.setAttribute('aria-pressed', String(i === active));
      button.setAttribute('aria-label', [labels[i], people[i]].filter(Boolean).join('，'));
      button.querySelector('span').textContent = people[i] || labels[i];
      button.title = people[i] || labels[i];
      remove[i].hidden = !people[i];
    }
    submit.disabled = !people.every(Boolean);
    $('pairSelectionStatus').textContent = submit.disabled
      ? '请选择' + labels[active]
      : '同篇发言 ' + (shared.get(people[active]) ?? 0) + ' 篇';
  }

  function resetFilters(search = '') {
    query.value = search;
    type.value = frequency.value = '';
    sharedOnly.checked = namedOnly.checked = false;
    updateEvents();
    // Resetting the shared tag filter also refreshes the candidate list.
    filters.reset();
  }

  function editSlot(index) {
    active = index;
    query.value = '';
    updateSlots();
    refresh();
    slots[active].focus({ preventScroll: true });
  }

  choices.onclick = (event) => {
    const button = event.target.closest('button[data-speaker]');
    if (!button) return;
    people[active] = button.dataset.speaker;
    editSlot(people[1 - active] ? active : 1 - active);
    if (!submit.disabled) submit.focus({ preventScroll: true });
  };
  for (const [i, slot] of slots.entries()) {
    slot.onclick = () => editSlot(i);
    remove[i].onclick = () => {
      people[i] = '';
      editSlot(i);
    };
  }
  operatorTab.onclick = otherTab.onclick = (event) => {
    showTab(event.currentTarget === operatorTab);
    refresh();
  };
  type.onchange = () => {
    updateEvents();
    refresh();
  };
  for (const input of [eventSelect, frequency, namedOnly, sharedOnly]) input.onchange = refresh;
  query.oninput = (event) => {
    if (!event.isComposing) refresh();
  };
  query.oncompositionend = refresh;
  pageSelect.onchange = () => showPage(Number(pageSelect.value));
  previous.onclick = () => showPage(page - 1);
  next.onclick = () => showPage(page + 1);
  $('pairClearFilters').onclick = $('pairClearEmpty').onclick = () => {
    resetFilters();
    $('pairClearFilters').focus({ preventScroll: true });
  };
  $('pairChooserClose').onclick = () => dialog.close();
  submit.onclick = () => {
    dialog.close();
    confirm(people);
  };
  window.addEventListener('reader:viewchange', () => {
    filters.close(false);
    dialog.close();
  });

  return {
    open(first, second) {
      people = [directory.resolve(first), directory.resolve(second)];
      if (people[0] === people[1]) people[1] = '';
      active = people[0] ? 1 : 0;
      const input = active ? second : first;
      const partial = directory.resolve(input) ? '' : input.trim();
      const needle = partial.toLowerCase();
      const matches =
        people[active] || partial
          ? directory.entries.filter(({ name }) =>
              partial ? name.toLowerCase().includes(needle) : name === people[active],
            )
          : [];
      showTab(!matches.length || matches.some((entry) => entry.operators.length));
      updateSlots();
      resetFilters(partial);
      dialog.showModal();
      slots[active].focus({ preventScroll: true });
    },
  };
}
