import { legacyOperatorPath, legacyReaderPath } from '../lib/routes.js';
import { initSiteHistory } from '../features/history/site-history.js';
import { plainStoryText } from '../features/reader/story-prose.js';
import { initSceneCast } from '../features/scenes/scene-cast.js';
import { buildCastTimeline, speakingSlot, storyCastAt } from '../features/scenes/story-cast.js';
import { buildSceneTimeline, sceneArtworkAt } from '../features/scenes/story-scene.js';
import { loadStoryArtworkResolver } from '../features/scenes/story-art.js';
import {
  frameUpperBodyFromAlpha,
  measurePortraitFraming,
} from '../features/figures/portrait-framing.js';
import { readChapter } from '../lib/static-data.js';
import { createPageZoomDetector } from '../lib/page-zoom.js';
import { initWordmarkMotion } from './wordmark-motion.js';

const home = document.getElementById('homeView');
const localHashes = new Set([...home.querySelectorAll('[id]')].map((section) => '#' + section.id));
const coverImage = document.getElementById('homeReadingCover');
const readLabel = document.getElementById('homeReadLabel');
const resumeLabel = document.getElementById('homeResumeLabel');
const readingEvent = document.getElementById('homeReadingEvent');
const readingChapterInfo = document.getElementById('homeReadingChapterInfo');
const readingQuote = document.getElementById('homeReadingQuote');
const readingSpeaker = document.getElementById('homeReadingSpeaker');
const readingLine = document.getElementById('homeReadingLine');
const readingScene = document.getElementById('homeReadingScene');
const readingStage = document.getElementById('homeReadingStage');
const readingCast = initSceneCast(document.getElementById('homeReadingCast'));
readingCast.setHalfFraming(true);
const defaultCover = coverImage.getAttribute('src');
const firstVisitLabel = resumeLabel.textContent;
const readingExcerptLength = 36;
const readLink = document.getElementById('homeRead');
const notice = document.getElementById('homeReadingNotice');
const historyButton = home.querySelector('[data-open-history]');
let cardRequest = 0;

const isPageZoomed = createPageZoomDetector();
function syncIntroLayout() {
  home.toggleAttribute('data-zoomed', isPageZoomed(window));
}
syncIntroLayout();
window.addEventListener('resize', syncIntroLayout);

function routeLegacyLink() {
  if (localHashes.has(location.hash)) return;
  const target = legacyOperatorPath(location.hash) ?? legacyReaderPath(location.hash);
  if (target) location.replace(target);
}
routeLegacyLink();
window.addEventListener('hashchange', routeLegacyLink);

async function showReadingScene(lines, line, request) {
  const cue = sceneArtworkAt(buildSceneTimeline(lines), line.index);
  if (cue?.kind !== 'background') return;
  const cast = storyCastAt(buildCastTimeline(lines), line.index);
  if (!cast.actors.length) return;

  const resolve = await loadStoryArtworkResolver();
  if (request !== cardRequest) return;
  const url = resolve(cue);
  if (!url) return;

  const background = new Image();
  background.alt = '';
  background.decoding = 'async';
  background.onload = () => {
    if (request !== cardRequest) return;
    const ratio = background.naturalWidth / background.naturalHeight;
    readingStage.style.setProperty('--reading-scene-ratio', ratio);
    readingStage.prepend(background);
    readingScene.setAttribute('data-background-ready', '');
  };
  background.src = url;
  readingCast.show(cast.actors, speakingSlot(cast, line, lines));
}

