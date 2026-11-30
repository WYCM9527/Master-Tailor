// ASCII 效果分类共用的纯算法内核：可复现随机数与格点哈希、Bayer 阈值矩阵、经典调色板、
// 中位切分量化、调色板抖动、点彩采样、CMYK 分色与网点 / 蜂巢网格。供效果内联复制，不参与站点构建。
//
// 约定（效果 index.html 零依赖，会把这里的函数整段抄进单个 <script>）：
// - 纯函数、零 DOM、零 import、没有模块级可变状态，同样的输入与 seed 输出逐字节相同；
// - 每个导出正上方一行「内部依赖」注释，去掉 export 后连同所列依赖整段复制即可独立运行；
// - 不放未导出的辅助函数，小工具一律写在各函数内部。

// 可复现的伪随机数发生器：seed 取无符号 32 位整数，返回的函数每次调用产出 [0, 1) 的均匀浮点数
// 内部依赖：无
export function mulberry32(seed = 1) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 格点哈希：seed、x、y 依次并入并各做一轮 lowbias32 位混洗，返回 [0, 1)；
// 每轮都充分雪崩，相邻格子之间没有线性条纹
// 内部依赖：无
export function hash2(x, y, seed = 0) {
  let h = (seed | 0) ^ 0x2545f491;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  h = ((h ^ (h >>> 16)) + (x | 0)) | 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  h = ((h ^ (h >>> 16)) + (y | 0)) | 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// n×n 标准递归 Bayer 矩阵（n 取 2、4、8），按行展开为 Float32Array(n*n)；
// 第 k 小的格子值为 (k + 0.5) / (n*n)，全部落在 (0, 1) 内；其他 n 抛 RangeError
// 内部依赖：无
export function bayerMatrix(n) {
  if (n !== 2 && n !== 4 && n !== 8) throw new RangeError('bayerMatrix 只支持 n = 2、4、8');
  // 从 1×1 的 [0] 逐级翻倍：四个象限依次为 4M、4M+2（右上）、4M+3（左下）、4M+1（右下）
  let m = [0];
  for (let s = 1; s < n; s *= 2) {
    const next = new Array(4 * s * s);
    for (let y = 0; y < s; y++) {
      for (let x = 0; x < s; x++) {
        const v = 4 * m[y * s + x];
        next[y * 2 * s + x] = v;
        next[y * 2 * s + x + s] = v + 2;
        next[(y + s) * 2 * s + x] = v + 3;
        next[(y + s) * 2 * s + x + s] = v + 1;
      }
    }
    m = next;
  }
  const out = new Float32Array(n * n);
  for (let i = 0; i < n * n; i++) out[i] = (m[i] + 0.5) / (n * n);
  return out;
}

// 经典调色板，每项为 [r, g, b]（0..255 整数）：灰阶与单色调从暗到亮，机型调色板按官方色号顺序
// 内部依赖：无
export const PALETTES = {
  // 纯黑白
  mono: [
    [0, 0, 0],
    [255, 255, 255],
  ],
  // 四级灰
  gray4: [
    [0, 0, 0],
    [85, 85, 85],
    [170, 170, 170],
    [255, 255, 255],
  ],
  // 经典掌机四级绿
  gameboy: [
    [15, 56, 15],
    [48, 98, 48],
    [139, 172, 15],
    [155, 188, 15],
  ],
  // CGA 调色板 1 高亮版：黑、青、品红、白
  cga: [
    [0, 0, 0],
    [85, 255, 255],
    [255, 85, 255],
    [255, 255, 255],
  ],
  // PICO-8 标准 16 色（色号 0..15）
  pico8: [
    [0, 0, 0],
    [29, 43, 83],
    [126, 37, 83],
    [0, 135, 81],
    [171, 82, 54],
    [95, 87, 79],
    [194, 195, 199],
    [255, 241, 232],
    [255, 0, 77],
    [255, 163, 0],
    [255, 236, 39],
    [0, 228, 54],
    [41, 173, 255],
    [131, 118, 156],
    [255, 119, 168],
    [255, 204, 170],
  ],
  // Commodore 64 的 16 色（Pepto 实测值，色号 0..15）
  c64: [
    [0, 0, 0],
    [255, 255, 255],
    [104, 55, 43],
    [112, 164, 178],
    [111, 61, 134],
    [88, 141, 67],
    [53, 40, 121],
    [184, 199, 111],
    [111, 79, 37],
    [67, 57, 0],
    [154, 103, 89],
    [68, 68, 68],
    [108, 108, 108],
    [154, 210, 132],
    [108, 94, 181],
    [149, 149, 149],
  ],
  // 老照片棕黄：深棕黑到暖米白 8 级
  sepia: [
    [28, 18, 12],
    [58, 38, 24],
    [92, 64, 42],
    [128, 94, 64],
    [162, 126, 90],
    [196, 162, 122],
    [224, 200, 162],
    [246, 234, 210],
  ],
  // 红蓝油印，从暗到亮：深靛蓝墨、亮蓝、朱红、荧光粉红、浅粉、暖纸白
  riso: [
    [30, 38, 86],
    [0, 120, 191],
    [241, 80, 96],
    [255, 72, 176],
    [248, 186, 196],
    [245, 238, 222],
  ],
};

// 调色板里与 (r, g, b) 欧氏距离最近的颜色下标；距离相同取靠前的，空调色板返回 -1
// 内部依赖：无
export function nearestColor(palette, r, g, b) {
  let best = palette.length > 0 ? 0 : -1;
  let bestD = Infinity;
  for (let i = 0; i < palette.length; i++) {
    const c = palette[i];
    const dr = r - c[0];
    const dg = g - c[1];
    const db = b - c[2];
    const d = dr * dr + dg * dg + db * db;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

// 中位切分量化：从 alpha ≥ 128 的像素里提取至多 n 个代表色 [[r, g, b], ...]（整数，按亮度从暗到亮）。
// 先精确统计不同颜色，不超过 n 种时原样返回、绝不补色；否则反复挑误差平方和最大的盒子，
// 沿跨度最大的通道在像素数过半处切开，盒内像素均值即代表色。全透明返回 [[0, 0, 0]]，全程不用随机数。
// 内部依赖：无
export function quantizeMedianCut(rgba, w, h, n) {
  const limit = n >= 1 ? Math.floor(n) : 1;
  const total = w * h;
  // 不透明像素的 24 位颜色键，排序后按段计数，得到每种颜色及其像素数
  const keys = new Uint32Array(total);
  let m = 0;
  for (let i = 0, p = 0; i < total; i++, p += 4) {
    if (rgba[p + 3] >= 128) keys[m++] = (rgba[p] << 16) | (rgba[p + 1] << 8) | rgba[p + 2];
  }
  if (m === 0) return [[0, 0, 0]];
  const sorted = keys.subarray(0, m).sort();
  const cr = new Uint8Array(m);
  const cg = new Uint8Array(m);
  const cb = new Uint8Array(m);
  const cw = new Float64Array(m);
  let d = 0;
  for (let i = 0; i < m;) {
    const key = sorted[i];
    let j = i + 1;
    while (j < m && sorted[j] === key) j++;
    cr[d] = key >>> 16;
    cg[d] = (key >>> 8) & 255;
    cb[d] = key & 255;
    cw[d] = j - i;
    d++;
    i = j;
  }
  // 按整数加权亮度从暗到亮，亮度相同再比 r、g、b，保证顺序唯一
  const byLuma = (a, b) =>
    299 * (a[0] - b[0]) + 587 * (a[1] - b[1]) + 114 * (a[2] - b[2]) ||
    a[0] - b[0] ||
    a[1] - b[1] ||
    a[2] - b[2];
  if (d <= limit) {
    const exact = [];
    for (let i = 0; i < d; i++) exact.push([cr[i], cg[i], cb[i]]);
    return exact.sort(byLuma);
  }
  // 盒子是 idx 里的一段 [s, e)，记录像素数、通道均值、误差平方和与跨度最大的通道
  const idx = new Uint32Array(d);
  for (let i = 0; i < d; i++) idx[i] = i;
  const tmp = new Uint32Array(d);
  const makeBox = (s, e) => {
    let wt = 0;
    let sr = 0;
    let sg = 0;
    let sb = 0;
    let sq = 0;
    let r0 = 255;
    let r1 = 0;
    let g0 = 255;
    let g1 = 0;
    let b0 = 255;
    let b1 = 0;
    for (let i = s; i < e; i++) {
      const c = idx[i];
      const k = cw[c];
      const r = cr[c];
      const g = cg[c];
      const b = cb[c];
      wt += k;
      sr += k * r;
      sg += k * g;
      sb += k * b;
      sq += k * (r * r + g * g + b * b);
      if (r < r0) r0 = r;
      if (r > r1) r1 = r;
      if (g < g0) g0 = g;
      if (g > g1) g1 = g;
      if (b < b0) b0 = b;
      if (b > b1) b1 = b;
    }
    const spanR = r1 - r0;
    const spanG = g1 - g0;
    const spanB = b1 - b0;
    return {
      s,
      e,
      wt,
      mean: [sr / wt, sg / wt, sb / wt],
      axis: spanR >= spanG && spanR >= spanB ? 0 : spanG >= spanB ? 1 : 2,
      sse: sq - (sr * sr + sg * sg + sb * sb) / wt,
    };
  };
  const boxes = [makeBox(0, d)];
  const cnt = new Uint32Array(256);
  const wsum = new Float64Array(256);
  while (boxes.length < limit) {
    let bi = -1;
    for (let i = 0; i < boxes.length; i++) {
      const bx = boxes[i];
      if (bx.e - bx.s > 1 && (bi < 0 || bx.sse > boxes[bi].sse)) bi = i;
    }
    if (bi < 0) break;
    const { s, e, wt, axis } = boxes[bi];
    const ch = axis === 0 ? cr : axis === 1 ? cg : cb;
    // 沿该通道做稳定的计数排序，顺带累计每个取值上的像素数
    cnt.fill(0);
    wsum.fill(0);
    for (let i = s; i < e; i++) {
      const v = ch[idx[i]];
      cnt[v]++;
      wsum[v] += cw[idx[i]];
    }
    for (let v = 0, pos = s; v < 256; v++) {
      const c = cnt[v];
      cnt[v] = pos;
      pos += c;
    }
    for (let i = s; i < e; i++) {
      const c = idx[i];
      tmp[cnt[ch[c]]++] = c;
    }
    idx.set(tmp.subarray(s, e), s);
    // 切点 cut 取像素数过半处的取值，且严格小于盒内最大取值：左盒 ≤ cut、右盒 > cut，两边都不空
    let lo = 0;
    while (wsum[lo] === 0) lo++;
    let hi = 255;
    while (wsum[hi] === 0) hi--;
    let cut = lo;
    for (let v = lo, acc = 0; v < hi; v++) {
      acc += wsum[v];
      cut = v;
      if (acc * 2 >= wt) break;
    }
    let mid = s;
    while (ch[idx[mid]] <= cut) mid++;
    boxes[bi] = makeBox(s, mid);
    boxes.push(makeBox(mid, e));
  }
  return boxes.map((bx) => bx.mean.map(Math.round)).sort(byLuma);
}

// 把图像抖动到调色板，返回 Uint8Array(w*h) 的调色板下标，不改写 rgba。
// algo：floyd（Floyd-Steinberg）/ atkinson 为蛇形扫描误差扩散；bayer（8×8 矩阵）/ noise（格点哈希）/
// lines（4 行一周期的横向细线）为有序阈值，在最近与次近两色之间按投影比例取色，亮的一色总占阈值高的格子。
// bias（-1..1）每通道先加 bias * 255 再夹到 0..255。phase 推进颗粒流动：每加 1，bayer / noise 图案平移
// 一像素，lines 横线下移一行（小数部分平滑过渡）；floyd / atkinson 在 phase 非 0 时按其整数部分给判定
// 阈值加极微小的确定性扰动。phase 为 0 即标准算法。alpha < 128 的像素输出 0，也不参与误差扩散。
// 内部依赖：bayerMatrix, hash2
export function ditherToPalette(rgba, w, h, palette, opts = {}) {
  const { algo = 'floyd', bias = 0, seed = 1, phase = 0 } = opts || {};
  const n = palette.length;
  if (n < 1 || n > 256) throw new RangeError('palette 需要 1..256 种颜色');
  const ordered = algo === 'bayer' || algo === 'noise' || algo === 'lines';
  if (!ordered && algo !== 'floyd' && algo !== 'atkinson') {
    throw new RangeError(`未知的抖动算法：${algo}`);
  }
  const total = w * h;
  const out = new Uint8Array(total);
  const pal = new Float32Array(n * 3);
  for (let k = 0; k < n; k++) {
    pal[k * 3] = palette[k][0];
    pal[k * 3 + 1] = palette[k][1];
    pal[k * 3 + 2] = palette[k][2];
  }
  const add = (bias > 1 ? 1 : bias < -1 ? -1 : bias || 0) * 255;
  const ph = Number.isFinite(phase) ? phase : 0;
  const step = Math.floor(ph);

  if (ordered) {
    const lum = new Float32Array(n);
    for (let k = 0; k < n; k++) {
      lum[k] = 0.299 * pal[k * 3] + 0.587 * pal[k * 3 + 1] + 0.114 * pal[k * 3 + 2];
    }
    const bm = algo === 'bayer' ? bayerMatrix(8) : null;
    // lines 的行内微调制：4 像素一组按位反转顺序 0、2、1、3 依次翻转，半满时隔点亮
    const lx = [0, 2, 1, 3];
    const ox = step;
    const oy = Math.floor(step / 2);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const p = i * 4;
        if (rgba[p + 3] < 128) continue;
        let r = rgba[p] + add;
        let g = rgba[p + 1] + add;
        let b = rgba[p + 2] + add;
        r = r > 0 ? (r < 255 ? r : 255) : 0;
        g = g > 0 ? (g < 255 ? g : 255) : 0;
        b = b > 0 ? (b < 255 ? b : 255) : 0;
        let t;
        if (bm) {
          t = bm[((y - oy) & 7) * 8 + ((x - ox) & 7)];
        } else if (algo === 'noise') {
          t = hash2(x - ox, y - oy, seed);
        } else {
          // 4 行一周期的锯齿阈值叠加行内 4 级微调制：phase 为 0 时 16 个阈值 (k + 0.5) / 16 各占一格
          t = (y + 0.5 - ph) * 0.25 + lx[x & 3] * 0.0625 - 0.09375;
          t -= Math.floor(t);
        }
        // 最近色 i1 与次近色 i2
        let i1 = 0;
        let d1 = Infinity;
        let i2 = 0;
        let d2 = Infinity;
        for (let k = 0, o = 0; k < n; k++, o += 3) {
          const dr = r - pal[o];
          const dg = g - pal[o + 1];
          const db = b - pal[o + 2];
          const dd = dr * dr + dg * dg + db * db;
          if (dd < d1) {
            d2 = d1;
            i2 = i1;
            d1 = dd;
            i1 = k;
          } else if (dd < d2) {
            d2 = dd;
            i2 = k;
          }
        }
        // 像素在 i1 → i2 连线上的投影比例 f 就是取 i2 的概率，期望颜色与原色一致
        const o1 = i1 * 3;
        const o2 = i2 * 3;
        const ex = pal[o2] - pal[o1];
        const ey = pal[o2 + 1] - pal[o1 + 1];
        const ez = pal[o2 + 2] - pal[o1 + 2];
        const len2 = ex * ex + ey * ey + ez * ez;
        let f =
          len2 > 0
            ? ((r - pal[o1]) * ex + (g - pal[o1 + 1]) * ey + (b - pal[o1 + 2]) * ez) / len2
            : 0;
        f = f > 0 ? (f < 1 ? f : 1) : 0;
        if (lum[i2] > lum[i1] || (lum[i2] === lum[i1] && i2 > i1)) out[i] = t >= 1 - f ? i2 : i1;
        else out[i] = t >= f ? i1 : i2;
      }
    }
    return out;
  }

  // 误差扩散核：每 3 个数为 [dx, dy, 权重]，dx 随蛇形扫描方向翻转
  const kern =
    algo === 'floyd'
      ? [1, 0, 7 / 16, -1, 1, 3 / 16, 0, 1, 5 / 16, 1, 1, 1 / 16]
      : [1, 0, 0.125, 2, 0, 0.125, -1, 1, 0.125, 0, 1, 0.125, 1, 1, 0.125, 0, 2, 0.125];
  // 累积值夹在调色板包围盒外扩半个平均色阶以内：调色板够不着的颜色不会让误差无限累积
  let gap = 0;
  for (let k = 0; k < n; k++) {
    let near = Infinity;
    for (let j = 0; j < n; j++) {
      if (j === k) continue;
      const dr = pal[j * 3] - pal[k * 3];
      const dg = pal[j * 3 + 1] - pal[k * 3 + 1];
      const db = pal[j * 3 + 2] - pal[k * 3 + 2];
      near = Math.min(near, dr * dr + dg * dg + db * db);
    }
    if (near < Infinity) gap += Math.sqrt(near);
  }
  const margin = (gap / n / Math.sqrt(3)) * 0.5;
  let loR = Infinity;
  let loG = Infinity;
  let loB = Infinity;
  let hiR = -Infinity;
  let hiG = -Infinity;
  let hiB = -Infinity;
  for (let k = 0; k < n; k++) {
    loR = Math.min(loR, pal[k * 3] - margin);
    loG = Math.min(loG, pal[k * 3 + 1] - margin);
    loB = Math.min(loB, pal[k * 3 + 2] - margin);
    hiR = Math.max(hiR, pal[k * 3] + margin);
    hiG = Math.max(hiG, pal[k * 3 + 1] + margin);
    hiB = Math.max(hiB, pal[k * 3 + 2] + margin);
  }
  const work = new Float32Array(total * 3);
  for (let i = 0, p = 0, q = 0; i < total; i++, p += 4, q += 3) {
    const r = rgba[p] + add;
    const g = rgba[p + 1] + add;
    const b = rgba[p + 2] + add;
    work[q] = r > 0 ? (r < 255 ? r : 255) : 0;
    work[q + 1] = g > 0 ? (g < 255 ? g : 255) : 0;
    work[q + 2] = b > 0 ? (b < 255 ? b : 255) : 0;
  }
  const jitter = ph !== 0;
  const js = (Math.imul(seed | 0, 0x2c1b3c6d) ^ Math.imul(step | 0, 0x297a2d39)) | 0;
  for (let y = 0; y < h; y++) {
    const dir = y & 1 ? -1 : 1;
    for (let s = 0; s < w; s++) {
      const x = dir > 0 ? s : w - 1 - s;
      const i = y * w + x;
      if (rgba[i * 4 + 3] < 128) continue;
      const q = i * 3;
      let r = work[q];
      let g = work[q + 1];
      let b = work[q + 2];
      r = r < loR ? loR : r > hiR ? hiR : r;
      g = g < loG ? loG : g > hiG ? hiG : g;
      b = b < loB ? loB : b > hiB ? hiB : b;
      // 只扰动判定，误差仍按原值计算，所以平均亮度不受影响
      const jv = jitter ? (hash2(x, y, js) - 0.5) * 3 : 0;
      let best = 0;
      let bd = Infinity;
      for (let k = 0, o = 0; k < n; k++, o += 3) {
        const dr = r + jv - pal[o];
        const dg = g + jv - pal[o + 1];
        const db = b + jv - pal[o + 2];
        const dd = dr * dr + dg * dg + db * db;
        if (dd < bd) {
          bd = dd;
          best = k;
        }
      }
      out[i] = best;
      const o = best * 3;
      const er = r - pal[o];
      const eg = g - pal[o + 1];
      const eb = b - pal[o + 2];
      for (let t = 0; t < kern.length; t += 3) {
        const nx = x + kern[t] * dir;
        const ny = y + kern[t + 1];
        if (nx < 0 || nx >= w || ny >= h) continue;
        const nq = (ny * w + nx) * 3;
        const kw = kern[t + 2];
        work[nq] += er * kw;
        work[nq + 1] += eg * kw;
        work[nq + 2] += eb * kw;
      }
    }
  }
  return out;
}

// 点彩采样：按落墨浓度 ink（Float32Array(w*h)，0..1，1 落墨最多）在 [0, w) × [0, h) 内取至多 count 个点，
// 返回交错坐标 Float32Array [x0, y0, x1, y1, ...]。按 ink 的累积分布做重要性采样（ink ≤ 0 处绝不落点），
// 边长不小于 minDist 的网格查 3×3 邻格，保证任意两点距离不小于 minDist。候选被拒时在所选像素的
// 3×3 像素邻域内补试 3 次，减轻浓区先饱和造成的浓淡比例失衡。总尝试次数有上限，
// 连续 500 次落选视为塞满，提前结束。
// 内部依赖：mulberry32
export function stipplePoints(ink, w, h, opts = {}) {
  const { count = 2000, minDist = 2.5, seed = 1 } = opts || {};
  const total = w * h;
  const want = count >= 1 ? Math.floor(count) : 0;
  if (want === 0 || !(total > 0)) return new Float32Array(0);
  const cdf = new Float64Array(total);
  let sum = 0;
  for (let i = 0; i < total; i++) {
    const v = ink[i];
    if (v > 0) sum += v < 1 ? v : 1;
    cdf[i] = sum;
  }
  if (!(sum > 0)) return new Float32Array(0);
  const md = minDist > 0 ? minDist : 0;
  const md2 = md * md;
  // 圆盘堆积密度上界：再多的点也放不进去，按它封顶分配
  const cap = md > 0 ? Math.min(want, Math.ceil((1.155 * (w + md) * (h + md)) / md2) + 16) : want;
  // 格子边长不小于 minDist，邻域只需查 3×3；minDist 极小时放大格子，格子总数封顶约 400 万
  const cell = md > 0 ? Math.max(md, Math.sqrt(total / 4194304)) : 1;
  const gw = md > 0 ? Math.ceil(w / cell) : 0;
  const gh = md > 0 ? Math.ceil(h / cell) : 0;
  const head = new Int32Array(gw * gh).fill(-1);
  const next = new Int32Array(cap);
  const pts = new Float32Array(cap * 2);
  const rand = mulberry32(seed);
  const maxTry = cap * 8 + 1000;
  let k = 0;
  let fails = 0;
  for (let tries = 0; k < cap && tries < maxTry && fails < 500; tries++) {
    // 在累积分布上二分出第一个累计值超过 u 的像素，ink 为 0 的像素累计值不增长，永远选不中
    const u = rand() * sum;
    let lo = 0;
    let hi = total - 1;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (cdf[mid] > u) hi = mid;
      else lo = mid + 1;
    }
    const px = lo % w;
    const py = (lo - px) / w;
    fails++;
    for (let r = 0; r < 4; r++) {
      // 先取 float32 精度再判距离，存进结果的坐标与判定时完全一致
      const x = Math.fround(r === 0 ? px + rand() : px - 1 + rand() * 3);
      const y = Math.fround(r === 0 ? py + rand() : py - 1 + rand() * 3);
      if (x < 0 || y < 0 || x >= w || y >= h) continue;
      if (r > 0 && !(ink[Math.floor(y) * w + Math.floor(x)] > 0)) continue;
      if (md > 0) {
        const gx = Math.min(gw - 1, Math.floor(x / cell));
        const gy = Math.min(gh - 1, Math.floor(y / cell));
        let ok = true;
        scan: for (let cy = Math.max(0, gy - 1); cy <= Math.min(gh - 1, gy + 1); cy++) {
          for (let cx = Math.max(0, gx - 1); cx <= Math.min(gw - 1, gx + 1); cx++) {
            for (let j = head[cy * gw + cx]; j >= 0; j = next[j]) {
              const dx = pts[j * 2] - x;
              const dy = pts[j * 2 + 1] - y;
              if (dx * dx + dy * dy < md2) {
                ok = false;
                break scan;
              }
            }
          }
        }
        if (!ok) continue;
        const g = gy * gw + gx;
        next[k] = head[g];
        head[g] = k;
      }
      pts[k * 2] = x;
      pts[k * 2 + 1] = y;
      k++;
      fails = 0;
      break;
    }
  }
  return pts.slice(0, k * 2);
}

