import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Calendar,
  CalendarPlus,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Edit3,
  ListChecks,
  Loader2,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Target,
  Trash2,
  X,
} from "lucide-react";
import { api } from "../api";
import type {
  LongTermStatus,
  LongTermTodo,
  Priority,
  TodoItem,
} from "../types";
import { formatDeadlineMeta, getTodayStr } from "../utils/date";

interface LongTermViewProps {
  todos: LongTermTodo[];
  todayLinkedItems: TodoItem[];
  aiConfigured: boolean;
  highlightId?: string | null;
  onClearHighlight?: () => void;
  onGoToSettings: () => void;
  onNotify: (msg: string, type?: "success" | "error" | "info") => void;
  onUpsert: (input: {
    id?: string | null;
    title: string;
    note: string;
    status: LongTermStatus;
    priority: Priority;
    tags: string[];
    start_date: string | null;
    target_date: string | null;
    progress: number;
    subtasks: Array<{ id?: string | null; title: string; completed: boolean }>;
  }) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onUpdateStatus: (id: string, status: LongTermStatus) => Promise<void>;
  onUpdateProgress: (id: string, progress: number) => Promise<void>;
  onToggleSubtask: (id: string, subtaskId: string) => Promise<void>;
  onAddSubtask: (id: string, title: string) => Promise<void>;
  onDeleteSubtask: (id: string, subtaskId: string) => Promise<void>;
  onReorder: (orderedIds: string[]) => Promise<void>;
  onPushToDaily: (
    longTermId: string,
    subtaskId?: string | null,
    targetDate?: string
  ) => Promise<void>;
}

type StatusFilter = LongTermStatus | "all";
type SortBy = "deadline" | "priority" | "progress" | "manual";

interface DraftSubtask {
  id?: string | null;
  title: string;
  completed: boolean;
}

const STATUS_META: Record<
  LongTermStatus,
  { label: string; badge: string; dot: string }
> = {
  in_progress: {
    label: "进行中",
    badge: "bg-teal-50 text-teal-700 border-teal-200",
    dot: "bg-teal-500",
  },
  not_started: {
    label: "未开始",
    badge: "bg-slate-100 text-slate-600 border-slate-200",
    dot: "bg-slate-400",
  },
  paused: {
    label: "已暂停",
    badge: "bg-amber-50 text-amber-700 border-amber-200",
    dot: "bg-amber-500",
  },
  completed: {
    label: "已完成",
    badge: "bg-emerald-50 text-emerald-700 border-emerald-200",
    dot: "bg-emerald-500",
  },
};

const PRIORITY_META: Record<
  Priority,
  { label: string; badge: string; rank: number }
> = {
  high: {
    label: "高优先",
    badge: "bg-rose-50 text-rose-700 border-rose-200",
    rank: 0,
  },
  medium: {
    label: "中优先",
    badge: "bg-amber-50 text-amber-700 border-amber-200",
    rank: 1,
  },
  low: {
    label: "低优先",
    badge: "bg-slate-100 text-slate-600 border-slate-200",
    rank: 2,
  },
};

const DEADLINE_BADGE_CLASS: Record<
  "overdue" | "urgent" | "normal" | "done" | "none",
  string
> = {
  overdue: "bg-rose-50 text-rose-700 border-rose-200",
  urgent: "bg-amber-50 text-amber-700 border-amber-200",
  normal: "bg-sky-50 text-sky-700 border-sky-200/80",
  done: "bg-slate-100 text-slate-500 border-slate-200",
  none: "",
};

