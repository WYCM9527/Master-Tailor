// ASCII 效果分类共用的纯算法内核：可复现随机数与格点哈希、Bayer 阈值矩阵、经典调色板、
// 中位切分量化、调色板抖动、点彩采样、CMYK 分色与网点 / 蜂巢网格、标量场平滑与 Sobel 梯度、
// 等高线、Delaunay 三角剖分与像素排序。供效果内联复制，不参与站点构建。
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

// 标量场二维高斯平滑：横、纵两遍可分离卷积，标准差 σ = radius（与 CSS blur 的半径同义，可为小数），
// 核截断在 ±ceil(3σ) 并归一。越界按坐标钳位取样，越界那一侧的权重直接并到最外一格，
// 每格的计算量不超过 min(核宽, 边长)。返回新的 Float32Array(w*h)，不改写 field；radius 为 0 原样拷贝。
// w、h 不是正数或 radius 为负（含 NaN）抛 RangeError
// 内部依赖：无
export function blurScalarField(field, w, h, radius) {
  if (!(w > 0) || !(h > 0)) throw new RangeError('blurScalarField 的 w、h 必须是正数');
  if (!(radius >= 0)) throw new RangeError('blurScalarField 的 radius 不能为负');
  const total = w * h;
  const out = new Float32Array(total);
  if (radius === 0) {
    for (let i = 0; i < total; i++) out[i] = field[i];
    return out;
  }
  const r = Math.ceil(radius * 3);
  const kern = new Float64Array(r * 2 + 1);
  let sum = 0;
  for (let t = 0; t <= r * 2; t++) {
    kern[t] = Math.exp(-((t - r) * (t - r)) / (2 * radius * radius));
    sum += kern[t];
  }
  // cum[t] 为 kern[0..t] 之和；核左右对称，任一侧越界部分的总权重都能从这里一次取出
  const cum = new Float64Array(r * 2 + 1);
  for (let t = 0, acc = 0; t <= r * 2; t++) {
    kern[t] /= sum;
    acc += kern[t];
    cum[t] = acc;
  }
  // 一维钳位卷积：src 里从 start 起、步长 step 的 n 个数，结果写到 dst 的同一位置
  const pass = (src, dst, start, step, n) => {
    for (let x = 0; x < n; x++) {
      const lo = x > r ? x - r : 0;
      const hi = x + r < n - 1 ? x + r : n - 1;
      let acc = 0;
      for (let j = lo; j <= hi; j++) acc += kern[j - x + r] * src[start + j * step];
      if (x < r) acc += cum[r - x - 1] * src[start];
      if (x + r >= n) acc += cum[x + r - n] * src[start + (n - 1) * step];
      dst[start + x * step] = acc;
    }
  };
  const a = new Float64Array(total);
  const b = new Float64Array(total);
  for (let i = 0; i < total; i++) a[i] = field[i];
  for (let y = 0; y < h; y++) pass(a, b, y * w, 1, w);
  for (let x = 0; x < w; x++) pass(b, a, x, w, h);
  for (let i = 0; i < total; i++) out[i] = a[i];
  return out;
}

// 3×3 Sobel 梯度：luma 为 0..1 亮度场 Float32Array(w*h)，越界按坐标钳位取样；gx 右减左、gy 下减上。
// mag = min(1, √(gx² + gy²) / 4)：0..1 输入的单轴阶跃恰为 1，逐格局部计算，不随全图最大值缩放；
// (tx, ty) = (-gy, gx) / √(gx² + gy²)，即梯度逆时针转 90 度的单位切向量，顺着等亮度线走，
// 梯度模长 < 1e-6 的平坦处为 (0, 0)。返回 { mag, tx, ty }，各为 Float32Array(w*h)；w、h 不是正数时都是空数组
// 内部依赖：无
export function sobelField(luma, w, h) {
  const total = w > 0 && h > 0 ? w * h : 0;
  const mag = new Float32Array(total);
  const tx = new Float32Array(total);
  const ty = new Float32Array(total);
  if (total === 0) return { mag, tx, ty };
  for (let y = 0; y < h; y++) {
    const r0 = (y > 0 ? y - 1 : 0) * w;
    const r1 = y * w;
    const r2 = (y < h - 1 ? y + 1 : h - 1) * w;
    for (let x = 0; x < w; x++) {
      const xl = x > 0 ? x - 1 : 0;
      const xr = x < w - 1 ? x + 1 : w - 1;
      const nw = luma[r0 + xl];
      const nn = luma[r0 + x];
      const ne = luma[r0 + xr];
      const ww = luma[r1 + xl];
      const ee = luma[r1 + xr];
      const sw = luma[r2 + xl];
      const ss = luma[r2 + x];
      const se = luma[r2 + xr];
      const gx = ne + 2 * ee + se - (nw + 2 * ww + sw);
      const gy = sw + 2 * ss + se - (nw + 2 * nn + ne);
      const len = Math.sqrt(gx * gx + gy * gy);
      const i = r1 + x;
      mag[i] = Math.min(1, len / 4);
      if (len >= 1e-6) {
        tx[i] = -gy / len;
        ty[i] = gx / len;
      }
    }
  }
  return { mag, tx, ty };
}

