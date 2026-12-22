import { dockedReadingLineCrops, readingRowFits } from '../reader/reading-session.js';
import { initSceneCast } from './scene-cast.js';
import { initSceneWindow } from './scene-window.js';
import { setControlLabel } from '../../lib/ui-controls.js';
import { buildCastTimeline, speakingSlot, storyCastAt } from './story-cast.js';
import { buildSceneTimeline, sceneArtworkAt } from './story-scene.js';
import { loadStoryArtworkResolver, storyArtworkDetails } from './story-art.js';

const $ = (id) => document.getElementById(id);

export function initReaderScenePreview({
  layout,
  visibleIndex,
  fullyVisibleIndex,
  getSelection,
  selectVisibleLine,
  isReading,
  openImage,
  preferencePrefix = 'terra',
  defaultEnabled = false,
  requireArtwork = false,
}) {
  const workspace = $('readerView');
  const scrollArea = workspace.querySelector('main');
  const toggle = $('storySceneToggle');
  const panel = $('storyScene');
  const storageKey = `${preferencePrefix}-illustrated-reading-v1`;
  const portraitModeKey = `${preferencePrefix}-scene-portrait-mode-v1`;
  const control = (suffix) => $(panel.id + suffix);
  const portraitMode = control('PortraitMode');
  const frame = control('Open');
  const placeholder = control('Placeholder');
  const readingRows = scrollArea.querySelector('#content').children;
  const cast = initSceneCast(control('Cast'));
  let enabled = defaultEnabled;
  let available = !requireArtwork;
  try {
    const saved = localStorage.getItem(storageKey);
    if (saved === 'on' || saved === 'off') enabled = saved === 'on';
    setPortraitMode(localStorage.getItem(portraitModeKey) === 'half');
  } catch {
    // The reading mode can still be changed for this page.
  }

  let chapter;
  let timeline;
  let castTimeline;
  let scheduled;
  let art;
  let displayedKey;
  let displayedUrl;
  let croppedLines = [];
  let revision = 0;

  const sceneWindow = initSceneWindow({
    panel,
    workspace,
    scrollArea,
    storageKey: `${preferencePrefix}-scene-window-v1`,
    onGeometryChange: schedule,
    changeReadingLayout: layout.change,
  });

  function setAspectRatio(ratio) {
    const value = ratio ? String(ratio) : '';
    if (panel.style.getPropertyValue('--scene-art-ratio') === value) return;
    layout.change(() => {
      if (value) panel.style.setProperty('--scene-art-ratio', value);
      else panel.style.removeProperty('--scene-art-ratio');
      sceneWindow.refresh();
    });
  }

  function resetImage(message, keepRatio = false) {
    revision++;
    displayedKey = displayedUrl = null;
    frame.disabled = true;
    frame.querySelector('img')?.remove();
    if (!keepRatio) setAspectRatio();
    placeholder.textContent = message;
    placeholder.hidden = false;
  }

  async function display(cue) {
    if (cue === art) return;
    art = cue;
    if (!cue) {
      resetImage('当前段落暂无明确画面');
      return;
    }
    const key = `${cue.kind}/${cue.ref}`;
    if (key === displayedKey) return;
    resetImage('正在加载画面…', true);
    displayedKey = key;
    const ticket = revision;
    try {
      const resolve = await loadStoryArtworkResolver();
      if (ticket !== revision) return;
      const url = resolve(cue);
      if (!url) {
        placeholder.textContent = '固定资源版本暂无此图';
        setAspectRatio();
        return;
      }
      const img = new Image();
      img.alt = '';
      img.decoding = 'async';
      img.onload = () => {
        if (ticket !== revision) return;
        displayedUrl = url;
        setAspectRatio(img.naturalWidth / img.naturalHeight);
        placeholder.hidden = true;
        frame.append(img);
        frame.disabled = false;
      };
      img.onerror = () => {
        if (ticket !== revision) return;
        placeholder.textContent = '画面加载失败';
        setAspectRatio();
      };
      img.src = url;
    } catch {
      if (ticket !== revision) return;
      placeholder.textContent = '图片目录加载失败';
      setAspectRatio();
    }
  }

  function paintReadingCrops(crops = []) {
    for (const { part } of croppedLines) {
      if (!crops.some((crop) => crop.part === part)) part.style.removeProperty('--scene-line-clip');
    }
    for (const { part, inset } of crops) {
      part.style.setProperty('--scene-line-clip', `inset(${inset}px 0 0)`);
    }
    croppedLines = crops;
  }

  function viewportSelection(viewport, floatingWindow) {
    const { line, fromScroll } = getSelection();
    const bounds = line && $('line-' + line.index)?.getBoundingClientRect();
    if (bounds) {
      const inView = fromScroll
        ? readingRowFits(bounds, viewport, floatingWindow)
        : bounds.bottom > viewport.top && bounds.top < viewport.bottom;
      if (inView) return line;
    }
    const index = fullyVisibleIndex(viewport, floatingWindow);
    // A short viewport may show only the chapter heading. Drop an offscreen
    // selection so the next arrow key cannot jump back to the previous scene.
    if (index !== null || bounds || fromScroll) return selectVisibleLine(index);
    return null;
  }

  function updateViewport() {
    scheduled = undefined;
    if (panel.hidden || !chapter || !isReading()) {
      paintReadingCrops();
      return;
    }
    const viewport = layout.viewport();
    const floatingWindow = panel.hasAttribute('data-floating')
      ? panel.getBoundingClientRect()
      : null;
    paintReadingCrops(floatingWindow ? [] : dockedReadingLineCrops(readingRows, viewport.top));
    const selected = viewportSelection(viewport, floatingWindow);
    const index = selected?.index ?? visibleIndex();
    timeline ??= buildSceneTimeline(chapter.lines);
    castTimeline ??= buildCastTimeline(chapter.lines);
    const artwork = sceneArtworkAt(timeline, index);
    const stage = storyCastAt(castTimeline, index);
    void display(artwork);
    if (artwork?.kind === 'image') cast.clear();
    else cast.show(stage.actors, speakingSlot(stage, selected, chapter.lines));
  }

  function schedule() {
    if (!panel.hidden && scheduled === undefined) scheduled = requestAnimationFrame(updateViewport);
  }

  function applyMode() {
    panel.hidden = !enabled || !available;
    if (panel.hidden) paintReadingCrops();
    if (requireArtwork) toggle.hidden = !available;
    toggle.setAttribute('aria-checked', String(!panel.hidden));
    art = undefined;
    panel.style.removeProperty('--scene-art-ratio');
    resetImage(chapter ? '当前段落暂无明确画面' : '正在载入本篇…', true);
    sceneWindow.refresh();
    cast.clear();
    schedule();
  }

  function toggleMode() {
    layout.change(() => {
      enabled = !enabled;
      applyMode();
    });
    try {
      localStorage.setItem(storageKey, enabled ? 'on' : 'off');
    } catch {
      /* The current mode remains active. */
    }
  }
  function setPortraitMode(half) {
    cast.setHalfFraming(half);
    portraitMode.setAttribute('aria-pressed', String(half));
    setControlLabel(portraitMode, half ? '半身' : '全身');
    portraitMode.setAttribute('aria-label', half ? '半身立绘，切换到全身' : '全身立绘，切换到半身');
  }
  portraitMode.onclick = () => {
    const half = portraitMode.getAttribute('aria-pressed') !== 'true';
    setPortraitMode(half);
    try {
      localStorage.setItem(portraitModeKey, half ? 'half' : 'full');
    } catch {
      /* The current framing remains active. */
    }
  };
  toggle.onclick = toggleMode;
  control('Hide').onclick = () => {
    toggleMode();
    (toggle.getClientRects().length ? toggle : $('readerRailToggle')).focus({
      preventScroll: true,
    });
  };
  frame.onclick = () => {
    if (displayedUrl && art && chapter)
      openImage(storyArtworkDetails(art, chapter.meta, displayedUrl), frame);
  };
  scrollArea.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('reader:viewchange', () => {
    cast.clear();
    schedule();
  });
  for (const event of ['reader:appearance', 'reader:layoutchange'])
    window.addEventListener(event, schedule);
  document.fonts?.addEventListener('loadingdone', schedule);
  new ResizeObserver(schedule).observe(scrollArea);
  applyMode();

  return {
    setChapter(next) {
      chapter = next;
      timeline = castTimeline = art = undefined;
      if (requireArtwork) {
        timeline = next ? buildSceneTimeline(next.lines) : [];
        castTimeline = next ? buildCastTimeline(next.lines) : [];
        available =
          timeline.some(({ artwork }) => artwork) ||
          castTimeline.some(({ actors }) => actors.length);
      }
      applyMode();
    },
    refresh: schedule,
  };
}
