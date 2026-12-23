import { renderOperatorContent } from './operator-content.js';
import { initOperatorPreview } from './operator-card.js';
import { operatorMaterials, selectOperators } from './operator-directory.js';
import { initOperatorFilters } from './operator-filters.js';
import { renderSpeakerResults } from './speaker-search.js';
import { renderReadRecap } from './read-recap-view.js';
import { readData } from '../../lib/static-data.js';
import { operatorRecordChapters, operatorRecordParts } from './operator-records.js';
import { operatorPagePath, operatorPageRoute, sitePath } from '../../lib/routes.js';
import { createIcon, decorateControl, followsLink, make } from '../../lib/ui-controls.js';
import { getReferenceCollections } from '../references/references-dialog.js';
import {
  createArchiveReference,
  createModuleReference,
  operatorSectionForReference,
  parseOperatorReferenceQuery,
} from '../references/sources.js';

const $ = (id) => document.getElementById(id);
const profiles = new Map();
const sectionNames = {
  archive: '干员档案',
  modules: '干员模组',
  records: '干员秘录',
  recap: '已读回顾',
  speech: '历史台词',
};

function loadOperatorProfile(id) {
  if (!profiles.has(id)) {
    profiles.set(
      id,
      readData(`data/operators/${encodeURIComponent(id)}.json`).catch((error) => {
        profiles.delete(id);
        throw error;
      }),
    );
  }
  return profiles.get(id);
}

export function operatorForSpeaker(operators, speaker) {
  let match;
  for (const operator of operators) {
    if (!operator.names.includes(speaker)) continue;
    if (match) return null;
    match = operator;
  }
  return match ?? null;
}

export function speakerForOperator(catalog, operator) {
  return (
    [operator.name, ...operator.names].find(
      (speaker) =>
        operatorForSpeaker(catalog.operators, speaker)?.id === operator.id &&
        (catalog.speakersWithLines?.includes(speaker) ??
          catalog.chapters.some((chapter) => chapter.speakers.includes(speaker))),
    ) ?? ''
  );
}

function operatorLinks(operator, hasSpeechLink, open) {
  const links = [];
  if (!operator) return links;
  for (const [kind, available] of [
    ['archive', operator.hasArchive],
    ['modules', operator.hasModules],
    ['records', operator.recordChapters?.length],
    ['recap', true],
    ['speech', hasSpeechLink],
  ]) {
    if (!available) continue;
    const link = document.createElement('a');
    link.href = operatorPagePath(operator.id, kind);
    link.textContent = sectionNames[kind];
    decorateControl(
      link,
      {
        archive: 'file-text',
        modules: 'layers',
        records: 'notebook-pen',
        recap: 'book-open-check',
        speech: 'message-square',
      }[kind],
    );
    link.append(createIcon('chevron-right'));
    link.dataset.section = kind;
    bindOperatorLink(link, () => open(kind));
    links.push(link);
  }
  return links;
}

function bindOperatorLink(link, open) {
  link.onclick = (event) => {
    if (!followsLink(event)) return;
    event.preventDefault();
    open();
  };
}

