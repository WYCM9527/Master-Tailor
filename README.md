# 裁缝大师 Master-Tailor

> 我们不做设计，我们只是界面的裁缝师。

面向中文 vibe coding 用户的前端效果图鉴：挑一个效果 → 拖滑块调成你要的样子 → 复制中文 prompt 粘给任何 AI 编程工具。每个效果都有实时预览、可调参数、结构化 prompt 和一份可直接运行的原生 HTML 参考代码。

在线地址：**<https://wycm9527.github.io/Master-Tailor/>**（`main` 每次推送、门禁全绿后自动部署）

## 使用方式（给访客）

1. **挑一个效果**：左侧两级侧边栏浏览——常规分类按触发方式细分，「多卡/图展示」按形态细分（轮播图 / 图片对比 / 滚动交互 / 图墙），「加载」分为页面转场 / loading动画 / 进场，「进度条」分为线性进度 / 环形与仪表 / 滑块 / 按钮与步骤，「ASCII效果」按出图方式分为字符画 / 网点与印刷 / 像素与积木；卡片全部是实时渲染的迷你预览
2. **调成你要的样子**：右侧面板改颜色、拖滑块，预览 / prompt / 代码三者实时同步
3. **复制 prompt 粘给你的 AI**：Trae、Qoder、Cursor、Claude Code、扣子编程、CodeBuddy、豆包网页版……任何能写代码的 AI 都可以

其他出口：

- **复制代码 / 下载 HTML**：拿到参数已写死的单文件，双击就能在浏览器打开
- **给 AI / agent 抓取的静态端点**（默认参数版，构建时由 `scripts/build-prompts.ts` 生成；下面以 GitHub Pages 地址为例）：
  - `/code/<slug>.html`：可直接运行的单文件参考实现 —— `curl -o ball-pit.html https://wycm9527.github.io/Master-Tailor/code/ball-pit.html`
  - `/meta/<slug>.json`：参数表（键名、类型、范围、默认值、说明）与各端点地址
  - `/prompts/<slug>.md`：完整 prompt（附参考代码）—— `curl https://wycm9527.github.io/Master-Tailor/prompts/ball-pit.md`
  - `/prompts/index.json`、`/llms.txt`：全站目录（机器可读 / llmstxt 惯例）
- **prompt 里的还原度设计**：【参数】每行带参考实现里的落点（`--mt-<key>` / `CONFIG.<key>`）；不附代码时【参考实现】给出上面 code / meta 端点的地址，能联网的 AI 先取回再按参数改值，取不到再按【实现提示】实现；末尾的在线预览链接是给人核对的（hash 路由，AI 抓不到内容）

## 本地开发

```bash
pnpm install        # Node 22+ / pnpm 11+
pnpm dev            # 开发服务器
pnpm validate       # 校验所有效果是否符合作者契约
pnpm test           # 引擎单元测试（vitest）
pnpm lint           # eslint
pnpm smoke          # 效果冒烟：无头 Chromium 逐个打开全部效果，查异常 / 外链 / 空白渲染（首次先 pnpm exec playwright install chromium）
pnpm build          # validate + tsc + vite build + 生成 dist/prompts/*.md、code/*.html、meta/*.json、prompts/index.json、llms.txt（地址前缀取 SITE_URL）
```

`pnpm smoke` 可只跑指定效果（`pnpm smoke ball-pit rain-on-glass`），`SMOKE_SHOTS=1` 把失败效果的截图存到系统临时目录；CI 里每次推送都会全量跑一遍。

部署：`dist/` 是纯静态产物，任何静态服务器可托管（hash 路由，无需 SPA fallback）。也可用仓库里的 `Dockerfile`（nginx）。

- **GitHub Pages**：`.github/workflows/ci.yml` 在 `main` 推送且门禁全绿后自动部署（仓库需已启用 Pages，Settings → Pages → Source 选 GitHub Actions；私有仓库启用 Pages 需要付费套餐，未启用时部署步骤跳过）。项目站默认部署在 `https://<owner>.github.io/<repo>/`，构建时通过 `BASE_PATH` 适配子路径；绑定自定义域名后把仓库 Variables 里的 `SITE_BASE_PATH` 设为 `/`
- 自行部署到子路径时同样设 `BASE_PATH=/子路径/ pnpm build`；站内的示例图、字体等根路径引用会经 `src/contract/base.ts` 与 `bakeCode` 的 `baseUrl` 改写，导出代码与 prompt 不受影响

