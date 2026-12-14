export function make(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

export function followsLink(event) {
  return event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey;
}

// Dynamic controls reuse the same build-time Lucide SVGs as the Astro components.
export function createIcon(name) {
  const template = document.getElementById(`ui-icon-${name}`);
  if (!template?.content.firstElementChild) throw new Error(`Missing UI icon: ${name}`);
  return template.content.firstElementChild.cloneNode(true);
}

export function decorateDisclosure(summary) {
  const label = document.createElement('span');
  label.append(...summary.childNodes);
  summary.classList.add('uiDisclosure');
  summary.replaceChildren(label, createIcon('chevron-down'));
  return summary;
}

export function setControlLabel(control, text) {
  const label = control.querySelector('[data-control-label]');
  (label ?? control).textContent = text;
}

export function setSortDirection(button, direction, [ascending, descending]) {
  const [current, next] = direction === 'asc' ? [ascending, descending] : [descending, ascending];
  button.value = direction;
  button.querySelector('span').textContent = current;
  button.title = `当前${current}，切换为${next}`;
  button.setAttribute('aria-label', `排序方向，${button.title}`);
}

export function decorateControl(control, iconName) {
  const label = document.createElement('span');
  label.dataset.controlLabel = '';
  label.append(...control.childNodes);
  control.classList.add('uiButton');
  control.replaceChildren(createIcon(iconName), label);
  return control;
}