// Marching Squares 等高线：field 为 w×h 标量场，格点 (x, y) 取第 y 行第 x 个值。对 levels 里每个阈值，
// 值 ≥ 阈值的格点算「高」，逐格查四角高低，在高低相异的格边上线性插值出交点并连成线段。
// 对角两高两低的鞍点格（case 5 / 10）拿四角均值与阈值比：均值也算「高」时两个高角连通，否则两个低角连通。
// 相邻格共用格边的交点逐位相同，线段首尾严格相接、互不交叉。返回与 levels 等长的数组，
// 第 k 项是 Float32Array [x0, y0, x1, y1, ...]，每 4 个数一条线段，坐标落在 [0, w-1] × [0, h-1]、不含 NaN，
// 两端重合的线段不输出；w 或 h 小于 2 时每项都是空数组
// 内部依赖：无
export function marchingContours(field, w, h, levels) {
  const res = [];
  if (!(w >= 2) || !(h >= 2)) {
    for (let k = 0; k < levels.length; k++) res.push(new Float32Array(0));
    return res;
  }
  // 四角编码：1 左上、2 右上、4 右下、8 左下；格边：0 上、1 右、2 下、3 左。每个 case 依次列出线段两端的格边，
  // 鞍点 5 / 10 存的是「均值算低」的连法，均值算高时改用对方的连法
  const segs = [
    [],
    [3, 0],
    [0, 1],
    [3, 1],
    [1, 2],
    [3, 0, 1, 2],
    [0, 2],
    [3, 2],
    [2, 3],
    [0, 2],
    [0, 1, 2, 3],
    [1, 2],
    [3, 1],
    [0, 1],
    [3, 0],
    [],
  ];
  // 每格至多两条线段，按最坏情况开一块缓冲，各阈值共用
  const buf = new Float32Array((w - 1) * (h - 1) * 8);
  for (let k = 0; k < levels.length; k++) {
    const lv = levels[k];
    let n = 0;
    for (let y = 0; y < h - 1; y++) {
      const r0 = y * w;
      const r1 = r0 + w;
      for (let x = 0; x < w - 1; x++) {
        const v00 = field[r0 + x];
        const v10 = field[r0 + x + 1];
        const v01 = field[r1 + x];
        const v11 = field[r1 + x + 1];
        let c =
          (v00 >= lv ? 1 : 0) | (v10 >= lv ? 2 : 0) | (v11 >= lv ? 4 : 0) | (v01 >= lv ? 8 : 0);
        if (c === 0 || c === 15) continue;
        if ((c === 5 || c === 10) && 0.25 * (v00 + v10 + v01 + v11) >= lv) c = 15 - c;
        const seg = segs[c];
        for (let s = 0; s < seg.length; s++) {
          // 格边从 a 端走向 b 端，交点比例 t 夹在 [0, 1]，NaN 也落到 a 端
          const e = seg[s];
          const a = e === 1 ? v10 : e === 2 ? v01 : v00;
          const b = e === 0 ? v10 : e === 3 ? v01 : v11;
          let t = (lv - a) / (b - a);
          t = t > 0 ? (t < 1 ? t : 1) : 0;
          buf[n++] = e === 1 ? x + 1 : e === 3 ? x : x + t;
          buf[n++] = e === 0 ? y : e === 2 ? y + 1 : y + t;
          if (s & 1 && buf[n - 4] === buf[n - 2] && buf[n - 3] === buf[n - 1]) n -= 4;
        }
      }
    }
    res.push(buf.slice(0, n));
  }
  return res;
}