首包只带 322 条效果索引（约 203 KB gzip）；每个效果的完整参数表与源码是独立 chunk（`assets/effects/<slug>-*.js`），卡片滚近视口或进入详情页时才加载。

字体升级：`pnpm tsx scripts/prepare-fonts.ts`（从 npm 包与 GitHub release 重新生成 `public/fonts/`，产物已提交进仓库）。

## 作者契约（新增效果必读）

一个效果 = `effects/<slug>/` 下的三件套，构建期自动收集，**加效果不用改任何代码**：

```text
effects/<slug>/
  meta.json    # 名称 / 分类 / 触发方式 / 标签 / 参数 schema / 预设 / thumb 模式 / 来源
  index.html   # 原生单文件实现（零依赖、零外链）
  prompt.md    # 中文效果描述模板（{{key}} 占位符引用参数）
```

### meta.json

- `category`：`background | button | nav | text | card | showcase | loading | progress | canvas | ascii`（侧边栏一级，共 10 类）
- `sub`：二级分类 id，必须属于所在分类在 `CATEGORIES` 中声明的子类表（`src/contract/categories.ts`）——按钮 / 导航 / 卡片 / 鼠标样式的子类是触发方式（`idle | hover | click | scroll`），背景效果不收 `scroll`，文字效果多一个 `marquee`（跑马灯），「多卡/图展示」是 `carousel | compare | stack-scroll | wall`，「加载」是 `transition | anim | enter`（页面转场 / loading动画 / 进场），「进度条」是 `linear | ring | slider | button`（线性进度 / 环形与仪表 / 滑块 / 按钮与步骤），「ASCII效果」是 `glyph | print | block`（字符画 / 网点与印刷 / 像素与积木）。分类归属的既定决策见 `docs/sources.md`「分类决策记录」
- `params[]`：9 种控件类型 `color | range | toggle | select | text | font | image | images | colors`（`colors` 为可增删的颜色列表，只允许 `config`，CONFIG 中写成单行数组 `colors: ["#…", …], // 注释`）
  - `target: "css"` → 值注入 `:root` 的 `--mt-<key>`，调参时**热更新**（动画不重置）
  - `target: "config"` → 值注入 JS 顶部 `const CONFIG` 块，调参时**防抖重建**预览
  - `text` 只允许 config；`font` 只允许 css（值为字体表 id）；`image` 默认值必须是 `/samples/…`
  - `text` 的多项写法：默认值用全角「｜」分隔多项时，面板拆成一项一个输入框（可增删，回车在下方新增，粘贴多行按行拆项）。项内还有子字段的声明 `fields`（如 `["大字", "标题", "说明"]`），字段分隔符缺省为 `=`，其他写 `fieldSep`（如 `","`），面板再把每项拆成带字段名的小框。值仍是原来那一串，CONFIG / 分享链接 / prompt 不变；每项都含 `=` 却没声明 `fields`、或字段数对不上，validate 都会拦下
  - `images`（图片列表，轮播用）：只允许 config，列表项为 `{src, caption}`，声明 `min / max / captions`；面板中每槽位可换示例图 / 上传 / 填标题并可增减张数；CONFIG 中必须写成**单行数组** `slides: [ ... ], // 注释`；导出代码与 prompt 一律写 `./slide-1.jpg …` 占位；分享链接编码为「示例图索引:标题」列表（上传的图回退示例图）
- `presets[]`：2–4 套，必须含 `id: "default"`（values 可为空对象），values 只写与默认不同的键
- `thumb.mode`：`live`（效果自身一直在动）或 `autoplay`（依赖鼠标/点击/滚动，需要演示块）
- `source.kind`：`original`（原创）/ `reference`（参考 MIT/BSD/CC0 实现后自写）/ `visual-inspiration`（仅视觉灵感，未读其源码）

### index.html 硬性规范（validate 强制）

- `<!doctype html>` + `lang="zh-CN"`
- `:root` 中每个 css 参数都有 `--mt-<key>: 默认值; /* 中文注释 */`，且必须有 `--mt-bg`（预览底色切换依赖它）
- 每个 config 参数在 `const CONFIG = { ... };` 中有 `key: 默认值, // 中文注释`（一键一行）
- **零外部请求**：不允许任何 `http(s)://`（SVG 命名空间除外），不引第三方库
- 尊重 `prefers-reduced-motion`（动画停止或明显降级）
- rAF 动画在 `document.hidden` 时暂停；纯 CSS 动画可依赖浏览器自动节流
- `thumb.mode: "autoplay"` 时提供演示块，包裹在标记对中（导出代码时会被剥离）：

