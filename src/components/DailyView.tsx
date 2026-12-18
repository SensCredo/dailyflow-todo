import React, { useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  Calendar as CalendarIcon,
  CalendarPlus,
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Edit3,
  Plus,
  RefreshCw,
  Repeat,
  Search,
  Sparkles,
  Tag,
  Target,
  Trash2,
  X,
} from "lucide-react";
import type {
  DailyPage,
  DateOverview,
  LongTermTodo,
  Priority,
  TodoItem,
} from "../types";
import {
  addDays,
  formatDateDisplay,
  formatDeadlineMeta,
  getMonthCalendarDays,
  getTodayStr,
  parseDateStr,
} from "../utils/date";

interface DailyViewProps {
  date: string;
  today?: string;
  calendarSyncToken?: number;
  page: DailyPage | null;
  overviews: DateOverview[];
  longTermTodos: LongTermTodo[];
  loading: boolean;
  shortcutLabel: string;
  onSelectDate: (date: string) => void;
  onAddTodo: (input: {
    title: string;
    note: string;
    priority: Priority;
    tags: string[];
    time_hint: string | null;
  }) => Promise<void>;
  onUpdateTodo: (input: {
    id: string;
    title: string;
    note: string;
    priority: Priority;
    tags: string[];
    time_hint: string | null;
  }) => Promise<void>;
  onToggleTodo: (id: string) => Promise<void>;
  onDeleteTodo: (id: string) => Promise<void>;
  onSyncFixed: () => Promise<void>;
  onCarryOverTomorrow: () => Promise<void>;
  onStartCapture: () => void;
  onOpenDailySummary: (date: string) => void;
  onPushLongTermToDaily: (
    longTermId: string,
    subtaskId?: string | null
  ) => Promise<void>;
  onOpenLongTermTask: (longTermId?: string) => void;
}

const PRIORITY_META: Record<
  Priority,
  { label: string; badge: string; dot: string }
> = {
  high: {
    label: "高优先",
    badge: "bg-rose-50 text-rose-700 border-rose-200",
    dot: "bg-rose-500",
  },
  medium: {
    label: "中优先",
    badge: "bg-amber-50 text-amber-700 border-amber-200",
    dot: "bg-amber-500",
  },
  low: {
    label: "低优先",
    badge: "bg-slate-100 text-slate-600 border-slate-200",
    dot: "bg-slate-400",
  },
};

