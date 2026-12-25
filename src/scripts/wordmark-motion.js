import {
  originiumLightTransform,
  originiumSize,
  wordmarkArcSpread,
} from '../lib/originium-shape.js';
import {
  createDiskRay,
  createWordmarkFlow,
  diskAxis,
  diskHeight,
  diskRadius,
  facetReflection,
  inkHeightRatio,
  originiumLightLevels,
  outlineVertices,
  reflectedColumn,
  smoothstep,
  upperRim,
} from '../lib/wordmark-flow.js';

const wordmarkPeriod = 17000;
const lensPeriod = 9700;
const rimPeakGain = 0.7;
const diskAngle = Math.atan(diskAxis(1));
const reflectionRotation = `rotate(${(diskAngle * 180) / Math.PI})`;
const letteringFamily = 'Cinzel';

function surface(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function renderLettering(text, type, radius, color, maxWidth, flow, track) {
  const canvas = surface(1, 1);
  const context = canvas.getContext('2d');
  // Give the four Chinese glyphs more room as they converge at the lens.
  const spacing = track ? 0.28 : 0.025;
  const stretch = track ? 1.12 : 1;
  const weight = track ? type.fontWeight : 700;
  const family = track ? type.fontFamily : `${letteringFamily}, ${type.fontFamily}`;
  const setFont = (size) => {
    context.font = `${weight} ${size}px ${family}`;
    if ('letterSpacing' in context) context.letterSpacing = `${size * spacing}px`;
  };
  const probeSize = 100;
  setFont(probeSize);
  const probe = context.measureText(text);
  const inkHeight = probe.actualBoundingBoxAscent + probe.actualBoundingBoxDescent;
  const letterSize = (probeSize * radius * inkHeightRatio) / Math.max(inkHeight, 1);
  setFont(letterSize);
  const {
    actualBoundingBoxAscent: ascent,
    actualBoundingBoxDescent: descent,
    actualBoundingBoxLeft: left,
    actualBoundingBoxRight: right,
  } = context.measureText(text);
  // Share the moving centre, but measure each title at its own width.
  const horizontalScale = Math.min(stretch, maxWidth / (left + right));
  const textWidth = (left + right) * horizontalScale;
  const period = track?.period ?? flow.periodFor(textWidth);
  canvas.width = period * 2;
  canvas.height = track?.canvas.height ?? Math.ceil(ascent + descent + letterSize * 0.34);

  setFont(letterSize);
  const ink = context.createLinearGradient(0, 0, 0, canvas.height);
  ink.addColorStop(0, color + 'd6');
  ink.addColorStop(0.44, color);
  ink.addColorStop(1, color + '83');
  context.fillStyle = ink;

  const baseline = (canvas.height + ascent - descent) / 2;
  const start = (period / horizontalScale - right + left) / 2;
  context.scale(horizontalScale, 1);
  context.fillText(text, start, baseline);
  context.fillText(text, start + period / horizontalScale, baseline);

  return { canvas, period, letterSize };
}

function makeLetteringLayers(atlas, period, letterSize, scale) {
  const blockSize = Math.min(9 * scale, letterSize * 0.17, period / 88);
  const grid = surface(2 * Math.ceil(period / blockSize), Math.ceil(atlas.height / blockSize));
  const gridContext = grid.getContext('2d');
  gridContext.imageSmoothingQuality = 'high';
  gridContext.drawImage(atlas, 0, 0, grid.width, grid.height);

  const pixels = surface(atlas.width, atlas.height);
  const pixelContext = pixels.getContext('2d');
  pixelContext.imageSmoothingEnabled = false;
  pixelContext.drawImage(grid, 0, 0, pixels.width, pixels.height);

  const blurred = surface(atlas.width, atlas.height);
  const blurContext = blurred.getContext('2d');
  if ('filter' in blurContext) {
    blurContext.filter = `blur(${Math.max(1.9 * scale, letterSize * 0.043)}px)`;
    blurContext.drawImage(atlas, 0, 0);
  } else {
    blurContext.imageSmoothingQuality = 'high';
    blurContext.drawImage(grid, 0, 0, blurred.width, blurred.height);
  }
  return {
    blurred,
    pixels,
    coverage: gridContext.getImageData(0, 0, grid.width / 2, grid.height),
  };
}

function wrap(value, period) {
  return ((value % period) + period) % period;
}

// Cache a low-resolution ink density profile so the light reacts to passing strokes
// without sampling the animated canvas or reading back pixels every frame.
function measureInk({ data, width, height }, period) {
  const columns = new Float32Array(width);
  for (let i = 0; i < data.length / 4; i++) {
    columns[i % width] += data[i * 4 + 3] / (255 * height);
  }
  return (position) => {
    const x = wrap((position * width) / period - 0.5, width);
    const i = Math.floor(x);
    const t = x - i;
    return smoothstep((columns[i] * (1 - t) + columns[(i + 1) % width] * t) * 2.6);
  };
}

function crystalClip(width, height, radius) {
  const outline = new Path2D();
  for (const [x, y] of outlineVertices) {
    outline.lineTo(width / 2 + x * radius, height / 2 + y * radius);
  }
  outline.closePath();
  return outline;
}

// Use the same inverse map for the reflected light and the visible letter.
function mapLightSamples(context, outline, flow, radius, atlasHeight, coverage) {
  const { width, height } = context.canvas;
  const center = originiumSize / 2;
  const step = originiumSize / 17;
  const samples = [];
  for (let x = step / 2; x < originiumSize; x += step) {
    const dx = ((x - center) / center) * radius;
    if (Math.abs(dx) >= flow.throat) continue;
    for (let y = step / 2; y < originiumSize; y += step) {
      const dy = ((y - center) / center) * radius;
      if (!context.isPointInPath(outline, width / 2 + dx, height / 2 + dy)) continue;
      const { sourceX, sourceY } = flow.inside(dx, dy);
      const row = Math.floor((0.5 + sourceY / atlasHeight) * coverage.height);
      if (row >= 0 && row < coverage.height) samples.push({ x, y, sourceX, row });
    }
  }
  return samples;
}

function measureOverlapLight({ coverage, lightSamples, period }, position) {
  const { data, width } = coverage;
  let totalInk = 0;
  let weightedX = 0;
  let weightedY = 0;
  let weightedDistance = 0;
  for (const { x, y, sourceX, row } of lightSamples) {
    const column = wrap(((sourceX + position) * width) / period - 0.5, width);
    const left = Math.floor(column);
    const right = (left + 1) % width;
    const rowStart = row * width;
    const leftAlpha = data[(rowStart + left) * 4 + 3];
    const rightAlpha = data[(rowStart + right) * 4 + 3];
    const ink = (leftAlpha + (rightAlpha - leftAlpha) * (column - left)) / 255;
    totalInk += ink;
    weightedX += x * ink;
    weightedY += y * ink;
    weightedDistance += (x * x + y * y) * ink;
  }

  if (!totalInk) return null;
  const strength = smoothstep((totalInk / lightSamples.length - 0.025) / 0.3);
  if (!strength) return null;

  const x = weightedX / totalInk;
  const y = weightedY / totalInk;
  const spread = Math.sqrt(Math.max(0, weightedDistance / totalInk - x * x - y * y));
  return { x, y, spread, strength };
}

function mapLettering(width, height, atlas, flow) {
  const center = width / 2;
  const start = Math.floor(center - flow.edge);
  const end = width - start;

  // One physical pixel per column keeps the two edges of each converging stroke smooth.
  const strips = [];
  for (let x = start; x < end; x++) {
    const offset = x + 0.5 - center;
    const distance = Math.abs(offset);
    if (distance < flow.throat) continue;
    const { sample, height: stretch, opacity, streak, gain, pixels, blur } = flow.at(distance);
    const stripHeight = atlas.height * stretch;
    const side = Math.sign(offset);
    strips.push({
      x,
      source: side * sample - 0.5,
      top: (height - stripHeight) / 2 + flow.centerAt(offset),
      height: stripHeight,
      opacity,
      gain,
      mix: [1 - blur - pixels, blur, pixels, streak],
    });
  }
  return { margin: start, strips };
}

function drawWordmark(context, scene, position, glow) {
  const { width, height } = context.canvas;
  const { layers, period, inkOpacity, margin, strips, heat, flow } = scene;
  const [atlas] = layers;
  context.globalAlpha = inkOpacity;
  const top = (height - atlas.height) / 2;
  for (const side of [-1, 1]) {
    const x = side < 0 ? 0 : width - margin;
    const sample = wrap(position + x - width / 2 + side * flow.pull, period);
    context.drawImage(atlas, sample, 0, margin, atlas.height, x, top, margin, atlas.height);
  }

  // Add the weighted layers so crossfading to pixel blocks doesn't dim the ink.
  context.globalCompositeOperation = 'lighter';
  const boost = (1 - inkOpacity) * (0.78 + 0.22 * glow);
  for (const strip of strips) {
    const sample = wrap(strip.source + position, period);
    const opacity = (inkOpacity + boost * strip.gain) * strip.opacity;
    for (let i = 0; i < layers.length; i++) {
      if (strip.mix[i] < 0.01) continue;
      context.globalAlpha = opacity * strip.mix[i];
      context.drawImage(layers[i], sample, 0, 1, atlas.height, strip.x, strip.top, 1, strip.height);
    }
  }
  context.globalAlpha = 1;
  context.globalCompositeOperation = 'source-atop';
  context.fillStyle = heat;
  context.fillRect(width / 2 - flow.edge, 0, flow.edge * 2, height);
  context.globalCompositeOperation = 'source-over';
  drawLens(context, scene.lens, period, position, inkOpacity + boost);
}

function alphaMask(context) {
  const { width, height } = context.canvas;
  const { data } = context.getImageData(0, 0, width, height);
  const ink = new Uint8Array(width * height);
  for (let i = 0; i < ink.length; i++) ink[i] = data[i * 4 + 3];
  return ink;
}

// Match the material at the two seams and reuse the blurred lettering for
// the deeper parts of the lens. Read both textures only on rebuild.
function lensInk([atlas, blurred, pixels], seam) {
  const { width, height } = atlas;
  const copy = surface(width, height).getContext('2d');
  copy.globalCompositeOperation = 'lighter';
  copy.globalAlpha = 1 - seam.pixels - seam.blur;
  copy.drawImage(atlas, 0, 0);
  copy.globalAlpha = seam.pixels;
  copy.drawImage(pixels, 0, 0);
  copy.globalAlpha = seam.blur;
  copy.drawImage(blurred, 0, 0);
  return { ink: alphaMask(copy), softInk: alphaMask(blurred.getContext('2d')) };
}

function makeLens(width, height, atlas, flow, radius, color, palette) {
  const seam = flow.at(flow.throat);
  const left = Math.round(width / 2 - flow.throat);
  const top = Math.floor(height / 2 - radius);
  const lens = surface(width - 2 * left, height - 2 * top);
  const ctx = lens.getContext('2d');
  const tint = ctx.createLinearGradient(0, 0, lens.width, 0);
  tint.addColorStop(0, palette.outflow);
  tint.addColorStop(0.41, color);
  tint.addColorStop(0.59, color);
  tint.addColorStop(1, palette.infall);
  ctx.fillStyle = tint;
  ctx.fillRect(0, 0, lens.width, lens.height);
  const frame = ctx.getImageData(0, 0, lens.width, lens.height);
  const index = new Float32Array(lens.width * lens.height);
  const gain = new Float32Array(index.length);
  const defocus = new Float32Array(index.length);
  const verticalMix = new Float32Array(index.length);
  const pitch = radius * 0.076;
  const previousY = new Float32Array(lens.width);
  for (let y = 0; y < lens.height; y++) {
    for (let x = 0; x < lens.width; x++) {
      const dx = x + 0.5 - lens.width / 2;
      const dy = y + 0.5 - lens.height / 2;
      const { sourceX, sourceY, defocus: blur, transmission } = flow.inside(dx, dy);
      const sy = atlas.height / 2 + sourceY - 0.5;
      const row = Math.floor(sy);
      const i = y * lens.width + x;
      frame.data[i * 4 + 3] = 0;
      if (row < 0 || row >= atlas.height - 1) continue;
      index[i] = row * atlas.width + sourceX - 0.5;
      verticalMix[i] = sy - row;
      defocus[i] = blur;
      // Refract the scanlines too. Fade them where a cycle would occupy
      // fewer than two pixels, especially near the focus on small screens.
      const frequency = Math.abs(sourceY - previousY[x]) / pitch;
      previousY[x] = sourceY;
      const contrast = 0.24 * (1 - smoothstep((frequency - 0.28) / 0.22));
      const lines = 0.92 + contrast * Math.cos((2 * Math.PI * sourceY) / pitch);
      const lip = smoothstep((Math.abs(dx) / flow.throat - 0.76) / 0.24);
      gain[i] =
        seam.opacity *
        transmission *
        (lines * (1 - lip) + lip) *
        (1 - smoothstep((Math.abs(dy) / radius - 0.8) / 0.2));
    }
  }
  return { left, top, ctx, frame, index, gain, defocus, verticalMix };
}

function sampleInk(ink, j, k, tx, ty) {
  const upper = ink[j] + (ink[j + 1] - ink[j]) * tx;
  const lower = ink[k] + (ink[k + 1] - ink[k]) * tx;
  return upper + (lower - upper) * ty;
}

function drawLens(context, lens, period, position, opacity) {
  const { left, top, ctx, frame, index, gain, defocus, verticalMix, ink, softInk } = lens;
  // Keep the whole aperture within the two copies of the scrolling texture.
  const offset = wrap(position - period / 2, period) + period / 2;
  const stride = 2 * period;
  const { data } = frame;
  for (let i = 0; i < index.length; i++) {
    if (!gain[i]) continue;
    const x = index[i] + offset;
    const j = Math.floor(x);
    const k = j + stride;
    const sharp = sampleInk(ink, j, k, x - j, verticalMix[i]);
    const soft = sampleInk(softInk, j, k, x - j, verticalMix[i]);
    data[i * 4 + 3] = (sharp + (soft - sharp) * defocus[i]) * gain[i] * opacity;
  }
  ctx.putImageData(frame, 0, 0);
  context.drawImage(ctx.canvas, left, top);
}

// Smear only along the direction of travel. The same sample fans back out on exit.
function makeStreaks(atlas, radius) {
  const streaks = surface(atlas.width, atlas.height);
  const context = streaks.getContext('2d');
  for (let i = -10; i <= 10; i++) {
    context.globalAlpha = (1 - Math.abs(i) / 11) * 0.16;
    context.drawImage(atlas, i * radius * 0.033, 0);
  }
  return streaks;
}

function heatGradient(context, flow, { infall, outflow }) {
  const center = context.canvas.width / 2;
  const gradient = context.createLinearGradient(center - flow.edge, 0, center + flow.edge, 0);
  const lip = (1 - flow.throat / flow.edge) / 2;
  gradient.addColorStop(0, outflow + '00');
  gradient.addColorStop(lip * 0.35, outflow + '12');
  gradient.addColorStop(lip * 0.8, outflow);
  gradient.addColorStop(1 - lip * 0.8, infall);
  gradient.addColorStop(1 - lip * 0.35, infall + '12');
  gradient.addColorStop(1, infall + '00');
  return gradient;
}

// Bake the soft edge into the stamp. Blurring after masking would spill
// the highlight back into gaps between strokes.
function makeContactLight(width, height, radius, palette, flow) {
  const disk = makeDisk(radius, palette);
  // Integer crop coordinates keep the mask aligned even at fractional DPR.
  const left = Math.floor((width - disk.width) / 2);
  const top = Math.floor((height - disk.height) / 2);
  const stamp = surface(width - 2 * left, height - 2 * top);
  const ctx = stamp.getContext('2d');
  // Inside the crystal the light only catches the ink. No line spans the
  // empty aperture when the title has passed.
  ctx.save();
  ctx.translate(stamp.width / 2, stamp.height / 2);
  ctx.scale(radius, radius);
  ctx.strokeStyle = palette.highlight;
  ctx.globalAlpha = 0.68;
  ctx.lineWidth = Math.max(1 / radius, 0.014);
  ctx.beginPath();
  for (let i = -48; i <= 48; i++) ctx.lineTo(i / 50, diskHeight(i / 50));
  ctx.stroke();
  ctx.restore();
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.strokeStyle = palette.highlight;
  ctx.lineWidth = Math.max(1.5, radius * 0.025);
  ctx.shadowColor = palette.highlight;
  ctx.shadowBlur = radius * 0.06;
  ctx.stroke(crystalClip(stamp.width, stamp.height, radius));
  ctx.restore();

  // Preserve the original rim response, including its shadow. The rays
  // get the full range before the two layers share a single ink mask.
  ctx.globalCompositeOperation = 'destination-in';
  ctx.globalAlpha = rimPeakGain;
  ctx.fillRect(0, 0, stamp.width, stamp.height);
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
  ctx.drawImage(disk, (stamp.width - disk.width) / 2, (stamp.height - disk.height) / 2);
  const contact = surface(stamp.width, stamp.height).getContext('2d');
  const reflection = makeFlowReflection(stamp.width, stamp.height, radius, palette, flow);
  return { stamp, contact, reflection, left, top };
}

// The rays leave the stone along the tilted sheet. Only a faint reflection
// should remain on the facets furthest from that sheet.
function makeFlowReflection(width, height, radius, palette, flow) {
  const layer = surface(width, height);
  const ctx = layer.getContext('2d');
  const unit = (radius * 2) / originiumSize;
  const path = new Path2D();
  const left = createDiskRay(-1);
  const right = createDiskRay(1);
  for (let i = 48; i >= 0; i--) {
    const { x, y } = left(i / 48);
    path.lineTo(x, y);
  }
  for (const [x, y] of upperRim) path.lineTo(x, y);
  for (let i = 0; i <= 48; i++) {
    const { x, y } = right(i / 48);
    path.lineTo(x, y);
  }
  ctx.translate(width / 2, height / 2);
  ctx.scale(radius, radius);
  ctx.lineJoin = 'round';
  const tint = ctx.createLinearGradient(-diskRadius, 0, diskRadius, 0);
  tint.addColorStop(0, palette.outflow + '00');
  tint.addColorStop(0.18, palette.outflow);
  tint.addColorStop(0.5, palette.ambient);
  tint.addColorStop(0.82, palette.infall);
  tint.addColorStop(1, palette.infall + '00');
  ctx.strokeStyle = tint;
  ctx.globalAlpha = 0.48;
  ctx.lineWidth = (5.4 * unit) / radius;
  if ('filter' in ctx) {
    for (const blur of [5.4, 1.5]) {
      ctx.filter = `blur(${blur * unit}px)`;
      ctx.stroke(path);
    }
    ctx.filter = 'none';
  }
  ctx.globalAlpha = 0.63;
  ctx.lineWidth = Math.max(1.25, 1.6 * unit) / radius;
  ctx.stroke(path);

  // Set the wing and upper rim intensities independently so a brighter
  // stream doesn't also reveal the entire top of the crystal.
  const falloff = ctx.createLinearGradient(0, 0, diskAxis(1), -1);
  falloff.addColorStop(0.29, 'rgba(255,255,255,0.90)');
  falloff.addColorStop(0.55, 'rgba(255,255,255,0.136)');
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'destination-in';
  ctx.fillStyle = falloff;
  ctx.fillRect(-width / (2 * radius), -height / (2 * radius), width / radius, height / radius);

  // Project each column independently, never the whole word.
  const profile = surface(160, 1).getContext('2d');
  const row = profile.createImageData(profile.canvas.width, 1);
  const columns = Array.from({ length: row.width }, (_, i) =>
    reflectedColumn(flow, ((i + 0.5) / row.width - 0.5) * width),
  );
  const samples = new Float32Array(columns.length + 10);
  return { layer, columns, samples, profile, row };
}

function drawFlowReflection(context, { contactLight, ink }, position, strength) {
  const { reflection, left, top } = contactLight;
  const { layer, columns, samples, profile, row } = reflection;
  context.clearRect(left, top, layer.width, layer.height);
  if (!strength) return;
  // Filter along the light path only. Five samples of falloff on either
  // side soften the compressed strokes without lighting the opposite side.
  for (let i = 0; i < columns.length; i++) samples[i + 5] = ink(position + columns[i]);
  for (let i = 0; i < columns.length; i++) {
    let sum = 0;
    for (let k = -5; k <= 5; k++) sum += samples[i + 5 + k] * (6 - Math.abs(k));
    row.data[i * 4 + 3] = 255 * smoothstep((sum / 36 - 0.025) * 1.25);
  }
  profile.putImageData(row, 0, 0);
  context.save();
  context.globalAlpha = smoothstep(strength * 2.5);
  context.drawImage(layer, left, top);
  context.globalAlpha = 1;
  context.globalCompositeOperation = 'destination-in';
  context.drawImage(profile.canvas, left, top, layer.width, layer.height);
  context.restore();
}

function drawContactLight(context, { stamp, contact, left, top }) {
  const { width, height } = stamp;
  contact.globalCompositeOperation = 'copy';
  contact.drawImage(stamp, 0, 0);
  contact.globalCompositeOperation = 'destination-in';
  contact.drawImage(context.canvas, left, top, width, height, 0, 0, width, height);
  context.save();
  // Canvas alpha stops at 1. Reuse the masked image for the extra gain so
  // the rays stay brighter than the rim and the gaps stay transparent.
  context.globalCompositeOperation = 'lighter';
  context.drawImage(contact.canvas, left, top);
  context.globalAlpha = 0.18;
  context.drawImage(contact.canvas, left, top);
  context.restore();
}

// Bake both the white filaments and their coloured bloom into one stamp.
// The whole stamp goes through the ink mask, including the blurred edges.
function makeDisk(radius, { infall, outflow, highlight, ambient }) {
  const width = 2 * Math.ceil(radius * (diskRadius + 0.12));
  const height = 2 * Math.ceil(radius * 1.18);
  const disk = surface(width, height);
  const ctx = disk.getContext('2d');

  ctx.save();
  ctx.translate(width / 2, height / 2);
  ctx.scale(radius, radius);
  ctx.strokeStyle = highlight;
  for (const side of [-1, 1]) {
    for (let i = -14; i <= 14; i++) {
      const lane = i / 7;
      const ray = createDiskRay(side, lane);
      ctx.beginPath();
      for (let j = 0; j <= 48; j++) {
        const { x, y } = ray(j / 48);
        ctx.lineTo(x, y);
      }
      const bright = i % 5 === 0;
      ctx.lineWidth = bright ? Math.max(1.15 / radius, 0.014) : Math.max(0.55 / radius, 0.006);
      ctx.globalAlpha = (bright ? 1 : 0.12) * Math.exp(-0.5 * Math.abs(lane));
      ctx.stroke();
    }
  }

  // Attenuate the combined light, not each ray. Even where many rays
  // converge at the edge, the disk dissolves into the lettering.
  const wings = ctx.createLinearGradient(-diskRadius, 0, diskRadius, 0);
  wings.addColorStop(0, highlight + '00');
  wings.addColorStop(0.2, highlight);
  wings.addColorStop(0.8, highlight);
  wings.addColorStop(1, highlight + '00');
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'destination-in';
  ctx.fillStyle = wings;
  ctx.fillRect(-diskRadius, -1.5, 2 * diskRadius, 3);
  ctx.restore();

  const bloom = surface(width, height);
  const soft = bloom.getContext('2d');
  soft.drawImage(disk, 0, 0);
  if ('filter' in soft) {
    soft.globalCompositeOperation = 'destination-over';
    soft.globalAlpha = 0.72;
    for (const blur of [0.065, 0.12]) {
      soft.filter = `blur(${radius * blur}px)`;
      soft.drawImage(disk, 0, 0);
    }
    soft.filter = 'none';
    soft.globalAlpha = 1;
  }
  const tint = soft.createLinearGradient(0, 0, width, 0);
  tint.addColorStop(0.3, outflow);
  tint.addColorStop(0.5, ambient);
  tint.addColorStop(0.7, infall);
  soft.globalCompositeOperation = 'source-in';
  soft.fillStyle = tint;
  soft.fillRect(0, 0, width, height);

  ctx.globalCompositeOperation = 'destination-over';
  ctx.drawImage(bloom, 0, 0);
  return disk;
}

// Fixed seeds keep the trails stable across resizes and theme changes.
function makeTrails(radius) {
  const count = Math.round(Math.min(128, radius * 1.05));
  return Array.from({ length: count }, (_, i) => {
    const lane = Math.sin(i * 317.4) * (0.15 + 1.9 * ((i * 0.733) % 1));
    return {
      phase: (i * 0.618034) % 1,
      lane,
      ray: i % 3 === 0 ? createDiskRay(i % 2 ? 1 : -1, lane) : null,
      speed: 0.00022 + 0.00024 * ((i * 0.343) % 1),
      length: 0.006 + 0.085 * ((i * 0.76) % 1) ** 3,
      width: Math.max(0.75 / radius, 0.004 + (i % 5) * 0.002),
    };
  });
}

function drawFlow(lettering, foreground, scene, elapsed, incoming, outgoing, glow) {
  const { width, height } = lettering.canvas;
  const { radius, palette, trails, flow } = scene;
  const { infall, outflow, highlight } = palette;
  for (const context of [lettering, foreground]) {
    context.save();
    context.translate(width / 2, height / 2);
    context.scale(radius, radius);
    context.lineCap = 'round';
    context.globalCompositeOperation = 'source-atop';
  }

  for (let i = 0; i < trails.length; i++) {
    const { phase, lane, ray, speed, length, width } = trails[i];
    const t = (phase + elapsed * speed) % 1;
    // Glints travel over the stone. Pixel fragments remain in the ink.
    const context = ray ? foreground : lettering;
    context.beginPath();
    if (ray) {
      // Fall in on the right and escape on the left with the title.
      const fade = smoothstep(t / 0.3) * smoothstep((1 - t) / 0.18);
      context.lineWidth = Math.max(0.85 / radius, width * 1.2);
      let head, point;
      for (let j = 0; j <= 10; j++) {
        const u = Math.max(0, t - ((0.04 + length * 1.6) * j) / 10);
        point = ray(i % 2 ? 1 - u : u);
        if (j === 0) head = point;
        context.lineTo(point.x, point.y);
      }
      const tail = context.createLinearGradient(head.x, head.y, point.x, point.y);
      tail.addColorStop(0, highlight + '00');
      tail.addColorStop(0.16, highlight);
      tail.addColorStop(1, highlight + '00');
      context.globalAlpha = fade;
      context.strokeStyle = tail;
      context.stroke();
      continue;
    }

    // Scatter fragments along the same pinched baseline as the letter they leave.
    const side = i % 2 ? 1 : -1;
    const travel = side > 0 ? t : 1 - t;
    const distance = flow.edge - (flow.edge - flow.throat) * (0.3 * travel + 0.7 * travel ** 2);
    const next = Math.min(flow.edge, distance + length * radius);
    context.lineWidth = width;
    context.moveTo(
      (side * distance) / radius,
      flow.centerAt(side * distance) / radius + lane * flow.at(distance).height * 0.47,
    );
    context.lineTo(
      (side * next) / radius,
      flow.centerAt(side * next) / radius + lane * flow.at(next).height * 0.47,
    );
    const fade = smoothstep(t * 5) * smoothstep((1 - t) * 5);
    const strength = side > 0 ? incoming : outgoing;
    const alpha = glow * fade * (0.4 + strength * 0.6);
    context.globalAlpha = alpha;
    context.strokeStyle = i % 4 === 0 ? highlight : side > 0 ? infall : outflow;
    context.stroke();
  }
  lettering.restore();
  foreground.restore();
}

export function initWordmarkMotion(masthead) {
  const canvas = masthead.querySelector('.wordmarkScene');
  const context = canvas.getContext('2d');
  const foreground = masthead.querySelector('.wordmarkLight').getContext('2d');
  if (!context || !foreground) return;

  const title = masthead.querySelector('.wordmarkTitle');
  const crystal = masthead.querySelector('.heroOriginium');
  const light = crystal.querySelector('[data-originium-light]');
  const core = crystal.querySelector('[data-originium-core]');
  const rimBase = crystal.querySelector('.originiumRimBase');
  const engravings = crystal.querySelector('[data-originium-engravings]');
  const reflection = crystal.querySelector('[data-originium-reflection]');
  const motion = matchMedia('(prefers-reduced-motion: no-preference)');
  const english = canvas.dataset.wordmark;
  const chinese = title.textContent.trim();
  let wordmark = motion.matches ? english : chinese;
  let sceneFor;
  let visible = false;
  let elapsed = 0;
  let frameId = 0;
  let lastTime = 0;
  let presence = 0;
  let incoming = 0;
  let outgoing = 0;

  function paintOriginiumLight(lighting, phase, overlap) {
    // The arc keeps orbiting even when the text covers both edges.
    light.setAttribute('gradientTransform', originiumLightTransform(phase, wordmarkArcSpread));
    rimBase.setAttribute('opacity', String(lighting.engravingOpacity));
    core.setAttribute('opacity', String(lighting.presence));
    engravings.setAttribute('opacity', String(lighting.facetGlow));
    if (overlap) {
      const { x, y, spread } = overlap;
      const { rx, ry } = facetReflection(spread);
      reflection.setAttribute(
        'gradientTransform',
        `translate(${x} ${y}) ${reflectionRotation} scale(${rx} ${ry})`,
      );
    }
  }

  function draw(frameTime = 0) {
    const { width, height } = canvas;
    const scene = sceneFor(wordmark);
    const { period, flow, ink } = scene;
    const phase = (elapsed % wordmarkPeriod) / wordmarkPeriod;
    const position = period * (0.43 + phase);
    const overlap = measureOverlapLight(scene, position);
    const lighting = originiumLightLevels(presence, overlap?.strength ?? 0, frameTime);
    presence = lighting.presence;
    const response = elapsed ? 1 - Math.exp(-frameTime / 118) : 1;
    incoming += (ink(position + flow.innerSpan) - incoming) * response;
    outgoing += (ink(position - flow.innerSpan) - outgoing) * response;
    context.clearRect(0, 0, width, height);
    drawWordmark(context, scene, position, lighting.glow);
    drawContactLight(context, scene.contactLight);
    drawFlowReflection(foreground, scene, position, lighting.glow);
    drawFlow(context, foreground, scene, elapsed, incoming, outgoing, lighting.glow);
    paintOriginiumLight(lighting, (elapsed % lensPeriod) / lensPeriod, overlap);
  }

  function tick(time) {
    const frameTime = lastTime ? Math.min(time - lastTime, 64) : 0;
    elapsed += frameTime;
    lastTime = time;
    draw(frameTime);
    frameId = requestAnimationFrame(tick);
  }

  function syncPlayback() {
    const stage = document.documentElement.dataset.startup;
    const loading = stage === 'loading' || stage === 'aligning';
    const running = sceneFor && motion.matches && visible && !document.hidden && !loading;
    if (!running) {
      cancelAnimationFrame(frameId);
      frameId = 0;
      lastTime = 0;
    } else if (!frameId) {
      frameId = requestAnimationFrame(tick);
    }
  }

  function rebuild() {
    if (!motion.matches) return;
    const { width, height } = canvas.getBoundingClientRect();
    if (!width || !height) return;

    const scale = Math.min(Math.max(devicePixelRatio || 1, 1.4), 1.7, 2100 / width);
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    foreground.canvas.width = canvas.width;
    foreground.canvas.height = canvas.height;
    const type = getComputedStyle(title.parentElement);
    const style = getComputedStyle(canvas);
    const diameter = Number.parseFloat(getComputedStyle(crystal).width);
    const radius = (diameter * canvas.width) / (2 * width);
    const artScale = Number.parseFloat(type.getPropertyValue('--masthead-art-scale'));
    const inkOpacity = Number.parseFloat(style.getPropertyValue('--wordmark-opacity'));
    const palette = {
      infall: style.getPropertyValue('--infall').trim(),
      outflow: style.getPropertyValue('--outflow').trim(),
      highlight: style.getPropertyValue('--glint').trim(),
      ambient: style.getPropertyValue('--lens-highlight').trim(),
    };
    const color = style.getPropertyValue('--wordmark-ink').trim();
    const flow = createWordmarkFlow(canvas.width, radius);
    const maxWidth = canvas.width * 0.88 * artScale;
    const render = (text, track) =>
      renderLettering(text, type, radius, color, maxWidth, flow, track);
    const track = render(english.toUpperCase());
    const { canvas: atlas, period, letterSize } = track;
    const outline = crystalClip(canvas.width, canvas.height, radius);
    const lens = makeLens(canvas.width, canvas.height, atlas, flow, radius, color, palette);
    const shared = {
      ...mapLettering(canvas.width, canvas.height, atlas, flow),
      period,
      radius,
      inkOpacity,
      flow,
      palette,
      heat: heatGradient(context, flow, palette),
      contactLight: makeContactLight(canvas.width, canvas.height, radius, palette, flow),
      trails: makeTrails(radius),
    };

    // Reuse the lens geometry and clock. Only the glyphs and their light masks change.
    const scenes = new Map();
    sceneFor = (text) => {
      if (scenes.has(text)) return scenes.get(text);
      const inkCanvas = text === english ? atlas : render(text, track).canvas;
      const { pixels, blurred, coverage } = makeLetteringLayers(
        inkCanvas,
        period,
        letterSize,
        scale,
      );
      const layers = [inkCanvas, blurred, pixels, makeStreaks(inkCanvas, radius)];
      const scene = {
        ...shared,
        layers,
        lens: { ...lens, ...lensInk(layers, flow.at(flow.throat)) },
        coverage,
        lightSamples: mapLightSamples(context, outline, flow, radius, atlas.height, coverage),
        ink: measureInk(coverage, period),
      };
      scenes.set(text, scene);
      if (text === chinese && document.fonts.status === 'loading') {
        // Discard a fallback rendering if the first click beat the Chinese font.
        document.fonts.ready.then(() => scenes.delete(text));
      }
      return scene;
    };

    draw();
    masthead.setAttribute('data-motion-ready', '');
    syncPlayback();
  }

  function prepareLettering() {
    if (!motion.matches) return;
    rebuild();
    return document.fonts.load(`700 16px ${letteringFamily}`, english).then(rebuild, () => {});
  }

  function syncTitle() {
    title.textContent = wordmark;
    title.lang = wordmark === english ? 'en' : 'zh-CN';
    crystal.setAttribute('aria-label', wordmark === english ? '切换为中文标题' : '切换为英文标题');
  }

  syncTitle();
  crystal.disabled = false;
  crystal.addEventListener('click', () => {
    wordmark = wordmark === english ? chinese : english;
    syncTitle();
    if (motion.matches && sceneFor) draw();
  });

  const layout = new ResizeObserver(rebuild);
  layout.observe(canvas);
  layout.observe(crystal);
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    syncPlayback();
  }).observe(canvas);

  motion.addEventListener('change', () => {
    if (!motion.matches) {
      presence = 0;
      paintOriginiumLight(originiumLightLevels(0, 0, 0), 0, null);
    }
    prepareLettering();
    syncPlayback();
  });
  document.addEventListener('visibilitychange', syncPlayback);
  window.addEventListener('archive:opening', syncPlayback, { once: true });
  window.addEventListener('pageshow', syncPlayback);
  window.addEventListener('reader:appearance', rebuild);
  return prepareLettering();
}
