import { citationText, referenceHref } from './sources.js';
import { normalizeCollectionName, referenceKindLabels } from './model.js';
import { formatCollectionMarkdown, referenceDownloadName } from './markdown.js';
import { openReferenceStore, referenceStorageMessage } from './store.js';

let instance;

export function initReferenceCollections() {
  instance ??= createReferenceCollections();
  return instance;
}

export function getReferenceCollections() {
  return instance ?? initReferenceCollections();
}

function createReferenceCollections() {
  const $ = (id) => document.getElementById(id);
  const dialog = $('referenceCollections');
  if (!dialog) return { open() {}, close() {}, capture: async () => null };
  const select = $('referenceCollectionSelect');
  const createButton = $('referenceCreate');
  const renameButton = $('referenceRename');
  const deleteButton = $('referenceDelete');
  const exportButton = $('referencesExport');
  const closeButton = $('referencesClose');
  const list = $('referenceItems');
  const template = $('referenceItemTemplate');
  const empty = $('referenceEmpty');
  const emptyText = $('referenceEmptyText');
  const emptyHint = $('referenceEmptyHint');
  const summary = $('referenceSummary');
  const status = $('referenceStatus');
  const scroll = $('referencesScroll');
  const undoButton = $('referenceUndo');
  const notice = $('referenceNotice');
  const nameDialog = $('referenceNameDialog');
  const nameForm = $('referenceNameForm');
  const nameTitle = $('referenceNameTitle');
  const nameLabel = $('referenceNameLabel');
  const nameInput = $('referenceNameInput');
  const nameError = $('referenceNameError');
  const nameCancel = $('referenceNameCancel');
  const captureDialog = $('referenceCaptureDialog');
  const captureForm = $('referenceCaptureForm');
  const captureKind = $('referenceCaptureKind');
  const captureCitation = $('referenceCaptureCitation');
  const captureQuote = $('referenceCaptureQuote');
  const captureSelect = $('referenceCaptureSelect');
  const captureNew = $('referenceCaptureNew');
  const captureNewFields = $('referenceCaptureNewFields');
  const captureNewName = $('referenceCaptureNewName');
  const captureError = $('referenceCaptureError');
  const captureCancel = $('referenceCaptureCancel');
  const captureSubmit = $('referenceCaptureSubmit');
  const saveStates = new Map();
  const saveVersions = new Map();
  const triggers = [...document.querySelectorAll('[data-open-references]')];
  let store;
  let loadingStore;
  let opener;
  let nextFocus;
  let nameMode;
  let nameTarget;
  let naming = false;
  let captureOpening = false;
  let captureBusy = false;
  let pendingCapture;
  let captureOpener;
  let noticeTimer;
  let lastRemoved;

  function setStatus(message = '', error = false) {
    status.textContent = message;
    status.dataset.state = error ? 'error' : message ? 'success' : '';
  }

  function setSaveState(itemId, message, state = '') {
    saveStates.set(itemId, { message, state });
    const row = [...list.querySelectorAll('.referenceItem')].find(
      (entry) => entry.dataset.referenceId === itemId,
    );
    const target = row?.querySelector('.referenceSave');
    if (target) {
      target.textContent = message;
      target.dataset.state = state;
    }
  }

  function updateBadges() {
    let count = 0;
    try {
      count = store?.activeCollection()?.items.length ?? 0;
    } catch {
      count = 0;
    }
    for (const button of triggers) {
      button.disabled = false;
      button.title = count ? `引用清单，${count} 条引用` : '引用清单';
      button.setAttribute('aria-label', button.title);
      const badge = button.querySelector('[data-reference-count]');
      if (badge) {
        badge.textContent = count > 99 ? '99+' : String(count);
        badge.hidden = count === 0;
      }
    }
  }

  function openNotice(message, actions = [], error = false) {
    clearTimeout(noticeTimer);
    const modal = [...document.querySelectorAll('dialog[open]')].at(-1);
    const host = modal ?? document.body;
    if (notice.parentElement !== host) host.append(notice);
    notice.replaceChildren();
    notice.dataset.kind = error ? 'error' : 'status';
    notice.setAttribute('role', error ? 'alert' : 'status');
    const text = document.createElement('span');
    text.textContent = message;
    notice.append(text);
    for (const action of actions) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'uiButton uiButtonQuiet';
      button.textContent = action.label;
      button.onclick = async () => {
        button.disabled = true;
        try {
          await action.run();
        } catch (failure) {
          openNotice(`操作失败：${referenceStorageMessage(failure)}`, [], true);
        }
      };
      notice.append(button);
    }
    notice.hidden = false;
    noticeTimer = setTimeout(
      () => {
        notice.hidden = true;
      },
      error ? 9000 : 7000,
    );
  }

  function loadStore() {
    if (store) return Promise.resolve(store);
    loadingStore ??= openReferenceStore()
      .then((opened) => {
        store = opened;
        store.subscribe((change) => {
          updateBadges();
          if (!dialog.open) return;
          if (
            change?.type === 'annotation' &&
            change.source === 'local' &&
            document.activeElement?.matches?.('textarea[data-reference-annotation]')
          )
            return;
          render();
        });
        void store.refresh().catch(() => {});
        return store;
      })
      .catch((error) => {
        loadingStore = null;
        throw error;
      });
    return loadingStore;
  }

  function focusedRow() {
    const active = document.activeElement;
    const row = active?.closest?.('.referenceItem');
    if (!row || !list.contains(row)) return null;
    if (active.matches('textarea[data-reference-annotation]'))
      return { itemId: row.dataset.referenceId, key: 'note' };
    if (active.matches('a[data-reference-link]'))
      return { itemId: row.dataset.referenceId, key: 'link' };
    if (active.matches('[data-reference-action]'))
      return {
        itemId: row.dataset.referenceId,
        key: `action:${active.dataset.referenceAction}`,
      };
    return null;
  }

  function restoreFocus(target) {
    if (!target) return;
    if (target.elementId) {
      $(target.elementId)?.focus({ preventScroll: true });
      return;
    }
    const row = [...list.querySelectorAll('.referenceItem')].find(
      (entry) => entry.dataset.referenceId === target.itemId,
    );
    if (!row) return;
    if (target.key === 'note') row.querySelector('textarea')?.focus({ preventScroll: true });
    else if (target.key === 'link') row.querySelector('a')?.focus({ preventScroll: true });
    else if (target.key.startsWith('action:')) {
      const name = target.key.slice('action:'.length);
      const preferred = row.querySelector(`[data-reference-action="${name}"]:not(:disabled)`);
      const opposite = row.querySelector(
        `[data-reference-action="${name === 'up' ? 'down' : 'up'}"]:not(:disabled)`,
      );
      (preferred ?? opposite)?.focus({ preventScroll: true });
    }
  }

  function renderItem(item, index, total, collectionId) {
    const row = template.content.firstElementChild.cloneNode(true);
    row.dataset.referenceId = item.id;
    row.dataset.collectionId = collectionId;
    row.dataset.kind = item.kind;
    row.querySelector('.referenceIndex').textContent = String(index + 1).padStart(2, '0');
    row.querySelector('.referenceKind').textContent = referenceKindLabels[item.kind] ?? '引用';
    row.querySelector('.referenceQuote').textContent = item.quote;
    row.querySelector('.referenceCitation').textContent = citationText(item) || '来源未注明';
    const speaker = row.querySelector('.referenceSpeaker');
    speaker.textContent = item.speaker ? `发言：${item.speaker}` : '';
    speaker.hidden = !item.speaker;
    const sourceLink = row.querySelector('[data-reference-link]');
    sourceLink.href = referenceHref(item);
    sourceLink.querySelector('span').textContent =
      `查看${referenceKindLabels[item.kind] ?? '原文'}`;
    sourceLink.setAttribute('aria-label', `查看原文：${citationText(item)}`);
    for (const action of ['up', 'down', 'remove']) {
      const button = row.querySelector(`[data-reference-action="${action}"]`);
      const label = { up: '上移', down: '下移', remove: '移除' }[action];
      button.setAttribute('aria-label', `${label}第 ${index + 1} 条引用`);
      button.title = label;
      if (action === 'up') button.disabled = index === 0;
      if (action === 'down') button.disabled = index === total - 1;
    }
    const annotation = row.querySelector('textarea[data-reference-annotation]');
    annotation.id = `reference-note-${item.id}`;
    annotation.value = item.annotation;
    annotation.setAttribute('aria-label', `第 ${index + 1} 条引用的我的批注`);
    row.querySelector('.referenceAnnotationLabel').htmlFor = annotation.id;
    const state = saveStates.get(item.id);
    const save = row.querySelector('.referenceSave');
    save.textContent = state?.message ?? '';
    save.dataset.state = state?.state ?? '';
    return row;
  }

  function render() {
    if (!store) return;
    const focus = nextFocus ?? focusedRow();
    const collections = store.list();
    const active = store.activeCollection();
    select.replaceChildren();
    if (!collections.length) {
      const option = document.createElement('option');
      option.value = '';
      option.textContent = '还没有引用清单';
      select.append(option);
    } else {
      for (const collection of collections) {
        const option = document.createElement('option');
        option.value = collection.id;
        option.textContent = `${collection.name}（${collection.items.length}）`;
        select.append(option);
      }
    }
    select.disabled = !collections.length;
    if (active) select.value = active.id;
    renameButton.disabled = deleteButton.disabled = !active;
    exportButton.disabled = !active?.items.length;
    const items = active?.items ?? [];
    summary.textContent = active ? `共 ${items.length} 条引用` : '';
    list.replaceChildren(
      ...items.map((item, index) => renderItem(item, index, items.length, active.id)),
    );
    empty.hidden = items.length > 0;
    if (!items.length) {
      emptyText.textContent = active ? '这份引用清单还没有原文。' : '还没有引用清单。';
      emptyHint.textContent = active
        ? '在剧情正文、干员档案或干员模组中点击「收藏引用」，原文会保存到这里。'
        : '点击上方「新建清单」，或直接在阅读时收藏原文。';
    }
    undoButton.hidden = !lastRemoved;
    restoreFocus(focus);
    nextFocus = undefined;
  }

  function openNameEditor(mode) {
    const active = store?.activeCollection();
    if (mode === 'rename' && !active) return;
    nameMode = mode;
    nameTarget = active?.id;
    nameTitle.textContent = mode === 'create' ? '新建引用清单' : '重命名引用清单';
    nameLabel.textContent = '清单名称';
    nameInput.value = mode === 'rename' ? active.name : '';
    nameError.textContent = '';
    nameDialog.showModal();
    nameInput.focus();
    nameInput.select();
  }

  async function open(options = {}) {
    let trigger = document.activeElement;
    try {
      const opened = await loadStore();
      if (options.collectionId && opened.get(options.collectionId))
        opened.setActive(options.collectionId);
      if (!dialog.open) {
        const visibleTrigger = [...triggers]
          .reverse()
          .find(
            (button) =>
              button.getClientRects().length &&
              (!button.closest('dialog') || button.closest('dialog').open),
          );
        opener =
          trigger && trigger.getClientRects().length && !notice.contains(trigger)
            ? trigger
            : (visibleTrigger ?? trigger);
        dialog.showModal();
      }
      notice.hidden = true;
      scroll.scrollTop = 0;
      render();
      updateBadges();
      if (options.itemId) {
        requestAnimationFrame(() => {
          const row = [...list.querySelectorAll('.referenceItem')].find(
            (entry) => entry.dataset.referenceId === options.itemId,
          );
          row?.scrollIntoView({ block: 'center' });
          row?.querySelector('textarea')?.focus({ preventScroll: true });
        });
      }
    } catch (error) {
      openNotice(`无法打开引用清单：${referenceStorageMessage(error)}`, [], true);
    }
  }

  function syncCaptureFields() {
    const creating = captureSelect.value === '__new__';
    captureNewFields.hidden = !creating;
    if (!creating) captureNewName.value = '';
  }

  function showCaptureResult(result) {
    const collection = store.get(result.collectionId);
    const view = {
      label: '查看清单',
      run: () => open({ collectionId: collection.id, itemId: result.itemId }),
    };
    if (result.added) {
      openNotice(`已加入「${collection.name}」。`, [
        view,
        {
          label: '撤销',
          run: async () => {
            await store.removeItem(collection.id, result.itemId);
            openNotice('已撤销这次收藏。');
          },
        },
      ]);
    } else {
      openNotice(`「${collection.name}」中已有这条引用。`, [view]);
    }
  }

  async function capture(reference) {
    if (captureDialog.open || captureOpening) return null;
    captureOpening = true;
    const trigger = document.activeElement;
    try {
      const opened = await loadStore();
      const collections = opened.list();
      captureKind.textContent = referenceKindLabels[reference.kind] ?? '引用';
      captureCitation.textContent = citationText(reference) || '来源未注明';
      captureQuote.textContent = reference.quote;
      captureSelect.replaceChildren();
      for (const collection of collections) {
        const option = document.createElement('option');
        option.value = collection.id;
        option.textContent = `${collection.name}（${collection.items.length} 条）`;
        captureSelect.append(option);
      }
      const newOption = document.createElement('option');
      newOption.value = '__new__';
      newOption.textContent = '新建清单…';
      captureSelect.append(newOption);
      captureSelect.value = opened.activeCollection()?.id ?? '__new__';
      captureNewName.value = '';
      captureError.textContent = '';
      captureSubmit.disabled = false;
      pendingCapture = reference;
      captureOpener = trigger;
      syncCaptureFields();
      captureDialog.showModal();
      (captureSelect.value === '__new__' ? captureNewName : captureSelect).focus();
    } catch (error) {
      openNotice(`无法收藏：${referenceStorageMessage(error)}`, [], true);
      return null;
    } finally {
      captureOpening = false;
    }
    return undefined;
  }

  function close(restoreFocus = true) {
    if (!dialog.open) return;
    if (!restoreFocus) opener = null;
    dialog.close();
  }

  for (const trigger of triggers)
    trigger.addEventListener('click', () => {
      void open();
    });

  closeButton.onclick = () => close();
  dialog.addEventListener('close', () => {
    if (nameDialog.open) nameDialog.close();
    if (opener?.isConnected) opener.focus({ preventScroll: true });
    opener = undefined;
  });
  window.addEventListener('reader:viewchange', () => {
    if (dialog.open) close(false);
  });
  select.onchange = () => {
    if (!store) return;
    lastRemoved = undefined;
    store.setActive(select.value || null);
    scroll.scrollTop = 0;
    setStatus();
  };
  createButton.onclick = () => openNameEditor('create');
  renameButton.onclick = () => openNameEditor('rename');
  nameCancel.onclick = () => nameDialog.close();
  nameForm.onsubmit = async (event) => {
    event.preventDefault();
    if (naming) return;
    const submit = nameForm.querySelector('button[type="submit"]');
    let name;
    try {
      name = normalizeCollectionName(nameInput.value);
    } catch (error) {
      nameError.textContent = error.message;
      nameInput.focus();
      return;
    }
    naming = true;
    submit.disabled = true;
    try {
      if (nameMode === 'create') await store.createCollection(name);
      else await store.renameCollection(nameTarget, name);
      nameDialog.close();
      setStatus(nameMode === 'create' ? `已新建清单「${name}」。` : `已重命名为「${name}」。`);
      render();
      (nameMode === 'create' ? select : renameButton).focus({ preventScroll: true });
    } catch (error) {
      nameError.textContent = referenceStorageMessage(error);
      nameInput.focus();
    } finally {
      naming = false;
      submit.disabled = false;
    }
  };

  captureSelect.onchange = () => {
    captureError.textContent = '';
    syncCaptureFields();
    if (captureSelect.value === '__new__') captureNewName.focus();
  };
  captureNew.onclick = () => {
    captureSelect.value = '__new__';
    captureError.textContent = '';
    syncCaptureFields();
    captureNewName.focus();
  };
  captureNewName.addEventListener('input', () => {
    captureError.textContent = '';
  });
  captureCancel.onclick = () => {
    if (!captureBusy) captureDialog.close();
  };
  captureDialog.addEventListener('cancel', (event) => {
    if (captureBusy) event.preventDefault();
  });
  captureDialog.addEventListener('close', () => {
    pendingCapture = undefined;
    if (captureOpener?.isConnected) captureOpener.focus({ preventScroll: true });
    captureOpener = undefined;
  });
  captureForm.onsubmit = async (event) => {
    event.preventDefault();
    if (captureBusy || !pendingCapture || !store) return;
    captureBusy = true;
    captureSubmit.disabled = true;
    captureError.textContent = '';
    const reference = pendingCapture;
    try {
      let collectionId = captureSelect.value;
      if (collectionId === '__new__') {
        const name = normalizeCollectionName(captureNewName.value);
        const created = await store.createCollection(name);
        collectionId = created.id;
        const option = document.createElement('option');
        option.value = created.id;
        option.textContent = `${created.name}（0 条）`;
        captureSelect.insertBefore(option, captureSelect.lastElementChild);
        captureSelect.value = created.id;
        syncCaptureFields();
      }
      const result = await store.addReference(reference, collectionId);
      store.setActive(result.collectionId);
      captureDialog.close();
      updateBadges();
      showCaptureResult(result);
    } catch (error) {
      captureError.textContent = referenceStorageMessage(error);
      if (captureSelect.value === '__new__') captureNewName.focus();
    } finally {
      captureBusy = false;
      captureSubmit.disabled = false;
    }
  };

  deleteButton.onclick = async () => {
    const active = store?.activeCollection();
    if (!active) return;
    if (
      !window.confirm(
        `删除引用清单「${active.name}」及其中 ${active.items.length} 条引用？此操作无法撤销。`,
      )
    )
      return;
    try {
      lastRemoved = undefined;
      await store.deleteCollection(active.id);
      setStatus(`已删除清单「${active.name}」。`);
      render();
      select.focus({ preventScroll: true });
    } catch (error) {
      setStatus(referenceStorageMessage(error), true);
    }
  };

  list.addEventListener('input', (event) => {
    const area = event.target.closest?.('textarea[data-reference-annotation]');
    if (!area || !store) return;
    const row = area.closest('.referenceItem');
    const { referenceId: itemId, collectionId } = row.dataset;
    const version = (saveVersions.get(itemId) ?? 0) + 1;
    saveVersions.set(itemId, version);
    setSaveState(itemId, '正在保存…', 'saving');
    const value = area.value;
    void store
      .setAnnotation(collectionId, itemId, value)
      .then(() => {
        if (saveVersions.get(itemId) !== version) return;
        setSaveState(itemId, '已保存', 'saved');
      })
      .catch((error) => {
        if (saveVersions.get(itemId) !== version) return;
        setSaveState(itemId, referenceStorageMessage(error), 'error');
      });
  });

  list.addEventListener('click', async (event) => {
    const sourceLink = event.target.closest?.('a[data-reference-link]');
    if (sourceLink) {
      close(false);
      return;
    }
    const button = event.target.closest?.('button[data-reference-action]');
    if (!button || !store || button.disabled) return;
    const row = button.closest('.referenceItem');
    const collectionId = row.dataset.collectionId;
    const itemId = row.dataset.referenceId;
    const action = button.dataset.referenceAction;
    const collection = store.get(collectionId);
    if (!collection) return;
    if (action === 'up' || action === 'down') {
      nextFocus = { itemId, key: `action:${action}` };
      try {
        await store.moveItem(collectionId, itemId, action === 'up' ? -1 : 1);
      } catch (error) {
        nextFocus = undefined;
        setStatus(referenceStorageMessage(error), true);
        render();
      }
      return;
    }
    if (action === 'remove') {
      const index = collection.items.findIndex((item) => item.id === itemId);
      const neighbor = collection.items[index + 1] ?? collection.items[index - 1];
      nextFocus = neighbor
        ? { itemId: neighbor.id, key: 'action:remove' }
        : { elementId: 'referenceCreate' };
      try {
        const result = await store.removeItem(collectionId, itemId);
        if (result.removed) {
          lastRemoved = { collectionId, item: result.removed, index: result.index };
          setStatus(`已移除第 ${result.index + 1} 条引用。`);
          render();
        }
      } catch (error) {
        nextFocus = undefined;
        setStatus(referenceStorageMessage(error), true);
        render();
      }
    }
  });

  undoButton.onclick = async () => {
    if (!store || !lastRemoved) return;
    const pending = lastRemoved;
    try {
      if (!store.get(pending.collectionId)) throw new Error('原引用清单已不存在。');
      await store.restoreItem(pending.collectionId, pending.item, pending.index);
      if (store.activeId() !== pending.collectionId) store.setActive(pending.collectionId);
      lastRemoved = undefined;
      nextFocus = { itemId: pending.item.id, key: 'note' };
      setStatus('已恢复移除的引用。');
      render();
    } catch (error) {
      setStatus(referenceStorageMessage(error), true);
    }
  };

  exportButton.onclick = async () => {
    if (!store) return;
    exportButton.disabled = true;
    setStatus('正在生成 Markdown…');
    try {
      await store.flush();
      if ([...saveStates.values()].some(({ state }) => state === 'error'))
        throw new Error('有批注未能保存，请修改该批注重试后再导出。');
      const collection = store.activeCollection();
      if (!collection?.items.length) return;
      const now = new Date();
      const markdown = formatCollectionMarkdown(collection, {
        siteOrigin: dialog.dataset.siteOrigin,
        base: dialog.dataset.base,
        now,
      });
      const url = URL.createObjectURL(
        new Blob([markdown], { type: 'text/markdown;charset=utf-8' }),
      );
      const link = document.createElement('a');
      link.href = url;
      link.download = referenceDownloadName(collection.name, now);
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 0);
      setStatus(`已导出「${collection.name}」。`);
    } catch (error) {
      setStatus(`导出失败：${referenceStorageMessage(error)}`, true);
    } finally {
      exportButton.disabled = !store?.activeCollection()?.items.length;
    }
  };

  void loadStore()
    .then(() => {
      updateBadges();
    })
    .catch((error) => {
      for (const trigger of triggers) {
        trigger.disabled = false;
        trigger.title = '引用清单暂不可用';
        trigger.setAttribute('aria-label', '引用清单暂不可用');
      }
      console.error('Reference collections unavailable', error);
    });

  return { open, close, capture };
}
