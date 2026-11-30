import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as kernels from '../scripts/templates/ascii-kernels.js';
import {
  PALETTES,
  bayerMatrix,
  ditherToPalette,
  hash2,
  hexCenters,
  mulberry32,
  nearestColor,
  quantizeMedianCut,
  rgbToCmyk,
  rotatedGrid,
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

describe('内联契约', () => {
  const source = readFileSync(kernelsFile, 'utf8');
  const EXPORTS = [
    'PALETTES',
    'bayerMatrix',
    'ditherToPalette',
    'hash2',
    'hexCenters',
    'mulberry32',
    'nearestColor',
    'quantizeMedianCut',
    'rgbToCmyk',
    'rotatedGrid',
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
    };
    expect(Object.keys(recipes).sort()).toEqual([...EXPORTS].sort());
    for (const name of EXPORTS) {
      const copied = { ...kernels, [name]: standalone(name) } as typeof kernels;
      expect(recipes[name](copied), name).toEqual(recipes[name](kernels));
    }
  });
});