// Bowyer–Watson Delaunay 三角剖分：points 为交错坐标 [x0, y0, x1, y1, ...]，返回 Uint32Array [i0, i1, i2, ...]，
// 下标指向原始点，每个三角形都满足 (x1 - x0)(y2 - y0) - (y1 - y0)(x2 - x0) > 0（逆时针绕序）。
// 点按 (x, y, 下标) 排序后逐个插入：坐标非有限的点跳过，与已收点横纵差都不超过包围盒边长 1e-7 倍的视为重合、
// 只留排序靠前的。外接圆右端已在当前点左侧的三角形不会再被后来的点碰到，直接移出活动表。
// 外接圆含新点的三角形挖成空腔，空腔每条边界边都必须严格看得见新点；浮点误差让某条边看不见时，
// 把边外的三角形并进空腔，仍修不好就放弃这个点，三角网始终合法、没有零面积三角形。
// 有效点不足 3 个或全部共线时返回空数组
// 内部依赖：无
export function delaunayTriangulate(points) {
  const n = points && points.length >= 6 ? Math.floor(points.length / 2) : 0;
  if (n < 3) return new Uint32Array(0);
  // 末尾 3 格留给超级三角形的顶点
  const X = new Float64Array(n + 3);
  const Y = new Float64Array(n + 3);
  const order = [];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < n; i++) {
    const x = +points[i * 2];
    const y = +points[i * 2 + 1];
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    X[i] = x;
    Y[i] = y;
    order.push(i);
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  order.sort((a, b) => X[a] - X[b] || Y[a] - Y[b] || a - b);
  const span = Math.max(maxX - minX, maxY - minY);
  const eps = span * 1e-7;
  const pts = [];
  for (const i of order) {
    let dup = false;
    for (let k = pts.length - 1; k >= 0 && X[pts[k]] >= X[i] - eps; k--) {
      if (Math.abs(Y[pts[k]] - Y[i]) <= eps) {
        dup = true;
        break;
      }
    }
    if (!dup) pts.push(i);
  }
  if (pts.length < 3) return new Uint32Array(0);
  // 超级三角形：以包围盒中心为心、外接圆半径为边长 1e5 倍的正三角形，带超级顶点的外接圆半径
  // 只与这个距离同阶；距离越远，凸包边上漏掉的扁三角形越少
  const mx = (minX + maxX) / 2;
  const my = (minY + maxY) / 2;
  const big = span * 1e5;
  X[n] = mx - big * 0.8660254037844386;
  Y[n] = my - big * 0.5;
  X[n + 1] = mx + big * 0.8660254037844386;
  Y[n + 1] = my - big * 0.5;
  X[n + 2] = mx;
  Y[n + 2] = my + big;
  // 活动三角形：逆时针的三个顶点、外接圆心、半径平方、外接圆最右端的横坐标
  const tA = [];
  const tB = [];
  const tC = [];
  const tX = [];
  const tY = [];
  const tR = [];
  const tE = [];
  const all = [tA, tB, tC, tX, tY, tR, tE];
  // (a, b, c) 的两倍有向面积，以轮转次序里第一个真实顶点为原点：从远处的超级顶点看两个近点，
  // 两条向量几乎平行，直接相乘相减会严重相消。可见性判定与 addTri 的外接圆用同一个原点、同一个式子，
  // 判定为正的三角形算圆时分母必然为正；三个顶点都真实时就是 (x1 - x0)(y2 - y0) - (y1 - y0)(x2 - x0)
  const cross = (a, b, c) => {
    const o = a < n ? a : b < n ? b : c < n ? c : a;
    const p = o === a ? b : o === b ? c : a;
    const q = o === a ? c : o === b ? a : b;
    return (X[p] - X[o]) * (Y[q] - Y[o]) - (Y[p] - Y[o]) * (X[q] - X[o]);
  };
  const addTri = (a, b, c) => {
    const o = a < n ? a : b < n ? b : c < n ? c : a;
    const p = o === a ? b : o === b ? c : a;
    const q = o === a ? c : o === b ? a : b;
    const ax = X[o];
    const ay = Y[o];
    const bx = X[p] - ax;
    const by = Y[p] - ay;
    const cx = X[q] - ax;
    const cy = Y[q] - ay;
    const d = 2 * (bx * cy - by * cx);
    const b2 = bx * bx + by * by;
    const c2 = cx * cx + cy * cy;
    const ux = (cy * b2 - by * c2) / d;
    const uy = (bx * c2 - cx * b2) / d;
    const r2 = ux * ux + uy * uy;
    tA.push(a);
    tB.push(b);
    tC.push(c);
    tX.push(ax + ux);
    tY.push(ay + uy);
    tR.push(r2);
    tE.push(ax + ux + Math.sqrt(r2));
  };
  addTri(n, n + 1, n + 2);
  const out = [];
  const bad = [];
  const edges = [];
  let mark = new Uint8Array(64);
  for (const v of pts) {
    const px = X[v];
    const py = Y[v];
    const cnt = tA.length;
    if (mark.length < cnt) mark = new Uint8Array(cnt * 2);
    mark.fill(0, 0, cnt);
    bad.length = 0;
    // 1 = 已完成（外接圆整个在当前点左侧），2 = 外接圆严格包含当前点，进空腔
    for (let j = 0; j < cnt; j++) {
      if (tE[j] < px) {
        mark[j] = 1;
      } else {
        const dx = px - tX[j];
        const dy = py - tY[j];
        if (dx * dx + dy * dy < tR[j]) {
          mark[j] = 2;
          bad.push(j);
        }
      }
    }
    let ok = bad.length > 0;
    while (ok) {
      // 空腔里三角形的有向边两两反向抵消，剩下的是边界，空腔在边的左侧
      edges.length = 0;
      for (const j of bad) edges.push(tA[j], tB[j], tB[j], tC[j], tC[j], tA[j]);
      for (let e = 0; e < edges.length; e += 2) {
        if (edges[e] < 0) continue;
        for (let f = e + 2; f < edges.length; f += 2) {
          if (edges[f] === edges[e + 1] && edges[f + 1] === edges[e]) {
            edges[e] = -1;
            edges[f] = -1;
            break;
          }
        }
      }
      let hidden = -1;
      for (let e = 0; e < edges.length && hidden < 0; e += 2) {
        if (edges[e] >= 0 && !(cross(edges[e], edges[e + 1], v) > 0)) hidden = e;
      }
      if (hidden < 0) {
        // 空腔扩张后若有顶点不在边界上，它会被整个吞掉：宁可放弃新点，也不丢已插入的点
        for (let e = 0; e < edges.length && ok; e += 2) {
          if (edges[e] >= 0) continue;
          const u = edges[e + 1];
          let seen = false;
          for (let f = 0; f < edges.length && !seen; f += 2) seen = edges[f] === u;
          if (!seen) ok = false;
        }
        break;
      }
      // 看不见新点的边：把边另一侧（含反向边 b → a）的三角形并进空腔，找不到就放弃这个点
      const a = edges[hidden];
      const b = edges[hidden + 1];
      let nb = -1;
      for (let j = 0; j < cnt && nb < 0; j++) {
        if (mark[j] === 2) continue;
        if (
          (tA[j] === b && tB[j] === a) ||
          (tB[j] === b && tC[j] === a) ||
          (tC[j] === b && tA[j] === a)
        ) {
          nb = j;
        }
      }
      if (nb < 0) ok = false;
      else {
        mark[nb] = 2;
        bad.push(nb);
      }
    }
    // 压缩活动表：已完成的移出（不含超级顶点的写进结果），空腔里的删掉
    let m = 0;
    for (let j = 0; j < cnt; j++) {
      if (mark[j] === 1) {
        if (tA[j] < n && tB[j] < n && tC[j] < n) out.push(tA[j], tB[j], tC[j]);
        continue;
      }
      if (mark[j] === 2 && ok) continue;
      if (m !== j) for (const arr of all) arr[m] = arr[j];
      m++;
    }
    for (const arr of all) arr.length = m;
    if (ok) {
      for (let e = 0; e < edges.length; e += 2)
        if (edges[e] >= 0) addTri(edges[e], edges[e + 1], v);
    }
  }
  for (let j = 0; j < tA.length; j++) {
    if (tA[j] < n && tB[j] < n && tC[j] < n) out.push(tA[j], tB[j], tC[j]);
  }
  return Uint32Array.from(out);
}

