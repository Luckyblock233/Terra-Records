const $ = (id) => document.getElementById(id);
const maxZoom = 8;

export function initFigureViewer() {
  const dialog = $('figureViewer');
  const viewport = $('figureViewerViewport');
  const canvas = $('figureViewerCanvas');
  const closeButton = $('figureViewerClose');
  const dimensions = $('figureViewerDimensions');
  const zoomIn = $('figureZoomIn');
  const zoomOut = $('figureZoomOut');
  const zoomFit = $('figureZoomFit');
  const zoomOriginal = $('figureZoomOriginal');
  const zoomLabel = $('figureZoomLabel');
  const trace = $('figureViewerTrace');
  const status = $('figureViewerStatus');
  let image;
  let zoom;
  let fitZoom;
  let fitting;
  let drag;
  let returnFocus;

  function renderZoom(next, point) {
    if (!image?.naturalWidth || !dialog.open || fitZoom === undefined) return;
    const x = point?.x ?? viewport.clientWidth / 2;
    const y = point?.y ?? viewport.clientHeight / 2;
    const imageX =
      (viewport.scrollLeft + x - Math.max(0, (viewport.clientWidth - image.width) / 2)) /
      image.width;
    const imageY =
      (viewport.scrollTop + y - Math.max(0, (viewport.clientHeight - image.height) / 2)) /
      image.height;
    const minimum = Math.min(0.05, fitZoom);
    zoom = Math.max(minimum, Math.min(maxZoom, next));
    image.style.width = `${image.naturalWidth * zoom}px`;
    image.style.height = `${image.naturalHeight * zoom}px`;
    viewport.scrollLeft =
      imageX * image.width - x + Math.max(0, (viewport.clientWidth - image.width) / 2);
    viewport.scrollTop =
      imageY * image.height - y + Math.max(0, (viewport.clientHeight - image.height) / 2);
    zoomLabel.textContent = `${Math.round(zoom * 100)}%`;
    zoomFit.setAttribute('aria-pressed', String(fitting));
    zoomOriginal.setAttribute('aria-pressed', String(!fitting && zoom === 1));
    zoomOut.disabled = zoom <= minimum;
    zoomIn.disabled = zoom >= maxZoom;
    viewport.classList.toggle(
      'canPan',
      viewport.scrollWidth > viewport.clientWidth || viewport.scrollHeight > viewport.clientHeight,
    );
  }

  function updateViewport() {
    if (!image?.naturalWidth || !dialog.open) return;
    fitZoom = Math.min(
      Math.max(1, viewport.clientWidth) / image.naturalWidth,
      Math.max(1, viewport.clientHeight) / image.naturalHeight,
      maxZoom,
    );
    // Keep manual zoom but refresh drag availability on resize.
    renderZoom(fitting ? fitZoom : zoom);
    if (fitting) viewport.scrollLeft = viewport.scrollTop = 0;
  }

  function changeZoom(factor, point) {
    if (fitZoom === undefined) return;
    fitting = false;
    renderZoom(zoom * factor, point);
  }

  function setSource(figure) {
    const source = $('figureViewerSource');
    source.replaceChildren();
    const rows = [
      ['资源', figure.ref && `${figure.field ?? 'figure_art'} · ${figure.ref}`],
      ['文件', figure.member],
      [
        '位置',
        [figure.pointer, figure.sourceId != null ? `sourceId=${figure.sourceId}` : null]
          .filter(Boolean)
          .join(' · '),
      ],
    ];
    for (const [label, value] of rows) {
      if (!value) continue;
      const term = document.createElement('dt');
      const detail = document.createElement('dd');
      term.textContent = label;
      detail.textContent = value;
      source.append(term, detail);
    }
    trace.hidden = !source.childElementCount;
  }

  function openImage(figure, trigger = document.activeElement) {
    if (!figure?.url || dialog.open) return;
    returnFocus = trigger;
    trace.open = false;
    fitZoom = undefined;
    fitting = true;
    dimensions.hidden = true;
    zoomFit.setAttribute('aria-pressed', 'false');
    zoomOriginal.setAttribute('aria-pressed', 'false');
    zoomIn.disabled = zoomOut.disabled = zoomFit.disabled = zoomOriginal.disabled = true;
    zoomLabel.textContent = '—';
    $('figureViewerTitle').textContent = figure.name;
    setSource(figure);
    $('figureViewerOriginal').href = figure.url;
    status.textContent = '正在加载图片…';
    status.hidden = false;

    const photo = new Image();
    photo.alt = figure.name;
    photo.className = 'figureViewerImage';
    photo.draggable = false;
    photo.decoding = 'async';
    image = photo;
    canvas.replaceChildren(photo);
    photo.onload = () => {
      if (image !== photo || !dialog.open) return;
      status.hidden = true;
      dimensions.textContent = `${photo.naturalWidth} × ${photo.naturalHeight}`;
      dimensions.hidden = false;
      zoomFit.disabled = zoomOriginal.disabled = false;
      updateViewport();
    };
    photo.onerror = () => {
      if (image !== photo || !dialog.open) return;
      status.textContent = '图片暂时无法加载';
      photo.hidden = true;
    };
    dialog.showModal();
    photo.src = figure.url;
    closeButton.focus({ preventScroll: true });
  }

  closeButton.onclick = () => dialog.close();
  dialog.addEventListener('pointerdown', (event) => {
    if (trace.open && !trace.contains(event.target)) trace.open = false;
  });
  dialog.addEventListener('cancel', (event) => {
    if (!trace.open) return;
    event.preventDefault();
    trace.open = false;
    trace.querySelector('summary').focus({ preventScroll: true });
  });
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    drag = null;
    image = null;
    canvas.replaceChildren();
    viewport.classList.remove('dragging', 'canPan');
    if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
    returnFocus = null;
  });
  for (const event of ['reader:viewchange', 'hashchange']) {
    window.addEventListener(event, () => {
      if (!dialog.open) return;
      returnFocus = null;
      dialog.close();
    });
  }
  zoomIn.onclick = () => changeZoom(1.25);
  zoomOut.onclick = () => changeZoom(1 / 1.25);
  zoomFit.onclick = () => {
    fitting = true;
    updateViewport();
  };
  zoomOriginal.onclick = () => {
    fitting = false;
    renderZoom(1);
  };
  dialog.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
    if (event.key === '0') return zoomFit.click();
    if (event.key === '1') return zoomOriginal.click();
    if (!['+', '=', '-'].includes(event.key)) return;
    event.preventDefault();
    changeZoom(event.key === '-' ? 1 / 1.25 : 1.25);
  });
  viewport.addEventListener(
    'wheel',
    (event) => {
      if (fitZoom === undefined || event.deltaY === 0) return;
      event.preventDefault();
      const rect = viewport.getBoundingClientRect();
      changeZoom(event.deltaY < 0 ? 1.1 : 1 / 1.1, {
        x: event.clientX - rect.left,
        y: event.clientY - rect.top,
      });
    },
    { passive: false },
  );
  viewport.addEventListener('pointerdown', (event) => {
    if (
      event.button !== 0 ||
      event.pointerType === 'touch' ||
      !viewport.classList.contains('canPan')
    )
      return;
    drag = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      left: viewport.scrollLeft,
      top: viewport.scrollTop,
    };
    viewport.setPointerCapture(event.pointerId);
    viewport.classList.add('dragging');
  });
  viewport.addEventListener('pointermove', (event) => {
    if (!drag || event.pointerId !== drag.id) return;
    viewport.scrollLeft = drag.left - (event.clientX - drag.x);
    viewport.scrollTop = drag.top - (event.clientY - drag.y);
  });
  function endDrag(event) {
    if (drag?.id !== event.pointerId) return;
    drag = null;
    viewport.classList.remove('dragging');
    if (viewport.hasPointerCapture(event.pointerId))
      viewport.releasePointerCapture(event.pointerId);
  }
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture'])
    viewport.addEventListener(event, endDrag);
  new ResizeObserver(() => {
    if (fitZoom !== undefined) updateViewport();
  }).observe(viewport);
  return openImage;
}
