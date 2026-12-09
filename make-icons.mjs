#!/usr/bin/env node
/**
 * INIL — PNG Icon Generator (Zero Dependencies)
 * Generates icon-192.png, icon-512.png, icon-maskable-512.png, apple-touch-icon.png
 */
import zlib from 'node:zlib';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = path.dirname(fileURLToPath(import.meta.url));

const BG = [0x0D, 0x0C, 0x0B];
const CHASSIS = [0x24, 0x1B, 0x14];
const VINYL = [0x09, 0x09, 0x0B];
const BRASS = [0xC9, 0xA4, 0x61];
const VERMILION = [0xC4, 0x45, 0x2B];
const PAPER = [0xED, 0xE4, 0xD3];
const SPINDLE = [0x1D, 0x16, 0x11];

const mix = (a, b, t) => [
  Math.round(a[0] + (b[0] - a[0]) * t),
  Math.round(a[1] + (b[1] - a[1]) * t),
  Math.round(a[2] + (b[2] - a[2]) * t)
];
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const edge = (dist, r, px) => clamp01((r - dist) / px + 0.5);

function renderIcon(size, masked) {
  const buf = Buffer.alloc(size * size * 4);
  const cx = size / 2;
  const cy = size / 2;
  const discR = size * (masked ? 0.34 : 0.43);
  const labelR = discR * 0.41;
  const px = Math.max(1, size / 512);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = x + 0.5 - cx;
      const dy = y + 0.5 - cy;
      const dist = Math.sqrt(dx * dx + dy * dy);
      const ang = Math.atan2(dy, dx);

      let col = mix(BG, CHASSIS, 0.42 * clamp01(1 - dist / (size * 0.72)));

      const inDisc = edge(dist, discR, px);
      if (inDisc > 0) {
        const grooves = 0.5 + 0.5 * Math.sin((dist / discR) * 38);
        const grooveShade = 1 - 0.12 * grooves * (dist > labelR * 1.05 ? 1 : 0);
        const discCol = mix(VINYL, [24, 23, 26], grooveShade * 0.48);
        col = mix(col, discCol, inDisc);
        const rim = edge(dist, discR, px) * (1 - edge(dist, discR - size * 0.014, px));
        col = mix(col, BRASS, rim * 0.65);
      }

      const inLabel = edge(dist, labelR, px);
      if (inLabel > 0) {
        const n = ((x * 13 + y * 7) % 11) / 11;
        let lbl = mix(PAPER, BRASS, n * 0.14);
        // Subtle vermilion half-arc stamp
        if (ang > -0.7 && ang < 0.7 && dist > labelR * 0.52 && dist < labelR * 0.85) {
          lbl = mix(lbl, VERMILION, 0.82);
        }
        col = mix(col, lbl, inLabel);
        const ring = edge(dist, labelR, px) - edge(dist, labelR - size * 0.015, px);
        col = mix(col, BRASS, Math.max(0, ring) * 0.85);
      }

      const inSpindle = edge(dist, labelR * 0.13, px);
      if (inSpindle > 0) col = mix(col, SPINDLE, inSpindle);

      if (dist < discR) {
        const sweep = Math.cos(ang - Math.PI * 0.25);
        if (sweep > 0.55) {
          const t = (sweep - 0.55) / 0.45;
          col = mix(col, [255, 250, 240], 0.045 * t);
        }
      }

      const i = (y * size + x) * 4;
      buf[i] = col[0];
      buf[i + 1] = col[1];
      buf[i + 2] = col[2];
      buf[i + 3] = 255;
    }
  }
  return buf;
}

const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function encodePng(size, rgba) {
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

const targets = [
  ['icon-192.png', 192, false],
  ['icon-512.png', 512, false],
  ['icon-maskable-512.png', 512, true],
  ['apple-touch-icon.png', 180, false]
];

for (const [name, size, masked] of targets) {
  const png = encodePng(size, renderIcon(size, masked));
  fs.writeFileSync(path.join(OUT, name), png);
  console.log(`${name}  ${size}x${size}  ${(png.length / 1024).toFixed(1)}KB`);
}
