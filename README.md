# 德州扑克 · Texas Hold'em

HTML 德州扑克游戏，浏览器打开 `index.html` 即可玩，也可打包为 Android WebView APK。

> 本应用由 AI 开发。

## 玩法

- 你 + 8 个 AI 机器人同桌（9 人圆桌），机器人各有独立策略（紧凶、松浪、跟注站、老狐狸、岩石、诈唬狂、陷阱、重炮）
- 横屏竖屏均可游玩，旋转屏幕牌局状态不丢
- 机器人被淘汰后座位空 2–5 局，随后从 10 人池随机抽取带独立策略的新机器人加入
- 电脑出牌速度四档可调（慢速 / 正常 / 快速 / 极速），设置会保存
- 筹码与牌局状态自动存档（localStorage）

## 版本

- v1.5：9 人圆桌（8 个不同性格机器人）、横竖屏自适应布局
- v1.4：增量渲染修复牌桌闪烁、四档速度、机器人淘汰轮换

## 项目结构

- `index.html` — 游戏 UI 与状态机，浏览器直接打开即可玩（引用下面的引擎模块）
- `src/engine/cards.js` — 牌组、洗牌、牌型评估、翻牌前强度（纯逻辑）
- `src/engine/pots.js` — 底池/边池计算（纯逻辑）
- `src/engine/ai-params.js` — 机器人原型参数、难度配置、加注取整
- `src/engine/ai.js` — AI 决策：牌面分析、对手范围权重、蒙特卡洛权益、翻牌前/后决策。输入显式传入、随机源可注入，无 DOM/state 依赖
- `test/` — 单元测试（Node 内置 test runner，零依赖）
- `scripts/build-single.mjs` — 把引擎模块内联回单文件 HTML（APK 打包用）
- `scripts/simulate.mjs` — 机器人互打模拟，统计各原型盈亏
- `android/` — Android WebView 壳源码（Gradle 工程，包名 `com.texasholdem.cn`）
- `.github/workflows/` — CI（push/PR 跑测试）与自动发版（推 `v*` tag）

引擎模块用 UMD 写法，浏览器里挂 `window.PokerCards` / `window.PokerAi` 等全局，Node 里可直接 `require`。

## 开发

```bash
npm test              # 跑全部单元测试
npm run build:single  # 生成 dist/index.html 单文件版（打包 APK 用）
npm run simulate      # 机器人互打模拟，默认 2000 手
node scripts/simulate.mjs 5000 hard 42   # 手数 / 难度 / 种子
```

## Android 构建

需要 JDK 17、Android SDK（compileSdk 34）和 Gradle 8.11（仓库未带 wrapper 二进制，
可用 `gradle wrapper` 自行生成，或直接用系统 gradle；CI 用 setup-gradle 固定版本）。

```bash
npm run build:single
cp dist/index.html android/app/src/main/assets/index.html
gradle -p android assembleDebug        # debug 包
gradle -p android assembleRelease      # release 包（签名见下）
```

`assets/index.html` 是生成物，不进仓库。版本号默认 `versionCode 5 / versionName 1.5`，
可用 `-PversionName=x.y -PversionCode=n` 覆盖（CI 按 tag 自动算）。

### 签名

keystore 不进仓库。本地或 CI 构建 release 包时通过环境变量传入：

- `KEYSTORE_PATH` — keystore 文件路径
- `KEYSTORE_PASSWORD` — keystore 密码
- `KEY_ALIAS` — 密钥别名
- `KEY_PASSWORD` — 密钥密码

未设置时 release 包不签名。签名启用 v1+v2+v3，构建后务必用官方工具验证再发：

```bash
zipalign -c -v 4 app.apk
apksigner verify --verbose --print-certs app.apk
```

## 自动发版（GitHub Actions）

推 `v*` tag（如 `v1.5`）即触发 `.github/workflows/release.yml`：
跑测试 → 打包单文件 → Gradle 构建 → zipalign + apksigner 验证 → 自动建 Release 并上传
`texas-holdem-v1.5.apk`。versionName 取 tag，versionCode 按 `主*1000+次*10+补丁` 计算。

正式签名需要在仓库 **Settings → Secrets and variables → Actions** 配置四个 secret：

| Secret | 内容 |
| --- | --- |
| `KEYSTORE_BASE64` | keystore 文件的 base64（命令见下） |
| `KEYSTORE_PASSWORD` | keystore 密码 |
| `KEY_ALIAS` | 密钥别名 |
| `KEY_PASSWORD` | 密钥密码 |

keystore 转 base64（在本机执行，结果粘贴到 secret，不要提交到仓库）：

```bash
# Linux
base64 -w0 poker.keystore
# macOS
base64 -i poker.keystore
```

未配置 secrets 时工作流改出 debug 包并在日志与 Release 说明中标注；
debug 签名与正式版不同，不能覆盖安装正式版。
