import { followsLink } from '../../lib/ui-controls.js';
import { citationParts, citationText, referenceHref } from './sources.js';
import { normalizeCollectionName, referenceKey } from './model.js';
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
  const createFirst = $('referenceCreateFirst');
  const renameButton = $('referenceRename');
  const deleteButton = $('referenceDelete');
  const deleteDialog = $('referenceDeleteDialog');
  const deleteCancel = $('referenceDeleteCancel');
  const deleteConfirm = $('referenceDeleteConfirm');
  const deleteError = $('referenceDeleteError');
  let deleteTarget;
  const exportButton = $('referencesExport');
  const closeButton = $('referencesClose');
  const list = $('referenceItems');
  const template = $('referenceItemTemplate');
  const empty = $('referenceEmpty');
  const emptyText = $('referenceEmptyText');
  const status = $('referenceStatus');
  const scroll = $('referencesScroll');
  const undoButton = $('referenceUndo');
  const notice = $('referenceNotice');
  const nameDialog = $('referenceNameDialog');
  const nameForm = $('referenceNameForm');
  const nameTitle = $('referenceNameTitle');
  const nameInput = $('referenceNameInput');
  const nameError = $('referenceNameError');
  const nameCancel = $('referenceNameCancel');
  const captureDialog = $('referenceCaptureDialog');
  const captureForm = $('referenceCaptureForm');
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
  const addedTime = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' });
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
  let exporting = false;

  function setStatus(message = '', error = false) {
    status.textContent = message;
    status.dataset.state = error ? 'error' : message ? 'success' : '';
  }

  function setSaveState(itemId, update) {
    saveStates.set(itemId, update);
    const row = [...list.querySelectorAll('.referenceItem')].find(
      (entry) => entry.dataset.referenceId === itemId,
    );
    if (row) updateAnnotationPreview(row, update);
  }

  function updateAnnotationPreview(row, state) {
    const note = row.querySelector('textarea').value.trim();
    const preview = row.querySelector('.referenceNotePreview');
    preview.hidden = !note;
    preview.querySelector('span').textContent = note;
    const save = row.querySelector('.referenceSave');
    save.textContent = state?.message ?? '';
    save.dataset.state = state?.state ?? '';
    row.querySelector('.referenceUnsaved').hidden = state?.state !== 'error';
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
          openNotice(referenceStorageMessage(failure), [], true);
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
    if (active.matches('summary')) return { itemId: row.dataset.referenceId, key: 'toggle' };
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
    const details = row.querySelector('details');
    if (target.key === 'note') details.open = true;
    if (!details.open || target.key === 'toggle')
      row.querySelector('summary').focus({ preventScroll: true });
    else if (target.key === 'note') row.querySelector('textarea')?.focus({ preventScroll: true });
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

  function renderItem(item, index, total, collectionId, row) {
    // Source text and attribution are immutable for the lifetime of a saved item.
    if (!row) {
      row = template.content.firstElementChild.cloneNode(true);
      row.dataset.referenceId = item.id;
      row.dataset.collectionId = collectionId;
      row.dataset.kind = item.kind;
      row
        .querySelector('.referenceKind')
        .append($(`referenceKind-${item.kind}`).content.cloneNode(true));
      const { title, detail } = citationParts(item);
      row.querySelector('.referenceTitle').textContent = title || '来源未注明';
      row.querySelector('.referenceCitation').textContent = detail ?? '';
      row.querySelector('.referenceQuote').textContent = item.quote;
      const speaker = row.querySelector('.referenceSpeaker');
      speaker.textContent = item.speaker ?? '';
      speaker.hidden = !item.speaker;
      const date = Date.parse(item.addedAt);
      const time = row.querySelector('.referenceAdded');
      if (Number.isFinite(date)) {
        time.dateTime = item.addedAt;
        time.textContent = `收藏于 ${addedTime.format(date)}`;
      } else time.hidden = true;
      const sourceLink = row.querySelector('[data-reference-link]');
      sourceLink.href = referenceHref(item);
      sourceLink.setAttribute('aria-label', `查看原文：${citationText(item) || '来源未注明'}`);
    }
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
    const state = saveStates.get(item.id);
    const value = state?.draft ?? item.annotation;
    if (annotation.value !== value) annotation.value = value;
    annotation.setAttribute('aria-label', `第 ${index + 1} 条批注`);
    row.querySelector('.referenceAnnotationLabel').htmlFor = annotation.id;
    updateAnnotationPreview(row, state);
    return row;
  }

  function render() {
    if (!store) return;
    const focus = nextFocus ?? focusedRow();
    const collections = store.list();
    const active = store.activeCollection();
    select.replaceChildren();
    $('referenceManager').hidden = !active;
    createFirst.hidden = Boolean(active);
    for (const collection of collections) {
      const option = document.createElement('option');
      option.value = collection.id;
      option.textContent = collection.name;
      select.append(option);
    }
    select.disabled = !collections.length;
    if (active) select.value = active.id;
    renameButton.disabled = deleteButton.disabled = !active;
    const items = active?.items ?? [];
    exportButton.hidden = !items.length;
    exportButton.disabled = exporting || !items.length;

    // A broadcast about another item must not replace the focused editor or reset its caret.
    const rows = new Map([...list.children].map((row) => [row.dataset.referenceId, row]));
    let next = list.firstElementChild;
    for (const [index, item] of items.entries()) {
      const row = renderItem(item, index, items.length, active.id, rows.get(item.id));
      if (next !== row) list.insertBefore(row, next);
      next = row.nextElementSibling;
      rows.delete(item.id);
    }
    for (const row of rows.values()) row.remove();
    empty.hidden = items.length > 0;
    if (!items.length) emptyText.textContent = active ? '暂无引用' : '暂无清单';
    undoButton.hidden = !lastRemoved || lastRemoved.collectionId !== active?.id;
    restoreFocus(focus);
    nextFocus = undefined;
  }

  function openNameEditor(mode) {
    const active = store?.activeCollection();
    if (mode === 'rename' && !active) return;
    nameMode = mode;
    nameTarget = active?.id;
    nameTitle.textContent = mode === 'create' ? '新建清单' : '重命名清单';

    nameInput.value = mode === 'rename' ? active.name : '';
    nameError.textContent = '';
    nameDialog.showModal();
    nameInput.focus();
    nameInput.select();
  }

  async function open(options = {}) {
    const trigger = document.activeElement;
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

      if (options.itemId) {
        requestAnimationFrame(() => {
          const row = [...list.querySelectorAll('.referenceItem')].find(
            (entry) => entry.dataset.referenceId === options.itemId,
          );
          row?.scrollIntoView({ block: 'center' });
          row?.querySelector('summary')?.focus({ preventScroll: true });
        });
      }
    } catch (error) {
      openNotice(referenceStorageMessage(error), [], true);
    }
  }

  function syncCaptureFields() {
    const creating = captureSelect.value === '__new__';
    $('referenceCaptureDestination').hidden = captureSelect.options.length === 1;
    captureNew.hidden = creating;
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
      openNotice(`已加入「${collection.name}」`, [
        view,
        {
          label: '撤销',
          run: async () => {
            await store.removeItem(collection.id, result.itemId);
            openNotice('已撤销收藏');
          },
        },
      ]);
    } else {
      openNotice(`「${collection.name}」已收藏此条`, [view]);
    }
  }

  async function capture(reference) {
    if (captureDialog.open || captureOpening) return null;
    captureOpening = true;
    const trigger = document.activeElement;
    try {
      const opened = await loadStore();
      const collections = opened.list();

      captureCitation.textContent = citationText(reference) || '来源未注明';
      captureQuote.textContent = reference.quote;
      captureSelect.replaceChildren();
      for (const collection of collections) {
        const option = document.createElement('option');
        option.value = collection.id;
        option.textContent = collection.name;
        captureSelect.append(option);
      }
      const newOption = document.createElement('option');
      newOption.value = '__new__';
      newOption.textContent = '新建清单';
      newOption.hidden = true;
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
      openNotice(referenceStorageMessage(error), [], true);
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
    if (deleteDialog.open) deleteDialog.close();
    list.replaceChildren();
    setStatus();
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
  createButton.onclick = createFirst.onclick = () => openNameEditor('create');
  renameButton.onclick = () => openNameEditor('rename');
  nameCancel.onclick = () => nameDialog.close();
  nameInput.addEventListener('input', () => {
    nameError.textContent = '';
  });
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
      setStatus(nameMode === 'create' ? '已新建清单' : '已重命名');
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
        option.textContent = created.name;
        captureSelect.insertBefore(option, captureSelect.lastElementChild);
        captureSelect.value = created.id;
        syncCaptureFields();
      }
      const result = await store.addReference(reference, collectionId);
      store.setActive(result.collectionId);
      captureDialog.close();

      showCaptureResult(result);
    } catch (error) {
      captureError.textContent = referenceStorageMessage(error);
      if (captureSelect.value === '__new__') captureNewName.focus();
    } finally {
      captureBusy = false;
      captureSubmit.disabled = false;
    }
  };

  deleteButton.onclick = () => {
    deleteTarget = store?.activeCollection();
    if (!deleteTarget) return;
    const count = deleteTarget.items.length;
    const contents = count ? `及 ${count} 条引用和批注` : '';
    $('referenceDeleteDescription').textContent = `「${deleteTarget.name}」${contents}将永久删除。`;
    deleteError.textContent = '';
    deleteDialog.showModal();
    deleteCancel.focus();
  };
  deleteCancel.onclick = () => deleteDialog.close();
  deleteDialog.addEventListener('cancel', (event) => {
    if (deleteConfirm.disabled) event.preventDefault();
  });
  deleteDialog.addEventListener('close', () => {
    deleteTarget = null;
  });
  $('referenceDeleteForm').onsubmit = async (event) => {
    event.preventDefault();
    if (!deleteTarget || deleteConfirm.disabled) return;
    // Confirm the list named by the dialog, even if a different tab changed the active list.
    const target = deleteTarget;
    deleteCancel.disabled = deleteConfirm.disabled = true;
    try {
      await store.deleteCollection(target.id);
      for (const { id } of target.items) saveStates.delete(id);
      if (lastRemoved?.collectionId === target.id) lastRemoved = undefined;
      deleteDialog.close();
      setStatus('已删除清单');
      render();
      (select.disabled ? createFirst : select).focus({ preventScroll: true });
    } catch (error) {
      deleteError.textContent = referenceStorageMessage(error);
    } finally {
      deleteCancel.disabled = deleteConfirm.disabled = false;
    }
  };

  list.addEventListener('input', (event) => {
    const area = event.target.closest?.('textarea[data-reference-annotation]');
    if (!area || !store) return;
    const row = area.closest('.referenceItem');
    const { referenceId: itemId, collectionId } = row.dataset;
    const edit = { draft: area.value, message: '正在保存…', state: 'saving' };
    setSaveState(itemId, edit);
    // Export waits for the result to reach the UI, including the error handler.
    edit.pending = store.setAnnotation(collectionId, itemId, edit.draft).then(
      () => {
        if (saveStates.get(itemId) === edit)
          setSaveState(itemId, { message: '已保存', state: 'saved' });
      },
      (error) => {
        if (saveStates.get(itemId) === edit)
          setSaveState(itemId, {
            draft: edit.draft,
            message: referenceStorageMessage(error),
            state: 'error',
          });
      },
    );
  });

  list.addEventListener('click', async (event) => {
    const toggle = event.target.closest?.('.referenceToggle');
    if (toggle) {
      // A drag to copy the passage also fires a click on the disclosure.
      const selection = window.getSelection();
      if (
        event.detail &&
        selection &&
        !selection.isCollapsed &&
        selection.containsNode(toggle, true)
      )
        event.preventDefault();
      return;
    }
    const sourceLink = event.target.closest?.('a[data-reference-link]');
    if (sourceLink) {
      if (event.defaultPrevented || !followsLink(event)) return;
      close(false);
      if (sourceLink.href === location.href) {
        event.preventDefault();
        window.dispatchEvent(new Event('references:reveal'));
      }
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
          setStatus(`已移除第 ${result.index + 1} 条`);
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
    if (!store || !lastRemoved || undoButton.disabled) return;
    const pending = lastRemoved;
    undoButton.disabled = true;
    try {
      const collection = store.get(pending.collectionId);
      if (!collection) throw new Error('原引用清单已不存在。');
      const key = referenceKey(pending.item);
      const duplicate = collection.items.find((item) => referenceKey(item) === key);
      if (duplicate && saveStates.get(duplicate.id)?.draft !== undefined)
        throw new Error('重新收藏的引用有尚未保存的批注，请先保存。');
      const restored = await store.restoreItem(pending.collectionId, pending.item, pending.index);
      if (!restored) throw new Error('同一引用已有改动，无法撤销移除。');
      if (duplicate) saveStates.delete(duplicate.id);
      if (store.activeId() !== pending.collectionId) store.setActive(pending.collectionId);
      lastRemoved = undefined;
      nextFocus = { itemId: pending.item.id, key: 'note' };
      setStatus('已恢复引用');
      render();
    } catch (error) {
      setStatus(referenceStorageMessage(error), true);
    } finally {
      undoButton.disabled = false;
    }
  };

  exportButton.onclick = async () => {
    const target = store?.activeCollection();
    if (!target?.items.length || exporting) return;
    exporting = true;
    exportButton.disabled = true;
    setStatus('导出中…');
    try {
      await Promise.all(target.items.map(({ id }) => saveStates.get(id)?.pending));
      await store.refresh();
      const collection = store.get(target.id);
      if (!collection?.items.length) throw new Error('所选清单已删除或没有引用。');
      if (collection.items.some(({ id }) => saveStates.get(id)?.state === 'error'))
        throw new Error('有批注未保存，请修改后重试。');
      if (collection.items.some(({ id }) => saveStates.get(id)?.state === 'saving'))
        throw new Error('批注仍在保存，请稍后再导出。');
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
      setStatus(`已导出「${collection.name}」`);
    } catch (error) {
      setStatus(`导出失败：${referenceStorageMessage(error)}`, true);
    } finally {
      exporting = false;
      exportButton.disabled = !store?.activeCollection()?.items.length;
    }
  };

  return { open, close, capture };
}
