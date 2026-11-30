// ascii-kernels.js 的类型声明，供测试与 TypeScript 侧引用；行为说明见 .js 里各函数上方的注释

/** [r, g, b]，各通道 0..255 */
export type Rgb = [number, number, number];

export type PaletteName = 'mono' | 'gray4' | 'gameboy' | 'cga' | 'pico8' | 'c64' | 'sepia' | 'riso';

export type DitherAlgo = 'floyd' | 'atkinson' | 'bayer' | 'noise' | 'lines';

/** 调色板入参：PALETTES 里的只读数组或自建的 [[r, g, b], ...] 都可以 */
export type PaletteLike = ArrayLike<ArrayLike<number>>;

/** 像素缓冲：ImageData.data（Uint8ClampedArray）、Uint8Array 或普通数组，长度 w * h * 4 */
export type RgbaLike = ArrayLike<number>;

export interface DitherOptions {
  /** 抖动算法，默认 'floyd' */
  algo?: DitherAlgo;
  /** 亮度偏置 -1..1：每通道加 bias * 255 后夹到 0..255，默认 0 */
  bias?: number;
  /** noise 的哈希种子，也是 floyd / atkinson 在 phase 非 0 时的扰动种子，默认 1 */
  seed?: number;
  /** 颗粒流动相位：每加 1，bayer / noise 平移一像素、lines 下移一行；默认 0 即标准效果 */
  phase?: number;
}

export interface StippleOptions {
  /** 最多取多少个点，默认 2000 */
  count?: number;
  /** 任意两点的最小距离，默认 2.5 */
  minDist?: number;
  /** 随机种子，默认 1 */
  seed?: number;
}

/** sobelField 的结果，三者都是 Float32Array(w*h) */
export interface SobelField {
  /** 梯度幅值 min(1, |∇| / 4)，0..1 */
  mag: Float32Array;
  /** 沿等亮度线的单位切向量 x 分量 -gy / |∇|，平坦处为 0 */
  tx: Float32Array;
  /** 沿等亮度线的单位切向量 y 分量 gx / |∇|，平坦处为 0 */
  ty: Float32Array;
}

export interface PixelSortOptions {
  /** 为真时逐列自上而下排序，否则逐行自左而右，默认 true */
  vertical?: boolean;
  /** 亮度 ≥ 1 - coverage 的不透明像素参与排序，夹到 0..1，为 0 时原样返回，默认 0.6 */
  coverage?: number;
  /** 段长上限占主轴长的比例，夹到 0.01..1，默认 0.5 */
  maxSpanRatio?: number;
  /** 超长段切分锚点的相位，取正小数部分，默认 0 */
  phase?: number;
}

/** 返回 () => [0, 1) 的可复现随机数函数 */
export declare function mulberry32(seed?: number): () => number;

/** 整数格点 (x, y) 与 seed 的确定性哈希，[0, 1) */
export declare function hash2(x: number, y: number, seed?: number): number;

/** 标准递归 Bayer 矩阵，按行展开，值为 (rank + 0.5) / (n*n)；其他 n 抛 RangeError */
export declare function bayerMatrix(n: 2 | 4 | 8): Float32Array;

/** 经典调色板常量，只读 */
export declare const PALETTES: {
  readonly [K in PaletteName]: readonly (readonly [number, number, number])[];
};

/** 最近色下标；距离相同取靠前的，空调色板返回 -1 */
export declare function nearestColor(palette: PaletteLike, r: number, g: number, b: number): number;

/** 中位切分出至多 n 个代表色（按亮度从暗到亮），忽略 alpha < 128；全透明返回 [[0, 0, 0]] */
export declare function quantizeMedianCut(rgba: RgbaLike, w: number, h: number, n: number): Rgb[];

/** 抖动到调色板，返回 Uint8Array(w*h) 的调色板下标，不改写 rgba；调色板须有 1..256 色，否则抛 RangeError */
export declare function ditherToPalette(
  rgba: RgbaLike,
  w: number,
  h: number,
  palette: PaletteLike,
  opts?: DitherOptions,
): Uint8Array;

/** 按 ink（0..1）密度点彩采样，返回交错坐标 [x0, y0, x1, y1, ...]，任意两点距离不小于 minDist */
export declare function stipplePoints(
  ink: ArrayLike<number>,
  w: number,
  h: number,
  opts?: StippleOptions,
): Float32Array;

/** RGB（0..255）转 [c, m, y, k]（0..1），带底色去除 */
export declare function rgbToCmyk(
  r: number,
  g: number,
  b: number,
): [number, number, number, number];

/** 旋转网格的网点中心，交错坐标；pitch 须为正数，否则抛 RangeError */
export declare function rotatedGrid(
  w: number,
  h: number,
  pitch: number,
  angleDeg: number,
): Float32Array;

/** 蜂巢格中心，交错坐标；pointy 默认 true（尖角朝上）；size 须为正数，否则抛 RangeError */
export declare function hexCenters(
  w: number,
  h: number,
  size: number,
  pointy?: boolean,
): Float32Array;

/** 高斯平滑（σ = radius，边界钳位），返回新的 Float32Array(w*h)；w、h 非正或 radius 为负抛 RangeError */
export declare function blurScalarField(
  field: ArrayLike<number>,
  w: number,
  h: number,
  radius: number,
): Float32Array;

/** 3×3 Sobel 梯度幅值与等亮度线单位切向量，边界钳位 */
export declare function sobelField(luma: ArrayLike<number>, w: number, h: number): SobelField;

/** Marching Squares 等高线，与 levels 等长，每项为线段端点 [x0, y0, x1, y1, ...] */
export declare function marchingContours(
  field: ArrayLike<number>,
  w: number,
  h: number,
  levels: ArrayLike<number>,
): Float32Array[];

/** Delaunay 三角剖分，返回逆时针的原始点下标三元组；不足 3 个有效点或全部共线返回空数组 */
export declare function delaunayTriangulate(points: ArrayLike<number>): Uint32Array;

/** 像素排序，返回新的 Uint8ClampedArray(w*h*4)，不改写 rgba */
export declare function sortPixelSpans(
  rgba: RgbaLike,
  w: number,
  h: number,
  opts?: PixelSortOptions,
): Uint8ClampedArray;
