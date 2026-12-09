import React, { useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Clock,
  Edit3,
  Plus,
  RefreshCw,
  Repeat,
  Trash2,
  X,
} from "lucide-react";
import type { FixedTodoTemplate, Priority, RecurrenceRule } from "../types";

interface FixedTemplatesViewProps {
  templates: FixedTodoTemplate[];
  onUpsert: (input: {
    id?: string | null;
    title: string;
    note: string;
    priority: Priority;
    tags: string[];
    time_hint: string | null;
    recurrence: RecurrenceRule;
    enabled: boolean;
  }) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onReorder: (orderedIds: string[]) => Promise<void>;
  onSyncToday: () => Promise<void>;
}

const WEEKDAY_OPTIONS = [
  { num: 1, label: "周一" },
  { num: 2, label: "周二" },
  { num: 3, label: "周三" },
  { num: 4, label: "周四" },
  { num: 5, label: "周五" },
  { num: 6, label: "周六" },
  { num: 7, label: "周日" },
];

function formatRecurrence(rule: RecurrenceRule): string {
  switch (rule.type) {
    case "daily":
      return "每天";
    case "weekdays":
      return "工作日 (周一至周五)";
    case "weekends":
      return "周末 (周六、周日)";
    case "custom": {
      const names = rule.days
        .slice()
        .sort((a, b) => a - b)
        .map((d) => WEEKDAY_OPTIONS.find((w) => w.num === d)?.label ?? "")
        .filter(Boolean);
      return names.length ? names.join("、") : "未选日期";
    }
  }
}