export const DailyView: React.FC<DailyViewProps> = ({
  date,
  today: todayProp,
  calendarSyncToken = 0,
  page,
  overviews,
  longTermTodos,
  loading,
  shortcutLabel,
  onSelectDate,
  onAddTodo,
  onUpdateTodo,
  onToggleTodo,
  onDeleteTodo,
  onSyncFixed,
  onCarryOverTomorrow,
  onStartCapture,
  onOpenDailySummary,
  onPushLongTermToDaily,
  onOpenLongTermTask,
}) => {
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [priority, setPriority] = useState<Priority>("medium");
  const [tagsText, setTagsText] = useState("");
  const [timeHint, setTimeHint] = useState("");
  const [showMoreInputs, setShowMoreInputs] = useState(false);

  const [filter, setFilter] = useState<"all" | "pending" | "completed">("all");
  const [sourceFilter, setSourceFilter] = useState<
    "all" | "fixed" | "long_term" | "screenshot_ai" | "manual"
  >("all");
  const [searchQuery, setSearchQuery] = useState("");

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editNote, setEditNote] = useState("");
  const [editPriority, setEditPriority] = useState<Priority>("medium");
  const [editTagsText, setEditTagsText] = useState("");
  const [editTimeHint, setEditTimeHint] = useState("");

  const selectedDateObj = useMemo(() => parseDateStr(date), [date]);
  const [calMonth, setCalMonth] = useState<{ year: number; month: number }>({
    year: selectedDateObj.getFullYear(),
    month: selectedDateObj.getMonth(),
  });

  useEffect(() => {
    setCalMonth({
      year: selectedDateObj.getFullYear(),
      month: selectedDateObj.getMonth(),
    });
  }, [selectedDateObj, calendarSyncToken]);

  const overviewMap = useMemo(() => {
    const map = new Map<string, DateOverview>();
    for (const o of overviews) map.set(o.date, o);
    return map;
  }, [overviews]);

  const dateInfo = formatDateDisplay(date);
  const items = page?.items ?? [];
  const totalCount = items.length;
  const completedCount = items.filter((i) => i.completed).length;
  const pendingCount = totalCount - completedCount;
  const progress =
    totalCount === 0 ? 0 : Math.round((completedCount / totalCount) * 100);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items
      .filter((item) => {
        if (filter === "pending" && item.completed) return false;
        if (filter === "completed" && !item.completed) return false;
        if (sourceFilter !== "all" && item.source !== sourceFilter) return false;
        if (q) {
          const hay =
            `${item.title} ${item.note} ${item.tags.join(" ")}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        // Incomplete first, then by priority (high -> low)
        if (a.completed !== b.completed) return a.completed ? 1 : -1;
        const pOrder: Record<Priority, number> = { high: 0, medium: 1, low: 2 };
        return pOrder[a.priority] - pOrder[b.priority];
      });
  }, [items, filter, sourceFilter, searchQuery]);

  const handleQuickAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    const tags = tagsText
      .split(/[,，\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    await onAddTodo({
      title: title.trim(),
      note: note.trim(),
      priority,
      tags,
      time_hint: timeHint.trim() || null,
    });
    setTitle("");
    setNote("");
    setTagsText("");
    setTimeHint("");
    setShowMoreInputs(false);
  };

  const beginEdit = (item: TodoItem) => {
    setEditingId(item.id);
    setEditTitle(item.title);
    setEditNote(item.note);
    setEditPriority(item.priority);
    setEditTagsText(item.tags.join(", "));
    setEditTimeHint(item.time_hint ?? "");
  };

  const submitEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingId || !editTitle.trim()) return;
    const tags = editTagsText
      .split(/[,，\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    await onUpdateTodo({
      id: editingId,
      title: editTitle.trim(),
      note: editNote.trim(),
      priority: editPriority,
      tags,
      time_hint: editTimeHint.trim() || null,
    });
    setEditingId(null);
  };

  const calendarDays = useMemo(
    () => getMonthCalendarDays(calMonth.year, calMonth.month),
    [calMonth]
  );

  const shiftMonth = (delta: number) => {
    const d = new Date(calMonth.year, calMonth.month + delta, 1);
    setCalMonth({ year: d.getFullYear(), month: d.getMonth() });
  };

  const jumpToDate = (nextDate: string) => {
    onSelectDate(nextDate);
    const d = parseDateStr(nextDate);
    setCalMonth({ year: d.getFullYear(), month: d.getMonth() });
  };

  const today = todayProp || getTodayStr();

  const activeLongTermTasks = useMemo(() => {
    const pRank: Record<Priority, number> = { high: 0, medium: 1, low: 2 };
    return longTermTodos
      .filter((t) => t.status === "in_progress")
      .slice()
      .sort((a, b) => {
        const aDate = a.target_date || "9999-12-31";
        const bDate = b.target_date || "9999-12-31";
        if (aDate !== bDate) return aDate.localeCompare(bDate);
        if (pRank[a.priority] !== pRank[b.priority]) {
          return pRank[a.priority] - pRank[b.priority];
        }
        return a.order - b.order;
      });
  }, [longTermTodos]);

  const pageLinkedKeys = useMemo(() => {
    const set = new Set<string>();
    for (const item of items) {
      if (!item.long_term_id) continue;
      if (item.long_term_subtask_id) {
        set.add(`${item.long_term_id}::${item.long_term_subtask_id}`);
      } else {
        set.add(`${item.long_term_id}::whole`);
      }
    }
    return set;
  }, [items]);

  return (
    <div className="flex h-full overflow-hidden">
      {/* Main TODO Column */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {/* Top Date Header */}
        <header className="px-6 pt-5 pb-4 bg-white border-b border-slate-200/80 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex items-center bg-slate-100 rounded-lg p-0.5">
              <button
                onClick={() => jumpToDate(addDays(date, -1))}
                className="p-1.5 rounded-md hover:bg-white text-slate-600 transition"
                title="前一天"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                onClick={() => jumpToDate(today)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition ${
                  dateInfo.isToday
                    ? "bg-white text-indigo-600 shadow-sm"
                    : "text-slate-600 hover:bg-white"
                }`}
              >
                今天
              </button>
              <button
                onClick={() => jumpToDate(addDays(date, 1))}
                className="p-1.5 rounded-md hover:bg-white text-slate-600 transition"
                title="后一天"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-xl font-bold text-slate-900 tracking-tight">
                  {dateInfo.full}
                </h1>
                <span className="text-sm font-medium text-slate-500">
                  {dateInfo.weekday}
                </span>
                {dateInfo.relative && (
                  <span className="px-2 py-0.5 text-xs font-semibold rounded-full bg-indigo-50 text-indigo-600">
                    {dateInfo.relative}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                已完成 {completedCount} / {totalCount} 项（{progress}%）
                {pendingCount > 0 ? ` · 剩余 ${pendingCount} 项待办` : " · 全部清空"}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={onSyncFixed}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 transition"
              title="将新启用且尚未加入当日清单的每日固定项同步进来"
            >
              <RefreshCw className="w-3.5 h-3.5 text-indigo-500" />
              同步固定项
            </button>
            {pendingCount > 0 && (
              <button
                onClick={onCarryOverTomorrow}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 transition"
                title="将今日未完成的待办复制到下一天"
              >
                <ArrowRight className="w-3.5 h-3.5 text-amber-500" />
                未完成顺延次日
              </button>
            )}
            <button
              onClick={() => onOpenDailySummary(date)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-indigo-50 hover:bg-indigo-100 text-indigo-700 transition"
            >
              <Sparkles className="w-3.5 h-3.5" />
              AI 每日总结
            </button>
          </div>
        </header>

        {/* Progress Bar */}
        <div className="h-1 bg-slate-100 w-full">
          <div
            className="h-full bg-gradient-to-r from-indigo-500 to-violet-500 transition-all duration-300"
            style={{ width: `${progress}%` }}
          />
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-4">
          {/* Quick Add Box */}
          <form
            onSubmit={handleQuickAdd}
            className="bg-white rounded-xl border border-slate-200/90 shadow-sm p-3.5 focus-within:border-indigo-400 focus-within:ring-2 focus-within:ring-indigo-100 transition"
          >
            <div className="flex items-center gap-2.5">
              <div className="w-5 h-5 rounded-full border-2 border-dashed border-slate-300 flex items-center justify-center shrink-0">
                <Plus className="w-3 h-3 text-slate-400" />
              </div>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                onFocus={() => setShowMoreInputs(true)}
                placeholder={`添加 ${dateInfo.relative || date} 的待办事项，按 Enter 立即保存...`}
                className="flex-1 text-sm text-slate-900 placeholder:text-slate-400 outline-none bg-transparent"
              />
              <button
                type="button"
                onClick={onStartCapture}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-violet-50 hover:bg-violet-100 text-violet-700 transition shrink-0"
                title={`使用截图框选识别文字并提取待办 (${shortcutLabel})`}
              >
                <Camera className="w-3.5 h-3.5" />
                截图提取
              </button>
              <button
                type="submit"
                disabled={!title.trim()}
                className="px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 text-white transition shrink-0"
              >
                添加
              </button>
            </div>

            {showMoreInputs && (
              <div className="mt-3 pt-3 border-t border-slate-100 space-y-2.5">
                <input
                  type="text"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="备注 / 细节说明（可选）"
                  className="w-full text-xs text-slate-700 placeholder:text-slate-400 bg-slate-50 rounded-lg px-3 py-2 outline-none focus:bg-white focus:ring-1 focus:ring-indigo-300"
                />
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-1 bg-slate-50 rounded-lg p-1">
                    {(["high", "medium", "low"] as Priority[]).map((p) => (
                      <button
                        key={p}
                        type="button"
                        onClick={() => setPriority(p)}
                        className={`px-2 py-1 rounded text-xs font-medium transition ${
                          priority === p
                            ? "bg-white text-slate-900 shadow-sm"
                            : "text-slate-500 hover:text-slate-800"
                        }`}
                      >
                        <span
                          className={`inline-block w-1.5 h-1.5 rounded-full mr-1 ${PRIORITY_META[p].dot}`}
                        />
                        {PRIORITY_META[p].label}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center gap-1.5 bg-slate-50 rounded-lg px-2.5 py-1">
                    <Clock className="w-3.5 h-3.5 text-slate-400" />
                    <input
                      type="text"
                      value={timeHint}
                      onChange={(e) => setTimeHint(e.target.value)}
                      placeholder="时间点 如 15:00"
                      className="w-24 text-xs bg-transparent outline-none text-slate-700 placeholder:text-slate-400"
                    />
                  </div>

                  <div className="flex items-center gap-1.5 bg-slate-50 rounded-lg px-2.5 py-1 flex-1 min-w-[140px]">
                    <Tag className="w-3.5 h-3.5 text-slate-400" />
                    <input
                      type="text"
                      value={tagsText}
                      onChange={(e) => setTagsText(e.target.value)}
                      placeholder="标签（逗号分隔，如 工作, 研发）"
                      className="w-full text-xs bg-transparent outline-none text-slate-700 placeholder:text-slate-400"
                    />
                  </div>
                </div>
              </div>
            )}
          </form>

          {/* Filters & Search Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              {(
                [
                  { id: "all", label: `全部 (${totalCount})` },
                  { id: "pending", label: `待办 (${pendingCount})` },
                  { id: "completed", label: `已完成 (${completedCount})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  onClick={() => setFilter(tab.id)}
                  className={`px-3 py-1 rounded-lg text-xs font-medium transition ${
                    filter === tab.id
                      ? "bg-slate-900 text-white"
                      : "bg-white text-slate-600 border border-slate-200 hover:bg-slate-50"
                  }`}
                >
                  {tab.label}
                </button>
              ))}

              <select
                value={sourceFilter}
                onChange={(e) =>
                  setSourceFilter(
                    e.target.value as
                      | "all"
                      | "fixed"
                      | "long_term"
                      | "screenshot_ai"
                      | "manual"
                  )
                }
                className="ml-1 px-2.5 py-1 rounded-lg text-xs border border-slate-200 bg-white text-slate-600 outline-none"
              >
                <option value="all">全部来源</option>
                <option value="fixed">每日固定</option>
                <option value="long_term">长期任务</option>
                <option value="screenshot_ai">截图 AI</option>
                <option value="manual">手动创建</option>
              </select>
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="搜索当日任务..."
                className="pl-8 pr-3 py-1 text-xs rounded-lg border border-slate-200 bg-white outline-none focus:border-indigo-400 w-44"
              />
            </div>
          </div>

          {/* TODO List */}
          {loading ? (
            <div className="py-16 text-center text-sm text-slate-400">
              正在加载清单...
            </div>
          ) : filteredItems.length === 0 ? (
            <div className="bg-white rounded-xl border border-dashed border-slate-300 py-14 px-6 text-center">
              <div className="w-11 h-11 rounded-full bg-indigo-50 text-indigo-500 mx-auto flex items-center justify-center mb-3">
                <CalendarIcon className="w-5 h-5" />
              </div>
              <p className="text-sm font-medium text-slate-700">
                {totalCount === 0
                  ? "这一天还没有待办事项"
                  : "当前筛选条件下没有匹配的任务"}
              </p>
              <p className="text-xs text-slate-400 mt-1">
                可以直接在上方输入，或按{" "}
                <kbd className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 font-mono text-slate-600">
                  {shortcutLabel || "Alt+Shift+S"}
                </kbd>{" "}
                框选屏幕文字让 AI 自动提取待办
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {filteredItems.map((item) => {
                const isEditing = editingId === item.id;
                if (isEditing) {
                  return (
                    <form
                      key={item.id}
                      onSubmit={submitEdit}
                      className="bg-white rounded-xl border-2 border-indigo-400 p-3.5 space-y-2.5 shadow-sm"
                    >
                      <input
                        type="text"
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                        autoFocus
                        className="w-full text-sm font-medium text-slate-900 outline-none border-b border-slate-200 pb-1.5"
                      />
                      <textarea
                        value={editNote}
                        onChange={(e) => setEditNote(e.target.value)}
                        rows={2}
                        placeholder="备注说明..."
                        className="w-full text-xs text-slate-700 bg-slate-50 rounded-lg p-2 outline-none resize-none"
                      />
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          value={editPriority}
                          onChange={(e) =>
                            setEditPriority(e.target.value as Priority)
                          }
                          className="text-xs border border-slate-200 rounded-lg px-2 py-1 bg-white"
                        >
                          <option value="high">高优先级</option>
                          <option value="medium">中优先级</option>
                          <option value="low">低优先级</option>
                        </select>
                        <input
                          type="text"
                          value={editTimeHint}
                          onChange={(e) => setEditTimeHint(e.target.value)}
                          placeholder="时间点（如 16:00）"
                          className="text-xs border border-slate-200 rounded-lg px-2 py-1 w-28"
                        />
                        <input
                          type="text"
                          value={editTagsText}
                          onChange={(e) => setEditTagsText(e.target.value)}
                          placeholder="标签（逗号分隔）"
                          className="text-xs border border-slate-200 rounded-lg px-2 py-1 flex-1"
                        />
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="px-2.5 py-1 rounded-lg text-xs text-slate-600 hover:bg-slate-100"
                        >
                          <X className="w-3.5 h-3.5 inline mr-0.5" />
                          取消
                        </button>
                        <button
                          type="submit"
                          className="px-3 py-1 rounded-lg text-xs font-medium bg-indigo-600 text-white hover:bg-indigo-700"
                        >
                          保存
                        </button>
                      </div>
                    </form>
                  );
                }

                const pm = PRIORITY_META[item.priority];
                return (
                  <div
                    key={item.id}
                    className={`group bg-white rounded-xl border px-4 py-3 flex items-start gap-3 transition ${
                      item.completed
                        ? "border-slate-100 bg-slate-50/70 opacity-75"
                        : "border-slate-200/80 hover:border-indigo-300 hover:shadow-sm"
                    }`}
                  >
                    <button
                      onClick={() => onToggleTodo(item.id)}
                      className={`mt-0.5 w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 transition ${
                        item.completed
                          ? "bg-emerald-500 border-emerald-500 text-white"
                          : "border-slate-300 hover:border-indigo-500"
                      }`}
                    >
                      {item.completed && <Check className="w-3 h-3 stroke-[3]" />}
                    </button>

                    <div className="flex-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`text-sm font-medium break-words ${
                            item.completed
                              ? "line-through text-slate-400"
                              : "text-slate-900"
                          }`}
                        >
                          {item.title}
                        </span>

                        {item.source === "fixed" && (
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-medium bg-indigo-50 text-indigo-600 border border-indigo-100">
                            <Repeat className="w-2.5 h-2.5" />
                            每日固定
                          </span>
                        )}
                        {item.source === "long_term" && (
                          <button
                            type="button"
                            onClick={() =>
                              onOpenLongTermTask(item.long_term_id ?? undefined)
                            }
                            className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-medium bg-teal-50 text-teal-700 border border-teal-200/80 hover:bg-teal-100 transition"
                            title="点击查看对应的长期任务"
                          >
                            <Target className="w-2.5 h-2.5" />
                            长期任务
                          </button>
                        )}
                        {item.source === "screenshot_ai" && (
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-medium bg-violet-50 text-violet-700 border border-violet-100">
                            <Camera className="w-2.5 h-2.5" />
                            截图 AI
                          </span>
                        )}
                      </div>

                      {item.note && (
                        <p className="text-xs text-slate-500 mt-1 leading-relaxed whitespace-pre-wrap">
                          {item.note}
                        </p>
                      )}

                      <div className="flex flex-wrap items-center gap-1.5 mt-2">
                        <span
                          className={`px-1.5 py-0.5 rounded border text-[10px] font-medium ${pm.badge}`}
                        >
                          {pm.label}
                        </span>
                        {item.time_hint && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-sky-50 text-sky-700 text-[10px] font-medium">
                            <Clock className="w-2.5 h-2.5" />
                            {item.time_hint}
                          </span>
                        )}
                        {item.tags.map((tag, idx) => (
                          <span
                            key={idx}
                            className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px]"
                          >
                            #{tag}
                          </span>
                        ))}
                      </div>
                    </div>

                    <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition shrink-0">
                      <button
                        onClick={() => beginEdit(item)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 transition"
                        title="编辑"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => onDeleteTodo(item.id)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition"
                        title="删除"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Right Mini Calendar & Daily Stats Panel */}
      <aside className="w-72 border-l border-slate-200/80 bg-white/80 p-4 overflow-y-auto hidden lg:flex flex-col gap-5 shrink-0">
        <div>
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-bold text-slate-800">
              {calMonth.year}年 {calMonth.month + 1}月
            </h2>
            <div className="flex items-center gap-1">
              <button
                onClick={() => shiftMonth(-1)}
                className="p-1 rounded hover:bg-slate-100 text-slate-500"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                onClick={() => shiftMonth(1)}
                className="p-1 rounded hover:bg-slate-100 text-slate-500"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-medium text-slate-400 mb-1.5">
            {["一", "二", "三", "四", "五", "六", "日"].map((d) => (
              <div key={d}>{d}</div>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-1">
            {calendarDays.map((dayStr) => {
              const d = parseDateStr(dayStr);
              const isCurrentMonth = d.getMonth() === calMonth.month;
              const isSelected = dayStr === date;
              const isToday = dayStr === today;
              const ov = overviewMap.get(dayStr);
              const allDone = ov && ov.total > 0 && ov.completed === ov.total;

              return (
                <button
                  key={dayStr}
                  onClick={() => jumpToDate(dayStr)}
                  className={`relative h-9 rounded-lg flex flex-col items-center justify-center text-xs transition ${
                    isSelected
                      ? "bg-indigo-600 text-white font-semibold shadow-sm"
                      : isToday
                      ? "bg-indigo-50 text-indigo-700 font-semibold"
                      : isCurrentMonth
                      ? "text-slate-700 hover:bg-slate-100"
                      : "text-slate-300 hover:bg-slate-50"
                  }`}
                >
                  <span>{d.getDate()}</span>
                  <div className="flex items-center gap-0.5 mt-0.5 h-1.5">
                    {ov && ov.total > 0 && (
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${
                          isSelected
                            ? "bg-white"
                            : allDone
                            ? "bg-emerald-500"
                            : "bg-indigo-400"
                        }`}
                      />
                    )}
                    {ov?.has_summary && (
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${
                          isSelected ? "bg-amber-300" : "bg-amber-400"
                        }`}
                      />
                    )}
                  </div>
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-3 mt-3 pt-2.5 border-t border-slate-100 text-[10px] text-slate-400">
            <span className="flex items-center gap-1">
              <span className="w-1.5 h-1.5 rounded-full bg-indigo-400" />
              有待办
            </span>
            <span className="flex items-center gap-1">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
              全完成
            </span>
            <span className="flex items-center gap-1">
              <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
              有总结
            </span>
          </div>
        </div>

        {/* Daily Stats Summary Card */}
        <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3.5 space-y-2.5">
          <div className="text-xs font-semibold text-slate-700">当日统计</div>
          <div className="grid grid-cols-2 gap-2">
            <div className="bg-white rounded-lg p-2.5 border border-slate-100">
              <div className="text-[11px] text-slate-400">完成率</div>
              <div className="text-lg font-bold text-indigo-600 mt-0.5">
                {progress}%
              </div>
            </div>
            <div className="bg-white rounded-lg p-2.5 border border-slate-100">
              <div className="text-[11px] text-slate-400">待完成</div>
              <div className="text-lg font-bold text-slate-800 mt-0.5">
                {pendingCount}
              </div>
            </div>
            <div className="bg-white rounded-lg p-2.5 border border-slate-100">
              <div className="text-[11px] text-slate-400">固定项打卡</div>
              <div className="text-sm font-bold text-slate-700 mt-1">
                {items.filter((i) => i.source === "fixed" && i.completed).length}{" "}
                / {items.filter((i) => i.source === "fixed").length}
              </div>
            </div>
            <div className="bg-white rounded-lg p-2.5 border border-slate-100">
              <div className="text-[11px] text-slate-400">截图 AI 提取</div>
              <div className="text-sm font-bold text-violet-600 mt-1">
                {items.filter((i) => i.source === "screenshot_ai").length} 项
              </div>
            </div>
          </div>
        </div>

        {/* Active Long-Term Tasks Quick Card */}
        <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3.5 space-y-2.5">
          <div className="flex items-center justify-between">
            <div className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
              <Target className="w-3.5 h-3.5 text-teal-600" />
              进行中的长期任务
              {activeLongTermTasks.length > 0 && (
                <span className="px-1.5 py-0.2 rounded-full bg-teal-100 text-teal-700 text-[10px] font-semibold">
                  {activeLongTermTasks.length}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => onOpenLongTermTask()}
              className="text-[11px] font-medium text-indigo-600 hover:text-indigo-800 transition"
            >
              全部
            </button>
          </div>

          {activeLongTermTasks.length === 0 ? (
            <div className="bg-white rounded-lg border border-dashed border-slate-200 p-3 text-center space-y-1.5">
              <p className="text-[11px] text-slate-400">
                暂无进行中的长期任务
              </p>
              <button
                type="button"
                onClick={() => onOpenLongTermTask()}
                className="text-[11px] font-medium text-teal-600 hover:text-teal-700"
              >
                去配置长期目标 →
              </button>
            </div>
          ) : (
            <div className="space-y-2">
              {activeLongTermTasks.slice(0, 3).map((lt) => {
                const deadline = formatDeadlineMeta(lt.target_date, lt.status);
                const nextSubtask = lt.subtasks.find((s) => !s.completed);
                const linkKey = nextSubtask
                  ? `${lt.id}::${nextSubtask.id}`
                  : `${lt.id}::whole`;
                const alreadyAdded = pageLinkedKeys.has(linkKey);

                return (
                  <div
                    key={lt.id}
                    className="bg-white rounded-lg border border-slate-100 hover:border-teal-200 p-2.5 space-y-1.5 transition"
                  >
                    <div className="flex items-start justify-between gap-1.5">
                      <button
                        type="button"
                        onClick={() => onOpenLongTermTask(lt.id)}
                        className="text-left text-xs font-medium text-slate-800 hover:text-teal-700 line-clamp-1 flex-1"
                        title={lt.title}
                      >
                        {lt.title}
                      </button>
                      {deadline.tone !== "none" && (
                        <span
                          className={`px-1.5 py-0.5 rounded text-[9px] font-medium shrink-0 ${
                            deadline.tone === "overdue"
                              ? "bg-rose-50 text-rose-600"
                              : deadline.tone === "urgent"
                              ? "bg-amber-50 text-amber-700"
                              : "bg-sky-50 text-sky-700"
                          }`}
                        >
                          {deadline.label}
                        </span>
                      )}
                    </div>

                    {nextSubtask && (
                      <div
                        className="text-[10px] text-slate-400 truncate"
                        title={`下一步：${nextSubtask.title}`}
                      >
                        下一步：{nextSubtask.title}
                      </div>
                    )}

                    <div className="flex items-center gap-2 pt-0.5">
                      <div className="flex-1 h-1.5 bg-slate-100 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-gradient-to-r from-teal-500 to-indigo-500 rounded-full"
                          style={{ width: `${lt.progress}%` }}
                        />
                      </div>
                      <span className="text-[10px] text-slate-500 font-medium tabular-nums">
                        {lt.progress}%
                      </span>
                      <button
                        type="button"
                        disabled={alreadyAdded}
                        onClick={() =>
                          onPushLongTermToDaily(
                            lt.id,
                            nextSubtask?.id ?? null
                          )
                        }
                        className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-medium transition shrink-0 ${
                          alreadyAdded
                            ? "bg-slate-100 text-slate-400 cursor-default"
                            : "bg-teal-50 hover:bg-teal-100 text-teal-700"
                        }`}
                        title={
                          alreadyAdded
                            ? "已加入当前日期清单"
                            : nextSubtask
                            ? `将下一步「${nextSubtask.title}」加入${dateInfo.isToday ? "今日" : "当日"}清单`
                            : `将此长期任务加入${dateInfo.isToday ? "今日" : "当日"}清单`
                        }
                      >
                        <CalendarPlus className="w-2.5 h-2.5" />
                        {alreadyAdded
                          ? "已加入"
                          : dateInfo.isToday
                          ? "今日"
                          : "加入"}
                      </button>
                    </div>
                  </div>
                );
              })}

              {activeLongTermTasks.length > 3 && (
                <button
                  type="button"
                  onClick={() => onOpenLongTermTask()}
                  className="w-full py-1 text-[11px] text-slate-500 hover:text-indigo-600 text-center transition"
                >
                  还有 {activeLongTermTasks.length - 3} 项进行中，查看全部 →
                </button>
              )}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
};