// RGB（0..255）转 CMYK（0..1），带底色去除：K = 1 - max(r, g, b)，C、M、Y 再按 1 - K 归一；
// 纯黑返回 [0, 0, 0, 1]。反算 RGB = 255 * (1 - C) * (1 - K)
// 内部依赖：无
export function rgbToCmyk(r, g, b) {
  const r1 = r > 0 ? (r < 255 ? r / 255 : 1) : 0;
  const g1 = g > 0 ? (g < 255 ? g / 255 : 1) : 0;
  const b1 = b > 0 ? (b < 255 ? b / 255 : 1) : 0;
  const max = Math.max(r1, g1, b1);
  const k = 1 - max;
  if (k >= 1 - 1e-9) return [0, 0, 0, 1];
  return [(max - r1) / max, (max - g1) / max, (max - b1) / max, k];
}

// 旋转网格的网点中心：以画面中心为原点、步长 pitch、旋转 angleDeg 度的正交格点，
// 返回 Float32Array [x0, y0, ...]。画面四角投影到格点坐标取包围盒、四周外扩 1.5 格，
// 再裁掉 [-2p, w+2p] × [-2p, h+2p] 之外的远点：[0, w] × [0, h] 内任一点到最近中心
// 不超过 pitch * √½，四边外各多出至少一格
// 内部依赖：无
export function rotatedGrid(w, h, pitch, angleDeg) {
  if (!(pitch > 0) || !Number.isFinite(pitch)) {
    throw new RangeError('rotatedGrid 的 pitch 必须是正数');
  }
  const a = ((angleDeg || 0) * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const cx = w / 2;
  const cy = h / 2;
  // 格点 (i, j) 位于 中心 + pitch * (i * (cos, sin) + j * (-sin, cos))
  const eu = (Math.abs(cx * cos) + Math.abs(cy * sin)) / pitch + 1.5;
  const ev = (Math.abs(cx * sin) + Math.abs(cy * cos)) / pitch + 1.5;
  const i0 = Math.floor(-eu);
  const i1 = Math.ceil(eu);
  const j0 = Math.floor(-ev);
  const j1 = Math.ceil(ev);
  const pad = pitch * 2;
  const out = new Float32Array((i1 - i0 + 1) * (j1 - j0 + 1) * 2);
  let k = 0;
  for (let j = j0; j <= j1; j++) {
    for (let i = i0; i <= i1; i++) {
      const x = cx + (i * cos - j * sin) * pitch;
      const y = cy + (i * sin + j * cos) * pitch;
      if (x < -pad || x > w + pad || y < -pad || y > h + pad) continue;
      out[k++] = x;
      out[k++] = y;
    }
  }
  return out.slice(0, k);
}

// 蜂巢格中心（正六边形外接圆半径 size），返回 Float32Array [x0, y0, ...]。
// pointy 为真时尖角朝上：水平步长 √3·size、行距 1.5·size，奇数行右错半格；
// 否则平边朝上：列距 1.5·size、垂直步长 √3·size，奇数列下错半格。
// 从原点起铺满 [0, w] × [0, h] 并四边各外扩一圈，任一点到最近中心不超过 size
// 内部依赖：无
export function hexCenters(w, h, size, pointy = true) {
  if (!(size > 0) || !Number.isFinite(size)) {
    throw new RangeError('hexCenters 的 size 必须是正数');
  }
  const wide = Math.sqrt(3) * size;
  const tight = 1.5 * size;
  const out = [];
  if (pointy) {
    const rows = Math.ceil(h / tight) + 1;
    const cols = Math.ceil(w / wide) + 1;
    for (let r = -1; r <= rows; r++) {
      const off = r & 1 ? wide / 2 : 0;
      for (let c = -1; c <= cols; c++) out.push(c * wide + off, r * tight);
    }
  } else {
    const cols = Math.ceil(w / tight) + 1;
    const rows = Math.ceil(h / wide) + 1;
    for (let c = -1; c <= cols; c++) {
      const off = c & 1 ? wide / 2 : 0;
      for (let r = -1; r <= rows; r++) out.push(c * tight, r * wide + off);
    }
  }
  return new Float32Array(out);
}
