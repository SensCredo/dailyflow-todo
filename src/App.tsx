import React, { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  AlertCircle,
  CalendarDays,
  Camera,
  CheckCircle2,
  Info,
  Repeat,
  Settings as SettingsIcon,
  Sparkles,
  Target,
  X,
} from "lucide-react";
import { api } from "./api";
import { CaptureHistoryView } from "./components/CaptureHistoryView";
import { DailyView } from "./components/DailyView";
import { FixedTemplatesView } from "./components/FixedTemplatesView";
import { LongTermView } from "./components/LongTermView";
import { ScreenshotReviewModal } from "./components/ScreenshotReviewModal";
import { SettingsView } from "./components/SettingsView";
import { SummariesView } from "./components/SummariesView";
import type {
  AiExtractedTodo,
  AppSettings,
  AutoCaptureNotificationPayload,
  AutoSummaryErrorPayload,
  AutoSummaryStatus,
  CaptureHistoryItem,
  CroppedImageEvent,
  DailyPage,
  DateOverview,
  FixedTodoTemplate,
  LongTermStatus,
  LongTermTodo,
  MainWindowActivatedPayload,
  Priority,
  RecurrenceRule,
  ShortcutStatus,
  SummaryRecord,
} from "./types";
import { addDays, getTodayStr } from "./utils/date";

type NavKey =
  | "daily"
  | "long_term"
  | "fixed"
  | "summaries"
  | "capture"
  | "settings";

interface Toast {
  id: number;
  message: string;
  type: "success" | "error" | "info";
}

const DEFAULT_SETTINGS: AppSettings = {
  ai: {
    base_url: "https://api.openai.com/v1",
    api_key: "",
    model: "gpt-4o-mini",
    vision_model: "",
    vision_base_url: "",
    vision_api_key: "",
    summary_prompt_extra: "",
  },
  screenshot_shortcut: "Alt+Shift+S",
  screenshot_auto_add: false,
  auto_daily_summary: true,
  auto_daily_summary_time: "21:00",
  auto_weekly_summary: true,
  auto_weekly_summary_day: 7,
  auto_weekly_summary_time: "21:30",
  minimize_to_tray: true,
};

