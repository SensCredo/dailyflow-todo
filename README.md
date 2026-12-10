# DailyFlow — 跨平台 AI 每日 TODO 桌面应用

<p align="center">
  <strong>基于 Tauri v2 + Rust + React + TypeScript + Tailwind CSS 构建的轻量级跨平台桌面 TODO 应用</strong><br/>
  支持 <strong>Windows / macOS / Linux</strong> · 每日清单 · 固定任务模板 · AI 每日/周总结 · 全局快捷键截图识别提取待办
</p>

<p align="center">
  <a href="https://github.com/SensCredo/dailyflow-todo/releases"><img src="https://img.shields.io/github/v/release/SensCredo/dailyflow-todo?display_name=tag&style=flat-square" alt="GitHub Release" /></a>
  <img src="https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20%7C%20Linux-blue?style=flat-square" alt="Platform" />
  <img src="https://img.shields.io/badge/Tauri-v2-24C8DB?style=flat-square&logo=tauri&logoColor=white" alt="Tauri v2" />
  <img src="https://img.shields.io/badge/Rust-2021-orange?style=flat-square&logo=rust&logoColor=white" alt="Rust" />
  <img src="https://img.shields.io/badge/React-18-61DAFB?style=flat-square&logo=react&logoColor=black" alt="React 18" />
</p>

---

## 目录

