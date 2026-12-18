import React, { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Edit3,
  Loader2,
  RefreshCw,
  Save,
  Sparkles,
  TrendingUp,
} from "lucide-react";
import { api } from "../api";
import type { AutoSummaryStatus, SummaryRecord, SummaryStats } from "../types";
import {
  addDays,
  formatDateDisplay,
  getIsoWeekKey,
  getTodayStr,
  getWeekDateRange,
  shiftIsoWeek,
} from "../utils/date";
import { MarkdownView } from "./MarkdownView";

interface SummariesViewProps {
  summaries: SummaryRecord[];
  initialTab?: "daily" | "weekly";
  initialDate?: string;
  aiConfigured: boolean;
  autoSummaryStatus: AutoSummaryStatus | null;
  onCheckAutoSummaryNow: () => Promise<void>;
  onRefreshSummaries: () => Promise<void>;
  onGoToSettings: () => void;
  onNotify: (msg: string, type?: "success" | "error" | "info") => void;
}

export const SummariesView: React.FC<SummariesViewProps> = ({
  summaries,
  initialTab = "daily",
  initialDate,
  aiConfigured,
  autoSummaryStatus,
  onCheckAutoSummaryNow,
  onRefreshSummaries,
  onGoToSettings,
  onNotify,
}) => {
  const [tab, setTab] = useState<"daily" | "weekly">(initialTab);
  const [selectedDate, setSelectedDate] = useState<string>(
    initialDate || getTodayStr()
  );
  const [selectedWeek, setSelectedWeek] = useState<string>(getIsoWeekKey());
  const [stats, setStats] = useState<SummaryStats | null>(null);
  const [generating, setGenerating] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draftContent, setDraftContent] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (initialDate) {
      setSelectedDate(initialDate);
    }
  }, [initialDate]);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  const periodKey = tab === "daily" ? selectedDate : selectedWeek;

  const currentRecord = useMemo(
    () =>
      summaries.find(
        (s) => s.kind === tab && s.period_key === periodKey
      ) ?? null,
    [summaries, tab, periodKey]
  );

  const filteredHistory = useMemo(
    () => summaries.filter((s) => s.kind === tab),
    [summaries, tab]
  );

  useEffect(() => {
    let cancelled = false;
    api
      .getPeriodStats(tab, periodKey)
      .then((res) => {
        if (!cancelled) setStats(res);
      })
      .catch(() => {});
    setEditing(false);
    return () => {
      cancelled = true;
    };
  }, [tab, periodKey, summaries]);

  const handleGenerate = async () => {
    if (!aiConfigured) {
      onNotify("请先在设置中配置 AI 模型访问链接与 API Key", "error");
      onGoToSettings();
      return;
    }
    setGenerating(true);
    try {
      if (tab === "daily") {
        await api.generateDailySummary(selectedDate);
      } else {
        await api.generateWeeklySummary(selectedWeek);
      }
      await onRefreshSummaries();
      setEditing(false);
      onNotify(
        tab === "daily" ? "每日总结生成完成！" : "周总结生成完成！",
        "success"
      );
    } catch (err) {
      onNotify(String(err), "error");
    } finally {
      setGenerating(false);
    }
  };

  const handleSaveManualEdit = async () => {
    try {
      await api.saveSummaryContent(tab, periodKey, draftContent);
      await onRefreshSummaries();
      setEditing(false);
      onNotify("总结内容已保存", "success");
    } catch (err) {
      onNotify(String(err), "error");
    }
  };

  const handleCopy = async () => {
    if (!currentRecord) return;
    try {
      await navigator.clipboard.writeText(currentRecord.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      onNotify("复制失败", "error");
    }
  };

  const weekRange = useMemo(
    () => getWeekDateRange(selectedWeek),
    [selectedWeek]
  );
  const dateInfo = useMemo(
    () => formatDateDisplay(selectedDate),
    [selectedDate]
  );

  return (
    <div className="h-full flex flex-col overflow-hidden">
      {/* Header */}
      <header className="px-6 py-4 bg-white border-b border-slate-200/80 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-4">
          <div>
            <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-indigo-600" />
              AI 智能总结
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              支持手动一键生成与按计划自动生成每日复盘、每周复盘。
            </p>
          </div>

          <div className="flex items-center bg-slate-100 rounded-lg p-0.5">
            <button
              onClick={() => setTab("daily")}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition ${
                tab === "daily"
                  ? "bg-white text-indigo-600 shadow-sm"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              每日总结
            </button>
            <button
              onClick={() => setTab("weekly")}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition ${
                tab === "weekly"
                  ? "bg-white text-indigo-600 shadow-sm"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              周总结
            </button>
          </div>
        </div>

        {/* Period Switcher */}
        <div className="flex items-center gap-2">
          {tab === "daily" ? (
            <div className="flex items-center bg-slate-100 rounded-lg p-0.5">
              <button
                onClick={() => setSelectedDate(addDays(selectedDate, -1))}
                className="p-1.5 rounded-md hover:bg-white text-slate-600"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                onClick={() => setSelectedDate(getTodayStr())}
                className="px-3 py-1 text-xs font-semibold text-slate-800 hover:bg-white rounded-md"
              >
                {selectedDate} ({dateInfo.weekday})
              </button>
              <button
                onClick={() => setSelectedDate(addDays(selectedDate, 1))}
                className="p-1.5 rounded-md hover:bg-white text-slate-600"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          ) : (
            <div className="flex items-center bg-slate-100 rounded-lg p-0.5">
              <button
                onClick={() => setSelectedWeek(shiftIsoWeek(selectedWeek, -1))}
                className="p-1.5 rounded-md hover:bg-white text-slate-600"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                onClick={() => setSelectedWeek(getIsoWeekKey())}
                className="px-3 py-1 text-xs font-semibold text-slate-800 hover:bg-white rounded-md"
              >
                {selectedWeek} ({weekRange.start.slice(5)} ~{" "}
                {weekRange.end.slice(5)})
              </button>
              <button
                onClick={() => setSelectedWeek(shiftIsoWeek(selectedWeek, 1))}
                className="p-1.5 rounded-md hover:bg-white text-slate-600"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          )}

          <button
            onClick={handleGenerate}
            disabled={generating}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white shadow-sm transition"
          >
            {generating ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Sparkles className="w-3.5 h-3.5" />
            )}
            {generating
              ? "AI 总结生成中..."
              : currentRecord
              ? "重新生成"
              : "AI 生成总结"}
          </button>
        </div>
      </header>

      {/* Main Body */}
      <div className="flex-1 flex overflow-hidden">
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
          {!aiConfigured && (
            <div className="rounded-xl bg-amber-50 border border-amber-200 px-4 py-3 flex items-center justify-between gap-3">
              <p className="text-xs text-amber-800">
                尚未配置 AI 模型访问链接和 API Key，配置完成后即可一键或定时自动生成每日/周总结。
              </p>
              <button
                onClick={onGoToSettings}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-600 text-white hover:bg-amber-700 shrink-0"
              >
                前往配置 AI
              </button>
            </div>
          )}

          {autoSummaryStatus?.active_job && (
            <div className="rounded-xl bg-indigo-50 border border-indigo-200 px-4 py-3 flex items-center gap-2.5 text-xs text-indigo-800">
              <Loader2 className="w-4 h-4 animate-spin text-indigo-600 shrink-0" />
              <span>
                定时任务正在后台自动生成 <strong>{autoSummaryStatus.active_job}</strong>，完成后将自动刷新显示...
              </span>
            </div>
          )}

          {!autoSummaryStatus?.active_job && autoSummaryStatus?.last_error && (
            <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 flex items-center justify-between gap-3">
              <div className="flex items-start gap-2 text-xs text-rose-800 min-w-0">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <span className="break-all">
                  最近一次定时自动总结失败：{autoSummaryStatus.last_error}
                </span>
              </div>
              <button
                onClick={onCheckAutoSummaryNow}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold bg-white border border-rose-200 text-rose-700 hover:bg-rose-100 shrink-0 transition"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                立即重试
              </button>
            </div>
          )}

          {/* Metric Cards */}
          {stats && (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <div className="bg-white rounded-xl border border-slate-200/80 p-3.5">
                <div className="text-xs text-slate-500">完成率</div>
                <div className="text-2xl font-bold text-indigo-600 mt-1">
                  {stats.completion_rate.toFixed(1)}%
                </div>
                <div className="h-1.5 bg-slate-100 rounded-full mt-2 overflow-hidden">
                  <div
                    className="h-full bg-indigo-500 rounded-full"
                    style={{ width: `${Math.min(100, stats.completion_rate)}%` }}
                  />
                </div>
              </div>
              <div className="bg-white rounded-xl border border-slate-200/80 p-3.5">
                <div className="text-xs text-slate-500">已完成 / 总任务</div>
                <div className="text-2xl font-bold text-slate-900 mt-1">
                  {stats.completed}
                  <span className="text-sm font-normal text-slate-400">
                    {" "}
                    / {stats.total}
                  </span>
                </div>
                <div className="text-[11px] text-slate-400 mt-1">
                  待处理 {stats.pending} 项
                </div>
              </div>
              <div className="bg-white rounded-xl border border-slate-200/80 p-3.5">
                <div className="text-xs text-slate-500">每日固定项打卡</div>
                <div className="text-2xl font-bold text-emerald-600 mt-1">
                  {stats.fixed_completed}
                  <span className="text-sm font-normal text-slate-400">
                    {" "}
                    / {stats.fixed_total}
                  </span>
                </div>
                <div className="text-[11px] text-slate-400 mt-1">
                  高优完成 {stats.high_priority_completed}/
                  {stats.high_priority_total}
                </div>
              </div>
              <div className="bg-white rounded-xl border border-slate-200/80 p-3.5">
                <div className="text-xs text-slate-500">截图 AI 提取任务</div>
                <div className="text-2xl font-bold text-violet-600 mt-1">
                  {stats.ai_extracted_count}
                </div>
                <div className="text-[11px] text-slate-400 mt-1">
                  智能识别导入
                </div>
              </div>
            </div>
          )}

          {/* Weekly 7-Day Bar Chart */}
          {tab === "weekly" && stats && stats.daily_breakdown.length > 0 && (
            <div className="bg-white rounded-xl border border-slate-200/80 p-4">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                  <TrendingUp className="w-4 h-4 text-indigo-500" />
                  本周每日任务推进分布
                </h3>
                <span className="text-[11px] text-slate-400">
                  {weekRange.start} ~ {weekRange.end}
                </span>
              </div>
              <div className="grid grid-cols-7 gap-2 items-end h-28 pt-2">
                {stats.daily_breakdown.map((d, idx) => {
                  const maxTotal = Math.max(
                    1,
                    ...stats.daily_breakdown.map((x) => x.total)
                  );
                  const totalH = Math.round((d.total / maxTotal) * 76);
                  const doneH =
                    d.total > 0
                      ? Math.round((d.completed / d.total) * totalH)
                      : 0;
                  const dayLabels = [
                    "周一",
                    "周二",
                    "周三",
                    "周四",
                    "周五",
                    "周六",
                    "周日",
                  ];
                  return (
                    <div
                      key={d.date}
                      className="flex flex-col items-center gap-1"
                    >
                      <div className="text-[10px] text-slate-400">
                        {d.completed}/{d.total}
                      </div>
                      <div className="w-full max-w-[32px] h-20 bg-slate-100 rounded-md flex items-end overflow-hidden p-0.5">
                        <div
                          className="w-full bg-indigo-200/70 rounded-sm relative flex items-end overflow-hidden"
                          style={{ height: `${Math.max(d.total > 0 ? 8 : 0, totalH)}px` }}
                        >
                          <div
                            className="w-full bg-indigo-600 rounded-sm transition-all"
                            style={{ height: `${doneH}px` }}
                          />
                        </div>
                      </div>
                      <div className="text-[11px] font-medium text-slate-600">
                        {dayLabels[idx] || d.date.slice(5)}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Summary Content Area */}
          <div className="bg-white rounded-xl border border-slate-200/80 shadow-sm overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-bold text-slate-900">
                  {currentRecord
                    ? currentRecord.title
                    : tab === "daily"
                    ? `${selectedDate} 每日总结`
                    : `${selectedWeek} 周度总结`}
                </h2>
                {currentRecord?.auto_generated && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200">
                    自动生成
                  </span>
                )}
              </div>

              {currentRecord && (
                <div className="flex items-center gap-1.5">
                  {editing ? (
                    <>
                      <button
                        onClick={() => setEditing(false)}
                        className="px-2.5 py-1 rounded-lg text-xs text-slate-600 hover:bg-slate-100"
                      >
                        取消
                      </button>
                      <button
                        onClick={handleSaveManualEdit}
                        className="inline-flex items-center gap-1 px-3 py-1 rounded-lg text-xs font-semibold bg-indigo-600 text-white hover:bg-indigo-700"
                      >
                        <Save className="w-3.5 h-3.5" />
                        保存修改
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        onClick={() => {
                          setDraftContent(currentRecord.content);
                          setEditing(true);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs text-slate-600 hover:bg-slate-100"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        编辑
                      </button>
                      <button
                        onClick={handleCopy}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs text-slate-600 hover:bg-slate-100"
                      >
                        {copied ? (
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        {copied ? "已复制" : "复制 Markdown"}
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>

            <div className="p-5">
              {generating ? (
                <div className="py-16 text-center space-y-3">
                  <Loader2 className="w-8 h-8 text-indigo-500 animate-spin mx-auto" />
                  <p className="text-sm font-medium text-slate-700">
                    AI 正在分析您的待办完成记录并撰写复盘总结...
                  </p>
                  <p className="text-xs text-slate-400">通常需要 5–15 秒</p>
                </div>
              ) : editing ? (
                <textarea
                  value={draftContent}
                  onChange={(e) => setDraftContent(e.target.value)}
                  rows={16}
                  className="w-full rounded-lg border border-slate-200 p-3 text-sm font-mono text-slate-800 outline-none focus:border-indigo-400 leading-relaxed"
                />
              ) : currentRecord ? (
                <MarkdownView content={currentRecord.content} />
              ) : (
                <div className="py-14 text-center">
                  <Sparkles className="w-9 h-9 text-indigo-200 mx-auto mb-3" />
                  <p className="text-sm font-medium text-slate-700">
                    当前周期尚未生成 AI 总结
                  </p>
                  <p className="text-xs text-slate-400 mt-1 mb-4">
                    点击右上角“AI 生成总结”按钮，或等待设置的定时任务自动触发。
                  </p>
                  <button
                    onClick={handleGenerate}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    立即生成{tab === "daily" ? "每日" : "本周"}总结
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* History Sidebar */}
        <aside className="w-64 border-l border-slate-200/80 bg-white/80 p-4 overflow-y-auto hidden xl:block shrink-0">
          <h3 className="text-xs font-bold text-slate-700 mb-3 flex items-center gap-1.5">
            <Calendar className="w-3.5 h-3.5 text-indigo-500" />
            历史{tab === "daily" ? "每日" : "周"}总结 ({filteredHistory.length})
          </h3>
          {filteredHistory.length === 0 ? (
            <p className="text-xs text-slate-400">暂无历史记录</p>
          ) : (
            <div className="space-y-1.5">
              {filteredHistory.map((item) => {
                const active = item.period_key === periodKey;
                return (
                  <button
                    key={item.id}
                    onClick={() => {
                      if (tab === "daily") setSelectedDate(item.period_key);
                      else setSelectedWeek(item.period_key);
                    }}
                    className={`w-full text-left px-3 py-2.5 rounded-lg border transition ${
                      active
                        ? "bg-indigo-50 border-indigo-200 text-indigo-900"
                        : "bg-white border-slate-100 hover:border-slate-200 text-slate-700"
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold">
                        {item.period_key}
                      </span>
                      <span className="text-[11px] font-medium text-indigo-600">
                        {item.stats.completion_rate.toFixed(0)}%
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-400 mt-0.5 truncate">
                      完成 {item.stats.completed}/{item.stats.total} 项
                      {item.auto_generated ? " · 自动" : ""}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
};
