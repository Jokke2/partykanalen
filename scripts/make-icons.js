// Lager app-ikonene (PNG) til kontrolleren uten eksterne pakker.
// Kjør med:  node scripts/make-icons.js
// Ikonet: to kuler (rød og blå) med øyne på en mørk bakgrunn.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const OUT = path.join(__dirname, '..', 'public', 'controller', 'icons');

// --- Minimal PNG-koder ---
const CRC_TABLE = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
function crc32(buf) {
  let c = -1;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function encodePng(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;  // bit-dybde
  ihdr[9] = 6;  // RGBA
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0; // filter: ingen
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// --- Tegning: returnerer fargen i et punkt (u, v går fra 0 til 1) ---
const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const BG = hex('#1b1b2f');
const balls = [
  { x: 0.285, y: 0.53, r: 0.205, c: hex('#e8423f'), d: hex('#8f1d1b'), look: 1 },
  { x: 0.715, y: 0.53, r: 0.205, c: hex('#2f7bf0'), d: hex('#123f8c'), look: -1 },
];
function sample(u, v) {
  let col = BG;
  for (const b of balls) {
    const dx = u - b.x;
    const dy = v - b.y;
    const d = Math.hypot(dx, dy);
    if (d > b.r) continue;
    // Enkel skyggelegging: lysere oppe til venstre
    const t = Math.min(1, Math.hypot(dx + b.r * 0.35, dy + b.r * 0.4) / (b.r * 1.5));
    col = b.c.map((c, i) => Math.min(255, Math.round(c * (1 - t * 0.6) + b.d[i] * t * 0.6 + (1 - t) * 40)));
    if (d > b.r * 0.92) col = b.d;
    // Øyne
    for (const side of [-1, 1]) {
      const ex = b.x + side * b.r * 0.33 + b.look * b.r * 0.12;
      const ey = b.y - b.r * 0.12;
      const e = ((u - ex) / (b.r * 0.23)) ** 2 + ((v - ey) / (b.r * 0.29)) ** 2;
      if (e <= 1) {
        col = [255, 255, 255];
        if (Math.hypot(u - (ex + b.look * b.r * 0.09), v - ey) < b.r * 0.12) col = [21, 21, 21];
      }
    }
  }
  return col;
}

function render(size) {
  const buf = Buffer.alloc(size * size * 4);
  const SS = 4; // 4x4 "supersampling" for glatte kanter
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const acc = [0, 0, 0];
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const c = sample((x + (sx + 0.5) / SS) / size, (y + (sy + 0.5) / SS) / size);
          acc[0] += c[0]; acc[1] += c[1]; acc[2] += c[2];
        }
      }
      const i = (y * size + x) * 4;
      buf[i] = acc[0] / (SS * SS);
      buf[i + 1] = acc[1] / (SS * SS);
      buf[i + 2] = acc[2] / (SS * SS);
      buf[i + 3] = 255;
    }
  }
  return encodePng(size, buf);
}

fs.mkdirSync(OUT, { recursive: true });
for (const size of [180, 192, 512]) {
  fs.writeFileSync(path.join(OUT, `icon-${size}.png`), render(size));
  console.log(`Laget icon-${size}.png`);
}
