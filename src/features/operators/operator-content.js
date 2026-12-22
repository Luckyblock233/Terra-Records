import { createIcon, make as element } from '../../lib/ui-controls.js';

function appendEntry(section, { text }, forms) {
  const body = element('div', 'operatorEntry');
  if (forms.length) {
    body.append(element('p', 'operatorMeta', `适用形态 ${forms.join('、')}`));
  }
  body.append(element('p', 'operatorNarrative', text));
  section.append(body);
  return body;
}

function appendCapture(body, label, collect) {
  const button = element('button', 'uiButton uiButtonQuiet referenceCaptureButton');
  button.type = 'button';
  button.title = `收藏「${label}」`;
  button.setAttribute('aria-label', button.title);
  button.append(createIcon('bookmark-plus'), element('span', '', '收藏'));
  button.onclick = (event) => {
    event.stopPropagation();
    collect();
  };
  body.append(button);
}

function appendRecord(fragment, label, forms) {
  const record = element('details', 'operatorRecord');
  record.open = !fragment.hasChildNodes();
  const heading = element('span', 'operatorRecordHeading', label);
  if (forms.length) heading.append(element('small', 'operatorRecordMeta', forms.join('、')));
  const summary = element('summary', 'operatorRecordTitle uiDisclosure');
  summary.append(heading, createIcon('chevron-down'));
  const entries = element('div', 'operatorRecordBody');
  record.append(summary, entries);
  fragment.append(record);
  return entries;
}

export function renderOperatorContent(detail, kind, { onReference } = {}) {
  const fragment = document.createDocumentFragment();
  const formNames = new Map(detail.forms.map((form) => [form.id, form.name]));
  const multipleForms = formNames.size > 1;
  const nameForm = (id) => formNames.get(id) || id;

  if (kind === 'modules') {
    for (const record of detail.modules) {
      const form = record.formId && nameForm(record.formId);
      const forms = form && (multipleForms || form !== detail.name) ? [form] : [];
      const body = appendEntry(appendRecord(fragment, record.name, forms), record, forms);
      if (onReference) {
        body.dataset.referenceKind = 'module';
        body.dataset.referenceKey = record.id;
        appendCapture(body, `${detail.name} · ${record.name}`, () =>
          onReference({ kind: 'module', detail, record }),
        );
      }
    }
  } else {
    const titles = detail.archive.map(({ title }) => title);
    for (const record of detail.archive) {
      const repeated = titles.indexOf(record.title) !== titles.lastIndexOf(record.title);
      const summaryForms = repeated
        ? [...new Set(record.entries.flatMap((entry) => entry.forms.map(nameForm)))]
        : [];
      const section = appendRecord(fragment, record.title, summaryForms);
      for (const entry of record.entries) {
        const forms = entry.forms
          .map(nameForm)
          .filter((form) => multipleForms || form !== detail.name);
        const body = appendEntry(section, entry, forms);
        if (onReference) {
          body.dataset.referenceKind = 'archive';
          body.dataset.referenceKey = entry.pointer;
          appendCapture(body, [detail.name, record.title, ...forms].join(' · '), () =>
            onReference({ kind: 'archive', detail, record, entry }),
          );
        }
      }
    }
  }

  if (!fragment.hasChildNodes()) {
    const empty = kind === 'modules' ? '当前快照暂无模组资料。' : '当前快照暂无干员档案。';
    fragment.append(element('p', 'muted', empty));
  }
  return fragment;
}