async function updateReadingCard(store) {
  const request = ++cardRequest;
  const chapter = store.latest();
  const canResume = Boolean(chapter);
  const changed = chapter?.availability === 'changed';
  const missing = chapter?.availability === 'missing';
  const position = !changed && !missing ? chapter : null;
  notice.textContent = missing
    ? '当前版本未收录此篇。'
    : changed
      ? '本篇剧情已更新，原阅读位置可能发生变化。'
      : '';
  notice.hidden = !notice.textContent;
  readLink.onclick = missing
    ? (event) => {
        event.preventDefault();
        historyButton.click();
      }
    : null;
  readLabel.textContent = missing
    ? '查看阅读历史'
    : changed
      ? '从头阅读'
      : canResume
        ? '继续阅读'
        : '开始阅读';
  resumeLabel.textContent = canResume
    ? chapter?.title ||
      [chapter?.eventName, chapter?.code, chapter?.tag].filter(Boolean).join(' · ') ||
      '从上次停留的位置继续'
    : firstVisitLabel;

  const eventName = chapter?.eventName !== chapter?.title ? (chapter?.eventName ?? '') : '';
  const chapterInfo = [
    chapter?.code,
    chapter?.tag,
    chapter?.total && `已读 ${chapter.read} / ${chapter.total} 篇`,
  ]
    .filter(Boolean)
    .join(' · ');
  readingEvent.textContent = eventName;
  readingEvent.hidden = !eventName;
  readingChapterInfo.textContent = chapterInfo;
  readingChapterInfo.hidden = !chapterInfo;

  const cover = canResume ? chapter?.cover : defaultCover;
  if (!cover) {
    coverImage.removeAttribute('src');
  } else if (coverImage.getAttribute('src') !== cover) {
    coverImage.removeAttribute('data-unavailable');
    coverImage.src = cover;
  }

  readingQuote.hidden = true;
  readingScene.removeAttribute('data-background-ready');
  readingStage.querySelector(':scope > img')?.remove();
  readingCast.clear();

  const index = position?.index ?? position?.anchorIndex;
  if (!chapter || !Number.isInteger(index)) return;
  try {
    const { meta, lines } = await readChapter(chapter.chapterId);
    if (request !== cardRequest || meta.sha256 !== chapter.sourceHash) return;
    const line = lines[index];
    if (line?.index !== index) return;

    const speaker = plainStoryText(line.speaker).trim();
    const text = plainStoryText(line.text).trim();
    const characters = [...text];
    readingSpeaker.textContent = speaker ? `${speaker}：` : '';
    readingSpeaker.hidden = !speaker;
    readingLine.textContent =
      characters.length > readingExcerptLength
        ? `${characters.slice(0, readingExcerptLength).join('').trimEnd()}…`
        : text;
    readingQuote.hidden = !text;

    await showReadingScene(lines, line, request);
  } catch {
    // Chapter and artwork details can fail independently of the resume link.
  }
}

coverImage.addEventListener('load', () => {
  coverImage.removeAttribute('data-unavailable');
});
function markCoverUnavailable() {
  coverImage.setAttribute('data-unavailable', '');
}
coverImage.addEventListener('error', markCoverUnavailable);
if (defaultCover && coverImage.complete && !coverImage.naturalWidth) markCoverUnavailable();

function frameOperatorArtwork(image) {
  const frame = measurePortraitFraming(image, frameUpperBodyFromAlpha);
  if (!frame) return;
  image.style.setProperty('--portrait-ratio', image.naturalWidth / image.naturalHeight);
  for (const [property, value] of Object.entries(frame)) {
    image.style.setProperty(`--portrait-${property}`, value);
  }
  image.setAttribute('data-framed', '');
}

for (const image of home.querySelectorAll('.homeCardArtwork img')) {
  const showFallback = () => {
    image.hidden = true;
  };
  image.addEventListener('error', showFallback, { once: true });
  if (image.complete && !image.naturalWidth) showFallback();
  if (!image.hasAttribute('data-upper-body')) continue;
  if (image.complete) frameOperatorArtwork(image);
  else image.addEventListener('load', () => frameOperatorArtwork(image), { once: true });
}

async function initHomeHistory() {
  const store = await initSiteHistory({ eager: true });
  let previewKey;
  function refreshCard() {
    if (document.hidden) return;
    const chapter = store.latest();
    const key = JSON.stringify([
      chapter?.chapterId,
      chapter?.availability,
      chapter?.read,
      chapter?.index,
      chapter?.anchorIndex,
    ]);
    if (previewKey === key) return;
    previewKey = key;
    updateReadingCard(store);
  }
  store.subscribe(refreshCard);
  document.addEventListener('visibilitychange', refreshCard);
  refreshCard();
}
initHomeHistory().catch(() => {
  notice.textContent = '无法加载阅读历史，请刷新页面重试。';
  notice.hidden = false;
});
try {
  await initWordmarkMotion(home.querySelector('.homeMasthead'));
} finally {
  window.dispatchEvent(new Event('archive:ready'));
}
