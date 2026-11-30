import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as kernels from '../scripts/templates/ascii-kernels.js';
import {
  PALETTES,
  bayerMatrix,
  blurScalarField,
  delaunayTriangulate,
  ditherToPalette,
  hash2,
  hexCenters,
  marchingContours,
  mulberry32,
  nearestColor,
  quantizeMedianCut,
  rgbToCmyk,
  rotatedGrid,
  sobelField,
  sortPixelSpans,
  stipplePoints,
} from '../scripts/templates/ascii-kernels.js';
import type { DitherAlgo, PaletteLike, Rgb } from '../scripts/templates/ascii-kernels.js';

const kernelsFile = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'scripts',
  'templates',
  'ascii-kernels.js',
);

const ALGOS: DitherAlgo[] = ['floyd', 'atkinson', 'bayer', 'noise', 'lines'];

/** 水平线性渐变：最左列 0、最右列 255，全不透明 */
function gradient(w: number, h: number): Uint8ClampedArray {
  const img = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      const v = Math.round((x * 255) / (w - 1));
      img[p] = v;
      img[p + 1] = v;
      img[p + 2] = v;
      img[p + 3] = 255;
    }
  }
  return img;
}

/** 可复现的随机彩色图，约一成像素透明（alpha = 40） */
function noiseImage(w: number, h: number, seed: number): Uint8ClampedArray {
  const rand = mulberry32(seed);
  const img = new Uint8ClampedArray(w * h * 4);
  for (let p = 0; p < img.length; p += 4) {
    img[p] = rand() * 256;
    img[p + 1] = rand() * 256;
    img[p + 2] = rand() * 256;
    img[p + 3] = rand() < 0.1 ? 40 : 255;
  }
  return img;
}

/** 整幅同色、不透明 */
function flatImage(w: number, h: number, rgb: Rgb): Uint8ClampedArray {
  const img = new Uint8ClampedArray(w * h * 4);
  for (let p = 0; p < img.length; p += 4) {
    img.set(rgb, p);
    img[p + 3] = 255;
  }
  return img;
}

/** Rec.601 亮度，0..1 */
const luma = (c: ArrayLike<number>) => (0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]) / 255;

/** 下标图换回调色板颜色后的平均亮度 */
function indexLuma(idx: Uint8Array, palette: PaletteLike): number {
  let sum = 0;
  for (const k of idx) sum += luma(palette[k]);
  return sum / idx.length;
}

/** 原图平均亮度 */
function imageLuma(rgba: Uint8ClampedArray): number {
  let sum = 0;
  for (let p = 0; p < rgba.length; p += 4) sum += luma(rgba.subarray(p, p + 3));
  return sum / (rgba.length / 4);
}

/** 交错坐标里任意两点的最小距离（按 x 排序后扫描） */
function minPairDistance(pts: Float32Array): number {
  const n = pts.length / 2;
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => pts[a * 2] - pts[b * 2]);
  let best = Infinity;
  for (let a = 0; a < n; a++) {
    const i = order[a];
    for (let b = a + 1; b < n; b++) {
      const j = order[b];
      const dx = pts[j * 2] - pts[i * 2];
      if (dx >= best) break;
      const dy = pts[j * 2 + 1] - pts[i * 2 + 1];
      best = Math.min(best, Math.sqrt(dx * dx + dy * dy));
    }
  }
  return best;
}

/** [0, len] 上步长 step 的采样位置，两端都含 */
function samples(len: number, step: number): number[] {
  const out: number[] = [];
  for (let v = 0; v < len; v += step) out.push(v);
  out.push(len);
  return out;
}

/** 在 [0, w] × [0, h] 上密集采样（含四边四角），返回采样点到最近中心距离的最大值 */
function coverageGap(centers: Float32Array, w: number, h: number): number {
  let worst = 0;
  for (const y of samples(h, 0.5)) {
    for (const x of samples(w, 0.5)) {
      let best = Infinity;
      for (let k = 0; k < centers.length; k += 2) {
        const dx = centers[k] - x;
        const dy = centers[k + 1] - y;
        best = Math.min(best, dx * dx + dy * dy);
      }
      worst = Math.max(worst, best);
    }
  }
  return Math.sqrt(worst);
}

/** 以 (cx, cy) 为心、标准差 sigma 的高斯凸起，峰值 1 */
function gaussBump(w: number, h: number, cx: number, cy: number, sigma: number): Float32Array {
  const f = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      f[y * w + x] = Math.exp(-((x - cx) ** 2 + (y - cy) ** 2) / (2 * sigma * sigma));
    }
  }
  return f;
}

/** 可复现的伪随机点集，交错坐标落在 [0, w) × [0, h) */
function randomPoints(n: number, w: number, h: number, seed: number): Float32Array {
  const rand = mulberry32(seed);
  const pts = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    pts[i * 2] = rand() * w;
    pts[i * 2 + 1] = rand() * h;
  }
  return pts;
}

/** 网格中心的通用检查：无重复、最小间距等于格距、无空洞、四边外都有外延点 */
function expectLattice(
  centers: Float32Array,
  w: number,
  h: number,
  spacing: number,
  radius: number,
) {
  const n = centers.length / 2;
  const keys = new Set<string>();
  for (let k = 0; k < centers.length; k += 2) keys.add(`${centers[k]},${centers[k + 1]}`);
  expect(keys.size).toBe(n);
  expect(Math.abs(minPairDistance(centers) - spacing)).toBeLessThan(1e-3);
  expect(coverageGap(centers, w, h)).toBeLessThanOrEqual(radius + 1e-3);
  const xs = centers.filter((_, k) => k % 2 === 0);
  const ys = centers.filter((_, k) => k % 2 === 1);
  expect(xs.some((x) => x < 0)).toBe(true);
  expect(xs.some((x) => x > w)).toBe(true);
  expect(ys.some((y) => y < 0)).toBe(true);
  expect(ys.some((y) => y > h)).toBe(true);
}

describe('mulberry32 / hash2', () => {
  it('同一 seed 序列逐位相同、落在 [0, 1)；不同 seed 序列不同', () => {
    const take = (seed: number) => Array.from({ length: 1000 }, mulberry32(seed));
    const a = take(42);
    expect(take(42)).toEqual(a);
    expect(take(43)).not.toEqual(a);
    expect(a.every((v) => v >= 0 && v < 1)).toBe(true);
    const mean = a.reduce((s, v) => s + v, 0) / a.length;
    expect(Math.abs(mean - 0.5)).toBeLessThan(0.05);
  });

  it('hash2 确定、落在 [0, 1)、均值约 0.5，横向与纵向相邻格都不相关', () => {
    const n = 256;
    const grid = new Float64Array(n * n);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) grid[y * n + x] = hash2(x, y, 7);
    expect(hash2(3, -9, 7)).toBe(hash2(3, -9, 7));
    expect(hash2(3, -9, 7)).not.toBe(hash2(3, -9, 8));
    expect(grid.every((v) => v >= 0 && v < 1)).toBe(true);
    const mean = grid.reduce((s, v) => s + v, 0) / grid.length;
    expect(Math.abs(mean - 0.5)).toBeLessThan(0.01);
    const corr = (dx: number, dy: number) => {
      let num = 0;
      let den = 0;
      for (let y = 0; y < n - dy; y++) {
        for (let x = 0; x < n - dx; x++) {
          const a = grid[y * n + x] - mean;
          num += a * (grid[(y + dy) * n + x + dx] - mean);
          den += a * a;
        }
      }
      return num / den;
    };
    expect(Math.abs(corr(1, 0))).toBeLessThan(0.02);
    expect(Math.abs(corr(0, 1))).toBeLessThan(0.02);
    expect(Math.abs(corr(1, 1))).toBeLessThan(0.02);
  });
});

