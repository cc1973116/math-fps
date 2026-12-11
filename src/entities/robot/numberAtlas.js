import * as THREE from 'three';

// One atlas texture with the numbers 0–199 drawn as glowing LED digits.
// Each number gets a cached material whose texture shares the atlas image (one GPU
// upload in total), so answer faces never need per-robot textures or disposal.

const COLS = 16;
const CELL = 128;
const MAX = 200;
const ROWS = Math.ceil(MAX / COLS);

let atlasTexture = null;
const materials = new Map();

function buildAtlas() {
  const canvas = document.createElement('canvas');
  canvas.width = COLS * CELL;
  canvas.height = ROWS * CELL;
  const ctx = canvas.getContext('2d');
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  for (let n = 0; n < MAX; n++) {
    const cx = (n % COLS) * CELL + CELL / 2;
    const cy = Math.floor(n / COLS) * CELL + CELL / 2;
    const text = String(n);
    const size = text.length >= 3 ? 50 : 66;
    ctx.font = `900 ${size}px Orbitron, sans-serif`;
    ctx.shadowColor = '#ff2a2a';
    ctx.shadowBlur = 16;
    ctx.fillStyle = '#ff4b3a';
    ctx.fillText(text, cx, cy + 3);
    ctx.shadowBlur = 4;
    ctx.fillStyle = '#ffe3da';
    ctx.fillText(text, cx, cy + 3);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Material showing `n` (0–199) on a transparent background. */
export function numberMaterial(n) {
  const value = Math.max(0, Math.min(MAX - 1, n | 0));
  let mat = materials.get(value);
  if (mat) return mat;
  if (!atlasTexture) atlasTexture = buildAtlas();

  const tex = atlasTexture.clone(); // shares the image source
  tex.repeat.set(1 / COLS, 1 / ROWS);
  tex.offset.set((value % COLS) / COLS, 1 - (Math.floor(value / COLS) + 1) / ROWS);
  tex.needsUpdate = true;

  mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, side: THREE.DoubleSide });
  materials.set(value, mat);
  return mat;
}

/** Redraws the atlas once web fonts are ready (the first draw may use a fallback font). */
export function refreshNumberAtlasWhenFontsLoad() {
  document.fonts?.ready.then(() => {
    if (!atlasTexture) return;
    const fresh = buildAtlas();
    atlasTexture.image = fresh.image;
    atlasTexture.needsUpdate = true;
    for (const mat of materials.values()) {
      mat.map.image = fresh.image;
      mat.map.needsUpdate = true;
    }
    fresh.dispose();
  });
}