// 像素排序：vertical 为真时逐列自上而下扫描，否则逐行自左而右。alpha ≥ 128 且感知亮度
// (0.2126r + 0.7152g + 0.0722b) / 255 ≥ 1 - coverage 的连续像素组成一段，段内按亮度从暗到亮稳定排序，
// 只在段内交换 RGBA 四元组，不丢色、不造色，其余像素（含透明像素）原位不动。coverage 夹到 [0, 1]，为 0 时原样拷贝。
// 段长上限 maxSpan = max(1, round(主轴长 × maxSpanRatio))，maxSpanRatio 夹到 [0.01, 1]；长度不超过 maxSpan
// 的段整段排序，更长的段按 (段内序号 + offset) 每满 maxSpan 切一刀，offset = floor(phase 正小数部分 × maxSpan)。
// 返回新的 Uint8ClampedArray(w*h*4)，不改写 rgba
// 内部依赖：无
export function sortPixelSpans(rgba, w, h, opts = {}) {
  const { vertical = true, coverage = 0.6, maxSpanRatio = 0.5, phase = 0 } = opts || {};
  const total = w > 0 && h > 0 ? w * h : 0;
  const out = new Uint8ClampedArray(total * 4);
  for (let p = 0; p < total * 4; p++) out[p] = rgba[p];
  const cov = coverage > 0 ? (coverage < 1 ? coverage : 1) : 0;
  if (cov === 0 || total === 0) return out;
  const len = vertical ? h : w;
  const lines = vertical ? w : h;
  const step = vertical ? w : 1;
  const ratio = maxSpanRatio > 0.01 ? (maxSpanRatio < 1 ? maxSpanRatio : 1) : 0.01;
  const maxSpan = Math.max(1, Math.round(len * ratio));
  const frac = Number.isFinite(phase) ? ((phase % 1) + 1) % 1 : 0;
  const offset = Math.floor(frac * maxSpan);
  const gate = 1 - cov;
  // 可排序像素记感知亮度，其余记 -1
  const key = new Float64Array(total);
  for (let i = 0, p = 0; i < total; i++, p += 4) {
    const l = (0.2126 * rgba[p] + 0.7152 * rgba[p + 1] + 0.0722 * rgba[p + 2]) / 255;
    key[i] = rgba[p + 3] >= 128 && l >= gate ? l : -1;
  }
  const idx = new Uint32Array(len);
  const tmp = new Uint32Array(len);
  // 主轴上 [s, e) 一段：收集像素下标，自底向上归并（右侧严格更暗才先取，保持稳定），再按序写回
  const sortSpan = (base, s, e) => {
    const m = e - s;
    for (let q = 0; q < m; q++) idx[q] = base + (s + q) * step;
    let src = idx;
    let dst = tmp;
    for (let width = 1; width < m; width *= 2) {
      for (let lo = 0; lo < m; lo += width * 2) {
        const mid = Math.min(lo + width, m);
        const hi = Math.min(lo + width * 2, m);
        let i = lo;
        let j = mid;
        let k = lo;
        while (i < mid && j < hi) dst[k++] = key[src[j]] < key[src[i]] ? src[j++] : src[i++];
        while (i < mid) dst[k++] = src[i++];
        while (j < hi) dst[k++] = src[j++];
      }
      const t = src;
      src = dst;
      dst = t;
    }
    for (let q = 0; q < m; q++) {
      const from = src[q] * 4;
      const to = (base + (s + q) * step) * 4;
      out[to] = rgba[from];
      out[to + 1] = rgba[from + 1];
      out[to + 2] = rgba[from + 2];
      out[to + 3] = rgba[from + 3];
    }
  };
  for (let line = 0; line < lines; line++) {
    const base = vertical ? line : line * w;
    for (let t = 0; t < len;) {
      if (key[base + t * step] < 0) {
        t++;
        continue;
      }
      let e = t + 1;
      while (e < len && key[base + e * step] >= 0) e++;
      if (e - t <= maxSpan) {
        sortSpan(base, t, e);
      } else {
        for (let s = t; s < e;) {
          const cut = t + (Math.floor((s - t + offset) / maxSpan) + 1) * maxSpan - offset;
          const se = cut < e ? cut : e;
          sortSpan(base, s, se);
          s = se;
        }
      }
      t = e;
    }
  }
  return out;
}