describe('bayerMatrix', () => {
  it('n = 2、4、8：长度 n*n，值在 (0, 1) 内，排序后恰为 (i + 0.5) / (n*n)', () => {
    for (const n of [2, 4, 8] as const) {
      const m = bayerMatrix(n);
      expect(m).toBeInstanceOf(Float32Array);
      expect(m.length).toBe(n * n);
      expect(m.every((v) => v > 0 && v < 1)).toBe(true);
      const sorted = Array.from(m).sort((a, b) => a - b);
      expect(sorted).toEqual(Array.from({ length: n * n }, (_, i) => (i + 0.5) / (n * n)));
      expect(bayerMatrix(n)).toEqual(m);
    }
  });

  it('是标准递归 Bayer 排布，非法 n 抛 RangeError', () => {
    const rank = (n: 2 | 4 | 8) => Array.from(bayerMatrix(n), (v) => v * n * n - 0.5);
    expect(rank(2)).toEqual([0, 2, 3, 1]);
    expect(rank(4)).toEqual([0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5]);
    expect(() => bayerMatrix(3 as 2)).toThrow(RangeError);
  });
});

describe('PALETTES / nearestColor', () => {
  it('8 套调色板齐全，都是 0..255 的整数三元组', () => {
    expect(Object.keys(PALETTES).sort()).toEqual(
      ['c64', 'cga', 'gameboy', 'gray4', 'mono', 'pico8', 'riso', 'sepia'].sort(),
    );
    for (const pal of Object.values(PALETTES)) {
      for (const c of pal) {
        expect(c).toHaveLength(3);
        expect(c.every((v) => Number.isInteger(v) && v >= 0 && v <= 255)).toBe(true);
      }
    }
    expect(PALETTES.mono).toEqual([
      [0, 0, 0],
      [255, 255, 255],
    ]);
    expect(PALETTES.gray4).toEqual([
      [0, 0, 0],
      [85, 85, 85],
      [170, 170, 170],
      [255, 255, 255],
    ]);
    expect(PALETTES.cga).toEqual([
      [0, 0, 0],
      [85, 255, 255],
      [255, 85, 255],
      [255, 255, 255],
    ]);
    expect(PALETTES.gameboy).toHaveLength(4);
    expect(PALETTES.pico8).toHaveLength(16);
    expect(PALETTES.c64).toHaveLength(16);
    expect(PALETTES.sepia.length).toBeGreaterThanOrEqual(6);
    expect(PALETTES.sepia.length).toBeLessThanOrEqual(8);
    expect(PALETTES.riso.length).toBeGreaterThanOrEqual(5);
    expect(PALETTES.riso.length).toBeLessThanOrEqual(6);
    // 渐变类调色板从暗到亮
    for (const name of ['gray4', 'gameboy', 'sepia', 'riso'] as const) {
      const l = PALETTES[name].map(luma);
      expect(
        l.every((v, i) => i === 0 || v > l[i - 1]),
        name,
      ).toBe(true);
    }
  });

  it('nearestColor 取欧氏距离最近的下标，等距取靠前的，空调色板返回 -1', () => {
    expect(nearestColor(PALETTES.gray4, 100, 90, 80)).toBe(1);
    expect(nearestColor(PALETTES.gray4, 200, 200, 200)).toBe(2);
    expect(nearestColor(PALETTES.pico8, 250, 0, 80)).toBe(8);
    expect(
      nearestColor(
        [
          [0, 0, 0],
          [10, 0, 0],
        ],
        5,
        0,
        0,
      ),
    ).toBe(0);
    expect(nearestColor([], 1, 2, 3)).toBe(-1);
  });
});

describe('ditherToPalette', () => {
  it('不改写输入缓冲区', () => {
    const img = noiseImage(64, 48, 3);
    const copy = img.slice();
    for (const algo of ALGOS) {
      ditherToPalette(img, 64, 48, PALETTES.pico8, { algo, bias: 0.2, seed: 5, phase: 3.5 });
      expect(img).toEqual(copy);
    }
  });

  it('五种算法在各调色板下都只输出合法下标，且同参数两次输出相同', () => {
    const img = noiseImage(64, 48, 11);
    for (const pal of Object.values(PALETTES)) {
      for (const algo of ALGOS) {
        const opts = { algo, seed: 9, phase: 2.25 };
        const out = ditherToPalette(img, 64, 48, pal, opts);
        expect(out).toBeInstanceOf(Uint8Array);
        expect(out.length).toBe(64 * 48);
        expect(out.every((k) => k < pal.length)).toBe(true);
        expect(ditherToPalette(img, 64, 48, pal, opts)).toEqual(out);
      }
    }
  });

  it('mono 下 256×32 水平渐变：floyd / bayer / noise / lines 平均亮度偏差 ≤ 3%，atkinson ≤ 8%', () => {
    const img = gradient(256, 32);
    const source = imageLuma(img);
    expect(source).toBeCloseTo(0.5, 10);
    const limit: Record<DitherAlgo, number> = {
      floyd: 0.03,
      atkinson: 0.08,
      bayer: 0.03,
      noise: 0.03,
      lines: 0.03,
    };
    for (const algo of ALGOS) {
      const out = ditherToPalette(img, 256, 32, PALETTES.mono, { algo });
      expect(Math.abs(indexLuma(out, PALETTES.mono) - source), algo).toBeLessThanOrEqual(
        limit[algo],
      );
    }
  });

  it('四级灰调色板下五种算法同样保持平均亮度', () => {
    const img = gradient(256, 32);
    for (const algo of ALGOS) {
      const out = ditherToPalette(img, 256, 32, PALETTES.gray4, { algo });
      expect(Math.abs(indexLuma(out, PALETTES.gray4) - 0.5), algo).toBeLessThanOrEqual(0.03);
    }
  });

  it('bias 整体提亮 / 压暗；透明像素仍输出合法下标', () => {
    const img = gradient(64, 8);
    expect(ditherToPalette(img, 64, 8, PALETTES.mono, { bias: 1 }).every((k) => k === 1)).toBe(
      true,
    );
    expect(
      ditherToPalette(img, 64, 8, PALETTES.mono, { algo: 'bayer', bias: -1 }).every((k) => k === 0),
    ).toBe(true);
    const lifted = ditherToPalette(img, 64, 8, PALETTES.mono, { algo: 'floyd', bias: 0.25 });
    expect(indexLuma(lifted, PALETTES.mono)).toBeGreaterThan(0.65);
    // 偶数号像素全透明
    const holes = gradient(16, 4).map((v, i) => (i % 8 === 3 ? 0 : v));
    for (const algo of ALGOS) {
      const out = ditherToPalette(holes, 16, 4, PALETTES.gray4, { algo });
      expect(out.every((k) => k < 4)).toBe(true);
    }
  });

  it('phase 推进颗粒流动：0 即标准效果；bayer / noise 每加 1 右移一像素，lines 下移一行', () => {
    const w = 48;
    const h = 24;
    const img = flatImage(w, h, [120, 120, 120]);
    const grad = gradient(w, h);
    for (const algo of ALGOS) {
      expect(ditherToPalette(grad, w, h, PALETTES.mono, { algo, phase: 0 })).toEqual(
        ditherToPalette(grad, w, h, PALETTES.mono, { algo }),
      );
    }
    for (const algo of ['bayer', 'noise'] as const) {
      const a = ditherToPalette(img, w, h, PALETTES.mono, { algo, seed: 4 });
      const b = ditherToPalette(img, w, h, PALETTES.mono, { algo, seed: 4, phase: 1 });
      expect(b).not.toEqual(a);
      for (let y = 0; y < h; y++) {
        expect(b.subarray(y * w + 1, (y + 1) * w)).toEqual(a.subarray(y * w, (y + 1) * w - 1));
      }
    }
    const a = ditherToPalette(img, w, h, PALETTES.mono, { algo: 'lines' });
    const b = ditherToPalette(img, w, h, PALETTES.mono, { algo: 'lines', phase: 1 });
    expect(b).not.toEqual(a);
    expect(b.subarray(w)).toEqual(a.subarray(0, (h - 1) * w));
    // 误差扩散：phase 非 0 换一种颗粒排布，平均亮度不变
    const g = gradient(256, 32);
    for (const algo of ['floyd', 'atkinson'] as const) {
      const base = ditherToPalette(g, 256, 32, PALETTES.mono, { algo });
      const moved = ditherToPalette(g, 256, 32, PALETTES.mono, { algo, phase: 1 });
      expect(moved).not.toEqual(base);
      expect(Math.abs(indexLuma(moved, PALETTES.mono) - 0.5)).toBeLessThanOrEqual(
        algo === 'floyd' ? 0.03 : 0.08,
      );
    }
  });

  it('非法调色板与算法抛 RangeError', () => {
    const img = gradient(4, 4);
    expect(() => ditherToPalette(img, 4, 4, [])).toThrow(RangeError);
    expect(() => ditherToPalette(img, 4, 4, PALETTES.mono, { algo: 'sobel' as 'floyd' })).toThrow(
      RangeError,
    );
  });

  it('性能：320×180 floyd（PICO-8 16 色）5 次平均 ≤ 30ms', () => {
    const w = 320;
    const h = 180;
    const img = noiseImage(w, h, 21);
    ditherToPalette(img, w, h, PALETTES.pico8, { algo: 'floyd' });
    const t0 = performance.now();
    for (let i = 0; i < 5; i++) ditherToPalette(img, w, h, PALETTES.pico8, { algo: 'floyd' });
    const avg = (performance.now() - t0) / 5;
    expect(avg, `floyd 平均 ${avg.toFixed(1)}ms`).toBeLessThanOrEqual(30);
  });
});

