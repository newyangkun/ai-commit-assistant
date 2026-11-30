#!/usr/bin/env node
import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 生成 Marketplace 用的图标（media/icon.png）。
 *
 * 没有用任何图形库 —— PNG 是手写的（IHDR/IDAT/IEND + zlib deflate），
 * 图形是解析式绘制的（圆角矩形 + 两颗四角星），所以在任何环境都能重跑。
 *
 * 用法：node scripts/make-icon.mjs
 */

const SIZE = 128;
const SAMPLES = 3; // 每像素 3×3 超采样做抗锯齿

/** 四角星：|x/A|^p + |y/B|^p <= 1 —— p<1 时边缘内凹、尖端锐利，像 ✨ */
function inSparkle(x, y, cx, cy, halfWidth, halfHeight, power) {
  const nx = Math.abs(x - cx) / halfWidth;
  const ny = Math.abs(y - cy) / halfHeight;
  return nx ** power + ny ** power <= 1;
}

/** 圆角矩形 */
function inRoundedRect(x, y, left, top, right, bottom, radius) {
  if (x < left || x > right || y < top || y > bottom) {
    return false;
  }
  const cx = Math.min(Math.max(x, left + radius), right - radius);
  const cy = Math.min(Math.max(y, top + radius), bottom - radius);
  return (x - cx) ** 2 + (y - cy) ** 2 <= radius ** 2;
}

function mix(a, b, t) {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ];
}

/** 采样单个像素的颜色（返回 [r,g,b,a]） */
function sample(px, py) {
  const unit = SIZE / 128;

  if (!inRoundedRect(px, py, 4 * unit, 4 * unit, 124 * unit, 124 * unit, 26 * unit)) {
    return [0, 0, 0, 0]; // 圆角外是透明的
  }

  // 背景：左上深蓝紫 → 右下更深的夜蓝
  const t = (px / SIZE) * 0.35 + (py / SIZE) * 0.65;
  const bg = mix([45, 45, 100], [22, 22, 56], t);
  let [r, g, b] = bg;
  let a = 255;

  // 主星：大、竖向，白里透蓝
  if (inSparkle(px, py, 60 * unit, 54 * unit, 21 * unit, 43 * unit, 0.62)) {
    const starT = (py - 20 * unit) / (80 * unit);
    [r, g, b] = mix([236, 245, 255], [150, 190, 255], Math.min(Math.max(starT, 0), 1));
    a = 255;
  }

  // 小星：右下角，亮青色
  if (inSparkle(px, py, 95 * unit, 95 * unit, 10 * unit, 21 * unit, 0.62)) {
    [r, g, b] = mix([186, 240, 255], [125, 211, 252], 0.5);
    a = 255;
  }

  return [r, g, b, a];
}

/** 生成原始像素数据（每行前加一个 filter 字节 0） */
function rawPixels() {
  const stride = SIZE * 4;
  const raw = Buffer.alloc((stride + 1) * SIZE);
  for (let y = 0; y < SIZE; y += 1) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // filter: None
    for (let x = 0; x < SIZE; x += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = 0; sy < SAMPLES; sy += 1) {
        for (let sx = 0; sx < SAMPLES; sx += 1) {
          const [pr, pg, pb, pa] = sample(x + (sx + 0.5) / SAMPLES, y + (sy + 0.5) / SAMPLES);
          // 按 alpha 预乘，避免边缘出现黑边
          r += pr * (pa / 255);
          g += pg * (pa / 255);
          b += pb * (pa / 255);
          a += pa;
        }
      }
      const total = SAMPLES * SAMPLES;
      const alpha = a / total;
      const offset = rowStart + 1 + x * 4;
      if (alpha > 0) {
        raw[offset] = Math.round(r / (a / 255));
        raw[offset + 1] = Math.round(g / (a / 255));
        raw[offset + 2] = Math.round(b / (a / 255));
      }
      raw[offset + 3] = Math.round(alpha);
    }
  }
  return raw;
}

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c;
  }
  return table;
})();

function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) {
    c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const typeAndData = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(typeAndData));
  return Buffer.concat([length, typeAndData, crc]);
}

function encodePng() {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(SIZE, 0);
  ihdr.writeUInt32BE(SIZE, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type: RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(rawPixels(), { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const scriptDir = dirname(fileURLToPath(import.meta.url));
const outPath = resolve(scriptDir, '..', 'media', 'icon.png');
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, encodePng());
console.log(`已生成图标：${outPath}`);
