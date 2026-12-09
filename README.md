# DailyFlow — AI 每日 TODO 桌面应用（Windows / Tauri v2）

基于 **Tauri v2 + Rust + React + TypeScript + Tailwind CSS** 构建的轻量级 Windows 桌面 TODO 软件，内置每日清单管理、每日固定待办模板、OpenAI 兼容 AI 总结与全局快捷键截图识别提取待办功能。

## 核心功能

1. **每日 TODO 清单与每日固定项**
   - 按日期（`YYYY-MM-DD`）独立管理每日 TODO 清单页，右侧提供月历快速切换与完成状态/总结圆点提示。
   - 可配置「每日固定 TODO 项」（支持每天 / 工作日 / 周末 / 自定义星期循环），每日打开新日期页时自动按规则填充，也可一键同步新模板到当日、将未完成项顺延至次日。
   - 支持优先级、备注、建议时间、标签、来源标记（手动 / 每日固定 / 截图 AI）与搜索筛选。

2. **自定义 AI 模型与自动每日 / 周总结**
   - 支持配置任意 **OpenAI 兼容接口**（访问链接 `Base URL` + `API Key` + 模型名称），内置 OpenAI、通义千问 DashScope、DeepSeek、智谱 GLM、OpenRouter、本地 Ollama 快捷预设，支持一键「测试连接」。
   - 支持手动一键生成与按计划时间自动生成 **每日总结** 与 **周总结**（Markdown 格式，支持二次编辑、复制、查看历史与本周每日进度柱状图）。

3. **全局快捷键截图框选 & AI 自动识别提取待办**
   - 默认全局快捷键 `Alt+Shift+S`（可在设置页自定义录制，支持系统托盘后台常驻随时唤起）。
   - 唤起后冻结当前屏幕画面并显示全屏框选蒙层，拖动框选文字区域即可裁剪并调用多模态视觉模型 OCR 识别文字、整理出待办事项。
   - 支持「确认预览模式」（核对原文并微调待办后添加）和「全自动静默添加模式」（识别后直接写入今日 TODO 并推送 Windows 通知），同时支持在「截图识别」页直接拖拽或 `Ctrl+V` 粘贴图片。
   - 支持为视觉识别单独配置独立的视觉模型名称、Base URL 与 API Key（例如文本总结用 DeepSeek、截图识别用 Qwen-VL / GPT-4o）。

## 本地开发与打包

### 环境要求
- Node.js 18+
- Rust Toolchain (`rustc` / `cargo`) 与 Visual Studio C++ Build Tools（Windows）
- WebView2 Runtime（Windows 10/11 默认自带）

### 运行开发模式
```bash
npm install
npm run tauri dev
```

### 构建 Windows 桌面程序与安装包
```bash
npm run tauri build
```
构建产物位于 `src-tauri/target/release/`（可执行文件 `dailyflow-todo.exe` 以及 `bundle/` 下的 MSI / NSIS 安装包）。

## 数据存储位置
所有待办清单、固定任务模板、AI 总结、截图记录和配置均保存在本地 Windows 应用数据目录：
`%APPDATA%\com.dailyflow.todo\dailyflow_data.json`