describe('quantizeMedianCut', () => {
  /** 按给定颜色依次平铺像素，alpha 由 alphaOf 决定 */
  function tiled(colors: Rgb[], w: number, h: number, alphaOf = (_i: number) => 255) {
    const img = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      img.set(colors[i % colors.length], i * 4);
      img[i * 4 + 3] = alphaOf(i);
    }
    return img;
  }
  const sortRgb = (list: number[][]) =>
    [...list].sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);

  it('只有 3 种不透明纯色时 n = 3 精确还原（顺序无关）', () => {
    const colors: Rgb[] = [
      [200, 30, 40],
      [10, 160, 90],
      [30, 60, 220],
    ];
    const img = tiled([colors[0], colors[0], colors[1], colors[2], colors[0]], 20, 10);
    expect(sortRgb(quantizeMedianCut(img, 20, 10, 3))).toEqual(sortRgb(colors));
  });

  it('只有 2 种纯色时 n = 8 不补假颜色', () => {
    const colors: Rgb[] = [
      [255, 255, 255],
      [12, 34, 56],
    ];
    const out = quantizeMedianCut(tiled(colors, 16, 16), 16, 16, 8);
    expect(out.length).toBeLessThanOrEqual(2);
    expect(sortRgb(out)).toEqual(sortRgb(colors));
  });

  it('忽略 alpha < 128 的像素；全透明返回 [[0, 0, 0]]', () => {
    const colors: Rgb[] = [
      [240, 200, 20],
      [255, 0, 255],
      [20, 40, 60],
    ];
    // 每 3 个像素里的品红都是透明的干扰色
    const img = tiled(colors, 30, 10, (i) => (i % 3 === 1 ? 127 : 128));
    expect(sortRgb(quantizeMedianCut(img, 30, 10, 8))).toEqual(sortRgb([colors[0], colors[2]]));
    const clear = tiled(colors, 8, 8, () => 0);
    expect(quantizeMedianCut(clear, 8, 8, 4)).toEqual([[0, 0, 0]]);
  });

  it('颜色多于 n 时：至多 n 个互不相同的整数色、确定可复现，并落在各色团中心附近', () => {
    const centers: Rgb[] = [
      [220, 40, 40],
      [40, 200, 60],
      [50, 60, 210],
      [128, 128, 128],
    ];
    const rand = mulberry32(17);
    const w = 64;
    const h = 64;
    const img = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      const c = centers[i % 4];
      for (let ch = 0; ch < 3; ch++) img[i * 4 + ch] = c[ch] + Math.round((rand() - 0.5) * 20);
      img[i * 4 + 3] = 255;
    }
    const out = quantizeMedianCut(img, w, h, 4);
    expect(out).toEqual(quantizeMedianCut(img, w, h, 4));
    expect(out).toHaveLength(4);
    expect(new Set(out.map((c) => c.join(','))).size).toBe(4);
    for (const c of out) {
      expect(c.every((v) => Number.isInteger(v) && v >= 0 && v <= 255)).toBe(true);
    }
    for (const center of centers) {
      const near = Math.min(
        ...out.map((c) => Math.hypot(c[0] - center[0], c[1] - center[1], c[2] - center[2])),
      );
      expect(near).toBeLessThan(6);
    }
    const many = quantizeMedianCut(noiseImage(80, 60, 5), 80, 60, 16);
    expect(many).toHaveLength(16);
    expect(new Set(many.map((c) => c.join(','))).size).toBe(16);
  });
});

describe('stipplePoints', () => {
  function halfInk(w: number, h: number, left: number, right: number): Float32Array {
    const ink = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) ink[y * w + x] = x < w / 2 ? left : right;
    }
    return ink;
  }

  it('点都在 [0, w) × [0, h) 内，任意两点距离 ≥ minDist，同 seed 结果相同', () => {
    const w = 160;
    const h = 120;
    const ink = new Float32Array(w * h);
    for (let i = 0; i < ink.length; i++) ink[i] = 0.5 + 0.5 * Math.sin(i * 0.013);
    for (const minDist of [1.5, 2.5, 4]) {
      const pts = stipplePoints(ink, w, h, { count: 3000, minDist, seed: 3 });
      expect(pts).toBeInstanceOf(Float32Array);
      expect(pts.length).toBeGreaterThan(0);
      expect(pts.length / 2).toBeLessThanOrEqual(3000);
      let inside = true;
      for (let k = 0; k < pts.length; k += 2) {
        inside &&= pts[k] >= 0 && pts[k] < w && pts[k + 1] >= 0 && pts[k + 1] < h;
      }
      expect(inside).toBe(true);
      expect(minPairDistance(pts)).toBeGreaterThanOrEqual(minDist - 1e-5);
      expect(stipplePoints(ink, w, h, { count: 3000, minDist, seed: 3 })).toEqual(pts);
    }
    expect(stipplePoints(ink, w, h, { count: 500, seed: 4 })).not.toEqual(
      stipplePoints(ink, w, h, { count: 500, seed: 5 }),
    );
  });

  it('ink ≤ 0 处绝不落点', () => {
    const w = 100;
    const h = 60;
    const ink = halfInk(w, h, 0, 0.6);
    ink[5] = -1;
    const pts = stipplePoints(ink, w, h, { count: 300, minDist: 1.5, seed: 2 });
    expect(pts.length / 2).toBe(300);
    const xs = pts.filter((_, k) => k % 2 === 0);
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(w / 2);
    // 浓、空、负、NaN 逐列交替，被拒后到邻域补试的点也只能落在 ink > 0 的像素上
    const stripes = new Float32Array(w * h);
    for (let i = 0; i < stripes.length; i++) stripes[i] = [0.9, 0, -0.5, NaN][(i % w) % 4];
    const sp = stipplePoints(stripes, w, h, { count: 1000, minDist: 1.5, seed: 3 });
    expect(sp.length).toBeGreaterThan(0);
    let onInk = true;
    for (let k = 0; k < sp.length; k += 2) {
      onInk &&= stripes[Math.floor(sp[k + 1]) * w + Math.floor(sp[k])] > 0;
    }
    expect(onInk).toBe(true);
    expect(stipplePoints(new Float32Array(w * h), w, h, { count: 100 })).toHaveLength(0);
  });

  it('左半 ink 0.85、右半 0.15：左半点数 ≥ 右半的 3 倍', () => {
    const w = 240;
    const h = 160;
    const ink = halfInk(w, h, 0.85, 0.15);
    for (const seed of [1, 2, 3]) {
      const pts = stipplePoints(ink, w, h, { count: 1200, minDist: 1.5, seed });
      expect(pts.length / 2).toBe(1200);
      let left = 0;
      let right = 0;
      for (let k = 0; k < pts.length; k += 2) {
        if (pts[k] < w / 2) left++;
        else right++;
      }
      expect(left, `seed ${seed}：左 ${left} / 右 ${right}`).toBeGreaterThanOrEqual(right * 3);
    }
  });

  it('空间塞满时按尝试上限结束，不死循环', () => {
    const w = 60;
    const h = 60;
    const ink = new Float32Array(w * h).fill(1);
    const t0 = performance.now();
    const pts = stipplePoints(ink, w, h, { count: 100000, minDist: 3, seed: 1 });
    expect(performance.now() - t0).toBeLessThan(1000);
    expect(pts.length / 2).toBeLessThan(100000);
    expect(minPairDistance(pts)).toBeGreaterThanOrEqual(3 - 1e-5);
  });

  it('性能：600×600、count 20000、minDist 1.5 单次 ≤ 150ms', () => {
    const w = 600;
    const h = 600;
    const ink = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) ink[y * w + x] = x / (w - 1);
    stipplePoints(ink, w, h, { count: 20000, minDist: 1.5, seed: 9 });
    const t0 = performance.now();
    const pts = stipplePoints(ink, w, h, { count: 20000, minDist: 1.5, seed: 1 });
    const ms = performance.now() - t0;
    expect(ms, `耗时 ${ms.toFixed(1)}ms`).toBeLessThanOrEqual(150);
    expect(pts.length / 2).toBe(20000);
    expect(minPairDistance(pts)).toBeGreaterThanOrEqual(1.5 - 1e-5);
  });
});

