import React, { useEffect, useState } from "react";
import {
  AlertCircle,
  Bot,
  Camera,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  Keyboard,
  Loader2,
  RefreshCw,
  Save,
  Settings as SettingsIcon,
  Zap,
} from "lucide-react";
import { api } from "../api";
import type {
  AppSettings,
  AutoSummaryStatus,
  ConnectionTestResult,
  ShortcutStatus,
} from "../types";

interface SettingsViewProps {
  settings: AppSettings;
  shortcutStatus: ShortcutStatus;
  autoSummaryStatus: AutoSummaryStatus | null;
  onCheckAutoSummaryNow: () => Promise<void>;
  onSaveSettings: (next: AppSettings) => Promise<void>;
  onNotify: (msg: string, type?: "success" | "error" | "info") => void;
}

function formatClockTime(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

const PROVIDER_PRESETS = [
  {
    name: "OpenAI",
    base_url: "https://api.openai.com/v1",
    model: "gpt-4o-mini",
    vision_model: "gpt-4o",
  },
  {
    name: "通义千问 (DashScope)",
    base_url: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    model: "qwen-plus",
    vision_model: "qwen-vl-plus",
  },
  {
    name: "DeepSeek",
    base_url: "https://api.deepseek.com/v1",
    model: "deepseek-chat",
    vision_model: "",
  },
  {
    name: "智谱 GLM",
    base_url: "https://open.bigmodel.cn/api/paas/v4",
    model: "glm-4-flash",
    vision_model: "glm-4v-flash",
  },
  {
    name: "OpenRouter",
    base_url: "https://openrouter.ai/api/v1",
    model: "openai/gpt-4o-mini",
    vision_model: "openai/gpt-4o",
  },
  {
    name: "本地 Ollama",
    base_url: "http://127.0.0.1:11434/v1",
    model: "qwen2.5:7b",
    vision_model: "qwen2.5vl:7b",
  },
];

const SHORTCUT_PRESETS = [
  "Alt+Shift+S",
  "Ctrl+Shift+A",
  "Ctrl+Alt+T",
  "Alt+Q",
  "F9",
];

function keyEventToShortcut(e: React.KeyboardEvent): string | null {
  const ignored = ["Control", "Shift", "Alt", "Meta"];
  if (ignored.includes(e.key)) return null;

  const parts: string[] = [];
  if (e.ctrlKey) parts.push("Ctrl");
  if (e.altKey) parts.push("Alt");
  if (e.shiftKey) parts.push("Shift");

  let keyName = e.key;
  if (keyName.length === 1) {
    keyName = keyName.toUpperCase();
  } else if (keyName === " ") {
    keyName = "Space";
  } else if (/^F\d{1,2}$/i.test(keyName)) {
    keyName = keyName.toUpperCase();
  } else {
    return null;
  }

  // Require at least one modifier unless it's a Function key
  if (parts.length === 0 && !/^F\d{1,2}$/.test(keyName)) {
    return null;
  }
  parts.push(keyName);
  return parts.join("+");
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  shortcutStatus,
  autoSummaryStatus,
  onCheckAutoSummaryNow,
  onSaveSettings,
  onNotify,
}) => {
  const [form, setForm] = useState<AppSettings>(settings);
  const [showKey, setShowKey] = useState(false);
  const [showVisionKey, setShowVisionKey] = useState(false);
  const [showAdvancedVision, setShowAdvancedVision] = useState(
    Boolean(settings.ai.vision_base_url || settings.ai.vision_api_key)
  );
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<ConnectionTestResult | null>(
    null
  );
  const [saving, setSaving] = useState(false);
  const [checkingSchedule, setCheckingSchedule] = useState(false);
  const [recordingShortcut, setRecordingShortcut] = useState(false);

  useEffect(() => {
    setForm(settings);
  }, [settings]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSaveSettings(form);
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await api.testAiConnection(form.ai);
      setTestResult(res);
      if (res.ok) {
        onNotify(`AI 模型连接成功 (${res.latency_ms}ms)`, "success");
      } else {
        onNotify(res.message, "error");
      }
    } catch (err) {
      setTestResult({
        ok: false,
        message: String(err),
        latency_ms: 0,
      });
    } finally {
      setTesting(false);
    }
  };

  const applyPreset = (preset: (typeof PROVIDER_PRESETS)[number]) => {
    setForm((prev) => ({
      ...prev,
      ai: {
        ...prev.ai,
        base_url: preset.base_url,
        model: preset.model,
        vision_model: preset.vision_model || prev.ai.vision_model,
      },
    }));
  };

  return (
    <div className="h-full flex flex-col overflow-hidden">
      <header className="px-6 py-5 bg-white border-b border-slate-200/80 flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <SettingsIcon className="w-5 h-5 text-indigo-600" />
            系统与 AI 设置
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            配置 OpenAI 兼容的 AI 接口、全局截图识别快捷键和自动总结计划。
          </p>
        </div>

        <button
          onClick={handleSave}
          disabled={saving}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white shadow-sm transition"
        >
          {saving ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Save className="w-3.5 h-3.5" />
          )}
          保存设置
        </button>
      </header>

      <form
        onSubmit={handleSave}
        className="flex-1 overflow-y-auto px-6 py-5 space-y-6"
      >
        <div className="max-w-3xl space-y-6">
          {/* 1. AI Model Settings */}
          <section className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Bot className="w-4 h-4 text-indigo-600" />
                AI 模型配置（兼容 OpenAI 接口协议）
              </h2>
              <button
                type="button"
                onClick={handleTest}
                disabled={testing}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 transition"
              >
                {testing ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Zap className="w-3.5 h-3.5" />
                )}
                测试连接
              </button>
            </div>

            {/* Provider Quick Presets */}
            <div>
              <div className="text-[11px] text-slate-500 mb-1.5">
                快速填充常见服务商地址：
              </div>
              <div className="flex flex-wrap gap-1.5">
                {PROVIDER_PRESETS.map((p) => (
                  <button
                    key={p.name}
                    type="button"
                    onClick={() => applyPreset(p)}
                    className="px-2.5 py-1 rounded-md text-xs bg-slate-100 hover:bg-indigo-50 hover:text-indigo-700 text-slate-700 transition"
                  >
                    {p.name}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              <div className="md:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  访问链接 (Base URL) *
                </label>
                <input
                  type="text"
                  value={form.ai.base_url}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      ai: { ...form.ai, base_url: e.target.value },
                    })
                  }
                  placeholder="https://api.openai.com/v1"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
                />
                <p className="text-[11px] text-slate-400 mt-1">
                  自动兼容以 `/v1` 结尾或完整 `/chat/completions` 路径。
                </p>
              </div>

              <div className="md:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  API Key
                </label>
                <div className="relative">
                  <input
                    type={showKey ? "text" : "password"}
                    value={form.ai.api_key}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        ai: { ...form.ai, api_key: e.target.value },
                      })
                    }
                    placeholder="sk-..."
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 pr-10 text-xs font-mono outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((s) => !s)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  >
                    {showKey ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  文本总结模型名称 *
                </label>
                <input
                  type="text"
                  value={form.ai.model}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      ai: { ...form.ai, model: e.target.value },
                    })
                  }
                  placeholder="如 gpt-4o-mini / qwen-plus / deepseek-chat"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono outline-none focus:border-indigo-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  截图识别视觉模型（留空则复用上方模型）
                </label>
                <input
                  type="text"
                  value={form.ai.vision_model}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      ai: { ...form.ai, vision_model: e.target.value },
                    })
                  }
                  placeholder="如 gpt-4o / qwen-vl-plus / glm-4v-flash"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono outline-none focus:border-indigo-500"
                />
              </div>
            </div>

            {/* Optional separate vision endpoint */}
            <div className="pt-1">
              <button
                type="button"
                onClick={() => setShowAdvancedVision((v) => !v)}
                className="text-xs font-medium text-indigo-600 hover:text-indigo-800"
              >
                {showAdvancedVision
                  ? "收起独立视觉模型接口配置 ▲"
                  : "需要为截图识别单独配置不同服务商的 URL / API Key？点击展开 ▼"}
              </button>

              {showAdvancedVision && (
                <div className="mt-3 p-3.5 rounded-xl bg-slate-50 border border-slate-200/80 grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      独立视觉接口 Base URL（可选）
                    </label>
                    <input
                      type="text"
                      value={form.ai.vision_base_url}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          ai: { ...form.ai, vision_base_url: e.target.value },
                        })
                      }
                      placeholder="留空则沿用主访问链接"
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-mono outline-none focus:border-indigo-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      独立视觉接口 API Key（可选）
                    </label>
                    <div className="relative">
                      <input
                        type={showVisionKey ? "text" : "password"}
                        value={form.ai.vision_api_key}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            ai: { ...form.ai, vision_api_key: e.target.value },
                          })
                        }
                        placeholder="留空则沿用主 API Key"
                        className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 pr-8 text-xs font-mono outline-none focus:border-indigo-500"
                      />
                      <button
                        type="button"
                        onClick={() => setShowVisionKey((s) => !s)}
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400"
                      >
                        {showVisionKey ? (
                          <EyeOff className="w-3.5 h-3.5" />
                        ) : (
                          <Eye className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                自定义总结风格指令（可选）
              </label>
              <input
                type="text"
                value={form.ai.summary_prompt_extra}
                onChange={(e) =>
                  setForm({
                    ...form,
                    ai: { ...form.ai, summary_prompt_extra: e.target.value },
                  })
                }
                placeholder="例如：语气更鼓励一些，重点关注技术研发类任务，控制在 300 字以内"
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs outline-none focus:border-indigo-500"
              />
            </div>

            {testResult && (
              <div
                className={`rounded-xl px-3.5 py-2.5 text-xs flex items-start gap-2 ${
                  testResult.ok
                    ? "bg-emerald-50 border border-emerald-200 text-emerald-800"
                    : "bg-rose-50 border border-rose-200 text-rose-800"
                }`}
              >
                {testResult.ok ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
                ) : (
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                )}
                <div>
                  <div className="font-medium break-all">
                    {testResult.message}
                  </div>
                  {testResult.latency_ms > 0 && (
                    <div className="text-[11px] opacity-80 mt-0.5">
                      响应耗时：{testResult.latency_ms} ms
                    </div>
                  )}
                </div>
              </div>
            )}
          </section>

          {/* 2. Screenshot Hotkey Settings */}
          <section className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-5 space-y-4">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Camera className="w-4 h-4 text-violet-600" />
              截图框选识别 TODO 设置
            </h2>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                全局唤起截图框快捷键
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[200px]">
                  <Keyboard className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    readOnly
                    value={
                      recordingShortcut
                        ? "请直接按下组合键（如 Alt+Shift+S）..."
                        : form.screenshot_shortcut
                    }
                    onFocus={() => setRecordingShortcut(true)}
                    onBlur={() => setRecordingShortcut(false)}
                    onKeyDown={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      const combo = keyEventToShortcut(e);
                      if (combo) {
                        setForm({ ...form, screenshot_shortcut: combo });
                        setRecordingShortcut(false);
                      }
                    }}
                    className={`w-full pl-9 pr-3 py-2 rounded-lg border text-xs font-mono cursor-pointer outline-none transition ${
                      recordingShortcut
                        ? "border-violet-500 ring-2 ring-violet-100 bg-violet-50/40 text-violet-700"
                        : "border-slate-200 bg-slate-50 text-slate-800"
                    }`}
                  />
                </div>
                <div className="flex flex-wrap gap-1">
                  {SHORTCUT_PRESETS.map((sc) => (
                    <button
                      key={sc}
                      type="button"
                      onClick={() =>
                        setForm({ ...form, screenshot_shortcut: sc })
                      }
                      className={`px-2 py-1.5 rounded-md text-[11px] font-mono border transition ${
                        form.screenshot_shortcut === sc
                          ? "bg-violet-600 text-white border-violet-600"
                          : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
                      }`}
                    >
                      {sc}
                    </button>
                  ))}
                </div>
              </div>

              <div
                className={`mt-2 text-xs flex items-center gap-1.5 ${
                  shortcutStatus.registered
                    ? "text-emerald-600"
                    : "text-amber-600"
                }`}
              >
                {shortcutStatus.registered ? (
                  <CheckCircle2 className="w-3.5 h-3.5" />
                ) : (
                  <AlertCircle className="w-3.5 h-3.5" />
                )}
                <span>当前状态：{shortcutStatus.message}</span>
              </div>
            </div>

            <label className="flex items-start gap-3 p-3 rounded-xl bg-slate-50 border border-slate-200/70 cursor-pointer">
              <input
                type="checkbox"
                checked={form.screenshot_auto_add}
                onChange={(e) =>
                  setForm({ ...form, screenshot_auto_add: e.target.checked })
                }
                className="mt-0.5 rounded border-slate-300 text-indigo-600"
              />
              <div>
                <div className="text-xs font-semibold text-slate-800">
                  框选完成后全自动静默识别并直接添加到当日 TODO
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  关闭时（推荐）：框选后会弹出识别预览窗口，您可以先核对文字、微调或勾选待办再添加；开启时：后台自动识别并直接写入今日清单，完成后弹出系统通知。
                </div>
              </div>
            </label>
          </section>

          {/* 3. Auto Summary Schedule & General */}
          <section className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-5 space-y-4">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Clock className="w-4 h-4 text-indigo-600" />
              自动每日 / 每周总结与托盘设置
            </h2>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/70 space-y-2.5">
                <label className="flex items-center justify-between cursor-pointer">
                  <span className="text-xs font-semibold text-slate-800">
                    自动生成每日总结
                  </span>
                  <input
                    type="checkbox"
                    checked={form.auto_daily_summary}
                    onChange={(e) =>
                      setForm({ ...form, auto_daily_summary: e.target.checked })
                    }
                    className="rounded border-slate-300 text-indigo-600"
                  />
                </label>
                <div className="flex items-center gap-2 text-xs text-slate-600">
                  <span>每日触发时间：</span>
                  <input
                    type="time"
                    value={form.auto_daily_summary_time}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        auto_daily_summary_time: e.target.value,
                      })
                    }
                    className="rounded-md border border-slate-200 bg-white px-2 py-1 text-xs"
                  />
                </div>
              </div>

              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/70 space-y-2.5">
                <label className="flex items-center justify-between cursor-pointer">
                  <span className="text-xs font-semibold text-slate-800">
                    自动生成每周总结
                  </span>
                  <input
                    type="checkbox"
                    checked={form.auto_weekly_summary}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        auto_weekly_summary: e.target.checked,
                      })
                    }
                    className="rounded border-slate-300 text-indigo-600"
                  />
                </label>
                <div className="flex items-center gap-2 text-xs text-slate-600">
                  <select
                    value={form.auto_weekly_summary_day}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        auto_weekly_summary_day: Number(e.target.value),
                      })
                    }
                    className="rounded-md border border-slate-200 bg-white px-2 py-1 text-xs"
                  >
                    <option value={5}>每周五</option>
                    <option value={6}>每周六</option>
                    <option value={7}>每周日</option>
                  </select>
                  <input
                    type="time"
                    value={form.auto_weekly_summary_time}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        auto_weekly_summary_time: e.target.value,
                      })
                    }
                    className="rounded-md border border-slate-200 bg-white px-2 py-1 text-xs"
                  />
                </div>
              </div>
            </div>

            {/* Live Auto Summary Scheduler Status */}
            {autoSummaryStatus && (
              <div
                className={`rounded-xl border px-3.5 py-3 text-xs space-y-1.5 ${
                  autoSummaryStatus.last_error
                    ? "bg-rose-50/70 border-rose-200 text-rose-800"
                    : autoSummaryStatus.block_reason
                    ? "bg-amber-50/70 border-amber-200 text-amber-800"
                    : "bg-indigo-50/50 border-indigo-100 text-slate-700"
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-medium">
                    {autoSummaryStatus.active_job ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-600 shrink-0" />
                        <span>
                          正在后台自动生成：{autoSummaryStatus.active_job}...
                        </span>
                      </>
                    ) : autoSummaryStatus.last_error ? (
                      <>
                        <AlertCircle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                        <span>最近一次自动总结执行失败</span>
                      </>
                    ) : autoSummaryStatus.block_reason ? (
                      <>
                        <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                        <span>定时总结等待 AI 配置完成</span>
                      </>
                    ) : (
                      <>
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        <span>
                          后台定时调度运行中 · 今日每日总结：
                          {autoSummaryStatus.daily_enabled
                            ? autoSummaryStatus.daily_done_today
                              ? "已生成"
                              : `待 ${autoSummaryStatus.daily_time} 自动触发`
                            : "已关闭"}
                        </span>
                      </>
                    )}
                  </div>

                  <button
                    type="button"
                    disabled={checkingSchedule || Boolean(autoSummaryStatus.active_job)}
                    onClick={async () => {
                      setCheckingSchedule(true);
                      try {
                        await onCheckAutoSummaryNow();
                      } finally {
                        setCheckingSchedule(false);
                      }
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 disabled:opacity-50 transition"
                  >
                    <RefreshCw
                      className={`w-3 h-3 ${
                        checkingSchedule ? "animate-spin" : ""
                      }`}
                    />
                    立即检查触发
                  </button>
                </div>

                {autoSummaryStatus.block_reason && (
                  <p className="text-[11px] leading-relaxed">
                    {autoSummaryStatus.block_reason}
                  </p>
                )}

                {autoSummaryStatus.last_error && (
                  <p className="text-[11px] leading-relaxed break-all">
                    原因：{autoSummaryStatus.last_error}
                    {autoSummaryStatus.next_retry_at && (
                      <span className="ml-1.5 opacity-80">
                        （将于 {formatClockTime(autoSummaryStatus.next_retry_at)} 自动重试，或点击右侧按钮立即重试）
                      </span>
                    )}
                  </p>
                )}

                {!autoSummaryStatus.last_error &&
                  !autoSummaryStatus.block_reason && (
                    <p className="text-[11px] text-slate-500">
                      后台常驻跨天时会自动初始化当日清单并按时触发；若关机或休眠错过昨日触发时间，次日打开程序后将自动补生成昨日总结。
                      {autoSummaryStatus.last_success_title &&
                        autoSummaryStatus.last_success_at && (
                          <span className="ml-1">
                            最近完成：{autoSummaryStatus.last_success_title}（
                            {formatClockTime(autoSummaryStatus.last_success_at)}）
                          </span>
                        )}
                    </p>
                  )}
              </div>
            )}

            <label className="flex items-start gap-3 p-3 rounded-xl bg-slate-50 border border-slate-200/70 cursor-pointer">
              <input
                type="checkbox"
                checked={form.minimize_to_tray}
                onChange={(e) =>
                  setForm({ ...form, minimize_to_tray: e.target.checked })
                }
                className="mt-0.5 rounded border-slate-300 text-indigo-600"
              />
              <div>
                <div className="text-xs font-semibold text-slate-800">
                  点击关闭按钮时最小化到 Windows 系统托盘
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  保持后台常驻，确保随时可按全局快捷键截图识别 TODO，并按时自动执行每日/每周总结。右键托盘图标可彻底退出。
                </div>
              </div>
            </label>
          </section>
        </div>
      </form>
    </div>
  );
};