export function initOperatorLibrary(
  loadCatalog,
  openLine,
  {
    standalone = false,
    openImage,
    readRecord,
    recordLinkTarget,
    loadHistory,
    openRecapLine = openLine,
  } = {},
) {
  const dialog = standalone ? null : $('operatorDialog');
  const scroll = standalone ? document.scrollingElement : $('operatorScroll');
  const title = $('operatorTitle');
  const titleName = $('operatorTitleName');
  const titleAppellation = $('operatorTitleAppellation');
  const identityKind = $('operatorIdentityKind');
  const identityMeta = $('operatorIdentityMeta');
  const sectionTitle = $('operatorSectionTitle');
  const directoryControls = $('operatorDirectoryControls');
  const directory = $('operatorDirectory');
  const detail = $('operatorDetail');
  const back = $('backToOperatorList');
  const query = $('operatorQuery');
  const sort = $('operatorSort');
  const count = $('operatorCount');
  const list = $('operatorList');
  const status = $('operatorStatus');
  const body = $('operatorBody');
  const recap = $('operatorRecap');
  const speech = $('operatorSpeech');
  const sections = $('operatorSections');
  const onReference = $('referenceCollections') ? captureReference : undefined;
  const preview = initOperatorPreview(openImage);
  const filters = initOperatorFilters({
    panel: $('operatorFilters'),
    toggle: $('operatorFiltersToggle'),
    tags: $('operatorFilterTags'),
    clear: $('clearOperatorFilters'),
    summary: $('operatorFilterSummary'),
    rosterQuery: query,
    onChange: refreshDirectory,
  });
  const names = new Map();
  const rows = new Map();
  let operators;
  let catalog;
  let chaptersById;
  let loadingCatalog;
  let directoryRendered = false;
  let origin;
  let directoryReturn;
  let subject;
  let version = 0;
  let recapHistory;
  let stopRecapSubscription;
  let referenceTimer;

  function setOperatorTitle(name, appellation = '') {
    titleName.textContent = name;
    titleAppellation.textContent = appellation;
    titleAppellation.hidden = !appellation;
  }

  function prepareDirectory() {
    loadingCatalog ??= Promise.resolve()
      .then(loadCatalog)
      .then((source) => {
        catalog = source;
        chaptersById = new Map(catalog.chapters.map((chapter) => [chapter.id, chapter]));
        operators = catalog.operators ?? [];
        for (const operator of operators)
          names.set(operator.name, (names.get(operator.name) ?? 0) + 1);
        filters.setData(operators, catalog.events, catalog.operatorTagInitials);
      })
      .catch((error) => {
        loadingCatalog = null;
        throw error;
      });
    return loadingCatalog;
  }

  function operatorRow(operator) {
    if (rows.has(operator.id)) return rows.get(operator.id);
    const row = document.createElement('li');
    const link = document.createElement('a');
    link.href = operatorPagePath(operator.id);
    const heading = document.createElement('span');
    heading.className = 'operatorRowHeading';
    const name = document.createElement('strong');
    name.textContent = operator.name;
    const date = document.createElement(operator.releaseDate ? 'time' : 'small');
    if (operator.releaseDate) date.dateTime = operator.releaseDate;
    date.textContent = operator.releaseDate ? `${operator.releaseDate} 实装` : '实装日期不详';
    heading.append(name, date);

    const info = document.createElement('span');
    info.className = 'operatorRowInfo';
    if (operator.professions?.length) {
      const profession = document.createElement('span');
      profession.textContent = operator.professions.join(' / ');
      info.append(profession, ' ');
    }
    const sources = operatorMaterials(operator);
    if (names.get(operator.name) > 1) sources.push(operator.id);
    info.append(sources.join(' · '));
    link.append(heading, info, createIcon('chevron-right'));
    bindOperatorLink(link, () => openRecord(operator.id, link));
    row.append(link);
    rows.set(operator.id, row);
    return row;
  }

  function renderList() {
    if (!operators) return;
    const matches = selectOperators(operators, {
      query: query.value,
      sort: sort.value,
      matches: filters.matches,
    });
    filters.setResultCount(matches.length);
    query.disabled = sort.disabled = !operators.length;
    count.textContent = !operators.length
      ? '当前数据快照没有收录干员资料。'
      : matches.length === operators.length
        ? `共 ${operators.length} 位`
        : `匹配 ${matches.length} / ${operators.length} 位`;
    $('operatorEmpty').hidden = !operators.length || matches.length > 0;
    list.replaceChildren(...matches.map(operatorRow));
    directoryRendered = true;
  }

  function pushRoute(id, kind) {
    if (!standalone) return;
    const path = operatorPagePath(id, kind);
    if (path !== location.pathname + location.search + location.hash)
      history.pushState(null, '', path);
  }

  function openRecord(id, trigger) {
    pushRoute(id);
    show({ id }, trigger);
  }

  function refreshDirectory() {
    renderList();
    scroll.scrollTop = 0;
  }
  query.addEventListener('input', (event) => {
    if (!event.isComposing) refreshDirectory();
  });
  query.addEventListener('compositionend', refreshDirectory);
  sort.onchange = refreshDirectory;
  if (standalone) {
    const backToFilters = $('operatorBackToFilters');
    const observer = new IntersectionObserver(
      ([entry]) => {
        backToFilters.hidden = entry.isIntersecting;
      },
      { rootMargin: '-52px 0px 0px' },
    );
    observer.observe(directoryControls);
    backToFilters.onclick = () => {
      scroll.scrollTop = 0;
      title.focus({ preventScroll: true });
    };
  }
  $('operatorClearAll').onclick = () => {
    query.value = '';
    filters.reset();
    query.focus();
  };
  bindOperatorLink(back, () => openRecord(null));

  function close(restoreFocus = true) {
    if (!dialog?.open) return;
    filters.close(false);
    const previous = origin;
    origin = null;
    subject = null;
    version++;
    stopRecapSubscription?.();
    stopRecapSubscription = undefined;
    recapHistory = undefined;
    preview.clear();
    dialog.close();
    if (!restoreFocus) return;
    previous?.onClose?.();
    if (previous?.trigger?.isConnected) previous.trigger.focus({ preventScroll: true });
  }

  if (dialog) {
    $('operatorClose').onclick = () => close();
    query.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !event.isComposing) {
        event.preventDefault();
        close();
      }
    });
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      close();
    });
    window.addEventListener('reader:viewchange', () => close(false));
  }

  function captureReference({ kind, detail, record, entry }) {
    const snapshotId = catalog.snapshot.id;
    const reference =
      kind === 'archive'
        ? createArchiveReference({ snapshotId, detail, record, entry })
        : createModuleReference({ snapshotId, detail, module: record });
    void getReferenceCollections().capture(reference);
  }

  function revealReference(root, target) {
    const entry = [...root.querySelectorAll('[data-reference-kind][data-reference-key]')].find(
      (candidate) =>
        candidate.dataset.referenceKind === target.kind &&
        candidate.dataset.referenceKey === target.key,
    );
    if (!entry) return false;
    for (
      let details = entry.closest('details');
      details;
      details = details.parentElement.closest('details')
    )
      details.open = true;
    clearTimeout(referenceTimer);
    entry.classList.add('referenceTarget');
    entry.tabIndex = -1;
    requestAnimationFrame(() => {
      entry.scrollIntoView({ block: 'center', behavior: 'instant' });
      entry.focus({ preventScroll: true });
    });
    referenceTimer = setTimeout(() => entry.classList.remove('referenceTarget'), 3600);
    return true;
  }

  async function renderDetail(operator, kind, ticket, target = null) {
    if (!operator) {
      status.textContent = '当前快照未收录这位干员的资料。';
      return;
    }
    status.textContent = '正在读取干员资料…';
    try {
      const detail = await loadOperatorProfile(operator.id);
      if (ticket !== version) return;
      body.replaceChildren(renderOperatorContent(detail, kind, { onReference }));
      status.textContent = '';
      if (target && !revealReference(body, target))
        status.textContent = '当前版本未找到这条引用的出处。';
    } catch (error) {
      if (ticket !== version) return;
      status.textContent = `资料读取失败：${error.message}`;
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.textContent = '重试读取资料';
      decorateControl(retry, 'refresh-cw');
      retry.onclick = () => {
        body.replaceChildren();
        renderDetail(operator, kind, ticket, target);
      };
      body.append(retry);
    }
  }

  function renderRecords(operator) {
    const records = operatorRecordChapters(operator, chaptersById);
    if (!records.length) {
      const empty = document.createElement('p');
      empty.className = 'hint';
      empty.textContent = '当前快照暂无干员秘录。';
      return empty;
    }
    const list = document.createElement('ol');
    list.className = 'operatorRoster operatorRecordList';
    for (const chapter of records) {
      const item = document.createElement('li');
      const link = document.createElement('a');
      const parts = operatorRecordParts(chapter, operator, chaptersById);
      link.href = sitePath(`reader/#${chapter.id}`);
      const title = document.createElement('span');
      title.textContent =
        parts.length > 1
          ? `${chapter.title}（第 ${parts.indexOf(chapter) + 1} 篇）`
          : chapter.title;
      link.append(title, createIcon('chevron-right'));
      if (readRecord) {
        link.setAttribute('aria-haspopup', 'dialog');
        link.setAttribute('aria-controls', 'recordReader');
        bindOperatorLink(link, () => readRecord(chapter, operator, { trigger: link }));
      } else if (recordLinkTarget) {
        link.target = recordLinkTarget;
        link.rel = 'noopener';
      }
      item.append(link);
      list.append(item);
    }
    return list;
  }

  function renderRecap(history) {
    if (!subject || subject.kind !== 'recap') return;
    renderReadRecap(recap, {
      catalog,
      speaker: subject.speaker,
      history,
      openLine: openRecapLine,
    });
  }

  function subscribeRecap(history) {
    if (recapHistory === history) return;
    stopRecapSubscription?.();
    recapHistory = history;
    stopRecapSubscription = history.subscribe(() => {
      if (subject?.kind === 'recap' && (standalone || dialog?.open)) renderRecap(history);
    });
  }

  async function showRecap(ticket) {
    const loading = make('p', 'speakerStatus', '正在读取已读记录…');
    recap.replaceChildren(loading);
    try {
      const history = await loadHistory?.();
      if (ticket !== version || !subject) return;
      if (history) subscribeRecap(history);
      renderRecap(history);
    } catch (error) {
      if (ticket !== version || !subject) return;
      const message = make('p', 'speakerStatus', `已读记录读取失败：${error.message}`);
      const retry = make('button', 'uiButton uiButtonQuiet', '重试读取已读记录');
      retry.type = 'button';
      decorateControl(retry, 'refresh-cw');
      retry.onclick = () => {
        if (ticket !== version || subject?.kind !== 'recap') return;
        showRecap(++version);
      };
      recap.replaceChildren(message, retry);
    }
  }

  function showSection(kind, reference = null) {
    if (!subject || subject.kind === kind) return;
    if (subject.kind === 'speech') subject.speechScroll = scroll.scrollTop;
    if (subject.kind === 'recap') subject.recapScroll = scroll.scrollTop;
    subject.kind = kind;
    const ticket = ++version;
    const showSpeech = kind === 'speech';
    const showRecapSection = kind === 'recap';
    sectionTitle.textContent = sectionNames[kind];
    for (const link of sections.querySelectorAll('a')) {
      if (link.dataset.section === kind) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
    sections
      .querySelector('button[data-section="speech"]')
      ?.setAttribute('aria-pressed', String(showSpeech));
    status.textContent = '';
    body.hidden = showSpeech || showRecapSection;
    speech.hidden = !showSpeech;
    recap.hidden = !showRecapSection;
    if (showSpeech) {
      if (!speech.hasChildNodes()) renderSpeakerResults(speech, catalog, subject.speaker, openLine);
    } else if (showRecapSection) {
      recap.replaceChildren();
      void showRecap(ticket);
    } else if (kind === 'records') {
      body.replaceChildren(renderRecords(subject.operator));
    } else {
      body.replaceChildren();
      renderDetail(subject.operator, kind, ticket, reference);
    }
    scroll.scrollTop = showSpeech
      ? subject.speechScroll
      : showRecapSection
        ? subject.recapScroll
        : 0;
  }

  async function show(
    { id, kind, speaker = '', line, chapter, reference = null },
    trigger = document.activeElement,
    onClose,
  ) {
    const ticket = ++version;
    const isDirectory = !id && !speaker;
    if (dialog && !dialog.open) {
      origin = { trigger, onClose };
      directoryReturn = null;
    } else if (!isDirectory && !directory.hidden && directoryRendered) {
      directoryReturn = {
        trigger: directory.contains(trigger) ? trigger : null,
        scrollTop: scroll.scrollTop,
      };
    }
    if (onClose && origin) origin.onClose = onClose;
    subject = null;
    preview.clear();
    setOperatorTitle(speaker || '干员资料');
    identityKind.hidden = isDirectory;
    identityKind.textContent = speaker ? '发言标签' : '干员记录';
    identityMeta.hidden = true;
    identityMeta.textContent = '';
    sectionTitle.textContent = isDirectory ? '干员列表' : '人物资料';
    count.hidden = $('operatorOrdering').hidden = !isDirectory;
    back.hidden = isDirectory || !id;
    if (!isDirectory) filters.close(false);
    directoryControls.hidden = !isDirectory;
    directory.hidden = !isDirectory;
    detail.hidden = isDirectory;
    sections.replaceChildren();
    sections.hidden = true;
    body.replaceChildren();
    recap.replaceChildren();
    recap.hidden = true;
    speech.replaceChildren();
    speech.hidden = true;
    status.textContent = '';
    if (dialog && !dialog.open) dialog.showModal();
    scroll.scrollTop = isDirectory ? (directoryReturn?.scrollTop ?? 0) : 0;
    if (trigger) {
      const focusTarget = (isDirectory && directoryReturn?.trigger) || title;
      focusTarget.focus({ preventScroll: true });
    }
    if (isDirectory) directoryReturn = null;

    if (!operators) {
      const message = isDirectory ? count : status;
      query.disabled = sort.disabled = true;
      message.textContent = '正在读取干员资料…';
      try {
        await prepareDirectory();
      } catch (error) {
        if (ticket === version) message.textContent = `资料读取失败：${error.message}`;
        return;
      }
    }
    if (ticket !== version) return;
    if (isDirectory) {
      if (!directoryRendered) renderList();
      return;
    }
    const entry = id
      ? operators.find((candidate) => candidate.id === id)
      : operatorForSpeaker(operators, speaker);
    setOperatorTitle((entry?.name ?? speaker) || '干员资料', entry?.appellation ?? '');
    if (entry) {
      identityKind.textContent = '干员记录';
      identityMeta.textContent = speaker && speaker !== entry.name ? `发言标签「${speaker}」` : '';
      identityMeta.hidden = !identityMeta.textContent;
    }
    back.hidden = !entry && !id;
    const label = speaker || (entry && speakerForOperator(catalog, entry));
    subject = { operator: entry, speaker: label, speechScroll: 0, recapScroll: 0 };
    const links = operatorLinks(entry, standalone && !!label, (section) => {
      pushRoute(entry.id, section);
      showSection(section);
    });
    if (label && !standalone) {
      if (!entry) {
        const recapButton = document.createElement('button');
        recapButton.type = 'button';
        recapButton.textContent = sectionNames.recap;
        decorateControl(recapButton, 'book-open-check');
        recapButton.append(createIcon('chevron-right'));
        recapButton.dataset.section = 'recap';
        recapButton.setAttribute('aria-controls', 'operatorRecap');
        recapButton.onclick = () => showSection('recap');
        links.push(recapButton);
      }
      const history = document.createElement('button');
      history.type = 'button';
      history.textContent = sectionNames.speech;
      decorateControl(history, 'message-square');
      history.append(createIcon('chevron-right'));
      history.dataset.section = 'speech';
      history.setAttribute('aria-controls', 'operatorSpeech');
      history.onclick = () => showSection('speech');
      links.push(history);
    }
    sections.replaceChildren(...links);
    sections.hidden = !links.length;
    const referenceKind = operatorSectionForReference(reference);
    const requestedKind = referenceKind ?? (kind === 'speech' && !label ? null : kind);
    const defaultKind =
      speaker && links.some((link) => link.dataset.section === 'recap')
        ? 'recap'
        : (links[0]?.dataset.section ?? (label ? 'speech' : 'archive'));
    showSection(requestedKind ?? defaultKind, referenceKind ? reference : null);
    if (entry) {
      const opening = subject;
      loadOperatorProfile(entry.id)
        .then((profile) => {
          if (subject === opening) preview.show(profile, line, chapter);
        })
        .catch(() => {
          // The active archive or module displays the profile error itself.
        });
    } else {
      preview.show(null, line, chapter);
    }
  }

  if (standalone) {
    const showLocation = (trigger) => {
      const route = operatorPageRoute(location.hash) ?? { id: null, kind: null };
      const reference = parseOperatorReferenceQuery(location.search);
      show({ ...route, reference: route.id ? reference : null }, trigger);
    };
    window.addEventListener('hashchange', () => showLocation());
    window.addEventListener('references:reveal', () => showLocation(null));
    showLocation(null);
  }

  return { show, close };
}