describe('rgbToCmyk', () => {
  it('白为全 0，黑为 k = 1', () => {
    expect(rgbToCmyk(255, 255, 255)).toEqual([0, 0, 0, 0]);
    const black = rgbToCmyk(0, 0, 0);
    expect(black[3]).toBe(1);
    expect(black).toEqual([0, 0, 0, 1]);
  });

  it('纯色、灰阶与随机 RGB 反算回 RGB 每通道误差 ≤ 2，各分量在 [0, 1]', () => {
    const rand = mulberry32(8);
    const cases: Rgb[] = [
      [255, 0, 0],
      [0, 255, 0],
      [0, 0, 255],
      [0, 255, 255],
      [255, 0, 255],
      [255, 255, 0],
      [1, 1, 1],
      [64, 64, 64],
      [128, 128, 128],
      [254, 254, 254],
    ];
    for (let i = 0; i < 500; i++) {
      cases.push([Math.floor(rand() * 256), Math.floor(rand() * 256), Math.floor(rand() * 256)]);
    }
    for (const rgb of cases) {
      const [c, m, y, k] = rgbToCmyk(...rgb);
      expect([c, m, y, k].every((v) => v >= 0 && v <= 1)).toBe(true);
      const back = [c, m, y].map((v) => 255 * (1 - v) * (1 - k));
      back.forEach((v, ch) => expect(Math.abs(v - rgb[ch]), `${rgb}`).toBeLessThanOrEqual(2));
    }
    // 灰阶全部落在 K 上
    const [c, m, y, k] = rgbToCmyk(128, 128, 128);
    expect([c, m, y]).toEqual([0, 0, 0]);
    expect(k).toBeCloseTo(1 - 128 / 255, 12);
  });
});

describe('rotatedGrid / hexCenters', () => {
  it('rotatedGrid 各角度：无重复、格距为 pitch、无空洞、四边外有外延点、远点已裁掉', () => {
    for (const [w, h, pitch] of [
      [120, 80, 7],
      [53, 97, 6.5],
    ]) {
      for (const angle of [0, 15, 45, 75]) {
        const centers = rotatedGrid(w, h, pitch, angle);
        expect(rotatedGrid(w, h, pitch, angle)).toEqual(centers);
        expectLattice(centers, w, h, pitch, pitch * Math.SQRT1_2);
        const pad = pitch * 2 + 1e-3;
        let trimmed = true;
        for (let k = 0; k < centers.length; k += 2) {
          trimmed &&=
            centers[k] >= -pad &&
            centers[k] <= w + pad &&
            centers[k + 1] >= -pad &&
            centers[k + 1] <= h + pad;
        }
        expect(trimmed).toBe(true);
      }
    }
    expect(() => rotatedGrid(10, 10, 0, 0)).toThrow(RangeError);
  });

  it('hexCenters 尖角朝上 / 平边朝上：无重复、相邻中心距 √3·size、无空洞、四边外有外延点', () => {
    for (const [w, h, size] of [
      [120, 80, 6],
      [61, 43, 5.3],
    ]) {
      for (const pointy of [true, false]) {
        const centers = hexCenters(w, h, size, pointy);
        expect(hexCenters(w, h, size, pointy)).toEqual(centers);
        expectLattice(centers, w, h, Math.sqrt(3) * size, size);
      }
    }
    expect(hexCenters(30, 20, 4)).toEqual(hexCenters(30, 20, 4, true));
    expect(() => hexCenters(10, 10, -1)).toThrow(RangeError);
  });
});

describe('blurScalarField', () => {
  it('radius = 0 原值拷贝成新数组；同输入两次逐字节相同，不改写入参', () => {
    const w = 37;
    const h = 23;
    const rand = mulberry32(31);
    const field = Float32Array.from({ length: w * h }, () => rand());
    const copy = field.slice();
    const same = blurScalarField(field, w, h, 0);
    expect(same).toBeInstanceOf(Float32Array);
    expect(same).not.toBe(field);
    expect(same).toEqual(field);
    for (const radius of [0.4, 2.5, 6]) {
      const out = blurScalarField(field, w, h, radius);
      expect(out.length).toBe(w * h);
      expect(blurScalarField(field, w, h, radius)).toEqual(out);
    }
    expect(field).toEqual(copy);
  });

  it('常数场平滑后各点不变，随机场的结果落在原值域内（含小数与超大半径）', () => {
    const w = 30;
    const h = 20;
    const flat = new Float32Array(w * h).fill(0.37);
    const rand = mulberry32(5);
    const noisy = Float32Array.from({ length: w * h }, () => rand());
    for (const radius of [0.3, 1, 2.5, 7.75, 100]) {
      const out = blurScalarField(flat, w, h, radius);
      expect(out.every((v) => Math.abs(v - 0.37) < 1e-6)).toBe(true);
      const sm = blurScalarField(noisy, w, h, radius);
      expect(sm.every((v) => v >= 0 && v <= 1)).toBe(true);
    }
  });

  it('中心单点脉冲：总和守恒、从中心向外单调不增、上下左右对称', () => {
    const w = 41;
    const h = 41;
    const c = 20;
    const impulse = new Float32Array(w * h);
    impulse[c * w + c] = 1;
    for (const radius of [0.6, 1, 2, 3.7]) {
      const out = blurScalarField(impulse, w, h, radius);
      const sum = out.reduce((s, v) => s + v, 0);
      expect(Math.abs(sum - 1), `radius ${radius}`).toBeLessThan(1e-4);
      let monotone = true;
      let symmetric = true;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const v = out[y * w + x];
          if (x !== c) monotone &&= v <= out[y * w + x - Math.sign(x - c)];
          if (y !== c) monotone &&= v <= out[(y - Math.sign(y - c)) * w + x];
          symmetric &&= v === out[y * w + (2 * c - x)] && v === out[(2 * c - y) * w + x];
        }
      }
      expect(monotone, `radius ${radius}`).toBe(true);
      expect(symmetric, `radius ${radius}`).toBe(true);
      expect(out[c * w + c]).toBeGreaterThan(out[c * w + c + 1]);
    }
  });

  it('边界按坐标钳位：线性斜坡内部保持不变，最左列被钳位的 0 拉高', () => {
    const w = 40;
    const h = 5;
    const ramp = Float32Array.from({ length: w * h }, (_, i) => i % w);
    const out = blurScalarField(ramp, w, h, 2);
    for (let x = 7; x <= w - 8; x++) expect(Math.abs(out[2 * w + x] - x)).toBeLessThan(1e-4);
    expect(out[2 * w]).toBeGreaterThan(0);
    expect(out[2 * w]).toBeLessThan(1);
    expect(out[3 * w - 1]).toBeLessThan(w - 1);
  });

  it('w、h 不是正数或 radius 为负 / NaN 抛 RangeError', () => {
    const field = new Float32Array(16);
    expect(() => blurScalarField(field, 0, 4, 1)).toThrow(RangeError);
    expect(() => blurScalarField(field, 4, -1, 1)).toThrow(RangeError);
    expect(() => blurScalarField(field, 4, 4, -0.1)).toThrow(RangeError);
    expect(() => blurScalarField(field, 4, 4, NaN)).toThrow(RangeError);
  });
});

