import { resolveFigure } from '../figures/static-figures.js';
import { figureFamily } from './story-cast.js';
import { measurePortraitFraming } from '../figures/portrait-framing.js';

const anchors = { left: 27, middle: 50, right: 73 };

export function initSceneCast(layer) {
  const portraits = new Map();
  const framingCache = new Map();
  let halfFraming = false;

  function applyFraming(image) {
    if (!halfFraming || !image?.crossOrigin || image.hasAttribute('data-portrait-frame')) return;
    const url = image.currentSrc || image.src;
    if (!framingCache.has(url)) {
      if (framingCache.size >= 128) framingCache.delete(framingCache.keys().next().value);
      framingCache.set(url, measurePortraitFraming(image));
    }
    const framing = framingCache.get(url);
    if (!framing) return;
    image.style.setProperty('--portrait-frame-top', `${framing.top * 100}%`);
    image.style.setProperty('--portrait-frame-center', `${framing.center * 100}%`);
    image.style.setProperty('--portrait-frame-scale', framing.scale);
    image.setAttribute('data-portrait-frame', '');
  }

  async function load(portrait, ref, slot) {
    const { element } = portrait;
    if (!portrait.ref || figureFamily(portrait.ref) !== figureFamily(ref)) {
      element.removeAttribute('data-ready');
      element.replaceChildren();
    }
    portrait.ref = ref;
    const current = () => portraits.get(slot) === portrait && portrait.ref === ref;
    const unavailable = () => {
      if (!current()) return;
      element.removeAttribute('data-ready');
      element.replaceChildren();
    };
    try {
      const result = await resolveFigure(ref);
      if (!current()) return;
      if (result.status !== 'ready') return unavailable();
      const image = new Image();
      image.alt = '';
      image.decoding = 'async';
      image.crossOrigin = 'anonymous';
      image.onload = () => {
        if (!current()) return;
        applyFraming(image);
        element.replaceChildren(image);
        element.setAttribute('data-ready', '');
      };
      image.onerror = () => {
        if (!current()) return;
        // A source can be drawable without permitting pixel inspection.
        image.onerror = unavailable;
        image.removeAttribute('crossorigin');
        image.src = result.url;
      };
      image.src = result.url;
    } catch {
      unavailable();
    }
  }

  return {
    setHalfFraming(half) {
      halfFraming = half;
      layer.toggleAttribute('data-half-framing', half);
      if (!half) return;
      for (const { element } of portraits.values()) applyFraming(element.firstElementChild);
    },
    show(actors, speaking) {
      for (const [slot, portrait] of portraits) {
        if (actors.some((actor) => actor.slot === slot)) continue;
        portrait.element.remove();
        portraits.delete(slot);
      }
      for (const actor of actors) {
        const { slot, ref, x, y, opacity, scale } = actor;
        let portrait = portraits.get(slot);
        if (!portrait) {
          const element = document.createElement('div');
          element.className = 'storySceneActor';
          portrait = { element };
          portraits.set(slot, portrait);
          layer.append(element);
        }
        const { element } = portrait;
        // Fit script offsets on a 1280 × 720 reference stage.
        element.style.setProperty('--actor-x', `${anchors[slot] + x / 12.8}%`);
        element.style.setProperty('--actor-y', `${y / 7.2}%`);
        element.style.setProperty('--actor-scale', scale);
        element.style.setProperty('--actor-opacity', opacity);
        element.toggleAttribute('data-speaking', slot === speaking);
        if (portrait.ref !== ref) void load(portrait, ref, slot);
      }
    },
    clear() {
      portraits.clear();
      layer.replaceChildren();
    },
  };
}