```js
/* @mt:thumb-start */
if (window.__MT_ENV && window.__MT_ENV.thumb) {
  // 自动演示；可选：window.__mtOnPointer = (x, y) => {...} 接收父页面转发的真实鼠标
}
/* @mt:thumb-end */
```

### prompt.md

文案规则见 `.cursor/rules/prompt-copy.mdc`，核心一句话：**每个事实只出现一次**——效果描述只写体验，数值全在【参数】，技术路线在实现提示 / 参考代码。

- 必须有 `## 效果描述`：三到四句，静止的样子 → 动起来怎样 → 我操作时怎样 →（可选）边界；≤ 200 字；**不写数值、不用 `{{key}}` 占位符、不写实现术语**（validate 强制），要指代参数就用与 `label` 同词的角色词（「强调色」「切换时长」）
- `## 实现提示`：给 AI 的技术路线，只在「附加代码」开关关闭时输出（默认关闭；打开后改为附带参考代码）。它是拿不到参考实现时的唯一规格：写清技术路线，并把**所有决定观感但没有参数化的常量**（尺寸、基准时长、缓动、透明度、混色、投影、阈值）列出来；引用参数用 `{{key}}`，不要写参数的默认数值（validate 会告警）。规则全文见 `.cursor/rules/prompt-copy.mdc`
- 可选 `## 技术要求补充`（追加在全局【技术要求】之后的效果专属要求，如轮播的无障碍 / 键盘 / 暂停约定）与 `## 完成后请检查`（2–3 条，只写容易做错的点，缺省用全局默认三条）
- meta.json 的参数 `help` 会跟在【参数】的值后面，凡是光看数字不知其意的参数都要写

### 轮播基线（`sub: "carousel"` 的效果强制）

validate 会检查 index.html 含四个基线能力关键字：`aria-roledescription`（轮播语义）、`keydown`（键盘切换）、`prefers-reduced-motion`（不自动播放降级）、`pointerdown`（拖拽/触摸）。纯 CSS 实现（如 scroll-snap 版）可在注释中如实说明原生能力。除此之外的约定基线：无缝循环、悬停/聚焦暂停自动播放、页面切后台暂停。新写轮播请从 `scripts/templates/carousel-core.html` 起步——它带完整的三态类切换骨架（无缝循环）、自动播放、Pointer Events 拖拽、三种分页器与 aria 结构，多数形态只需改「过渡层」CSS。

### 转场基线（「加载·页面转场」即 `sub: "transition"` 的效果强制）

以 View Transitions API 为主引擎，validate 检查三个关键字：`startViewTransition`（同文档视图过渡）、`prefers-reduced-motion`（瞬间切换降级）、`@mt:fallback`（无 API 时的 CSS 类回退路径标记）。转场类不收滚动驱动的形态（随滚动推进的分节 / 视差 / 堆叠归 `showcase/stack-scroll`，用 `scroll-timeline` 命名时间线显式绑定滚动容器，别用 `scroll(nearest)`）。除此之外的约定基线：返回严格反向播放、共享元素名只在参与转场时挂载（重名会导致转场被跳过）、转场期间聚焦新页标题。新写转场请从 `scripts/templates/transition-core.html` 起步——它带迷你站双页骨架、方向化 `go()`（`<html data-vt>`）、无 API 回退、键盘/焦点管理与 thumb 自动往返演示，多数形态只需改「过渡层」CSS。

最终 prompt 由引擎拼装为 7 段：任务 → 效果描述 → 参数（值 + help）→ 技术要求 →〔实现提示，仅不附代码时〕→ 完成后请检查 → 如果遇到问题 → 参考实现（「附加代码」开关，默认关）。

## 站点视觉：Monochrome Full-Bleed Swiss Grid

站点 chrome（不含效果本身）遵循一套硬约束，改样式前先读 `src/styles/app.css` 顶部注释：