describe('sobelField', () => {
  it('常数场 mag 与切向量全 0；同输入两次相同，不改写入参；w、h 非正返回空数组', () => {
    const w = 24;
    const h = 16;
    const flat = new Float32Array(w * h).fill(0.6);
    const copy = flat.slice();
    const res = sobelField(flat, w, h);
    for (const key of ['mag', 'tx', 'ty'] as const) {
      expect(res[key]).toBeInstanceOf(Float32Array);
      expect(res[key].length).toBe(w * h);
      expect(res[key].every((v) => v === 0)).toBe(true);
    }
    const bump = gaussBump(w, h, 11.3, 7.8, 4);
    expect(sobelField(bump, w, h)).toEqual(sobelField(bump, w, h));
    expect(flat).toEqual(copy);
    expect(sobelField(flat, 0, h).mag).toHaveLength(0);
  });

  it('左暗右亮的水平渐变：内部 mag > 0，切向量竖直（|ty| > 0.99、|tx| < 0.01）', () => {
    const w = 32;
    const h = 16;
    const ramp = Float32Array.from({ length: w * h }, (_, i) => (i % w) / (w - 1));
    const { mag, tx, ty } = sobelField(ramp, w, h);
    for (let y = 0; y < h; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        expect(mag[i]).toBeGreaterThan(0);
        expect(mag[i]).toBeCloseTo(2 / (w - 1), 6);
        expect(Math.abs(ty[i])).toBeGreaterThan(0.99);
        expect(Math.abs(tx[i])).toBeLessThan(0.01);
      }
    }
  });

  it('0..1 阶跃边缘 mag ≥ 0.5，斜向阶跃也不超过 1', () => {
    const w = 20;
    const h = 12;
    const step = Float32Array.from({ length: w * h }, (_, i) => (i % w < w / 2 ? 0 : 1));
    const { mag } = sobelField(step, w, h);
    for (let y = 0; y < h; y++) {
      expect(mag[y * w + w / 2 - 1]).toBeGreaterThanOrEqual(0.5);
      expect(mag[y * w + w / 2]).toBeGreaterThanOrEqual(0.5);
      expect(mag[y * w + 2]).toBe(0);
    }
    const diag = Float32Array.from({ length: w * h }, (_, i) =>
      (i % w) + Math.floor(i / w) > 14 ? 1 : 0,
    );
    const d = sobelField(diag, w, h).mag;
    expect(d.every((v) => v >= 0 && v <= 1)).toBe(true);
    expect(Math.max(...d)).toBeGreaterThanOrEqual(0.5);
  });

  it('圆形亮斑边界：切向量为单位长度，与圆心径向近乎垂直', () => {
    const w = 64;
    const h = 64;
    const c = 31.5;
    const disk = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        disk[y * w + x] = 1 / (1 + Math.exp((Math.hypot(x - c, y - c) - 16) / 1.5));
      }
    }
    const { mag, tx, ty } = sobelField(disk, w, h);
    let edge = 0;
    let worst = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (mag[i] < 0.05) continue;
        edge++;
        expect(Math.abs(Math.hypot(tx[i], ty[i]) - 1)).toBeLessThan(1e-5);
        const r = Math.hypot(x - c, y - c);
        worst = Math.max(worst, Math.abs((tx[i] * (x - c) + ty[i] * (y - c)) / r));
      }
    }
    expect(edge).toBeGreaterThan(200);
    expect(worst).toBeLessThan(0.05);
  });
});

