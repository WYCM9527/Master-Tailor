import { describe, expect, it } from 'vitest';
import { applyPreset, decodeState, defaultState, encodeState } from '../src/engine/urlState';
import { fixtureMeta } from './fixtures';

describe('urlState', () => {
  it('默认状态编码为空 query', () => {
    const sp = encodeState(fixtureMeta, defaultState(fixtureMeta));
    expect(sp.toString()).toBe('');
  });

  it('只编码非默认值；blob 图片地址不进 URL', () => {
    const state = defaultState(fixtureMeta);
    state.values.color = '#112233';
    state.values.photo = 'blob:local-only';
    state.bg = { mode: 'light' };
    state.includeCode = true;
    const sp = encodeState(fixtureMeta, state);
    expect(sp.get('color')).toBe('#112233');
    expect(sp.get('photo')).toBeNull();
    expect(sp.get('bg')).toBe('light');
    expect(sp.get('code')).toBe('1');
  });

  it('附加代码开关：默认关且不进 URL，开着写 code=1；旧链接的 nc=1 仍解码为关', () => {
    expect(defaultState(fixtureMeta).includeCode).toBe(false);
    expect(decodeState(fixtureMeta, new URLSearchParams('code=1')).includeCode).toBe(true);
    expect(decodeState(fixtureMeta, new URLSearchParams('nc=1')).includeCode).toBe(false);
    expect(decodeState(fixtureMeta, new URLSearchParams('')).includeCode).toBe(false);
    // 开着的状态往返编解码保持为开
    const state = defaultState(fixtureMeta);
    state.includeCode = true;
    expect(decodeState(fixtureMeta, encodeState(fixtureMeta, state)).includeCode).toBe(true);
  });

  it('roundtrip：编码再解码得到等价状态', () => {
    const state = defaultState(fixtureMeta);
    state.values.speed = 2.5;
    state.values.glow = false;
    state.values.text = '中文，带逗号';
    state.bg = { mode: 'custom', color: '#334455' };
    const decoded = decodeState(fixtureMeta, encodeState(fixtureMeta, state));
    expect(decoded.values.speed).toBe(2.5);
    expect(decoded.values.glow).toBe(false);
    expect(decoded.values.text).toBe('中文，带逗号');
    expect(decoded.bg).toEqual({ mode: 'custom', color: '#334455' });
  });

  it('非法值回退：越界 range 被夹取，非法颜色/枚举被忽略', () => {
    const sp = new URLSearchParams({ speed: '999', color: 'red', count: '-5', bg: 'notacolor' });
    const decoded = decodeState(fixtureMeta, sp);
    expect(decoded.values.speed).toBe(3); // clamp 到 max
    expect(decoded.values.color).toBe('#f9cf00'); // 非法 hex 回退默认
    expect(decoded.values.count).toBe(1); // clamp 到 min
    expect(decoded.bg).toEqual({ mode: 'dark' }); // 非法 bg 回退
  });

  it('images：默认值不进 URL；改动后编码往返一致；blob 槽位回退示例图', () => {
    const state = defaultState(fixtureMeta);
    expect(encodeState(fixtureMeta, state).get('slides')).toBeNull();

    state.values.slides = [
      { src: '/samples/sample-4.webp', caption: '标题，带逗号:和冒号' },
      { src: 'blob:local-upload', caption: '上传' },
    ];
    const sp = encodeState(fixtureMeta, state);
    expect(sp.get('slides')).not.toBeNull();
    const decoded = decodeState(fixtureMeta, sp);
    expect(decoded.values.slides).toEqual([
      { src: '/samples/sample-4.webp', caption: '标题，带逗号:和冒号' },
      { src: '/samples/sample-1.webp', caption: '上传' }, // blob 回退第一张示例图
    ]);
  });

  it('images：非法编码回退默认，张数超上限被截断', () => {
    const bad = decodeState(fixtureMeta, new URLSearchParams({ slides: 'x:aa,1:bb' }));
    expect(bad.values.slides).toEqual(fixtureMeta.params[0].default);

    const many = decodeState(
      fixtureMeta,
      new URLSearchParams({ slides: '0:,1:,2:,3:,4:,5:,6:,7:' }),
    );
    expect((many.values.slides as { src: string }[]).length).toBe(6); // max = 6
  });

  it('applyPreset：预设未指定图片时保留当前 image 参数，指定了则切换，images 列表仍恢复默认', () => {
    const current = defaultState(fixtureMeta).values;
    current.photo = 'blob:user-uploaded-image';
    current.speed = 2.8;
    current.slides = [
      { src: '/samples/sample-5.webp', caption: '改过的轮播' },
      { src: '/samples/sample-6.webp', caption: '' },
    ];

    const applied = applyPreset(fixtureMeta, 'alt', current);
    expect(applied.photo).toBe('blob:user-uploaded-image'); // 保留当前单张图片
    expect(applied.color).toBe('#00e5ff'); // 套上预设值
    expect(applied.speed).toBe(2); // 套上预设值
    expect(applied.slides).toEqual(fixtureMeta.params[0].default); // 轮播列表不保留

    // 不传 current 时按默认值还原
    expect(applyPreset(fixtureMeta, 'alt').photo).toBe('/samples/sample-1.webp');

    // 预设自身指定了 photo 时照旧换图
    const metaWithPresetPhoto = {
      ...fixtureMeta,
      presets: [
        ...fixtureMeta.presets,
        { id: 'with-photo', name: '换图预设', values: { photo: '/samples/sample-4.webp' } },
      ],
    };
    expect(applyPreset(metaWithPresetPhoto, 'with-photo', current).photo).toBe(
      '/samples/sample-4.webp',
    );
  });
});