- 纯黑白灰七级灰阶（`tokens.css`），零彩色；当前项 / 悬停 / 焦点一律用黑白反转表达
- 全部直角（`base.css` 全局 `border-radius: 0 !important`），无阴影、无 Glow、无玻璃拟态、无渐变
- 12 栏全出血网格：`.g12` 容器 `gap: 1px` + 线色背景画线，Cell 自铺黑底；子区域用 `subgrid` 让纵线全页贯通
- 分区只靠 1px 线；Cell 内边距 16–32px；效果页桌面侧栏 2 栏（与 Header 品牌 Cell 同宽）+ 效果区 10 栏内部 3 列，平板侧栏变顶部分类带，手机 2 列
- 字体：思源黑体 400/700 做正文与巨字，JetBrains Mono 做所有元数据（编号 / 计数 / 标签 / 参数值）
- 悬停只允许：反转、边框点亮（`outline` 压在 1px gap 上）、箭头位移 4px
- 图标一律取自字节开源 [IconPark](https://iconpark.oceanengine.com/official)（Apache-2.0）：outline / strokeWidth 4 / 方头直角，站点侧经 `src/components/Icons.tsx` 统一包装，效果示例内联 SVG；规则见 `.cursor/rules/icons.mdc`
- 路由转场（`src/styles/transitions.css`）：承接元素为效果卡预览 ↔ 详情页舞台（`stage`）、卡标题 ↔ 详情页 h1（`title`）、首页入口格标题 ↔ 效果页大标题（`heading`，被点击的那一格由模块级 `lastEffectsEntry` 记录），形变 420ms `cubic-bezier(0.2, 0.8, 0.2, 1)`，其余内容 200ms 交叉淡化；浏览器后退自动反向并由 `<ScrollRestoration>` 恢复滚动位置；`prefers-reduced-motion` 下全部关闭；不支持 View Transitions 的浏览器回退为硬切
- 效果 `index.html` 内部样式是内容，不受以上约束

## 目录结构

```text
effects/           # 322 个效果，10 个一级分类（内容层，唯一需要日常维护的目录）
src/contract/      # 类型、zod schema、字体表、分类与子类、示例图表、base（部署路径）、registry（首包索引 + 效果包懒加载）
src/engine/        # bakeCode（参数烘焙）、renderPrompt（7 段）、urlState（参数 ↔ URL）、textList（多项文本拆分）、search、previewRuntime
src/components/    # 参数面板 / 预览 iframe / prompt 面板 / 代码面板 / 效果 Cell / 效果包加载 hook / 怎么用区块……
src/app/           # HashRouter 页面：Home（海报首页 + 分类索引 + 怎么用）/ Gallery（/effects 效果页）/ EffectPage / NotFound
src/styles/        # tokens（灰阶 / 间距 / 字号）、base（reset）、app（12 栏网格与全部组件样式）、transitions（路由转场）
scripts/           # validate（契约校验）、smoke（效果冒烟测试）、build-prompts（给 AI 抓取的静态端点：prompts/*.md、code/*.html、meta/*.json、index.json、llms.txt）、prepare-fonts、templates/（轮播 / 转场 / ASCII 图片重绘母版与算法内核）
public/fonts/      # 自托管 OFL 字体（思源黑体 / 霞鹜文楷 / 得意黑 / JetBrains Mono）+ 许可文件
public/samples/    # 8 张示例照片（免费可商用素材库，图片 / 图片列表参数默认值）
tests/             # 引擎单测
docs/              # architecture（站点怎么工作）、runbook（怎么跑 / CI / 部署 / 故障）、sources（来源与收录台账）
.github/workflows/ # ci.yml：门禁 + 6 片冒烟 + GitHub Pages 部署
AGENTS.md          # 给 AI 协作者的规则手册（红线、分类决策、踩坑、文档索引）
```

深入阅读：站点内部机制看 [docs/architecture.md](docs/architecture.md)，运维与排障看 [docs/runbook.md](docs/runbook.md)，内容来源与不收录原因看 [docs/sources.md](docs/sources.md)。

## 许可与来源

- 站点代码与所有效果实现均为本仓库原创（clean room：只阅读 MIT/BSD/CC0 许可的实现作参考；对 Commons Clause / 自有许可站点仅标注视觉灵感、不读其源码），效果代码可自由复制使用
- 每个效果详情页底部标注来源与许可说明（`meta.json` 的 `source` 字段）
- 自托管字体均为 OFL 1.1 开源许可，许可文本随字体文件放在 `public/fonts/<id>/`
- `public/samples/` 的 8 张示例照片来自免费可商用素材库（Unsplash / Pexels 一类允许无署名使用的授权），仅作站内预览占位；导出代码与 prompt 中一律使用 `./your-image.jpg` / `./slide-N.jpg` 占位路径，不会把示例照片带进用户的项目