describe('marchingContours', () => {
  /** 端点键 "x,y" → 出现次数；相邻格的交点逐位相同，闭合曲线上每个端点恰好出现两次 */
  function endpointDegrees(segs: Float32Array): Map<string, number> {
    const deg = new Map<string, number>();
    for (let k = 0; k < segs.length; k += 2) {
      const key = `${segs[k]},${segs[k + 1]}`;
      deg.set(key, (deg.get(key) ?? 0) + 1);
    }
    return deg;
  }

  /** 线段经共享端点连成的分量个数 */
  function components(segs: Float32Array): number {
    const parent = Array.from({ length: segs.length / 4 }, (_, i) => i);
    const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
    const owner = new Map<string, number>();
    for (let k = 0; k < segs.length; k += 2) {
      const key = `${segs[k]},${segs[k + 1]}`;
      const s = k >> 2;
      const o = owner.get(key);
      if (o === undefined) owner.set(key, s);
      else parent[find(s)] = find(o);
    }
    return parent.filter((_, i) => find(i) === i).length;
  }

  /** 坐标落在 [0, w-1] × [0, h-1]、无 NaN、长度为 4 的倍数、没有两端重合的线段 */
  function expectSegments(segs: Float32Array, w: number, h: number) {
    expect(segs).toBeInstanceOf(Float32Array);
    expect(segs.length % 4).toBe(0);
    let ok = true;
    for (let k = 0; k < segs.length; k += 2) {
      ok &&= segs[k] >= 0 && segs[k] <= w - 1 && segs[k + 1] >= 0 && segs[k + 1] <= h - 1;
    }
    for (let k = 0; k < segs.length; k += 4) {
      ok &&= segs[k] !== segs[k + 2] || segs[k + 1] !== segs[k + 3];
    }
    expect(ok).toBe(true);
  }

  it('中心高斯凸起：每层一条闭合曲线，半径与解析值一致；确定且不改写入参', () => {
    const w = 64;
    const h = 48;
    const sigma = 9;
    const field = gaussBump(w, h, 31.5, 23.5, sigma);
    const copy = field.slice();
    const levels = [0.2, 0.4, 0.6, 0.8];
    const res = marchingContours(field, w, h, levels);
    expect(res).toHaveLength(levels.length);
    expect(marchingContours(field, w, h, levels)).toEqual(res);
    expect(field).toEqual(copy);
    expect(levels).toEqual([0.2, 0.4, 0.6, 0.8]);
    res.forEach((segs, k) => {
      expectSegments(segs, w, h);
      expect(segs.length).toBeGreaterThan(0);
      expect([...endpointDegrees(segs).values()].every((d) => d === 2)).toBe(true);
      expect(components(segs)).toBe(1);
      const radius = sigma * Math.sqrt(-2 * Math.log(levels[k]));
      for (let i = 0; i < segs.length; i += 2) {
        expect(Math.abs(Math.hypot(segs[i] - 31.5, segs[i + 1] - 23.5) - radius)).toBeLessThan(0.1);
      }
    });
  });

  it('阈值超出极值返回空 Float32Array；w、h 小于 2 时返回等长的空数组', () => {
    const w = 20;
    const h = 10;
    const field = gaussBump(w, h, 9, 4, 3);
    const max = Math.max(...field);
    const min = Math.min(...field);
    const res = marchingContours(field, w, h, [max + 0.01, min - 0.01, NaN]);
    expect(res).toHaveLength(3);
    for (const segs of res) {
      expect(segs).toBeInstanceOf(Float32Array);
      expect(segs).toHaveLength(0);
    }
    expect(marchingContours(field, w, h, [])).toEqual([]);
    for (const [ww, hh] of [
      [5, 1],
      [1, 5],
      [0, 0],
    ]) {
      const tiny = marchingContours(new Float32Array(5), ww, hh, Float64Array.of(0.5, 0.2));
      expect(tiny).toHaveLength(2);
      expect(tiny.every((s) => s instanceof Float32Array && s.length === 0)).toBe(true);
    }
  });

  it('鞍点按四角均值消歧：均值算高时两个高角连通，否则两个高角各自围起', () => {
    // 左上、右下为 1：均值 0.5，阈值 0.5 时均值算高，切掉两个低角
    expect(marchingContours([1, 0, 0, 1], 2, 2, [0.5])[0]).toEqual(
      Float32Array.of(0.5, 0, 1, 0.5, 0.5, 1, 0, 0.5),
    );
    expect(marchingContours([1, 0, 0, 1], 2, 2, [0.6])[0]).toEqual(
      Float32Array.of(0, 0.4, 0.4, 0, 1, 0.6, 0.6, 1),
    );
    // 右上、左下为 1
    expect(marchingContours([0, 1, 1, 0], 2, 2, [0.5])[0]).toEqual(
      Float32Array.of(0, 0.5, 0.5, 0, 1, 0.5, 0.5, 1),
    );
    expect(marchingContours([0, 1, 1, 0], 2, 2, [0.6])[0]).toEqual(
      Float32Array.of(0.6, 0, 1, 0.4, 0.4, 1, 0, 0.6),
    );
  });

  it('棋盘格全是鞍点：不越界、不交叉，内部端点恰好接两条线段，只在边框上断开', () => {
    const w = 7;
    const h = 5;
    const board = Float32Array.from({ length: w * h }, (_, i) => ((i % w) + Math.floor(i / w)) % 2);
    for (const lv of [0.3, 0.5, 0.7]) {
      const [segs] = marchingContours(board, w, h, [lv]);
      expectSegments(segs, w, h);
      expect(segs.length / 4).toBe((w - 1) * (h - 1) * 2);
      for (const [key, d] of endpointDegrees(segs)) {
        const [x, y] = key.split(',').map(Number);
        const inner = x > 0 && x < w - 1 && y > 0 && y < h - 1;
        expect(d, `${lv} @ ${key}`).toBe(inner ? 2 : 1);
      }
    }
  });

  it('性能：240×135 标量场提取 20 层单次 ≤ 25ms', () => {
    const w = 240;
    const h = 135;
    const field = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        field[y * w + x] =
          0.5 + 0.25 * Math.sin(x * 0.07) * Math.cos(y * 0.09) + 0.2 * Math.sin((x + y) * 0.031);
      }
    }
    const levels = Array.from({ length: 20 }, (_, i) => 0.1 + i * 0.04);
    marchingContours(field, w, h, levels);
    const t0 = performance.now();
    const res = marchingContours(field, w, h, levels);
    const ms = performance.now() - t0;
    expect(ms, `耗时 ${ms.toFixed(1)}ms`).toBeLessThanOrEqual(25);
    expect(res.every((segs) => segs.length > 0)).toBe(true);
  });
});

describe('delaunayTriangulate', () => {
  /** 交错坐标的凸包面积（单调链） */
  function hullArea(pts: ArrayLike<number>): number {
    const n = pts.length / 2;
    const order = Array.from({ length: n }, (_, i) => i).sort(
      (a, b) => pts[a * 2] - pts[b * 2] || pts[a * 2 + 1] - pts[b * 2 + 1],
    );
    const turn = (o: number, a: number, b: number) =>
      (pts[a * 2] - pts[o * 2]) * (pts[b * 2 + 1] - pts[o * 2 + 1]) -
      (pts[a * 2 + 1] - pts[o * 2 + 1]) * (pts[b * 2] - pts[o * 2]);
    const chain = (list: number[]) => {
      const out: number[] = [];
      for (const i of list) {
        while (out.length >= 2 && turn(out[out.length - 2], out[out.length - 1], i) <= 0) out.pop();
        out.push(i);
      }
      return out.slice(0, -1);
    };
    const hull = [...chain(order), ...chain([...order].reverse())];
    let sum = 0;
    hull.forEach((i, k) => {
      const j = hull[(k + 1) % hull.length];
      sum += pts[i * 2] * pts[j * 2 + 1] - pts[j * 2] * pts[i * 2 + 1];
    });
    return sum / 2;
  }

  /** 逐个三角形检查：下标合法、有向面积 > 0、有向边不重复（无重叠）；返回面积和 */
  function expectMesh(pts: ArrayLike<number>, tri: Uint32Array): number {
    expect(tri).toBeInstanceOf(Uint32Array);
    expect(tri.length % 3).toBe(0);
    const n = Math.floor(pts.length / 2);
    const edges = new Set<number>();
    let area = 0;
    let ok = true;
    for (let t = 0; t < tri.length; t += 3) {
      const [i0, i1, i2] = [tri[t], tri[t + 1], tri[t + 2]];
      ok &&= i0 < n && i1 < n && i2 < n;
      const [x0, y0, x1, y1, x2, y2] = [
        i0 * 2,
        i0 * 2 + 1,
        i1 * 2,
        i1 * 2 + 1,
        i2 * 2,
        i2 * 2 + 1,
      ].map((k) => pts[k]);
      const a = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0);
      ok &&= a > 0;
      area += a / 2;
      for (const [u, v] of [
        [i0, i1],
        [i1, i2],
        [i2, i0],
      ]) {
        ok &&= !edges.has(u * n + v);
        edges.add(u * n + v);
      }
    }
    expect(ok).toBe(true);
    return area;
  }

  /** 空外接圆：points 里不在三角形上的点到外接圆心的距离平方 ≥ r²·(1 - 1e-5) */
  function expectEmptyCircles(pts: ArrayLike<number>, tri: Uint32Array, only?: Set<number>) {
    const n = Math.floor(pts.length / 2);
    let worst = 0;
    for (let t = 0; t < tri.length; t += 3) {
      const [a, b, c] = [tri[t], tri[t + 1], tri[t + 2]];
      const ax = pts[a * 2];
      const ay = pts[a * 2 + 1];
      const bx = pts[b * 2] - ax;
      const by = pts[b * 2 + 1] - ay;
      const cx = pts[c * 2] - ax;
      const cy = pts[c * 2 + 1] - ay;
      const d = 2 * (bx * cy - by * cx);
      const ux = (cy * (bx * bx + by * by) - by * (cx * cx + cy * cy)) / d;
      const uy = (bx * (cx * cx + cy * cy) - cx * (bx * bx + by * by)) / d;
      const r2 = ux * ux + uy * uy;
      for (let j = 0; j < n; j++) {
        if (j === a || j === b || j === c || (only && !only.has(j))) continue;
        const dx = pts[j * 2] - ax - ux;
        const dy = pts[j * 2 + 1] - ay - uy;
        worst = Math.max(worst, 1 - (dx * dx + dy * dy) / r2);
      }
    }
    expect(worst).toBeLessThanOrEqual(1e-5);
  }

  it('少于 3 个有效点、全部共线或全部重合时返回空 Uint32Array', () => {
    for (const pts of [
      [],
      [1, 2, 3, 4],
      [0, 0, 1, 0, 0],
      [0, 0, 1, 1, 2, 2, 3, 3],
      [0, 5, 2, 5, 7, 5, 9, 5],
      [4, 0, 4, 3, 4, -8],
      [3, 3, 3, 3, 3, 3, 3, 3],
      [0, 0, NaN, 1, 1, 0],
    ]) {
      const tri = delaunayTriangulate(pts);
      expect(tri, JSON.stringify(pts)).toBeInstanceOf(Uint32Array);
      expect(tri, JSON.stringify(pts)).toHaveLength(0);
    }
  });

  it('正方形 4 角剖分为 2 个三角形、面积和等于正方形；非有限坐标的点被跳过', () => {
    const square = Float32Array.of(0, 0, 10, 0, 10, 10, 0, 10);
    const tri = delaunayTriangulate(square);
    expect(tri).toHaveLength(6);
    expect(expectMesh(square, tri)).toBe(100);
    expect(new Set(tri)).toEqual(new Set([0, 1, 2, 3]));
    const holes = [0, 0, NaN, NaN, 10, 0, 10, 10, Infinity, 3, 0, 10];
    const t2 = delaunayTriangulate(holes);
    expect(t2).toHaveLength(6);
    expect(expectMesh(holes, t2)).toBe(100);
    expect(new Set(t2)).toEqual(new Set([0, 2, 3, 5]));
  });

  it('伪随机 800 点：全部逆时针、空外接圆、无重叠且恰好铺满凸包；确定且不改写入参', () => {
    const pts = randomPoints(800, 400, 300, 2024);
    const copy = pts.slice();
    const tri = delaunayTriangulate(pts);
    expect(delaunayTriangulate(pts)).toEqual(tri);
    expect(pts).toEqual(copy);
    expect(tri.length / 3).toBeGreaterThan(1500);
    const area = expectMesh(pts, tri);
    expect(Math.abs(area - hullArea(pts)) / area).toBeLessThan(1e-9);
    expectEmptyCircles(pts, tri);
    expect(new Set(tri).size).toBe(800);
  });

  it('含重合与极近点的正交网格：稳健去重，无零面积三角形，仍铺满凸包', () => {
    const coords: number[] = [];
    for (let y = 0; y <= 10; y++) for (let x = 0; x <= 14; x++) coords.push(x * 10, y * 10);
    const grid = coords.length / 2;
    // 20 个原样重复点、2 个与网格点相距 1e-6 且排序在后的极近点（应被合并），
    // 以及一对相距 1e-3 的近点（都应保留）
    for (let i = 0; i < 20; i++) coords.push(coords[i * 6], coords[i * 6 + 1]);
    coords.push(50 + 1e-6, 50, 50, 50 + 1e-6, 33.3, 44.4, 33.3 + 1e-3, 44.4);
    const tri = delaunayTriangulate(coords);
    expect(expectMesh(coords, tri)).toBeCloseTo(14000, 6);
    const used = new Set(tri);
    for (let i = grid; i < grid + 22; i++) expect(used.has(i), `重复点 ${i}`).toBe(false);
    expect(used.has(grid + 22) && used.has(grid + 23)).toBe(true);
    expect(used.size).toBe(grid + 2);
    expectEmptyCircles(coords, tri, used);
  });

  it('性能：伪随机 800 点与 1600 点单次各 ≤ 60ms', () => {
    for (const n of [800, 1600]) {
      const pts = randomPoints(n, 640, 360, n);
      delaunayTriangulate(pts);
      const t0 = performance.now();
      const tri = delaunayTriangulate(pts);
      const ms = performance.now() - t0;
      expect(ms, `${n} 点耗时 ${ms.toFixed(1)}ms`).toBeLessThanOrEqual(60);
      expect(tri.length / 3).toBeGreaterThan(n * 1.8);
    }
  });
});

