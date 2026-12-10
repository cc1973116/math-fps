import * as THREE from 'three';

function canvasTexture(canvas) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Glowing red LED panel with text. Caller owns (and must dispose) the texture. */
export function createLEDTexture(text, width = 512, height = 160, fontSize = 86, glowColor = '#ff2a2a') {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#0d0407';
  ctx.fillRect(0, 0, width, height);

  ctx.fillStyle = 'rgba(255, 40, 40, 0.06)';
  for (let y = 0; y < height; y += 6) ctx.fillRect(0, y, width, 2);

  ctx.strokeStyle = 'rgba(255, 70, 70, 0.55)';
  ctx.lineWidth = 8;
  ctx.strokeRect(4, 4, width - 8, height - 8);

  ctx.font = `900 ${fontSize}px Orbitron, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = glowColor;
  ctx.shadowBlur = 22;
  ctx.fillStyle = '#ff4b3a';
  ctx.fillText(text, width / 2, height / 2 + 4);

  ctx.shadowBlur = 6;
  ctx.fillStyle = '#ffdfd6';
  ctx.fillText(text, width / 2, height / 2 + 4);

  return canvasTexture(canvas);
}

export function createSciFiFloorTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#0b1424';
  ctx.fillRect(0, 0, 512, 512);

  ctx.strokeStyle = '#193252';
  ctx.lineWidth = 4;
  ctx.strokeRect(4, 4, 504, 504);

  ctx.strokeStyle = 'rgba(0, 210, 255, 0.28)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(256, 0);
  ctx.lineTo(256, 512);
  ctx.moveTo(0, 256);
  ctx.lineTo(512, 256);
  ctx.stroke();

  ctx.fillStyle = '#00e5ff';
  [[16, 16], [496, 16], [16, 496], [496, 496]].forEach(([x, y]) => ctx.fillRect(x - 3, y - 3, 6, 6));

  const tex = canvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(14, 14);
  return tex;
}

export function createSciFiWallTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#111b2c';
  ctx.fillRect(0, 0, 512, 256);

  ctx.fillStyle = '#18263d';
  ctx.fillRect(16, 20, 224, 216);
  ctx.fillRect(272, 20, 224, 216);

  ctx.strokeStyle = '#294263';
  ctx.lineWidth = 4;
  ctx.strokeRect(16, 20, 224, 216);
  ctx.strokeRect(272, 20, 224, 216);

  ctx.shadowColor = '#00ffc8';
  ctx.shadowBlur = 14;
  ctx.fillStyle = '#4dffd8';
  ctx.fillRect(36, 42, 184, 10);
  ctx.fillRect(292, 42, 184, 10);

  const tex = canvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 1);
  return tex;
}