export const App: React.FC = () => {
  const [nav, setNav] = useState<NavKey>("daily");
  const [currentToday, setCurrentToday] = useState<string>(getTodayStr());
  const [selectedDate, setSelectedDate] = useState<string>(getTodayStr());
  const [calendarSyncToken, setCalendarSyncToken] = useState(0);
  const [dailyPage, setDailyPage] = useState<DailyPage | null>(null);
  const [todayPage, setTodayPage] = useState<DailyPage | null>(null);
  const [loadingPage, setLoadingPage] = useState(true);
  const [overviews, setOverviews] = useState<DateOverview[]>([]);
  const [templates, setTemplates] = useState<FixedTodoTemplate[]>([]);
  const [longTermTodos, setLongTermTodos] = useState<LongTermTodo[]>([]);
  const [highlightLongTermId, setHighlightLongTermId] = useState<string | null>(
    null
  );
  const [summaries, setSummaries] = useState<SummaryRecord[]>([]);
  const [summaryInitialTab, setSummaryInitialTab] = useState<
    "daily" | "weekly"
  >("daily");
  const [summaryInitialDate, setSummaryInitialDate] = useState<string>(
    getTodayStr()
  );
  const [captureHistory, setCaptureHistory] = useState<CaptureHistoryItem[]>(
    []
  );
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [shortcutStatus, setShortcutStatus] = useState<ShortcutStatus>({
    shortcut: "Alt+Shift+S",
    registered: false,
    message: "初始化中...",
  });
  const [autoSummaryStatus, setAutoSummaryStatus] =
    useState<AutoSummaryStatus | null>(null);
  const [reviewImage, setReviewImage] = useState<string | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);

  const todayRef = useRef<string>(getTodayStr());
  const selectedDateRef = useRef<string>(selectedDate);
  const dailyPageReqIdRef = useRef(0);
  useEffect(() => {
    selectedDateRef.current = selectedDate;
  }, [selectedDate]);

  const notify = useCallback(
    (message: string, type: "success" | "error" | "info" = "info") => {
      const id = Date.now() + Math.random();
      setToasts((prev) => [...prev, { id, message, type }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4200);
    },
    []
  );

  const loadDailyPage = useCallback(
    async (date: string) => {
      const reqId = ++dailyPageReqIdRef.current;
      setLoadingPage(true);
      try {
        const [page, ovs] = await Promise.all([
          api.getDailyPage(date),
          api.listDateOverviews(),
        ]);
        if (reqId !== dailyPageReqIdRef.current) return;
        setDailyPage(page);
        if (date === getTodayStr()) {
          setTodayPage(page);
        }
        setOverviews(ovs);
      } catch (err) {
        if (reqId === dailyPageReqIdRef.current) {
          notify(`加载清单失败: ${err}`, "error");
        }
      } finally {
        if (reqId === dailyPageReqIdRef.current) {
          setLoadingPage(false);
        }
      }
    },
    [notify]
  );

  const refreshAllMeta = useCallback(async () => {
    try {
      const today = getTodayStr();
      todayRef.current = today;
      setCurrentToday(today);
      const [tpls, ltTodos, todayPg, sums, hist, cfg, scStatus, ovs, autoSt] =
        await Promise.all([
          api.listFixedTemplates(),
          api.listLongTermTodos(),
          api.getDailyPage(today),
          api.listSummaries(),
          api.listCaptureHistory(),
          api.getSettings(),
          api.getShortcutStatus(),
          api.listDateOverviews(),
          api.getAutoSummaryStatus(),
        ]);
      setTemplates(tpls);
      setLongTermTodos(ltTodos);
      setTodayPage(todayPg);
      setSummaries(sums);
      setCaptureHistory(hist);
      setSettings(cfg);
      setShortcutStatus(scStatus);
      setOverviews(ovs);
      setAutoSummaryStatus(autoSt);
    } catch (err) {
      notify(`初始化数据失败: ${err}`, "error");
    }
  }, [notify]);

  const syncOnDateRolloverOrWake = useCallback(
    async (options?: { jumpToToday?: boolean; backendToday?: string }) => {
      const nowToday = options?.backendToday || getTodayStr();
      const prevToday = todayRef.current;
      const rolledOver = nowToday !== prevToday;
      const shouldJumpToToday = Boolean(options?.jumpToToday) || rolledOver;

      if (rolledOver) {
        todayRef.current = nowToday;
        setCurrentToday(nowToday);
      }

      if (shouldJumpToToday) {
        if (selectedDateRef.current !== nowToday) {
          selectedDateRef.current = nowToday;
          setSelectedDate(nowToday);
        }
        setCalendarSyncToken((n) => n + 1);
        setSummaryInitialDate(nowToday);
      }

      try {
        const [todayPg, sums, ovs, autoSt] = await Promise.all([
          api.getDailyPage(nowToday),
          api.listSummaries(),
          api.listDateOverviews(),
          api.getAutoSummaryStatus(),
        ]);
        setTodayPage(todayPg);
        if (selectedDateRef.current === nowToday) {
          setDailyPage(todayPg);
        }
        setSummaries(sums);
        setOverviews(ovs);
        setAutoSummaryStatus(autoSt);
      } catch {
        // Ignore transient refresh errors during window wake
      }
    },
    []
  );

  useEffect(() => {
    refreshAllMeta();
  }, [refreshAllMeta]);

  useEffect(() => {
    loadDailyPage(selectedDate);
  }, [selectedDate, loadDailyPage]);

  // Keep today's date, pages, and auto-generated summaries fresh across midnight & tray restores
  useEffect(() => {
    let wasHidden = document.visibilityState === "hidden";
    const handleFocus = () => {
      syncOnDateRolloverOrWake();
    };
    const handleVisibility = () => {
      if (document.visibilityState === "hidden") {
        wasHidden = true;
      } else if (document.visibilityState === "visible") {
        const restoredFromHidden = wasHidden;
        wasHidden = false;
        syncOnDateRolloverOrWake({ jumpToToday: restoredFromHidden });
      }
    };
    window.addEventListener("focus", handleFocus);
    document.addEventListener("visibilitychange", handleVisibility);

    const timer = window.setInterval(() => {
      if (getTodayStr() !== todayRef.current) {
        syncOnDateRolloverOrWake();
      }
    }, 30_000);

    return () => {
      window.removeEventListener("focus", handleFocus);
      document.removeEventListener("visibilitychange", handleVisibility);
      window.clearInterval(timer);
    };
  }, [syncOnDateRolloverOrWake]);

  // Listen to backend Tauri events
  useEffect(() => {
    let disposed = false;
    const unlisteners: Array<() => void> = [];

    const register = <T,>(
      eventName: string,
      handler: (payload: T) => void
    ) => {
      listen<T>(eventName, (event) => {
        if (!disposed) handler(event.payload);
      }).then((unlisten) => {
        if (disposed) {
          unlisten();
        } else {
          unlisteners.push(unlisten);
        }
      });
    };

    register<CroppedImageEvent>("screenshot-cropped", (payload) => {
      setReviewImage(payload.image_data_url);
    });

    register<AutoCaptureNotificationPayload>(
      "auto-capture-completed",
      (p) => {
        if (p.error) {
          notify(`截图自动识别失败：${p.error}`, "error");
        } else {
          notify(
            p.added_count > 0
              ? `截图已自动识别并添加 ${p.added_count} 条待办到 ${p.date}`
              : "截图已识别，未发现需要新增的待办事项",
            "success"
          );
          loadDailyPage(selectedDateRef.current);
          api.listCaptureHistory().then(setCaptureHistory).catch(() => {});
        }
      }
    );

    register<string>("capture-error", (payload) => {
      notify(`截图错误：${payload}`, "error");
    });

    register<SummaryRecord>("summary-updated", (payload) => {
      api.listSummaries().then(setSummaries).catch(() => {});
      api.listDateOverviews().then(setOverviews).catch(() => {});
      api.getAutoSummaryStatus().then(setAutoSummaryStatus).catch(() => {});
      if (payload.auto_generated) {
        notify(`已自动生成：${payload.title}`, "success");
      }
    });

    register<string>("daily-page-updated", (updatedDate) => {
      syncOnDateRolloverOrWake({ backendToday: updatedDate });
    });

    register<MainWindowActivatedPayload>(
      "main-window-activated",
      (payload) => {
        syncOnDateRolloverOrWake({
          jumpToToday: payload.jump_to_today,
          backendToday: payload.today,
        });
      }
    );

    register<AutoSummaryStatus>("auto-summary-status", (payload) => {
      setAutoSummaryStatus(payload);
    });

    register<AutoSummaryErrorPayload>("auto-summary-error", (payload) => {
      const kindLabel = payload.kind === "weekly" ? "每周" : "每日";
      notify(
        `自动生成${kindLabel}总结失败（${payload.period_key}）：${payload.message}`,
        "error"
      );
    });

    return () => {
      disposed = true;
      for (const u of unlisteners) u();
    };
  }, [loadDailyPage, notify, syncOnDateRolloverOrWake]);

  const aiConfigured =
    settings.ai.base_url.trim().length > 0 &&
    settings.ai.model.trim().length > 0;

  // Daily TODO handlers
  const handleAddTodo = async (input: {
    title: string;
    note: string;
    priority: Priority;
    tags: string[];
    time_hint: string | null;
  }) => {
    try {
      const updated = await api.addTodo({
        date: selectedDate,
        ...input,
        source: "manual",
      });
      setDailyPage(updated);
      setOverviews(await api.listDateOverviews());
    } catch (err) {
      notify(String(err), "error");
    }
  };

  const handleUpdateTodo = async (input: {
    id: string;
    title: string;
    note: string;
    priority: Priority;
    tags: string[];
    time_hint: string | null;
  }) => {
    try {
      const updated = await api.updateTodo({
        date: selectedDate,
        ...input,
      });
      setDailyPage(updated);
    } catch (err) {
      notify(String(err), "error");
    }
  };

  const handleToggleTodo = async (id: string) => {
    const toggledItem = dailyPage?.items.find((i) => i.id === id);
    try {
      const updated = await api.toggleTodo(selectedDate, id);
      setDailyPage(updated);
      if (selectedDate === getTodayStr()) {
        setTodayPage(updated);
      }
      setOverviews(await api.listDateOverviews());
      if (toggledItem?.long_term_id) {
        setLongTermTodos(await api.listLongTermTodos());
      }
    } catch (err) {
      notify(String(err), "error");
    }
  };

  const handleDeleteTodo = async (id: string) => {
    try {
      const updated = await api.deleteTodo(selectedDate, id);
      setDailyPage(updated);
      if (selectedDate === getTodayStr()) {
        setTodayPage(updated);
      }
      setOverviews(await api.listDateOverviews());
    } catch (err) {
      notify(String(err), "error");
    }
  };

  const handleSyncFixed = async (targetDate = selectedDate) => {
    try {
      const before = dailyPage?.items.length ?? 0;
      const updated = await api.syncFixedTemplates(targetDate);
      if (targetDate === selectedDate) {
        setDailyPage(updated);
      }
      setOverviews(await api.listDateOverviews());
      const diff =
        targetDate === selectedDate ? updated.items.length - before : 0;
      notify(
        diff > 0
          ? `已同步 ${diff} 条新的每日固定项到 ${targetDate}`
          : "当日固定项已是最新状态",
        "success"
      );
    } catch (err) {
      notify(String(err), "error");
    }
  };

  const handleCarryOverTomorrow = async () => {
    try {
      const nextDay = addDays(selectedDate, 1);
      const count = await api.carryOverPendingTodos(selectedDate, nextDay);
      if (nextDay === getTodayStr()) {
        setTodayPage(await api.getDailyPage(nextDay));
      }
      setOverviews(await api.listDateOverviews());
      notify(
        count > 0
          ? `已将 ${count} 条未完成事项顺延到 ${nextDay}`
          : "没有需要顺延的新事项",
        "success"
      );
    } catch (err) {
      notify(String(err), "error");
    }
  };

  // Fixed Templates handlers
  const handleUpsertTemplate = async (input: {
    id?: string | null;
    title: string;
    note: string;
    priority: Priority;
    tags: string[];
    time_hint: string | null;
    recurrence: RecurrenceRule;
    enabled: boolean;
  }) => {
    try {
      const next = await api.upsertFixedTemplate(input);
      setTemplates(next);
      notify(input.id ? "固定任务已更新" : "固定任务已创建", "success");
    } catch (err) {
      notify(String(err), "error");
    }
  };

  const handleDeleteTemplate = async (id: string) => {
    try {
      const next = await api.deleteFixedTemplate(id);
      setTemplates(next);
      notify("已删除固定任务模板", "info");
    } catch (err) {
      notify(String(err), "error");
    }
  };

  const handleReorderTemplates = async (orderedIds: string[]) => {
    try {
      const next = await api.reorderFixedTemplates(orderedIds);
      setTemplates(next);
    } catch (err) {
      notify(String(err), "error");
    }
  };

  // Long-Term TODO handlers
  const refreshTodayAndCurrentPages = useCallback(async () => {
    const today = getTodayStr();
    const [todayPg, ovs] = await Promise.all([
      api.getDailyPage(today),
      api.listDateOverviews(),
    ]);
    setTodayPage(todayPg);
    setOverviews(ovs);
    if (selectedDate === today) {
      setDailyPage(todayPg);
    } else if (selectedDate > today) {
      setDailyPage(await api.getDailyPage(selectedDate));
    }
  }, [selectedDate]);

  const handleUpsertLongTermTodo = async (input: {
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
  }) => {
    try {
      const next = await api.upsertLongTermTodo(input);
      setLongTermTodos(next);
      if (input.id) {
        await refreshTodayAndCurrentPages();
      }
      notify(input.id ? "长期任务已更新" : "长期任务已创建", "success");
    } catch (err) {
      notify(String(err), "error");
    }
  };

  const handleDeleteLongTermTodo = async (id: string) => {
    try {
      const next = await api.deleteLongTermTodo(id);
      setLongTermTodos(next);
      notify("已删除长期任务", "info");
    } catch (err) {
      notify(String(err), "error");
    }
  };

  const handleUpdateLongTermStatus = async (
    id: string,
    status: LongTermStatus
  ) => {
    try {
      const next = await api.updateLongTermStatus(id, status);
      setLongTermTodos(next);
      const labelMap: Record<LongTermStatus, string> = {
        in_progress: "进行中",
        not_started: "未开始",
        paused: "已暂停",
        completed: "已完成",
      };
      notify(`任务状态已更新为「${labelMap[status]}」`, "success");
    } catch (err) {
      notify(String(err), "error");
    }
  };

  const handleUpdateLongTermProgress = async (id: string, progress: number) => {
    try {
      const next = await api.updateLongTermProgress(id, progress);
      setLongTermTodos(next);
    } catch (err) {
      notify(String(err), "error");
    }
  };

  const handleToggleLongTermSubtask = async (id: string, subtaskId: string) => {
    try {
      const next = await api.toggleLongTermSubtask(id, subtaskId);
      setLongTermTodos(next);
      await refreshTodayAndCurrentPages();
    } catch (err) {
      notify(String(err), "error");
    }
  };

  const handleAddLongTermSubtask = async (id: string, title: string) => {
    try {
      const next = await api.addLongTermSubtask(id, title);
      setLongTermTodos(next);
    } catch (err) {
      notify(String(err), "error");
    }
  };

  const handleDeleteLongTermSubtask = async (id: string, subtaskId: string) => {
    try {
      const next = await api.deleteLongTermSubtask(id, subtaskId);
      setLongTermTodos(next);
    } catch (err) {
      notify(String(err), "error");
    }
  };

  const handleReorderLongTermTodos = async (orderedIds: string[]) => {
    try {
      const next = await api.reorderLongTermTodos(orderedIds);
      setLongTermTodos(next);
    } catch (err) {
      notify(String(err), "error");
    }
  };

  const handlePushLongTermToDaily = async (
    longTermId: string,
    subtaskId: string | null = null,
    targetDate: string = getTodayStr()
  ) => {
    try {
      const res = await api.pushLongTermToDaily({
        date: targetDate,
        long_term_id: longTermId,
        subtask_id: subtaskId,
      });
      setLongTermTodos(res.long_term_todos);
      if (targetDate === selectedDate) {
        setDailyPage(res.page);
      }
      if (targetDate === getTodayStr()) {
        setTodayPage(res.page);
      }
      setOverviews(await api.listDateOverviews());
      const dateLabel = targetDate === getTodayStr() ? "今日" : targetDate;
      notify(
        res.added
          ? `已加入${dateLabel}清单`
          : `该项已在${dateLabel}清单中`,
        res.added ? "success" : "info"
      );
    } catch (err) {
      notify(String(err), "error");
    }
  };

  const handleOpenLongTermTask = (longTermId?: string) => {
    if (longTermId) {
      setHighlightLongTermId(longTermId);
    }
    setNav("long_term");
  };

  // Settings handler
  const handleSaveSettings = async (next: AppSettings) => {
    try {
      const scStatus = await api.saveSettings(next);
      const [savedCfg, autoSt] = await Promise.all([
        api.getSettings(),
        api.getAutoSummaryStatus(),
      ]);
      setSettings(savedCfg);
      setShortcutStatus(scStatus);
      setAutoSummaryStatus(autoSt);
      notify(
        scStatus.registered
          ? "设置已保存，全局快捷键与定时总结计划已更新生效"
          : `设置已保存（${scStatus.message}）`,
        scStatus.registered ? "success" : "info"
      );
    } catch (err) {
      notify(`保存设置失败: ${err}`, "error");
    }
  };

  const handleCheckAutoSummaryNow = async () => {
    try {
      const st = await api.checkAutoSummaryNow();
      setAutoSummaryStatus(st);
      if (st.block_reason) {
        notify(st.block_reason, "info");
      } else {
        notify("已触发后台定时总结立即检查", "info");
      }
    } catch (err) {
      notify(`触发检查失败: ${err}`, "error");
    }
  };

  // Capture trigger
  const handleStartCapture = async () => {
    try {
      await api.startScreenshotCapture();
    } catch (err) {
      notify(`启动截图失败: ${err}`, "error");
    }
  };

  const handleQuickAddFromHistory = async (todo: AiExtractedTodo) => {
    const today = getTodayStr();
    try {
      const updated = await api.addTodo({
        date: today,
        title: todo.title,
        note: todo.note,
        priority: todo.priority,
        tags: todo.tags,
        time_hint: todo.time_hint,
        source: "screenshot_ai",
      });
      if (selectedDate === today) {
        setDailyPage(updated);
      }
      setTodayPage(updated);
      setOverviews(await api.listDateOverviews());
      notify(`已添加到今日清单：${todo.title}`, "success");
    } catch (err) {
      notify(String(err), "error");
    }
  };

  const handleQuickAddLongTermFromHistory = async (todo: AiExtractedTodo) => {
    try {
      const next = await api.upsertLongTermTodo({
        id: null,
        title: todo.title,
        note: todo.note,
        status: "in_progress",
        priority: todo.priority,
        tags: todo.tags,
        start_date: getTodayStr(),
        target_date: null,
        progress: 0,
        subtasks: [],
      });
      setLongTermTodos(next);
      notify(`已添加到长期任务：${todo.title}`, "success");
    } catch (err) {
      notify(String(err), "error");
    }
  };

  const navItems: Array<{
    key: NavKey;
    label: string;
    icon: React.ReactNode;
    badge?: string;
  }> = [
    {
      key: "daily",
      label: "每日清单",
      icon: <CalendarDays className="w-4 h-4" />,
    },
    {
      key: "long_term",
      label: "长期任务",
      icon: <Target className="w-4 h-4" />,
      badge: String(
        longTermTodos.filter((t) => t.status === "in_progress").length
      ),
    },
    {
      key: "fixed",
      label: "每日固定项",
      icon: <Repeat className="w-4 h-4" />,
      badge: String(templates.filter((t) => t.enabled).length),
    },
    {
      key: "summaries",
      label: "AI 总结",
      icon: <Sparkles className="w-4 h-4" />,
    },
    {
      key: "capture",
      label: "截图识别",
      icon: <Camera className="w-4 h-4" />,
    },
    {
      key: "settings",
      label: "模型与设置",
      icon: <SettingsIcon className="w-4 h-4" />,
    },
  ];

  return (
    <div className="h-screen w-screen flex bg-slate-50 text-slate-900 overflow-hidden">
      {/* Left Sidebar */}
      <aside className="w-60 bg-white border-r border-slate-200/80 flex flex-col shrink-0">
        {/* Brand */}
        <div className="px-4 py-4 flex items-center gap-2.5 border-b border-slate-100">
          <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-indigo-600 to-violet-600 text-white flex items-center justify-center shadow-sm">
            <CheckCircle2 className="w-4.5 h-4.5" />
          </div>
          <div>
            <div className="text-sm font-bold text-slate-900 leading-tight">
              DailyFlow
            </div>
            <div className="text-[10px] text-slate-400">AI 每日 TODO 助手</div>
          </div>
        </div>

        {/* Quick Screenshot Action */}
        <div className="p-3">
          <button
            onClick={handleStartCapture}
            title={`截图提取待办 (${settings.screenshot_shortcut || "未设"})`}
            className="w-full py-2.5 px-2.5 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 hover:from-indigo-700 hover:to-violet-700 text-white shadow-sm flex items-center justify-between gap-1.5 transition group"
          >
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold whitespace-nowrap shrink-0">
              <Camera className="w-4 h-4 shrink-0" />
              截图提取待办
            </span>
            <kbd className="px-1.5 py-0.5 rounded bg-white/20 text-[10px] font-mono whitespace-nowrap truncate min-w-0">
              {settings.screenshot_shortcut || "未设"}
            </kbd>
          </button>
        </div>

        {/* Navigation Links */}
        <nav className="flex-1 px-2.5 space-y-1 overflow-y-auto">
          {navItems.map((item) => {
            const active = nav === item.key;
            return (
              <button
                key={item.key}
                onClick={() => setNav(item.key)}
                className={`w-full px-3 py-2.5 rounded-xl flex items-center justify-between gap-2 text-xs font-medium transition ${
                  active
                    ? "bg-indigo-50 text-indigo-700 font-semibold"
                    : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                }`}
              >
                <span className="flex items-center gap-2.5 whitespace-nowrap min-w-0">
                  <span
                    className={`shrink-0 ${
                      active ? "text-indigo-600" : "text-slate-400"
                    }`}
                  >
                    {item.icon}
                  </span>
                  <span className="truncate">{item.label}</span>
                </span>
                {item.badge && (
                  <span
                    className={`px-1.5 py-0.5 rounded-full text-[10px] shrink-0 ${
                      active
                        ? "bg-indigo-100 text-indigo-700"
                        : "bg-slate-100 text-slate-500"
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Bottom Status Footer */}
        <div className="p-3 border-t border-slate-100 space-y-2 text-[11px]">
          <button
            onClick={() => setNav("settings")}
            className="w-full text-left px-2.5 py-2 rounded-lg bg-slate-50 hover:bg-slate-100 transition space-y-1"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500 whitespace-nowrap shrink-0">
                AI 模型
              </span>
              <span
                title={aiConfigured ? settings.ai.model : "未配置"}
                className={`inline-flex items-center gap-1 font-medium min-w-0 ${
                  aiConfigured ? "text-emerald-600" : "text-amber-600"
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    aiConfigured ? "bg-emerald-500" : "bg-amber-500"
                  }`}
                />
                <span className="truncate">
                  {aiConfigured ? settings.ai.model : "未配置"}
                </span>
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500 whitespace-nowrap shrink-0">
                截图热键
              </span>
              <span
                className={`font-mono text-[10px] whitespace-nowrap truncate min-w-0 ${
                  shortcutStatus.registered
                    ? "text-indigo-600"
                    : "text-rose-500"
                }`}
              >
                {shortcutStatus.registered ? shortcutStatus.shortcut : "未生效"}
              </span>
            </div>
          </button>
        </div>
      </aside>

      {/* Main Content Workspace */}
      <main className="flex-1 min-w-0 h-full overflow-hidden">
        {nav === "daily" && (
          <DailyView
            date={selectedDate}
            today={currentToday}
            calendarSyncToken={calendarSyncToken}
            page={dailyPage}
            overviews={overviews}
            longTermTodos={longTermTodos}
            loading={loadingPage}
            shortcutLabel={settings.screenshot_shortcut}
            onSelectDate={setSelectedDate}
            onAddTodo={handleAddTodo}
            onUpdateTodo={handleUpdateTodo}
            onToggleTodo={handleToggleTodo}
            onDeleteTodo={handleDeleteTodo}
            onSyncFixed={() => handleSyncFixed(selectedDate)}
            onCarryOverTomorrow={handleCarryOverTomorrow}
            onStartCapture={handleStartCapture}
            onOpenDailySummary={(d) => {
              setSummaryInitialTab("daily");
              setSummaryInitialDate(d);
              setNav("summaries");
            }}
            onPushLongTermToDaily={(ltId, subId) =>
              handlePushLongTermToDaily(ltId, subId ?? null, selectedDate)
            }
            onOpenLongTermTask={handleOpenLongTermTask}
          />
        )}

        {nav === "long_term" && (
          <LongTermView
            todos={longTermTodos}
            todayLinkedItems={(todayPage?.items ?? []).filter(
              (i) => i.source === "long_term"
            )}
            aiConfigured={aiConfigured}
            highlightId={highlightLongTermId}
            onClearHighlight={() => setHighlightLongTermId(null)}
            onGoToSettings={() => setNav("settings")}
            onNotify={notify}
            onUpsert={handleUpsertLongTermTodo}
            onDelete={handleDeleteLongTermTodo}
            onUpdateStatus={handleUpdateLongTermStatus}
            onUpdateProgress={handleUpdateLongTermProgress}
            onToggleSubtask={handleToggleLongTermSubtask}
            onAddSubtask={handleAddLongTermSubtask}
            onDeleteSubtask={handleDeleteLongTermSubtask}
            onReorder={handleReorderLongTermTodos}
            onPushToDaily={(ltId, subId, targetDate) =>
              handlePushLongTermToDaily(
                ltId,
                subId ?? null,
                targetDate ?? getTodayStr()
              )
            }
          />
        )}

        {nav === "fixed" && (
          <FixedTemplatesView
            templates={templates}
            onUpsert={handleUpsertTemplate}
            onDelete={handleDeleteTemplate}
            onReorder={handleReorderTemplates}
            onSyncToday={() => handleSyncFixed(getTodayStr())}
          />
        )}

        {nav === "summaries" && (
          <SummariesView
            summaries={summaries}
            initialTab={summaryInitialTab}
            initialDate={summaryInitialDate}
            aiConfigured={aiConfigured}
            autoSummaryStatus={autoSummaryStatus}
            onCheckAutoSummaryNow={handleCheckAutoSummaryNow}
            onRefreshSummaries={async () => {
              const [sums, ovs, autoSt] = await Promise.all([
                api.listSummaries(),
                api.listDateOverviews(),
                api.getAutoSummaryStatus(),
              ]);
              setSummaries(sums);
              setOverviews(ovs);
              setAutoSummaryStatus(autoSt);
            }}
            onGoToSettings={() => setNav("settings")}
            onNotify={notify}
          />
        )}

        {nav === "capture" && (
          <CaptureHistoryView
            history={captureHistory}
            shortcutLabel={settings.screenshot_shortcut}
            onStartCapture={handleStartCapture}
            onAnalyzeUploadedImage={(dataUrl) => setReviewImage(dataUrl)}
            onQuickAddTodo={handleQuickAddFromHistory}
            onQuickAddLongTerm={handleQuickAddLongTermFromHistory}
            onDeleteHistory={async (id) => {
              const next = await api.deleteCaptureHistory(id);
              setCaptureHistory(next);
            }}
          />
        )}

        {nav === "settings" && (
          <SettingsView
            settings={settings}
            shortcutStatus={shortcutStatus}
            autoSummaryStatus={autoSummaryStatus}
            onCheckAutoSummaryNow={handleCheckAutoSummaryNow}
            onSaveSettings={handleSaveSettings}
            onNotify={notify}
          />
        )}
      </main>

      {/* AI Screenshot Review Modal */}
      {reviewImage && (
        <ScreenshotReviewModal
          imageDataUrl={reviewImage}
          defaultDate={getTodayStr()}
          aiConfigured={aiConfigured}
          onClose={() => setReviewImage(null)}
          onGoToSettings={() => setNav("settings")}
          onCommitted={async (date, result) => {
            setLongTermTodos(result.long_term_todos);
            if (date === getTodayStr()) {
              setTodayPage(result.page);
            }
            if (result.daily_added > 0) {
              setSelectedDate(date);
              setDailyPage(result.page);
              setNav("daily");
            } else if (result.long_term_added > 0) {
              setNav("long_term");
            }
            const [ovs, hist] = await Promise.all([
              api.listDateOverviews(),
              api.listCaptureHistory(),
            ]);
            setOverviews(ovs);
            setCaptureHistory(hist);

            if (result.daily_added > 0 && result.long_term_added > 0) {
              notify(
                `已添加 ${result.daily_added} 条待办至 ${date} 清单，${result.long_term_added} 条至长期任务`,
                "success"
              );
            } else if (result.long_term_added > 0) {
              notify(
                `已成功将 ${result.long_term_added} 条任务添加到长期任务`,
                "success"
              );
            } else {
              notify(
                `已成功将 ${result.daily_added} 条待办添加到 ${date} 清单`,
                "success"
              );
            }
          }}
        />
      )}

      {/* Toast Stack */}
      <div className="fixed bottom-4 right-4 z-[60] flex flex-col gap-2 max-w-sm pointer-events-none">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`pointer-events-auto rounded-xl px-4 py-2.5 shadow-lg border text-xs font-medium flex items-center gap-2 backdrop-blur-md ${
              t.type === "success"
                ? "bg-emerald-50/95 border-emerald-200 text-emerald-900"
                : t.type === "error"
                ? "bg-rose-50/95 border-rose-200 text-rose-900"
                : "bg-slate-900/95 border-slate-700 text-white"
            }`}
          >
            {t.type === "success" && (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            )}
            {t.type === "error" && (
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            )}
            {t.type === "info" && (
              <Info className="w-4 h-4 text-indigo-400 shrink-0" />
            )}
            <span className="flex-1 break-words">{t.message}</span>
            <button
              onClick={() =>
                setToasts((prev) => prev.filter((x) => x.id !== t.id))
              }
              className="opacity-60 hover:opacity-100"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
};