describe('sortPixelSpans', () => {
  /** 与内核相同的感知亮度 */
  const lumaAt = (img: ArrayLike<number>, i: number) =>
    (0.2126 * img[i * 4] + 0.7152 * img[i * 4 + 1] + 0.0722 * img[i * 4 + 2]) / 255;

  /** 下标为 idx 的像素的 RGBA 键，排序后可比多重集 */
  const keysOf = (img: ArrayLike<number>, idx: number[]) =>
    idx
      .map(
        (i) =>
          img[i * 4] * 16777216 + img[i * 4 + 1] * 65536 + img[i * 4 + 2] * 256 + img[i * 4 + 3],
      )
      .sort((a, b) => a - b);

  /** 第 line 条扫描线上像素的下标，vertical 为真时是第 line 列 */
  const lineOf = (w: number, h: number, vertical: boolean, line: number) =>
    vertical
      ? Array.from({ length: h }, (_, y) => y * w + line)
      : Array.from({ length: w }, (_, x) => line * w + x);

  /** 按灰度依次排开的一行（或一列）不透明像素 */
  function grayLine(values: number[], vertical: boolean) {
    const img = new Uint8ClampedArray(values.length * 4);
    values.forEach((v, i) => img.set([v, v, v, 255], i * 4));
    return { img, w: vertical ? 1 : values.length, h: vertical ? values.length : 1 };
  }

  const grays = (img: Uint8ClampedArray) =>
    Array.from({ length: img.length / 4 }, (_, i) => img[i * 4]);

  it('coverage = 0 逐字节等于原图；同参数两次相同，返回新数组且不改写入参', () => {
    const img = noiseImage(48, 32, 13);
    const copy = img.slice();
    const same = sortPixelSpans(img, 48, 32, { coverage: 0 });
    expect(same).toBeInstanceOf(Uint8ClampedArray);
    expect(same).not.toBe(img);
    expect(same).toEqual(img);
    for (const opts of [{}, { vertical: false, coverage: 0.9, maxSpanRatio: 0.2, phase: 3.7 }]) {
      const out = sortPixelSpans(img, 48, 32, opts);
      expect(out.length).toBe(img.length);
      expect(sortPixelSpans(img, 48, 32, opts)).toEqual(out);
    }
    expect(img).toEqual(copy);
    expect(sortPixelSpans(Uint8Array.from(img), 48, 32, { coverage: 0 })).toEqual(img);
  });

  it('coverage = 1、maxSpanRatio = 1：整列 / 整行亮度单调不减，颜色多重集与原图完全相同', () => {
    const w = 48;
    const h = 32;
    const img = noiseImage(w, h, 29).map((v, i) => (i % 4 === 3 ? 255 : v));
    const all = Array.from({ length: w * h }, (_, i) => i);
    for (const vertical of [true, false]) {
      const out = sortPixelSpans(img, w, h, { vertical, coverage: 1, maxSpanRatio: 1 });
      expect(keysOf(out, all)).toEqual(keysOf(img, all));
      for (let line = 0; line < (vertical ? w : h); line++) {
        const idx = lineOf(w, h, vertical, line);
        expect(keysOf(out, idx)).toEqual(keysOf(img, idx));
        const l = idx.map((i) => lumaAt(out, i));
        expect(l.every((v, k) => k === 0 || v >= l[k - 1])).toBe(true);
      }
    }
  });

  it('alpha < 128 的像素原位保留，把扫描线切成互不干扰的段', () => {
    const w = 40;
    const h = 30;
    const img = noiseImage(w, h, 41);
    for (const vertical of [true, false]) {
      const out = sortPixelSpans(img, w, h, { vertical, coverage: 1, maxSpanRatio: 1 });
      for (let line = 0; line < (vertical ? w : h); line++) {
        const idx = lineOf(w, h, vertical, line);
        let run: number[] = [];
        for (const i of [...idx, -1]) {
          if (i >= 0 && img[i * 4 + 3] >= 128) {
            run.push(i);
            continue;
          }
          if (i >= 0)
            expect(Array.from(out.subarray(i * 4, i * 4 + 4))).toEqual(
              Array.from(img.subarray(i * 4, i * 4 + 4)),
            );
          expect(keysOf(out, run)).toEqual(keysOf(img, run));
          const l = run.map((j) => lumaAt(out, j));
          expect(l.every((v, k) => k === 0 || v >= l[k - 1])).toBe(true);
          run = [];
        }
      }
    }
  });

  it('只有亮度 ≥ 1 - coverage 的像素参与排序，其余原位不动', () => {
    const { img, w, h } = grayLine([200, 30, 220, 180, 10, 150, 140], false);
    const out = sortPixelSpans(img, w, h, { vertical: false, coverage: 0.5 });
    expect(grays(out)).toEqual([200, 30, 180, 220, 10, 140, 150]);
  });

  it('超长段按 (段内序号 + offset) 每满 maxSpan 切一刀，phase 取正小数部分，不超长的段整段排序', () => {
    const values = Array.from({ length: 20 }, (_, i) => 250 - i * 10);
    const pick = (order: number[]) => order.map((i) => values[i]);
    // maxSpan = round(20 × 0.25) = 5；phase 小数部分 0.5 → offset 2，切点在段内序号 3、8、13、18。
    // 相位只用二进制能精确表示的小数：0.4 经正模 ((0.4 % 1) + 1) % 1 后略小于 0.4，会落到 offset 1
    const shifted = pick([2, 1, 0, 7, 6, 5, 4, 3, 12, 11, 10, 9, 8, 17, 16, 15, 14, 13, 19, 18]);
    const plain = pick([4, 3, 2, 1, 0, 9, 8, 7, 6, 5, 14, 13, 12, 11, 10, 19, 18, 17, 16, 15]);
    for (const vertical of [true, false]) {
      const { img, w, h } = grayLine(values, vertical);
      const run = (opts: { maxSpanRatio: number; phase?: number }) =>
        grays(sortPixelSpans(img, w, h, { vertical, coverage: 1, ...opts }));
      expect(run({ maxSpanRatio: 0.25 })).toEqual(plain);
      for (const phase of [0.5, 1.5, -0.5, 7.5]) {
        expect(run({ maxSpanRatio: 0.25, phase }), `phase ${phase}`).toEqual(shifted);
      }
      expect(run({ maxSpanRatio: 1, phase: 0.5 })).toEqual([...values].reverse());
    }
  });

  it('性能：320×180 单次 ≤ 25ms', () => {
    const img = noiseImage(320, 180, 7);
    for (const opts of [{}, { vertical: false, coverage: 1, maxSpanRatio: 1, phase: 0.3 }]) {
      sortPixelSpans(img, 320, 180, opts);
      const t0 = performance.now();
      sortPixelSpans(img, 320, 180, opts);
      const ms = performance.now() - t0;
      expect(ms, `${JSON.stringify(opts)} 耗时 ${ms.toFixed(1)}ms`).toBeLessThanOrEqual(25);
    }
  });
});