- [核心功能](#核心功能)
- [下载与安装](#下载与安装)
- [跨平台本地开发与构建](#跨平台本地开发与构建)
  - [通用前置要求](#通用前置要求)
  - [Windows 构建](#windows-构建)
  - [macOS 构建](#macos-构建)
  - [Linux 构建](#linux-构建)
- [数据存储位置](#数据存储位置)
- [平台权限与使用说明](#平台权限与使用说明)
- [技术栈与目录结构](#技术栈与目录结构)

---

## 核心功能

### 1. 每日 TODO 清单与每日固定项
- **按日期独立管理**：以 `YYYY-MM-DD` 为维度组织每日待办页，右侧内置月历视图，直观展示每日完成进度与总结状态圆点。
- **每日固定 TODO 模板**：支持配置「每天 / 工作日 / 周末 / 自定义星期」循环规则，打开新日期页时自动按规则填充，支持一键同步新模板到当日以及将未完成事项顺延至次日。
- **丰富的任务属性**：支持优先级（高 / 中 / 低）、备注、建议时间、标签、来源标记（手动 / 每日固定 / 截图 AI）以及关键词搜索筛选。

### 2. 自定义 AI 模型与自动每日 / 周总结
- **兼容任意 OpenAI 协议接口**：支持自由配置 `Base URL`、`API Key` 与模型名称，内置 **OpenAI、通义千问 (DashScope)、DeepSeek、智谱 GLM、OpenRouter、本地 Ollama** 快捷预设，支持一键「测试连接」。
- **自动与手动复盘总结**：支持手动一键生成与按计划时间后台自动生成 **每日总结** 与 **周总结**（Markdown 格式），提供本周 7 日推进柱状图、历史记录查看、二次编辑与一键复制。

### 3. 全局快捷键截图框选 & AI 自动识别提取待办
- **后台常驻随时唤起**：默认全局快捷键 `Alt+Shift+S`（可在设置页自定义录制），配合系统托盘常驻后台随时触发。
- **全屏冻结框选 OCR**：唤起后冻结当前屏幕并展示全屏框选蒙层，拖动框选聊天记录、邮件、会议纪要等区域即可裁剪并调用多模态视觉模型提取待办。
- **双模式工作流**：
  - **确认预览模式**：先核对识别原文并微调待办后再写入清单。
  - **全自动静默模式**：识别后自动写入今日 TODO 并推送系统桌面通知。
- **多渠道输入 & 独立视觉模型**：支持在「截图识别」页直接拖拽或粘贴图片，并可为截图识别单独配置独立的视觉模型名称、`Base URL` 与 `API Key`（例如：文本总结用 DeepSeek，截图识别用 Qwen-VL / GPT-4o）。

---

## 下载与安装

前往 [GitHub Releases](https://github.com/SensCredo/dailyflow-todo/releases) 下载对应系统的预编译安装包：

| 平台 | 架构 | 安装包格式 | 说明 |
| --- | --- | --- | --- |
| **Windows** | x64 | `DailyFlow_*_x64-setup.exe` | NSIS 安装程序（推荐） |
| **Windows** | x64 | `DailyFlow_*_x64_en-US.msi` | Windows MSI 安装包 |
| **Windows** | x64 | `DailyFlow-*-windows-x64-portable.exe` | 免安装便携版（需系统已内置 WebView2 Runtime） |
| **macOS** | Apple Silicon (M1–M4) | `DailyFlow_*_aarch64.dmg` | 拖入 `Applications` 即可使用 |
| **macOS** | Intel (x64) | `DailyFlow_*_x64.dmg` | 拖入 `Applications` 即可使用 |
| **Linux** | x86_64 | `DailyFlow_*_amd64.AppImage` | 通用免安装版本，赋予执行权限后直接运行 |
| **Linux** | x86_64 | `DailyFlow_*_amd64.deb` | 适用于 Ubuntu / Debian / Mint 等发行版 |
| **Linux** | x86_64 | `DailyFlow-*.x86_64.rpm` | 适用于 Fedora / RHEL / openSUSE 等发行版 |

---

## 跨平台本地开发与构建

### 通用前置要求

所有平台均需安装以下基础工具链：

- **Node.js** 18+（推荐 20 LTS）与 `npm`
- **Rust** 工具链（通过 [rustup](https://rustup.rs/) 安装稳定版 `rustc` / `cargo`）

拉取代码并安装前端依赖：

```bash
git clone https://github.com/SensCredo/dailyflow-todo.git
cd dailyflow-todo
npm install
```

运行开发模式（支持热重载）：

```bash
npm run tauri dev
```

---

### Windows 构建

#### 1. 环境准备
- 安装 [Visual Studio C++ Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/)（勾选「使用 C++ 的桌面开发」工作负载）
- 确保已安装 **Microsoft Edge WebView2 Runtime**（Windows 10/11 通常默认自带）

#### 2. 打包构建
```bash
npm run tauri build
```

#### 3. 构建产物
- 可执行文件：`src-tauri/target/release/dailyflow-todo.exe`
- NSIS 安装包：`src-tauri/target/release/bundle/nsis/DailyFlow_*_x64-setup.exe`
- MSI 安装包：`src-tauri/target/release/bundle/msi/DailyFlow_*_x64_en-US.msi`

---

### macOS 构建

#### 1. 环境准备
安装 Xcode Command Line Tools：

```bash
xcode-select --install
```

#### 2. 打包构建

构建当前本机架构：

```bash
npm run tauri build
```

如需构建指定架构或 Universal 通用包，先添加对应的 Rust 编译目标：

```bash
# Apple Silicon (M 系列芯片)
rustup target add aarch64-apple-darwin
npm run tauri build -- --target aarch64-apple-darwin

# Intel (x86_64)
rustup target add x86_64-apple-darwin
npm run tauri build -- --target x86_64-apple-darwin

# Universal 通用包（同时包含 Apple Silicon 与 Intel）
rustup target add aarch64-apple-darwin x86_64-apple-darwin
npm run tauri build -- --target universal-apple-darwin
```

#### 3. 构建产物
- 应用包：`src-tauri/target/<target>/release/bundle/macos/DailyFlow.app`
- DMG 镜像：`src-tauri/target/<target>/release/bundle/dmg/DailyFlow_*.dmg`

---

### Linux 构建

> **依赖说明**：除 Tauri v2 必需的 WebKitGTK / GTK3 / AppIndicator 依赖外，本项目内置的跨平台屏幕截图库（`xcap`）还依赖 X11 (`xcb`/`xrandr`)、Wayland/PipeWire、D-Bus 与 `libclang` 等开发库。

#### 1. 安装系统依赖

**Ubuntu 24.04+ / Debian 12+ / Linux Mint：**
```bash
sudo apt-get update
sudo apt-get install -y \
  build-essential curl wget file pkg-config \
  libssl-dev libgtk-3-dev libwebkit2gtk-4.1-dev \
  libayatana-appindicator3-dev librsvg2-dev patchelf libxdo-dev \
  libclang-dev clang \
  libxcb1-dev libxcb-randr0-dev libxcb-shm0-dev libxcb-shape0-dev libxcb-xfixes0-dev \
  libxrandr-dev libdbus-1-dev libpipewire-0.3-dev libspa-0.2-dev libwayland-dev libegl-dev libgbm-dev \
  rpm xdg-utils
```

**Fedora / RHEL / CentOS：**
```bash
sudo dnf install -y \
  @development-tools pkgconf-pkg-config curl wget file \
  openssl-devel gtk3-devel webkit2gtk4.1-devel \
  libappindicator-gtk3-devel librsvg2-devel patchelf libxdotool-devel \
  clang clang-devel \
  libxcb-devel libXrandr-devel dbus-devel pipewire-devel \
  wayland-devel mesa-libEGL-devel mesa-libgbm-devel rpm-build
```

**Arch Linux / Manjaro：**
```bash
sudo pacman -S --needed \
  base-devel curl wget file pkgconf openssl gtk3 webkit2gtk-4.1 \
  libappindicator-gtk3 librsvg patchelf xdotool clang \
  libxcb libxrandr dbus pipewire wayland mesa
```

#### 2. 打包构建
```bash
NO_STRIP=true npm run tauri build
```

> **提示**：在 Ubuntu 24.04 等较新发行版上打包 AppImage 时建议附加 `NO_STRIP=true`（避免 `linuxdeploy` 的 `strip` 对 `.relr.dyn` 段报错）；若在无 FUSE 环境（如容器或 CI）中构建，可同时设置 `APPIMAGE_EXTRACT_AND_RUN=1`。

#### 3. 构建产物
- `.deb` 安装包：`src-tauri/target/release/bundle/deb/DailyFlow_*_amd64.deb`
- `.rpm` 安装包：`src-tauri/target/release/bundle/rpm/DailyFlow-*.x86_64.rpm`
- `.AppImage` 便携包：`src-tauri/target/release/bundle/appimage/DailyFlow_*_amd64.AppImage`

---

## 数据存储位置

所有待办清单、固定任务模板、AI 总结、截图识别历史与配置均以本地 JSON 文件持久化保存（不会上传至第三方服务器，仅在调用 AI 功能时与你配置的模型接口通信）：

| 平台 | 本地数据路径 |
| --- | --- |
| **Windows** | `%APPDATA%\com.dailyflow.todo\dailyflow_data.json` |
| **macOS** | `~/Library/Application Support/com.dailyflow.todo/dailyflow_data.json` |
| **Linux** | `~/.local/share/com.dailyflow.todo/dailyflow_data.json`（若设置了 `$XDG_DATA_HOME`，则为 `$XDG_DATA_HOME/com.dailyflow.todo/dailyflow_data.json`） |

---

## 平台权限与使用说明

### macOS
- **首次打开提示「已损坏」或「无法验证开发者」**：由于 GitHub Releases 中的 macOS 包暂未进行 Apple Developer 付费公证签名，请将应用拖入 `/Applications` 后在终端执行一次：
  ```bash
  xattr -cr /Applications/DailyFlow.app
  ```
- **屏幕截图与全局快捷键权限**：首次使用全局快捷键截图识别时，请在「系统设置 → 隐私与安全性」中为 **DailyFlow** 开启 **录屏与系统录音（Screen Recording）** 与 **辅助功能（Accessibility）** 权限，开启后重启应用即可生效。

### Linux
- **运行 AppImage**：下载后先赋予可执行权限再运行：
  ```bash
  chmod +x DailyFlow_*_amd64.AppImage
  ./DailyFlow_*_amd64.AppImage
  ```
- **X11 与 Wayland**：在 X11 会话下全局快捷键与屏幕截图可直接使用；在 Wayland 会话下，屏幕截图通过 PipeWire / XDG Desktop Portal 进行授权，全局快捷键行为取决于桌面环境（GNOME / KDE 等）对全局快捷键协议的支持情况。
- **系统托盘图标**：GNOME 桌面环境如需显示系统托盘图标，建议启用 `AppIndicator and KStatusNotifierItem Support` 扩展。

---

## 技术栈与目录结构

- **桌面框架**：[Tauri v2](https://v2.tauri.app/)（系统托盘、全局快捷键 `tauri-plugin-global-shortcut`、系统通知 `tauri-plugin-notification`）
- **后端核心**：Rust（`xcap` 跨平台截屏、`image` 图像裁剪编码、`reqwest` + `rustls` AI 接口调用、`tokio` 定时总结调度）
- **前端界面**：React 18 + TypeScript + Tailwind CSS + Vite + Lucide Icons

```text
dailyflow-todo/
├── .github/workflows/release.yml   # Windows / macOS / Linux 多平台自动构建与 Release 发布
├── src/                            # React + TypeScript 前端界面与截图框选蒙层
│   ├── components/                 # 每日清单、固定模板、AI 总结、截图记录与设置视图
│   ├── ScreenshotOverlay.tsx       # 全屏截图框选窗口
│   └── App.tsx
└── src-tauri/                      # Tauri v2 / Rust 后端
    ├── src/
    │   ├── lib.rs                  # Tauri 命令、系统托盘、全局快捷键与自动总结调度
    │   ├── ai.rs                   # OpenAI 兼容文本总结与多模态视觉识别
    │   ├── capture.rs              # 跨平台屏幕捕获与裁剪
    │   ├── storage.rs              # 本地 JSON 持久化与统计
    │   └── models.rs               # 数据模型定义
    ├── Cargo.toml
    └── tauri.conf.json
```