export const FixedTemplatesView: React.FC<FixedTemplatesViewProps> = ({
  templates,
  onUpsert,
  onDelete,
  onReorder,
  onSyncToday,
}) => {
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [priority, setPriority] = useState<Priority>("medium");
  const [tagsText, setTagsText] = useState("");
  const [timeHint, setTimeHint] = useState("");
  const [recType, setRecType] = useState<RecurrenceRule["type"]>("daily");
  const [customDays, setCustomDays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [enabled, setEnabled] = useState(true);

  const openCreate = () => {
    setEditingId(null);
    setTitle("");
    setNote("");
    setPriority("medium");
    setTagsText("");
    setTimeHint("");
    setRecType("daily");
    setCustomDays([1, 2, 3, 4, 5]);
    setEnabled(true);
    setModalOpen(true);
  };

  const openEdit = (tpl: FixedTodoTemplate) => {
    setEditingId(tpl.id);
    setTitle(tpl.title);
    setNote(tpl.note);
    setPriority(tpl.priority);
    setTagsText(tpl.tags.join(", "));
    setTimeHint(tpl.time_hint ?? "");
    setRecType(tpl.recurrence.type);
    if (tpl.recurrence.type === "custom") {
      setCustomDays(tpl.recurrence.days);
    } else {
      setCustomDays([1, 2, 3, 4, 5]);
    }
    setEnabled(tpl.enabled);
    setModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    const recurrence: RecurrenceRule =
      recType === "custom"
        ? { type: "custom", days: customDays.length ? customDays : [1] }
        : { type: recType };
    const tags = tagsText
      .split(/[,，\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    await onUpsert({
      id: editingId,
      title: title.trim(),
      note: note.trim(),
      priority,
      tags,
      time_hint: timeHint.trim() || null,
      recurrence,
      enabled,
    });
    setModalOpen(false);
  };

  const handleToggleEnabled = async (tpl: FixedTodoTemplate) => {
    await onUpsert({
      id: tpl.id,
      title: tpl.title,
      note: tpl.note,
      priority: tpl.priority,
      tags: tpl.tags,
      time_hint: tpl.time_hint ?? null,
      recurrence: tpl.recurrence,
      enabled: !tpl.enabled,
    });
  };

  const moveTemplate = async (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= templates.length) return;
    const ids = templates.map((t) => t.id);
    const [moved] = ids.splice(index, 1);
    ids.splice(target, 0, moved);
    await onReorder(ids);
  };

  const toggleCustomDay = (num: number) => {
    setCustomDays((prev) =>
      prev.includes(num) ? prev.filter((d) => d !== num) : [...prev, num]
    );
  };

  return (
    <div className="h-full flex flex-col overflow-hidden">
      <header className="px-6 py-5 bg-white border-b border-slate-200/80 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <Repeat className="w-5 h-5 text-indigo-600" />
            每日固定 TODO 项
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            每次自动创建新一天的清单页时，符合循环规则且已启用的固定任务将自动加入当日待办。
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={onSyncToday}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 transition"
          >
            <RefreshCw className="w-3.5 h-3.5 text-indigo-500" />
            立即同步到今日清单
          </button>
          <button
            onClick={openCreate}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white shadow-sm transition"
          >
            <Plus className="w-4 h-4" />
            新增固定项
          </button>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto px-6 py-5">
        {templates.length === 0 ? (
          <div className="bg-white rounded-xl border border-dashed border-slate-300 py-16 text-center">
            <Repeat className="w-8 h-8 text-slate-300 mx-auto mb-3" />
            <p className="text-sm font-medium text-slate-700">
              还没有配置每日固定 TODO 项
            </p>
            <p className="text-xs text-slate-400 mt-1">
              例如“晨间计划”、“每日站会”、“晚间复盘”、“运动 30 分钟”等习惯或例行工作。
            </p>
            <button
              onClick={openCreate}
              className="mt-4 px-4 py-2 rounded-lg text-xs font-semibold bg-indigo-600 text-white hover:bg-indigo-700"
            >
              创建第一条固定项
            </button>
          </div>
        ) : (
          <div className="max-w-4xl space-y-2.5">
            {templates.map((tpl, idx) => (
              <div
                key={tpl.id}
                className={`bg-white rounded-xl border px-4 py-3.5 flex items-center gap-3.5 transition ${
                  tpl.enabled
                    ? "border-slate-200/90 hover:border-indigo-300"
                    : "border-slate-100 opacity-60 bg-slate-50/70"
                }`}
              >
                <div className="flex flex-col gap-0.5">
                  <button
                    onClick={() => moveTemplate(idx, -1)}
                    disabled={idx === 0}
                    className="p-0.5 rounded hover:bg-slate-100 text-slate-400 disabled:opacity-30"
                    title="上移"
                  >
                    <ArrowUp className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={() => moveTemplate(idx, 1)}
                    disabled={idx === templates.length - 1}
                    className="p-0.5 rounded hover:bg-slate-100 text-slate-400 disabled:opacity-30"
                    title="下移"
                  >
                    <ArrowDown className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-slate-900">
                      {tpl.title}
                    </span>
                    <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-indigo-50 text-indigo-700">
                      {formatRecurrence(tpl.recurrence)}
                    </span>
                    {tpl.time_hint && (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-sky-50 text-sky-700 text-[11px]">
                        <Clock className="w-3 h-3" />
                        {tpl.time_hint}
                      </span>
                    )}
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
                        tpl.priority === "high"
                          ? "bg-rose-50 text-rose-700"
                          : tpl.priority === "medium"
                          ? "bg-amber-50 text-amber-700"
                          : "bg-slate-100 text-slate-600"
                      }`}
                    >
                      {tpl.priority === "high"
                        ? "高优先"
                        : tpl.priority === "medium"
                        ? "中优先"
                        : "低优先"}
                    </span>
                  </div>
                  {tpl.note && (
                    <p className="text-xs text-slate-500 mt-1">{tpl.note}</p>
                  )}
                  {tpl.tags.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 mt-1.5">
                      {tpl.tags.map((t, i) => (
                        <span
                          key={i}
                          className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px]"
                        >
                          #{t}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    onClick={() => handleToggleEnabled(tpl)}
                    className={`w-10 h-5.5 rounded-full p-0.5 transition-colors flex items-center ${
                      tpl.enabled
                        ? "bg-indigo-600 justify-end"
                        : "bg-slate-300 justify-start"
                    }`}
                    title={tpl.enabled ? "已启用，点击停用" : "已停用，点击启用"}
                  >
                    <span className="w-4 h-4 rounded-full bg-white shadow-sm block" />
                  </button>
                  <button
                    onClick={() => openEdit(tpl)}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-indigo-600 hover:bg-indigo-50"
                    title="编辑"
                  >
                    <Edit3 className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => onDelete(tpl.id)}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                    title="删除"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Add / Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">
                {editingId ? "编辑每日固定项" : "新增每日固定项"}
              </h2>
              <button
                onClick={() => setModalOpen(false)}
                className="p-1 rounded-lg hover:bg-slate-100 text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  任务标题 *
                </label>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="例如：检查当日关键目标并排期"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  默认备注
                </label>
                <textarea
                  rows={2}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="补充执行标准或提醒内容（可选）"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs outline-none focus:border-indigo-500 resize-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    优先级
                  </label>
                  <select
                    value={priority}
                    onChange={(e) => setPriority(e.target.value as Priority)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs bg-white outline-none focus:border-indigo-500"
                  >
                    <option value="high">高优先级</option>
                    <option value="medium">中优先级</option>
                    <option value="low">低优先级</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    建议时间（可选）
                  </label>
                  <input
                    type="text"
                    value={timeHint}
                    onChange={(e) => setTimeHint(e.target.value)}
                    placeholder="如 09:00"
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs outline-none focus:border-indigo-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  循环周期
                </label>
                <div className="grid grid-cols-4 gap-1.5">
                  {(
                    [
                      { id: "daily", label: "每天" },
                      { id: "weekdays", label: "工作日" },
                      { id: "weekends", label: "周末" },
                      { id: "custom", label: "自定义" },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setRecType(opt.id)}
                      className={`py-1.5 rounded-lg text-xs font-medium border transition ${
                        recType === opt.id
                          ? "bg-indigo-600 text-white border-indigo-600"
                          : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                {recType === "custom" && (
                  <div className="flex flex-wrap gap-1.5 mt-2.5">
                    {WEEKDAY_OPTIONS.map((w) => {
                      const active = customDays.includes(w.num);
                      return (
                        <button
                          key={w.num}
                          type="button"
                          onClick={() => toggleCustomDay(w.num)}
                          className={`px-2.5 py-1 rounded-md text-xs font-medium border transition ${
                            active
                              ? "bg-indigo-50 text-indigo-700 border-indigo-300"
                              : "bg-white text-slate-500 border-slate-200"
                          }`}
                        >
                          {w.label}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  标签（逗号分隔）
                </label>
                <input
                  type="text"
                  value={tagsText}
                  onChange={(e) => setTagsText(e.target.value)}
                  placeholder="规划, 习惯, 复盘"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs outline-none focus:border-indigo-500"
                />
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={enabled}
                    onChange={(e) => setEnabled(e.target.checked)}
                    className="rounded border-slate-300 text-indigo-600"
                  />
                  启用此固定任务
                </label>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setModalOpen(false)}
                    className="px-4 py-2 rounded-lg text-xs font-medium text-slate-600 hover:bg-slate-100"
                  >
                    取消
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-2 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white"
                  >
                    保存
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