describe('内联契约', () => {
  const source = readFileSync(kernelsFile, 'utf8');
  const EXPORTS = [
    'PALETTES',
    'bayerMatrix',
    'blurScalarField',
    'delaunayTriangulate',
    'ditherToPalette',
    'hash2',
    'hexCenters',
    'marchingContours',
    'mulberry32',
    'nearestColor',
    'quantizeMedianCut',
    'rgbToCmyk',
    'rotatedGrid',
    'sobelField',
    'sortPixelSpans',
    'stipplePoints',
  ];

  /** 按顶层 export 切块：从 export 行到列首的 } 或 };，依赖取自正上方的「内部依赖」注释 */
  function exportBlocks() {
    const lines = source.split('\n');
    const blocks = new Map<string, { deps: string[]; code: string }>();
    lines.forEach((line, i) => {
      const name = /^export (?:function|const) (\w+)/.exec(line)?.[1];
      if (!name) return;
      const deps = /^\/\/ 内部依赖：(.+)$/.exec(lines[i - 1] ?? '')?.[1];
      expect(deps, `${name} 正上方缺少「// 内部依赖：」注释`).toBeDefined();
      let end = i;
      while (end < lines.length && !/^\};?$/.test(lines[end])) end++;
      blocks.set(name, {
        deps: deps === '无' ? [] : (deps ?? '').split(/[,，、]\s*/).filter(Boolean),
        code: lines
          .slice(i, end + 1)
          .join('\n')
          .replace(/^export /, ''),
      });
    });
    return blocks;
  }

  it('零外链、零 import、零 DOM、无模块级 let / var，导出齐全', () => {
    expect(source).not.toMatch(/https?:\/\//);
    expect(source).not.toMatch(/^\s*import\b/m);
    expect(source).not.toMatch(/\b(?:document|window|globalThis)\b/);
    expect(source).not.toMatch(/^(?:let|var)\s/m);
    expect(Object.keys(kernels).sort()).toEqual([...EXPORTS].sort());
    expect([...exportBlocks().keys()].sort()).toEqual([...EXPORTS].sort());
  });

  it('每个导出去掉 export、连同注释点名的依赖整段复制后可独立运行，结果与模块一致', () => {
    const blocks = exportBlocks();
    const standalone = (name: string): unknown => {
      const block = blocks.get(name);
      if (!block) throw new Error(`找不到导出 ${name}`);
      const parts = block.deps.map((dep) => {
        const code = blocks.get(dep)?.code;
        if (!code) throw new Error(`${name} 的内部依赖 ${dep} 不是本文件的导出`);
        return code;
      });
      return new Function(`'use strict';\n${[...parts, block.code].join('\n')}\nreturn ${name};`)();
    };
    const img = noiseImage(40, 30, 9);
    const ink = Float32Array.from({ length: 40 * 30 }, (_, i) => (i % 40) / 39);
    const bump = gaussBump(40, 30, 18.4, 13.7, 7);
    const cloud = randomPoints(150, 40, 30, 12);
    const recipes: Record<string, (k: typeof kernels) => unknown> = {
      mulberry32: (k) => Array.from({ length: 8 }, k.mulberry32(7)),
      hash2: (k) => [k.hash2(1, 2, 3), k.hash2(-5, 9), k.hash2(1e6, -1e6, -7)],
      bayerMatrix: (k) => [k.bayerMatrix(2), k.bayerMatrix(4), k.bayerMatrix(8)],
      PALETTES: (k) => k.PALETTES,
      nearestColor: (k) => k.nearestColor(PALETTES.c64, 120, 60, 200),
      quantizeMedianCut: (k) => [
        k.quantizeMedianCut(img, 40, 30, 6),
        k.quantizeMedianCut(img, 40, 30, 9999),
      ],
      ditherToPalette: (k) =>
        ALGOS.flatMap((algo) => [
          k.ditherToPalette(img, 40, 30, PALETTES.riso, { algo }),
          k.ditherToPalette(img, 40, 30, PALETTES.sepia, { algo, bias: -0.1, seed: 3, phase: 2.5 }),
        ]),
      stipplePoints: (k) => k.stipplePoints(ink, 40, 30, { count: 200, minDist: 1.2, seed: 6 }),
      rgbToCmyk: (k) => [k.rgbToCmyk(12, 200, 99), k.rgbToCmyk(0, 0, 0)],
      rotatedGrid: (k) => k.rotatedGrid(50, 30, 5, 22.5),
      hexCenters: (k) => [k.hexCenters(50, 30, 4), k.hexCenters(50, 30, 4, false)],
      blurScalarField: (k) => [
        k.blurScalarField(ink, 40, 30, 0),
        k.blurScalarField(bump, 40, 30, 2.5),
      ],
      sobelField: (k) => k.sobelField(bump, 40, 30),
      marchingContours: (k) => k.marchingContours(bump, 40, 30, [0.2, 0.5, 0.8]),
      delaunayTriangulate: (k) => k.delaunayTriangulate(cloud),
      sortPixelSpans: (k) => [
        k.sortPixelSpans(img, 40, 30),
        k.sortPixelSpans(img, 40, 30, {
          vertical: false,
          coverage: 0.8,
          maxSpanRatio: 0.3,
          phase: 1.7,
        }),
      ],
    };
    expect(Object.keys(recipes).sort()).toEqual([...EXPORTS].sort());
    for (const name of EXPORTS) {
      const copied = { ...kernels, [name]: standalone(name) } as typeof kernels;
      expect(recipes[name](copied), name).toEqual(recipes[name](kernels));
    }
  });
});
