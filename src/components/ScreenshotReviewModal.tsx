import React, { useEffect, useState } from "react";
import {
  AlertCircle,
  CalendarDays,
  Camera,
  Check,
  FileText,
  Loader2,
  Plus,
  RefreshCw,
  Sparkles,
  Target,
  Trash2,
  X,
} from "lucide-react";
import { api } from "../api";
import type {
  AiExtractedTodo,
  CommitExtractedLongTermInput,
  CommitExtractedResult,
  Priority,
} from "../types";
import { getTodayStr } from "../utils/date";

interface ScreenshotReviewModalProps {
  imageDataUrl: string;
  defaultDate: string;
  aiConfigured: boolean;
  onClose: () => void;
  onGoToSettings: () => void;
  onCommitted: (date: string, result: CommitExtractedResult) => Promise<void>;
}

type CandidateDestination = "daily" | "long_term";

interface EditableCandidate extends AiExtractedTodo {
  selected: boolean;
  destination: CandidateDestination;
  target_date: string;
}

export const ScreenshotReviewModal: React.FC<ScreenshotReviewModalProps> = ({
  imageDataUrl,
  defaultDate,
  aiConfigured,
  onClose,
  onGoToSettings,
  onCommitted,
}) => {
  const [targetDate, setTargetDate] = useState(defaultDate || getTodayStr());
  const [defaultDestination, setDefaultDestination] =
    useState<CandidateDestination>("daily");
  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recognizedText, setRecognizedText] = useState("");
  const [briefSummary, setBriefSummary] = useState("");
  const [candidates, setCandidates] = useState<EditableCandidate[]>([]);
  const [saving, setSaving] = useState(false);

  const runAnalysis = async () => {
    if (!aiConfigured) {
      setError("请先在设置页配置支持图像识别的 AI 模型（Base URL、API Key 与视觉模型）。");
      return;
    }
    setAnalyzing(true);
    setError(null);
    try {
      const res = await api.analyzeImageForTodos(imageDataUrl, targetDate);
      setRecognizedText(res.recognized_text || "");
      setBriefSummary(res.brief_summary || "");
      setCandidates(
        (res.todos || []).map((t) => ({
          ...t,
          selected: true,
          destination: defaultDestination,
          target_date: "",
        }))
      );
    } catch (err) {
      setError(String(err));
    } finally {
      setAnalyzing(false);
    }
  };

  useEffect(() => {
    runAnalysis();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [imageDataUrl]);

  const updateCandidate = (idx: number, patch: Partial<EditableCandidate>) => {
    setCandidates((prev) =>
      prev.map((item, i) => (i === idx ? { ...item, ...patch } : item))
    );
  };

  const removeCandidate = (idx: number) => {
    setCandidates((prev) => prev.filter((_, i) => i !== idx));
  };

  const applyBatchDestination = (dest: CandidateDestination) => {
    setDefaultDestination(dest);
    setCandidates((prev) =>
      prev.map((item) => ({ ...item, destination: dest }))
    );
  };

  const addBlankCandidate = () => {
    setCandidates((prev) => [
      ...prev,
      {
        title: "",
        note: "",
        priority: "medium",
        tags: ["截图整理"],
        time_hint: null,
        selected: true,
        destination: defaultDestination,
        target_date: "",
      },
    ]);
  };

  const selectedCandidates = candidates.filter(
    (c) => c.selected && c.title.trim()
  );
  const selectedCount = selectedCandidates.length;
  const dailySelectedCount = selectedCandidates.filter(
    (c) => c.destination === "daily"
  ).length;
  const longTermSelectedCount = selectedCandidates.filter(
    (c) => c.destination === "long_term"
  ).length;

  const handleCommit = async () => {
    const chosenDaily: AiExtractedTodo[] = selectedCandidates
      .filter((c) => c.destination === "daily")
      .map(({ selected: _s, destination: _d, target_date: _td, ...rest }) => rest);

    const chosenLongTerm: CommitExtractedLongTermInput[] = selectedCandidates
      .filter((c) => c.destination === "long_term")
      .map((c) => ({
        title: c.title.trim(),
        note: c.note.trim(),
        priority: c.priority,
        tags: c.tags,
        target_date: c.target_date.trim() || null,
      }));

    setSaving(true);
    try {
      const result = await api.commitExtractedTodos({
        date: targetDate,
        image_preview: imageDataUrl,
        recognized_text: recognizedText,
        brief_summary: briefSummary,
        todos: chosenDaily,
        long_term_todos: chosenLongTerm,
      });
      await onCommitted(targetDate, result);
      onClose();
    } catch (err) {
      setError(String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-5xl max-h-[88vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between bg-slate-50/70">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-violet-100 text-violet-600 flex items-center justify-center">
              <Camera className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                AI 截图识别与待办整理
              </h2>
              <p className="text-[11px] text-slate-500">
                核对 AI 识别的原文与待办项，可逐条选择加入每日清单或长期任务
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center bg-slate-200/70 rounded-lg p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => applyBatchDestination("daily")}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md font-medium transition ${
                  defaultDestination === "daily"
                    ? "bg-white text-indigo-700 shadow-sm"
                    : "text-slate-600 hover:text-slate-900"
                }`}
                title="将全部候选项设为添加到每日清单"
              >
                <CalendarDays className="w-3 h-3" />
                每日清单
              </button>
              <button
                type="button"
                onClick={() => applyBatchDestination("long_term")}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md font-medium transition ${
                  defaultDestination === "long_term"
                    ? "bg-white text-teal-700 shadow-sm"
                    : "text-slate-600 hover:text-slate-900"
                }`}
                title="将全部候选项设为添加到长期任务"
              >
                <Target className="w-3 h-3" />
                长期任务
              </button>
            </div>

            <label className="text-xs text-slate-600 flex items-center gap-1.5">
              每日日期：
              <input
                type="date"
                value={targetDate}
                onChange={(e) => setTargetDate(e.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs"
              />
            </label>
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg hover:bg-slate-200/70 text-slate-500"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body Split */}
        <div className="flex-1 grid grid-cols-1 md:grid-cols-12 overflow-hidden">
          {/* Left: Screenshot + OCR Text */}
          <div className="md:col-span-5 border-r border-slate-100 p-4 overflow-y-auto space-y-4 bg-slate-50/40">
            <div>
              <div className="text-xs font-semibold text-slate-600 mb-2">
                框选截图预览
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-900/5 overflow-hidden flex items-center justify-center max-h-60">
                <img
                  src={imageDataUrl}
                  alt="框选截图"
                  className="max-w-full max-h-60 object-contain"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-xs font-semibold text-slate-600 flex items-center gap-1">
                  <FileText className="w-3.5 h-3.5 text-slate-400" />
                  AI 识别文字内容
                </span>
                <button
                  onClick={runAnalysis}
                  disabled={analyzing}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-indigo-600 hover:text-indigo-800 disabled:opacity-50"
                >
                  <RefreshCw
                    className={`w-3 h-3 ${analyzing ? "animate-spin" : ""}`}
                  />
                  重新识别
                </button>
              </div>
              {briefSummary && (
                <div className="mb-2 px-2.5 py-1.5 rounded-lg bg-indigo-50 text-indigo-800 text-xs">
                  {briefSummary}
                </div>
              )}
              <textarea
                value={recognizedText}
                onChange={(e) => setRecognizedText(e.target.value)}
                rows={7}
                placeholder={
                  analyzing ? "正在调用 AI 视觉模型识别文字..." : "识别出的文字将显示在这里"
                }
                className="w-full rounded-xl border border-slate-200 bg-white p-2.5 text-xs text-slate-700 leading-relaxed outline-none focus:border-indigo-400 resize-none"
              />
            </div>
          </div>

          {/* Right: Extracted TODOs */}
          <div className="md:col-span-7 p-4 overflow-y-auto flex flex-col">
            <div className="flex items-center justify-between mb-3">
              <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                <Sparkles className="w-4 h-4 text-violet-600" />
                整理出的待办事项 ({candidates.length})
              </div>
              <button
                type="button"
                onClick={addBlankCandidate}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-700"
              >
                <Plus className="w-3.5 h-3.5" />
                手动补充一条
              </button>
            </div>

            {analyzing ? (
              <div className="flex-1 flex flex-col items-center justify-center py-16 text-center space-y-3">
                <Loader2 className="w-8 h-8 text-violet-600 animate-spin" />
                <div className="text-sm font-medium text-slate-700">
                  AI 正在识别截图文字并提取待办事项...
                </div>
                <div className="text-xs text-slate-400">
                  自动梳理行动项、优先级、时间提示与分类标签
                </div>
              </div>
            ) : error ? (
              <div className="rounded-xl bg-rose-50 border border-rose-200 p-4 space-y-3">
                <div className="flex items-start gap-2 text-rose-800 text-xs">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                  <div className="break-all leading-relaxed">{error}</div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={runAnalysis}
                    className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-rose-600 text-white hover:bg-rose-700"
                  >
                    重试识别
                  </button>
                  <button
                    onClick={() => {
                      onClose();
                      onGoToSettings();
                    }}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium bg-white border border-rose-200 text-rose-700 hover:bg-rose-50"
                  >
                    检查 AI 模型配置
                  </button>
                </div>
              </div>
            ) : candidates.length === 0 ? (
              <div className="flex-1 flex flex-col items-center justify-center py-12 text-center border border-dashed border-slate-200 rounded-xl">
                <p className="text-sm font-medium text-slate-600">
                  AI 未从当前截图中发现明确的待办事项
                </p>
                <p className="text-xs text-slate-400 mt-1">
                  你可以查看左侧识别出的文字，或点击右上角“手动补充一条”。
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {candidates.map((item, idx) => {
                  const isLongTerm = item.destination === "long_term";
                  return (
                    <div
                      key={idx}
                      className={`rounded-xl border p-3 space-y-2 transition ${
                        !item.selected
                          ? "border-slate-200 bg-slate-50 opacity-60"
                          : isLongTerm
                          ? "border-teal-200 bg-teal-50/20"
                          : "border-violet-200 bg-violet-50/20"
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            updateCandidate(idx, { selected: !item.selected })
                          }
                          className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 ${
                            item.selected
                              ? isLongTerm
                                ? "bg-teal-600 border-teal-600 text-white"
                                : "bg-violet-600 border-violet-600 text-white"
                              : "bg-white border-slate-300"
                          }`}
                        >
                          {item.selected && <Check className="w-3.5 h-3.5" />}
                        </button>
                        <input
                          type="text"
                          value={item.title}
                          onChange={(e) =>
                            updateCandidate(idx, { title: e.target.value })
                          }
                          placeholder="待办事项标题"
                          className="flex-1 text-sm font-medium text-slate-900 bg-white rounded-lg border border-slate-200 px-2.5 py-1 outline-none focus:border-violet-400"
                        />

                        {/* Per-item Destination Switch */}
                        <div className="flex items-center bg-slate-100 rounded-lg p-0.5 text-[10px] shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              updateCandidate(idx, { destination: "daily" })
                            }
                            className={`inline-flex items-center gap-0.5 px-2 py-0.5 rounded font-medium transition ${
                              !isLongTerm
                                ? "bg-white text-indigo-700 shadow-xs"
                                : "text-slate-500 hover:text-slate-800"
                            }`}
                          >
                            <CalendarDays className="w-2.5 h-2.5" />
                            每日
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              updateCandidate(idx, { destination: "long_term" })
                            }
                            className={`inline-flex items-center gap-0.5 px-2 py-0.5 rounded font-medium transition ${
                              isLongTerm
                                ? "bg-white text-teal-700 shadow-xs"
                                : "text-slate-500 hover:text-slate-800"
                            }`}
                          >
                            <Target className="w-2.5 h-2.5" />
                            长期
                          </button>
                        </div>

                        <button
                          type="button"
                          onClick={() => removeCandidate(idx)}
                          className="p-1 text-slate-400 hover:text-rose-600"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <input
                        type="text"
                        value={item.note}
                        onChange={(e) =>
                          updateCandidate(idx, { note: e.target.value })
                        }
                        placeholder="补充备注（可选）"
                        className="w-full text-xs text-slate-600 bg-white rounded-lg border border-slate-200 px-2.5 py-1.5 outline-none focus:border-violet-400"
                      />

                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          value={item.priority}
                          onChange={(e) =>
                            updateCandidate(idx, {
                              priority: e.target.value as Priority,
                            })
                          }
                          className="text-xs rounded-lg border border-slate-200 bg-white px-2 py-1"
                        >
                          <option value="high">高优先</option>
                          <option value="medium">中优先</option>
                          <option value="low">低优先</option>
                        </select>

                        {isLongTerm ? (
                          <label className="inline-flex items-center gap-1 text-[11px] text-slate-500">
                            截止
                            <input
                              type="date"
                              value={item.target_date}
                              onChange={(e) =>
                                updateCandidate(idx, {
                                  target_date: e.target.value,
                                })
                              }
                              className="text-xs rounded-lg border border-slate-200 bg-white px-2 py-0.5 text-slate-700"
                            />
                          </label>
                        ) : (
                          <input
                            type="text"
                            value={item.time_hint ?? ""}
                            onChange={(e) =>
                              updateCandidate(idx, {
                                time_hint: e.target.value || null,
                              })
                            }
                            placeholder="时间提示（如 今日17:00）"
                            className="text-xs rounded-lg border border-slate-200 bg-white px-2 py-1 w-36"
                          />
                        )}

                        <input
                          type="text"
                          value={item.tags.join(", ")}
                          onChange={(e) =>
                            updateCandidate(idx, {
                              tags: e.target.value
                                .split(/[,，\s]+/)
                                .map((s) => s.trim())
                                .filter(Boolean),
                            })
                          }
                          placeholder="标签（逗号分隔）"
                          className="text-xs rounded-lg border border-slate-200 bg-white px-2 py-1 flex-1"
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50/70 flex items-center justify-between gap-3">
          <span className="text-xs text-slate-500">
            已勾选 <strong className="text-slate-900">{selectedCount}</strong> 项
            {selectedCount > 0 && (
              <>
                ：
                {dailySelectedCount > 0 && (
                  <span>
                    <strong className="text-indigo-700">
                      {dailySelectedCount}
                    </strong>{" "}
                    条加入 <strong>{targetDate}</strong> 每日清单
                  </span>
                )}
                {dailySelectedCount > 0 && longTermSelectedCount > 0 && " · "}
                {longTermSelectedCount > 0 && (
                  <span>
                    <strong className="text-teal-700">
                      {longTermSelectedCount}
                    </strong>{" "}
                    条加入 <strong>长期任务</strong>
                  </span>
                )}
              </>
            )}
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={onClose}
              className="px-4 py-2 rounded-lg text-xs font-medium text-slate-600 hover:bg-slate-200/60"
            >
              取消
            </button>
            <button
              onClick={handleCommit}
              disabled={analyzing || saving || selectedCount === 0}
              className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold disabled:opacity-50 text-white shadow-sm transition ${
                dailySelectedCount === 0 && longTermSelectedCount > 0
                  ? "bg-teal-600 hover:bg-teal-700"
                  : "bg-violet-600 hover:bg-violet-700"
              }`}
            >
              {saving ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Check className="w-3.5 h-3.5" />
              )}
              {dailySelectedCount > 0 && longTermSelectedCount > 0
                ? `确认添加（${dailySelectedCount} 每日 · ${longTermSelectedCount} 长期）`
                : longTermSelectedCount > 0
                ? `确认添加到长期任务 (${longTermSelectedCount})`
                : `确认添加到 ${targetDate} 清单`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
