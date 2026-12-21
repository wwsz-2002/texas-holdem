# 德州扑克 · Texas Hold'em

单文件 HTML 德州扑克游戏，浏览器打开 `index.html` 即可玩，也可打包为 Android WebView APK。

## 玩法

- 你 + 4 个 AI 机器人同桌，机器人各有独立策略（紧凶、偷鸡、跟注站、老狐狸等）
- 机器人被淘汰后座位空 2–5 局，随后从 8 人池随机抽取带独立策略的新机器人加入
- 电脑出牌速度四档可调（慢速 / 正常 / 快速 / 极速），设置会保存
- 筹码与牌局状态自动存档（localStorage）

## 版本

- v1.4：增量渲染修复牌桌闪烁、四档速度、机器人淘汰轮换

## 项目结构

- `index.html` — 游戏 UI 与状态机，浏览器直接打开即可玩（引用下面的引擎模块）
- `src/engine/cards.js` — 牌组、洗牌、牌型评估、翻牌前强度（纯逻辑）
- `src/engine/pots.js` — 底池/边池计算（纯逻辑）
- `src/engine/ai-params.js` — 机器人原型参数、难度配置、加注取整
- `test/` — 单元测试（Node 内置 test runner，零依赖）
- `scripts/build-single.mjs` — 把引擎模块内联回单文件 HTML（APK 打包用）

引擎模块用 UMD 写法，浏览器里挂 `window.PokerCards` 等全局，Node 里可直接 `require`。

## 开发

```bash
npm test            # 跑全部单元测试
npm run build:single  # 生成 dist/index.html 单文件版（打包 APK 用）
```