export const LongTermView: React.FC<LongTermViewProps> = ({
  todos,
  todayLinkedItems,
  aiConfigured,
  highlightId,
  onClearHighlight,
  onGoToSettings,
  onNotify,
  onUpsert,
  onDelete,
  onUpdateStatus,
  onUpdateProgress,
  onToggleSubtask,
  onAddSubtask,
  onDeleteSubtask,
  onReorder,
  onPushToDaily,
}) => {
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("in_progress");
  const [sortBy, setSortBy] = useState<SortBy>("deadline");
  const [searchQuery, setSearchQuery] = useState("");
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [subtaskDrafts, setSubtaskDrafts] = useState<Record<string, string>>(
    {}
  );
  const [progressDrafts, setProgressDrafts] = useState<Record<string, number>>(
    {}
  );
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [activeHighlightId, setActiveHighlightId] = useState<string | null>(
    null
  );

  // Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [status, setStatus] = useState<LongTermStatus>("in_progress");
  const [priority, setPriority] = useState<Priority>("medium");
  const [tagsText, setTagsText] = useState("");
  const [startDate, setStartDate] = useState(getTodayStr());
  const [targetDate, setTargetDate] = useState("");
  const [manualProgress, setManualProgress] = useState(0);
  const [modalSubtasks, setModalSubtasks] = useState<DraftSubtask[]>([]);
  const [newModalSubtask, setNewModalSubtask] = useState("");
  const [aiBreakingDown, setAiBreakingDown] = useState(false);
  const [aiAdvice, setAiAdvice] = useState("");
  const [aiSuggestions, setAiSuggestions] = useState<
    Array<{ title: string; selected: boolean }>
  >([]);
  const [aiBreakdownError, setAiBreakdownError] = useState<string | null>(null);

  const cardRefs = useRef<Record<string, HTMLDivElement | null>>({});

  // Build quick lookup set for items already linked to today's DailyPage
  const todayLinkedKeys = useMemo(() => {
    const set = new Set<string>();
    for (const item of todayLinkedItems) {
      if (!item.long_term_id) continue;
      if (item.long_term_subtask_id) {
        set.add(`${item.long_term_id}::${item.long_term_subtask_id}`);
      } else {
        set.add(`${item.long_term_id}::whole`);
      }
    }
    return set;
  }, [todayLinkedItems]);

  // Focus & highlight when jumping from DailyView or timeline sidebar
  const focusTask = (taskId: string) => {
    const found = todos.find((t) => t.id === taskId);
    if (!found) return;
    if (statusFilter !== "all" && statusFilter !== found.status) {
      setStatusFilter(found.status);
    }
    setSearchQuery("");
    setExpandedIds((prev) => ({ ...prev, [taskId]: true }));
    setActiveHighlightId(taskId);
    setTimeout(() => {
      cardRefs.current[taskId]?.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });
    }, 60);
    setTimeout(() => {
      setActiveHighlightId((prev) => (prev === taskId ? null : prev));
    }, 2600);
  };

  useEffect(() => {
    if (!highlightId) return;
    focusTask(highlightId);
    onClearHighlight?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [highlightId]);

  // Status counts
  const counts = useMemo(() => {
    const map: Record<StatusFilter, number> = {
      in_progress: 0,
      not_started: 0,
      paused: 0,
      completed: 0,
      all: todos.length,
    };
    for (const t of todos) {
      map[t.status] += 1;
    }
    return map;
  }, [todos]);

  // Right sidebar overview metrics & timeline
  const overviewStats = useMemo(() => {
    let dueSoon = 0;
    let overdue = 0;
    const timeline: Array<{
      todo: LongTermTodo;
      deadline: ReturnType<typeof formatDeadlineMeta>;
    }> = [];

    for (const todo of todos) {
      if (todo.status === "completed" || todo.status === "paused") continue;
      const dl = formatDeadlineMeta(todo.target_date, todo.status);
      if (dl.daysLeft !== null) {
        if (dl.daysLeft < 0) overdue += 1;
        else if (dl.daysLeft <= 7) dueSoon += 1;
        timeline.push({ todo, deadline: dl });
      }
    }

    timeline.sort((a, b) => {
      const da = a.deadline.daysLeft ?? 99999;
      const db = b.deadline.daysLeft ?? 99999;
      if (da !== db) return da - db;
      return PRIORITY_META[a.todo.priority].rank - PRIORITY_META[b.todo.priority].rank;
    });

    return {
      inProgress: counts.in_progress,
      dueSoon,
      overdue,
      completed: counts.completed,
      timeline: timeline.slice(0, 6),
    };
  }, [todos, counts]);

  const filteredTodos = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = todos.filter((todo) => {
      if (statusFilter !== "all" && todo.status !== statusFilter) return false;
      if (q) {
        const subText = todo.subtasks.map((s) => s.title).join(" ");
        const hay =
          `${todo.title} ${todo.note} ${todo.tags.join(" ")} ${subText}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (sortBy === "manual") {
      return list.slice().sort((a, b) => a.order - b.order);
    }

    return list.slice().sort((a, b) => {
      // Completed items sink to bottom when viewing "all"
      if (statusFilter === "all") {
        const aDone = a.status === "completed" ? 1 : 0;
        const bDone = b.status === "completed" ? 1 : 0;
        if (aDone !== bDone) return aDone - bDone;
      }

      if (sortBy === "deadline") {
        const aDate = a.target_date || "9999-12-31";
        const bDate = b.target_date || "9999-12-31";
        if (aDate !== bDate) return aDate.localeCompare(bDate);
        const pr = PRIORITY_META[a.priority].rank - PRIORITY_META[b.priority].rank;
        return pr !== 0 ? pr : a.order - b.order;
      }

      if (sortBy === "priority") {
        const pr = PRIORITY_META[a.priority].rank - PRIORITY_META[b.priority].rank;
        if (pr !== 0) return pr;
        const aDate = a.target_date || "9999-12-31";
        const bDate = b.target_date || "9999-12-31";
        return aDate !== bDate ? aDate.localeCompare(bDate) : a.order - b.order;
      }

      // progress descending
      if (a.progress !== b.progress) return b.progress - a.progress;
      return a.order - b.order;
    });
  }, [todos, statusFilter, searchQuery, sortBy]);

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const resetAiBreakdownState = () => {
    setAiBreakingDown(false);
    setAiAdvice("");
    setAiSuggestions([]);
    setAiBreakdownError(null);
  };

  const openCreate = () => {
    setEditingId(null);
    setTitle("");
    setNote("");
    setStatus(
      statusFilter === "not_started" ? "not_started" : "in_progress"
    );
    setPriority("medium");
    setTagsText("");
    setStartDate(getTodayStr());
    setTargetDate("");
    setManualProgress(0);
    setModalSubtasks([]);
    setNewModalSubtask("");
    resetAiBreakdownState();
    setModalOpen(true);
  };

  const openEdit = (todo: LongTermTodo) => {
    setEditingId(todo.id);
    setTitle(todo.title);
    setNote(todo.note);
    setStatus(todo.status);
    setPriority(todo.priority);
    setTagsText(todo.tags.join(", "));
    setStartDate(todo.start_date ?? "");
    setTargetDate(todo.target_date ?? "");
    setManualProgress(todo.progress);
    setModalSubtasks(
      todo.subtasks.map((s) => ({
        id: s.id,
        title: s.title,
        completed: s.completed,
      }))
    );
    setNewModalSubtask("");
    resetAiBreakdownState();
    setModalOpen(true);
  };

  const runAiBreakdown = async (override?: {
    title: string;
    note: string;
    startDate: string;
    targetDate: string;
    existingSubtasks: string[];
  }) => {
    if (!aiConfigured) {
      onNotify("请先在设置中配置 AI 模型访问链接和 API Key", "error");
      setModalOpen(false);
      onGoToSettings();
      return;
    }

    const reqTitle = (override ? override.title : title).trim();
    if (!reqTitle) {
      onNotify("请先填写任务标题后再使用 AI 拆解步骤", "info");
      return;
    }

    const reqNote = (override ? override.note : note).trim();
    const reqStart = (override ? override.startDate : startDate).trim() || null;
    const reqTarget =
      (override ? override.targetDate : targetDate).trim() || null;
    const reqExisting = override
      ? override.existingSubtasks
      : modalSubtasks.map((s) => s.title.trim()).filter(Boolean);

    setAiBreakingDown(true);
    setAiBreakdownError(null);
    setAiAdvice("");
    setAiSuggestions([]);

    try {
      const res = await api.aiBreakdownLongTermTodo({
        title: reqTitle,
        note: reqNote,
        start_date: reqStart,
        target_date: reqTarget,
        existing_subtasks: reqExisting,
      });
      setAiAdvice(res.brief_advice || "");
      const list = (res.subtasks || []).map((step) => ({
        title: step,
        selected: true,
      }));
      setAiSuggestions(list);
      if (list.length === 0) {
        setAiBreakdownError(
          "AI 暂未生成新的子步骤，可补充更多背景说明后再试。"
        );
      }
    } catch (err) {
      setAiBreakdownError(String(err));
    } finally {
      setAiBreakingDown(false);
    }
  };

  const openEditAndBreakdown = (todo: LongTermTodo) => {
    if (!aiConfigured) {
      onNotify("请先在设置中配置 AI 模型访问链接和 API Key", "error");
      onGoToSettings();
      return;
    }
    openEdit(todo);
    void runAiBreakdown({
      title: todo.title,
      note: todo.note,
      startDate: todo.start_date ?? "",
      targetDate: todo.target_date ?? "",
      existingSubtasks: todo.subtasks.map((s) => s.title),
    });
  };

  const adoptSelectedAiSuggestions = () => {
    const chosen = aiSuggestions
      .filter((s) => s.selected && s.title.trim().length > 0)
      .map((s) => ({
        id: null,
        title: s.title.trim(),
        completed: false,
      }));
    if (chosen.length === 0) return;
    setModalSubtasks((prev) => [...prev, ...chosen]);
    resetAiBreakdownState();
    onNotify(`已采纳 ${chosen.length} 条子步骤，点击保存生效`, "success");
  };

  const handleAddModalSubtask = () => {
    const trimmed = newModalSubtask.trim();
    if (!trimmed) return;
    setModalSubtasks((prev) => [
      ...prev,
      { id: null, title: trimmed, completed: false },
    ]);
    setNewModalSubtask("");
  };

  const handleSubmitModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    const tags = tagsText
      .split(/[,，\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    const pendingSub = newModalSubtask.trim();
    const finalSubtasks = pendingSub
      ? [...modalSubtasks, { id: null, title: pendingSub, completed: false }]
      : modalSubtasks;

    await onUpsert({
      id: editingId,
      title: title.trim(),
      note: note.trim(),
      status,
      priority,
      tags,
      start_date: startDate.trim() || null,
      target_date: targetDate.trim() || null,
      progress: manualProgress,
      subtasks: finalSubtasks.filter((s) => s.title.trim().length > 0),
    });

    if (statusFilter !== "all" && statusFilter !== status) {
      setStatusFilter(status);
    }
    setModalOpen(false);
  };

  const handleQuickAddSubtask = async (todoId: string, e: React.FormEvent) => {
    e.preventDefault();
    const val = (subtaskDrafts[todoId] ?? "").trim();
    if (!val) return;
    await onAddSubtask(todoId, val);
    setSubtaskDrafts((prev) => ({ ...prev, [todoId]: "" }));
    setExpandedIds((prev) => ({ ...prev, [todoId]: true }));
  };

  const commitProgressDraft = async (todo: LongTermTodo, value: number) => {
    const clamped = Math.max(0, Math.min(100, Math.round(value)));
    setProgressDrafts((prev) => {
      const next = { ...prev };
      delete next[todo.id];
      return next;
    });
    if (clamped !== todo.progress) {
      await onUpdateProgress(todo.id, clamped);
    }
  };

  const moveManualOrder = async (visibleIdx: number, delta: number) => {
    const targetIdx = visibleIdx + delta;
    if (targetIdx < 0 || targetIdx >= filteredTodos.length) return;
    const sourceId = filteredTodos[visibleIdx].id;
    const targetId = filteredTodos[targetIdx].id;

    const allIds = todos
      .slice()
      .sort((a, b) => a.order - b.order)
      .map((t) => t.id);
    const fullFrom = allIds.indexOf(sourceId);
    const fullTo = allIds.indexOf(targetId);
    if (fullFrom === -1 || fullTo === -1) return;

    const [moved] = allIds.splice(fullFrom, 1);
    allIds.splice(fullTo, 0, moved);
    await onReorder(allIds);
  };

  const modalHasSubtasks = modalSubtasks.some((s) => s.title.trim().length > 0);

  return (
    <div className="flex h-full overflow-hidden">
      {/* Main Content Column */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {/* Header */}
        <header className="px-6 pt-5 pb-4 bg-white border-b border-slate-200/80 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
              <Target className="w-5 h-5 text-teal-600" />
              长期任务
            </h1>
            <p className="text-xs text-slate-500 mt-1">
              管理跨越多天或数周的阶段目标，拆解子步骤跟踪进度，并可随时将下一步推入今日清单推进。
            </p>
          </div>

          <button
            onClick={openCreate}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white shadow-sm transition"
          >
            <Plus className="w-4 h-4" />
            新建长期任务
          </button>
        </header>

        {/* Scrollable Workspace */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-4">
          {/* Filters, Sort & Search */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: "in_progress", label: `进行中 (${counts.in_progress})` },
                  { id: "not_started", label: `未开始 (${counts.not_started})` },
                  { id: "paused", label: `已暂停 (${counts.paused})` },
                  { id: "completed", label: `已完成 (${counts.completed})` },
                  { id: "all", label: `全部 (${counts.all})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  onClick={() => setStatusFilter(tab.id)}
                  className={`px-3 py-1 rounded-lg text-xs font-medium transition ${
                    statusFilter === tab.id
                      ? "bg-slate-900 text-white"
                      : "bg-white text-slate-600 border border-slate-200 hover:bg-slate-50"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SortBy)}
                className="px-2.5 py-1 rounded-lg text-xs border border-slate-200 bg-white text-slate-600 outline-none"
                title="排序方式"
              >
                <option value="deadline">按截止日期</option>
                <option value="priority">按优先级</option>
                <option value="progress">按完成进度</option>
                <option value="manual">手动排序</option>
              </select>

              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="搜索任务、步骤或标签..."
                  className="pl-8 pr-3 py-1 text-xs rounded-lg border border-slate-200 bg-white outline-none focus:border-indigo-400 w-48"
                />
              </div>
            </div>
          </div>

          {/* Task List */}
          {filteredTodos.length === 0 ? (
            <div className="bg-white rounded-xl border border-dashed border-slate-300 py-14 px-6 text-center">
              <div className="w-11 h-11 rounded-full bg-teal-50 text-teal-600 mx-auto flex items-center justify-center mb-3">
                <Target className="w-5 h-5" />
              </div>
              <p className="text-sm font-medium text-slate-700">
                {todos.length === 0
                  ? "还没有配置长期任务"
                  : "当前筛选条件下没有匹配的长期任务"}
              </p>
              <p className="text-xs text-slate-400 mt-1">
                {todos.length === 0
                  ? "适合记录如“架构重构”、“读完一本书”、“准备考试”等需要持续多天推进的目标。"
                  : "可以切换上方状态标签，或清空搜索关键词查看其他任务。"}
              </p>
              <div className="mt-4 flex items-center justify-center gap-2">
                {todos.length > 0 && statusFilter !== "all" && (
                  <button
                    onClick={() => {
                      setStatusFilter("all");
                      setSearchQuery("");
                    }}
                    className="px-3.5 py-1.5 rounded-lg text-xs font-medium border border-slate-200 bg-white hover:bg-slate-50 text-slate-700"
                  >
                    查看全部 ({todos.length})
                  </button>
                )}
                <button
                  onClick={openCreate}
                  className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-indigo-600 text-white hover:bg-indigo-700"
                >
                  新建长期任务
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredTodos.map((todo, idx) => {
                const stMeta = STATUS_META[todo.status];
                const prMeta = PRIORITY_META[todo.priority];
                const deadline = formatDeadlineMeta(
                  todo.target_date,
                  todo.status
                );
                const hasSubtasks = todo.subtasks.length > 0;
                const doneSubtasks = todo.subtasks.filter(
                  (s) => s.completed
                ).length;
                const isExpanded = !!expandedIds[todo.id];
                const displayProgress =
                  progressDrafts[todo.id] !== undefined
                    ? progressDrafts[todo.id]
                    : todo.progress;
                const wholeLinkedToday = todayLinkedKeys.has(
                  `${todo.id}::whole`
                );
                const isHighlighted = activeHighlightId === todo.id;

                return (
                  <div
                    key={todo.id}
                    ref={(el) => {
                      cardRefs.current[todo.id] = el;
                    }}
                    className={`bg-white rounded-xl border transition overflow-hidden ${
                      isHighlighted
                        ? "border-teal-400 ring-2 ring-teal-200 shadow-md"
                        : todo.status === "completed"
                        ? "border-slate-200/70 bg-slate-50/50 opacity-85"
                        : todo.status === "paused"
                        ? "border-slate-200/80 bg-slate-50/30"
                        : "border-slate-200/90 hover:border-indigo-300 hover:shadow-sm"
                    }`}
                  >
                    <div className="p-4">
                      {/* Card Header Row */}
                      <div className="flex items-start gap-3">
                        {/* Manual Reorder Arrows */}
                        {sortBy === "manual" && (
                          <div className="flex flex-col gap-0.5 pt-0.5 shrink-0">
                            <button
                              onClick={() => moveManualOrder(idx, -1)}
                              disabled={idx === 0}
                              className="p-0.5 rounded hover:bg-slate-100 text-slate-400 disabled:opacity-30"
                              title="上移"
                            >
                              <ArrowUp className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => moveManualOrder(idx, 1)}
                              disabled={idx === filteredTodos.length - 1}
                              className="p-0.5 rounded hover:bg-slate-100 text-slate-400 disabled:opacity-30"
                              title="下移"
                            >
                              <ArrowDown className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}

                        {/* Expand/Collapse Subtasks Toggle */}
                        <button
                          type="button"
                          onClick={() => toggleExpand(todo.id)}
                          className="mt-0.5 p-1 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition shrink-0"
                          title={isExpanded ? "收起子步骤" : "展开子步骤"}
                        >
                          {isExpanded ? (
                            <ChevronDown className="w-4 h-4" />
                          ) : (
                            <ChevronRight className="w-4 h-4" />
                          )}
                        </button>

                        {/* Main Info */}
                        <div className="flex-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-semibold ${stMeta.badge}`}
                            >
                              <span
                                className={`w-1.5 h-1.5 rounded-full ${stMeta.dot}`}
                              />
                              {stMeta.label}
                            </span>

                            <h3
                              onClick={() => toggleExpand(todo.id)}
                              className={`text-sm font-semibold cursor-pointer break-words ${
                                todo.status === "completed"
                                  ? "line-through text-slate-400"
                                  : "text-slate-900"
                              }`}
                            >
                              {todo.title}
                            </h3>

                            <span
                              className={`px-1.5 py-0.5 rounded border text-[10px] font-medium ${prMeta.badge}`}
                            >
                              {prMeta.label}
                            </span>

                            {deadline.tone !== "none" && (
                              <span
                                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-medium ${
                                  DEADLINE_BADGE_CLASS[deadline.tone]
                                }`}
                                title={`目标截止日期：${todo.target_date}`}
                              >
                                <Clock className="w-2.5 h-2.5" />
                                {deadline.label}
                                {deadline.tone !== "done" && (
                                  <span className="opacity-70">
                                    · {deadline.shortDate}
                                  </span>
                                )}
                              </span>
                            )}
                          </div>

                          {todo.note && (
                            <p className="text-xs text-slate-500 mt-1.5 leading-relaxed whitespace-pre-wrap">
                              {todo.note}
                            </p>
                          )}

                          {/* Tags & Start Date Meta */}
                          {(todo.tags.length > 0 || todo.start_date) && (
                            <div className="flex flex-wrap items-center gap-1.5 mt-2">
                              {todo.start_date && (
                                <span className="inline-flex items-center gap-1 text-[10px] text-slate-400">
                                  <Calendar className="w-2.5 h-2.5" />
                                  {todo.start_date} 开始
                                </span>
                              )}
                              {todo.tags.map((tag, i) => (
                                <span
                                  key={i}
                                  className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px]"
                                >
                                  #{tag}
                                </span>
                              ))}
                            </div>
                          )}

                          {/* Progress Bar & Inline Controls */}
                          <div className="mt-3 space-y-2">
                            <div className="flex items-center gap-3">
                              <div className="flex-1 h-2 bg-slate-100 rounded-full overflow-hidden">
                                <div
                                  className={`h-full rounded-full transition-all duration-300 ${
                                    displayProgress >= 100 ||
                                    todo.status === "completed"
                                      ? "bg-emerald-500"
                                      : todo.status === "paused"
                                      ? "bg-amber-400"
                                      : "bg-gradient-to-r from-teal-500 to-indigo-500"
                                  }`}
                                  style={{ width: `${displayProgress}%` }}
                                />
                              </div>

                              <span className="text-xs font-semibold text-slate-700 w-9 text-right tabular-nums">
                                {displayProgress}%
                              </span>

                              <button
                                type="button"
                                onClick={() => toggleExpand(todo.id)}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium bg-slate-50 hover:bg-slate-100 text-slate-600 border border-slate-200/80 transition shrink-0"
                              >
                                <ListChecks className="w-3 h-3 text-teal-600" />
                                {hasSubtasks
                                  ? `${doneSubtasks}/${todo.subtasks.length} 步骤`
                                  : "拆解步骤"}
                              </button>
                            </div>

                            {/* Manual Progress Slider (when no subtasks and not completed) */}
                            {!hasSubtasks && todo.status !== "completed" && (
                              <div className="flex items-center gap-2 pt-0.5">
                                <span className="text-[10px] text-slate-400 shrink-0">
                                  手动进度
                                </span>
                                <input
                                  type="range"
                                  min={0}
                                  max={100}
                                  step={5}
                                  value={displayProgress}
                                  onChange={(e) =>
                                    setProgressDrafts((prev) => ({
                                      ...prev,
                                      [todo.id]: Number(e.target.value),
                                    }))
                                  }
                                  onPointerUp={(e) =>
                                    commitProgressDraft(
                                      todo,
                                      Number(
                                        (e.target as HTMLInputElement).value
                                      )
                                    )
                                  }
                                  onKeyUp={(e) =>
                                    commitProgressDraft(
                                      todo,
                                      Number(
                                        (e.target as HTMLInputElement).value
                                      )
                                    )
                                  }
                                  onBlur={(e) =>
                                    commitProgressDraft(
                                      todo,
                                      Number(e.target.value)
                                    )
                                  }
                                  className="w-36 accent-teal-600 cursor-pointer h-1.5"
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    commitProgressDraft(
                                      todo,
                                      Math.max(0, displayProgress - 10)
                                    )
                                  }
                                  disabled={displayProgress <= 0}
                                  className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-slate-100 hover:bg-slate-200 text-slate-600 disabled:opacity-40"
                                >
                                  -10%
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    commitProgressDraft(
                                      todo,
                                      Math.min(100, displayProgress + 10)
                                    )
                                  }
                                  disabled={displayProgress >= 100}
                                  className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-slate-100 hover:bg-slate-200 text-slate-600 disabled:opacity-40"
                                >
                                  +10%
                                </button>
                              </div>
                            )}

                            {/* 100% Completion Nudge */}
                            {displayProgress >= 100 &&
                              todo.status !== "completed" && (
                                <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200/80 text-xs text-emerald-800">
                                  <span>
                                    进度已达 100%，是否将此长期任务标记为已完成？
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onUpdateStatus(todo.id, "completed")
                                    }
                                    className="px-2.5 py-1 rounded-md text-[11px] font-semibold bg-emerald-600 hover:bg-emerald-700 text-white shrink-0 transition"
                                  >
                                    标记完成
                                  </button>
                                </div>
                              )}
                          </div>
                        </div>

                        {/* Right Action Buttons */}
                        <div className="flex items-center gap-1 shrink-0">
                          {todo.status !== "completed" && (
                            <button
                              type="button"
                              onClick={() => onPushToDaily(todo.id, null)}
                              disabled={wholeLinkedToday}
                              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium border transition ${
                                wholeLinkedToday
                                  ? "bg-teal-50/70 text-teal-600 border-teal-200/70 cursor-default"
                                  : "bg-white text-teal-700 border-teal-200 hover:bg-teal-50"
                              }`}
                              title={
                                wholeLinkedToday
                                  ? "该长期任务今日已安排在每日清单中"
                                  : "将此长期任务作为今日推进项加入今日清单"
                              }
                            >
                              <CalendarPlus className="w-3.5 h-3.5" />
                              {wholeLinkedToday ? "已在今日" : "加入今日"}
                            </button>
                          )}

                          {/* Quick Status Action */}
                          {todo.status === "in_progress" && (
                            <button
                              type="button"
                              onClick={() => onUpdateStatus(todo.id, "paused")}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-amber-600 hover:bg-amber-50 transition"
                              title="暂停此任务"
                            >
                              <Pause className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {(todo.status === "not_started" ||
                            todo.status === "paused") && (
                            <button
                              type="button"
                              onClick={() =>
                                onUpdateStatus(todo.id, "in_progress")
                              }
                              className="p-1.5 rounded-lg text-slate-400 hover:text-teal-600 hover:bg-teal-50 transition"
                              title="开始 / 恢复进行"
                            >
                              <Play className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {todo.status !== "completed" ? (
                            <button
                              type="button"
                              onClick={() =>
                                onUpdateStatus(todo.id, "completed")
                              }
                              className="p-1.5 rounded-lg text-slate-400 hover:text-emerald-600 hover:bg-emerald-50 transition"
                              title="标记为已完成"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() =>
                                onUpdateStatus(todo.id, "in_progress")
                              }
                              className="p-1.5 rounded-lg text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 transition"
                              title="重新开启为进行中"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => openEdit(todo)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 transition"
                            title="编辑"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>

                          {confirmDeleteId === todo.id ? (
                            <div className="flex items-center gap-1 ml-0.5">
                              <button
                                type="button"
                                onClick={async () => {
                                  await onDelete(todo.id);
                                  setConfirmDeleteId(null);
                                }}
                                className="px-2 py-1 rounded-md text-[11px] font-semibold bg-rose-600 text-white hover:bg-rose-700"
                              >
                                确认删除
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="px-1.5 py-1 rounded-md text-[11px] text-slate-500 hover:bg-slate-100"
                              >
                                取消
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(todo.id)}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition"
                              title="删除"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Expanded Subtasks Checklist */}
                    {isExpanded && (
                      <div className="border-t border-slate-100 bg-slate-50/60 px-4 py-3 pl-11 space-y-2">
                        {todo.subtasks.length === 0 ? (
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs text-slate-400">
                              尚未拆解子步骤，可在下方手动添加，或让 AI 自动生成阶段里程碑。
                            </span>
                            {todo.status !== "completed" && (
                              <button
                                type="button"
                                onClick={() => openEditAndBreakdown(todo)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200/70 transition shrink-0"
                              >
                                <Sparkles className="w-3 h-3" />
                                AI 拆解步骤
                              </button>
                            )}
                          </div>
                        ) : (
                          <div className="space-y-1.5">
                            {todo.subtasks.map((sub) => {
                              const subLinkedToday = todayLinkedKeys.has(
                                `${todo.id}::${sub.id}`
                              );
                              return (
                                <div
                                  key={sub.id}
                                  className="group flex items-center gap-2.5 bg-white rounded-lg border border-slate-200/70 px-3 py-2"
                                >
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onToggleSubtask(todo.id, sub.id)
                                    }
                                    className={`w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 transition ${
                                      sub.completed
                                        ? "bg-emerald-500 border-emerald-500 text-white"
                                        : "border-slate-300 hover:border-teal-500"
                                    }`}
                                  >
                                    {sub.completed && (
                                      <Check className="w-2.5 h-2.5 stroke-[3]" />
                                    )}
                                  </button>

                                  <span
                                    className={`flex-1 text-xs break-words ${
                                      sub.completed
                                        ? "line-through text-slate-400"
                                        : "text-slate-800"
                                    }`}
                                  >
                                    {sub.title}
                                  </span>

                                  {!sub.completed &&
                                    todo.status !== "completed" && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          onPushToDaily(todo.id, sub.id)
                                        }
                                        disabled={subLinkedToday}
                                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-medium transition shrink-0 ${
                                          subLinkedToday
                                            ? "bg-teal-50 text-teal-600 cursor-default"
                                            : "bg-slate-50 text-teal-700 border border-teal-200/80 hover:bg-teal-50 opacity-85 group-hover:opacity-100"
                                        }`}
                                        title={
                                          subLinkedToday
                                            ? "此步骤已加入今日清单，勾选后将双向同步"
                                            : "将此子步骤加入今日清单，完成后自动同步进度"
                                        }
                                      >
                                        <CalendarPlus className="w-3 h-3" />
                                        {subLinkedToday
                                          ? "已在今日"
                                          : "加入今日"}
                                      </button>
                                    )}

                                  <button
                                    type="button"
                                    onClick={() =>
                                      onDeleteSubtask(todo.id, sub.id)
                                    }
                                    className="p-1 rounded text-slate-300 hover:text-rose-600 hover:bg-rose-50 opacity-0 group-hover:opacity-100 transition shrink-0"
                                    title="删除子步骤"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              );
                            })}
                          </div>
                        )}

                        {/* Inline Quick Add Subtask */}
                        <form
                          onSubmit={(e) => handleQuickAddSubtask(todo.id, e)}
                          className="flex items-center gap-2 pt-1"
                        >
                          <input
                            type="text"
                            value={subtaskDrafts[todo.id] ?? ""}
                            onChange={(e) =>
                              setSubtaskDrafts((prev) => ({
                                ...prev,
                                [todo.id]: e.target.value,
                              }))
                            }
                            placeholder="添加子步骤，按 Enter 保存..."
                            className="flex-1 text-xs bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 outline-none focus:border-teal-400 focus:ring-1 focus:ring-teal-200"
                          />
                          <button
                            type="submit"
                            disabled={!(subtaskDrafts[todo.id] ?? "").trim()}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-900 disabled:opacity-40 text-white transition"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            添加
                          </button>
                        </form>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Right Overview Sidebar */}
      <aside className="w-72 border-l border-slate-200/80 bg-white/80 p-4 overflow-y-auto hidden lg:flex flex-col gap-5 shrink-0">
        {/* Overall Stats Card */}
        <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3.5 space-y-2.5">
          <div className="text-xs font-semibold text-slate-700">
            长期目标概览
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="bg-white rounded-lg p-2.5 border border-slate-100">
              <div className="text-[11px] text-slate-400">进行中</div>
              <div className="text-lg font-bold text-teal-600 mt-0.5">
                {overviewStats.inProgress}
              </div>
            </div>
            <div className="bg-white rounded-lg p-2.5 border border-slate-100">
              <div className="text-[11px] text-slate-400">7天内到期</div>
              <div className="text-lg font-bold text-amber-600 mt-0.5">
                {overviewStats.dueSoon}
              </div>
            </div>
            <div className="bg-white rounded-lg p-2.5 border border-slate-100">
              <div className="text-[11px] text-slate-400">已逾期</div>
              <div
                className={`text-lg font-bold mt-0.5 ${
                  overviewStats.overdue > 0 ? "text-rose-600" : "text-slate-700"
                }`}
              >
                {overviewStats.overdue}
              </div>
            </div>
            <div className="bg-white rounded-lg p-2.5 border border-slate-100">
              <div className="text-[11px] text-slate-400">已完成</div>
              <div className="text-lg font-bold text-emerald-600 mt-0.5">
                {overviewStats.completed}
              </div>
            </div>
          </div>
        </div>

        {/* Upcoming Deadlines Timeline */}
        <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3.5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-teal-600" />
              近期截止时间线
            </div>
            <span className="text-[10px] text-slate-400">
              按截止日排序
            </span>
          </div>

          {overviewStats.timeline.length === 0 ? (
            <p className="text-xs text-slate-400 leading-relaxed">
              暂无设置了目标截止日期的活跃任务。为长期任务配置截止日后，会在这里按时间顺序提醒。
            </p>
          ) : (
            <div className="space-y-2">
              {overviewStats.timeline.map(({ todo, deadline }) => (
                <button
                  key={todo.id}
                  type="button"
                  onClick={() => focusTask(todo.id)}
                  className="w-full text-left bg-white rounded-lg border border-slate-100 hover:border-teal-300 p-2.5 transition space-y-1.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-xs font-medium text-slate-800 line-clamp-1">
                      {todo.title}
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-medium shrink-0 border ${
                        DEADLINE_BADGE_CLASS[deadline.tone]
                      }`}
                    >
                      {deadline.label}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="flex-1 h-1.5 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-teal-500 rounded-full"
                        style={{ width: `${todo.progress}%` }}
                      />
                    </div>
                    <span className="text-[10px] text-slate-400 tabular-nums">
                      {todo.progress}% · {deadline.shortDate}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </aside>

      {/* Create / Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between shrink-0">
              <h2 className="text-base font-bold text-slate-900">
                {editingId ? "编辑长期任务" : "新建长期任务"}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1 rounded-lg hover:bg-slate-100 text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={handleSubmitModal}
              className="flex-1 overflow-y-auto p-5 space-y-4"
            >
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  任务标题 *
                </label>
                <input
                  type="text"
                  required
                  autoFocus
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="例如：完成 Q2 架构重构 / 读完《Rust 编程之道》"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  目标说明 / 验收标准
                </label>
                <textarea
                  rows={2}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="补充背景、最终交付物或完成标准（可选）"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs outline-none focus:border-indigo-500 resize-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    当前状态
                  </label>
                  <select
                    value={status}
                    onChange={(e) =>
                      setStatus(e.target.value as LongTermStatus)
                    }
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs bg-white outline-none focus:border-indigo-500"
                  >
                    <option value="in_progress">进行中</option>
                    <option value="not_started">未开始</option>
                    <option value="paused">已暂停</option>
                    <option value="completed">已完成</option>
                  </select>
                </div>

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
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    开始日期（可选）
                  </label>
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs outline-none focus:border-indigo-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    目标截止日期（可选）
                  </label>
                  <input
                    type="date"
                    value={targetDate}
                    onChange={(e) => setTargetDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs outline-none focus:border-indigo-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  标签（逗号分隔）
                </label>
                <input
                  type="text"
                  value={tagsText}
                  onChange={(e) => setTagsText(e.target.value)}
                  placeholder="项目, 学习, 个人成长"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs outline-none focus:border-indigo-500"
                />
              </div>

              {/* Subtasks Editor */}
              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <div>
                    <label className="text-xs font-semibold text-slate-700">
                      子步骤拆解（可选）
                    </label>
                    <span className="ml-2 text-[10px] text-slate-400">
                      {modalHasSubtasks
                        ? "已添加子步骤，总进度将自动按完成比例计算"
                        : "不拆解步骤时可手动拖动进度条"}
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={aiBreakingDown || !title.trim()}
                    onClick={() => runAiBreakdown()}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-indigo-50 hover:bg-indigo-100 disabled:opacity-45 text-indigo-700 border border-indigo-200/80 transition shrink-0"
                    title={
                      !title.trim()
                        ? "请先输入任务标题"
                        : "调用 AI 自动拆解阶段子步骤"
                    }
                  >
                    {aiBreakingDown ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Sparkles className="w-3 h-3" />
                    )}
                    {aiBreakingDown ? "AI 拆解中..." : "AI 拆解步骤"}
                  </button>
                </div>

                {/* AI Breakdown Preview Panel */}
                {aiBreakingDown && (
                  <div className="mb-2.5 rounded-xl border border-indigo-200 bg-indigo-50/60 px-3.5 py-3 flex items-center gap-2.5 text-xs text-indigo-700">
                    <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                    <span>
                      AI 正在根据任务目标与截止时间拆解可执行的阶段步骤...
                    </span>
                  </div>
                )}

                {!aiBreakingDown && aiBreakdownError && (
                  <div className="mb-2.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs text-rose-700">
                    <span className="flex items-center gap-1.5 min-w-0">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">{aiBreakdownError}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => runAiBreakdown()}
                      className="px-2 py-1 rounded-md text-[11px] font-medium bg-white border border-rose-200 hover:bg-rose-100 shrink-0"
                    >
                      重试
                    </button>
                  </div>
                )}

                {!aiBreakingDown && aiSuggestions.length > 0 && (
                  <div className="mb-3 rounded-xl border border-indigo-200 bg-indigo-50/40 p-3 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-indigo-800 flex items-center gap-1">
                        <Sparkles className="w-3.5 h-3.5 text-indigo-600" />
                        AI 拆解建议（已勾选{" "}
                        {
                          aiSuggestions.filter(
                            (s) => s.selected && s.title.trim()
                          ).length
                        }
                        /{aiSuggestions.length}）
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            const allSelected = aiSuggestions.every(
                              (s) => s.selected
                            );
                            setAiSuggestions((prev) =>
                              prev.map((item) => ({
                                ...item,
                                selected: !allSelected,
                              }))
                            );
                          }}
                          className="text-[11px] text-indigo-600 hover:text-indigo-800 font-medium"
                        >
                          {aiSuggestions.every((s) => s.selected)
                            ? "取消全选"
                            : "全选"}
                        </button>
                        <button
                          type="button"
                          onClick={resetAiBreakdownState}
                          className="text-[11px] text-slate-400 hover:text-slate-600"
                        >
                          收起
                        </button>
                      </div>
                    </div>

                    {aiAdvice && (
                      <p className="text-[11px] text-indigo-900/80 bg-white/80 rounded-lg px-2.5 py-1.5 border border-indigo-100 leading-relaxed">
                        {aiAdvice}
                      </p>
                    )}

                    <div className="space-y-1.5 max-h-44 overflow-y-auto pr-0.5">
                      {aiSuggestions.map((sug, sIdx) => (
                        <div key={sIdx} className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              setAiSuggestions((prev) =>
                                prev.map((item, idx) =>
                                  idx === sIdx
                                    ? { ...item, selected: !item.selected }
                                    : item
                                )
                              )
                            }
                            className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 transition ${
                              sug.selected
                                ? "bg-indigo-600 border-indigo-600 text-white"
                                : "bg-white border-slate-300"
                            }`}
                          >
                            {sug.selected && (
                              <Check className="w-2.5 h-2.5 stroke-[3]" />
                            )}
                          </button>
                          <input
                            type="text"
                            value={sug.title}
                            onChange={(e) =>
                              setAiSuggestions((prev) =>
                                prev.map((item, idx) =>
                                  idx === sIdx
                                    ? { ...item, title: e.target.value }
                                    : item
                                )
                              )
                            }
                            className={`flex-1 rounded-lg border px-2 py-1 text-xs outline-none ${
                              sug.selected
                                ? "bg-white border-indigo-200 text-slate-800 focus:border-indigo-400"
                                : "bg-slate-50 border-slate-200 text-slate-400"
                            }`}
                          />
                        </div>
                      ))}
                    </div>

                    <div className="flex items-center justify-end gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => runAiBreakdown()}
                        className="px-2.5 py-1 rounded-lg text-[11px] font-medium text-indigo-700 hover:bg-indigo-100/70 transition"
                      >
                        重新生成
                      </button>
                      <button
                        type="button"
                        disabled={
                          aiSuggestions.filter(
                            (s) => s.selected && s.title.trim()
                          ).length === 0
                        }
                        onClick={adoptSelectedAiSuggestions}
                        className="px-3 py-1 rounded-lg text-[11px] font-semibold bg-indigo-600 hover:bg-indigo-700 disabled:opacity-45 text-white transition"
                      >
                        采纳勾选步骤 (
                        {
                          aiSuggestions.filter(
                            (s) => s.selected && s.title.trim()
                          ).length
                        }
                        )
                      </button>
                    </div>
                  </div>
                )}

                <div className="space-y-1.5 mb-2">
                  {modalSubtasks.map((sub, i) => (
                    <div key={i} className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setModalSubtasks((prev) =>
                            prev.map((item, idx) =>
                              idx === i
                                ? { ...item, completed: !item.completed }
                                : item
                            )
                          )
                        }
                        className={`w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 ${
                          sub.completed
                            ? "bg-emerald-500 border-emerald-500 text-white"
                            : "border-slate-300"
                        }`}
                      >
                        {sub.completed && (
                          <Check className="w-2.5 h-2.5 stroke-[3]" />
                        )}
                      </button>
                      <input
                        type="text"
                        value={sub.title}
                        onChange={(e) =>
                          setModalSubtasks((prev) =>
                            prev.map((item, idx) =>
                              idx === i
                                ? { ...item, title: e.target.value }
                                : item
                            )
                          )
                        }
                        className="flex-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs outline-none focus:border-indigo-400"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setModalSubtasks((prev) =>
                            prev.filter((_, idx) => idx !== i)
                          )
                        }
                        className="p-1 rounded text-slate-400 hover:text-rose-600"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>

                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={newModalSubtask}
                    onChange={(e) => setNewModalSubtask(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        handleAddModalSubtask();
                      }
                    }}
                    placeholder="输入子步骤后按 Enter 或点击添加..."
                    className="flex-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs outline-none focus:border-teal-500"
                  />
                  <button
                    type="button"
                    onClick={handleAddModalSubtask}
                    disabled={!newModalSubtask.trim()}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-100 hover:bg-slate-200 disabled:opacity-40 text-slate-700"
                  >
                    添加步骤
                  </button>
                </div>
              </div>

              {/* Manual Progress (only when no subtasks) */}
              {!modalHasSubtasks && (
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-semibold text-slate-700">
                      当前进度
                    </label>
                    <span className="text-xs font-semibold text-teal-600 tabular-nums">
                      {manualProgress}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={manualProgress}
                    onChange={(e) => setManualProgress(Number(e.target.value))}
                    className="w-full accent-teal-600 cursor-pointer"
                  />
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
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
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
