import { invoke } from "@tauri-apps/api/core";
import type {
  AiConfig,
  AiExtractedTodo,
  AppSettings,
  AutoSummaryStatus,
  CaptureHistoryItem,
  CaptureSessionPayload,
  CommitExtractedLongTermInput,
  CommitExtractedResult,
  ConnectionTestResult,
  DailyPage,
  DateOverview,
  FixedTodoTemplate,
  LongTermBreakdownResult,
  LongTermStatus,
  LongTermTodo,
  Priority,
  PushLongTermResult,
  RecurrenceRule,
  ScreenshotExtractionResult,
  ShortcutStatus,
  SummaryRecord,
  SummaryStats,
  TodoSource,
} from "./types";

export const api = {
  // Daily TODOs
  getDailyPage: (date: string) => invoke<DailyPage>("get_daily_page", { date }),
  syncFixedTemplates: (date: string) =>
    invoke<DailyPage>("sync_fixed_templates", { date }),
  listDateOverviews: () => invoke<DateOverview[]>("list_date_overviews"),
  addTodo: (input: {
    date: string;
    title: string;
    note?: string;
    priority?: Priority;
    tags?: string[];
    time_hint?: string | null;
    source?: TodoSource;
  }) => invoke<DailyPage>("add_todo", { input }),
  updateTodo: (input: {
    date: string;
    id: string;
    title: string;
    note?: string;
    priority?: Priority;
    tags?: string[];
    time_hint?: string | null;
  }) => invoke<DailyPage>("update_todo", { input }),
  toggleTodo: (date: string, id: string) =>
    invoke<DailyPage>("toggle_todo", { date, id }),
  deleteTodo: (date: string, id: string) =>
    invoke<DailyPage>("delete_todo", { date, id }),
  carryOverPendingTodos: (fromDate: string, toDate: string) =>
    invoke<number>("carry_over_pending_todos", {
      fromDate,
      toDate,
    }),

  // Fixed Templates
  listFixedTemplates: () => invoke<FixedTodoTemplate[]>("list_fixed_templates"),
  upsertFixedTemplate: (input: {
    id?: string | null;
    title: string;
    note?: string;
    priority?: Priority;
    tags?: string[];
    time_hint?: string | null;
    recurrence: RecurrenceRule;
    enabled: boolean;
  }) => invoke<FixedTodoTemplate[]>("upsert_fixed_template", { input }),
  deleteFixedTemplate: (id: string) =>
    invoke<FixedTodoTemplate[]>("delete_fixed_template", { id }),
  reorderFixedTemplates: (orderedIds: string[]) =>
    invoke<FixedTodoTemplate[]>("reorder_fixed_templates", { orderedIds }),

  // Long-Term TODOs
  listLongTermTodos: () => invoke<LongTermTodo[]>("list_long_term_todos"),
  upsertLongTermTodo: (input: {
    id?: string | null;
    title: string;
    note?: string;
    status: LongTermStatus;
    priority: Priority;
    tags: string[];
    start_date?: string | null;
    target_date?: string | null;
    progress: number;
    subtasks: Array<{ id?: string | null; title: string; completed: boolean }>;
  }) => invoke<LongTermTodo[]>("upsert_long_term_todo", { input }),
  deleteLongTermTodo: (id: string) =>
    invoke<LongTermTodo[]>("delete_long_term_todo", { id }),
  updateLongTermStatus: (id: string, status: LongTermStatus) =>
    invoke<LongTermTodo[]>("update_long_term_status", { id, status }),
  updateLongTermProgress: (id: string, progress: number) =>
    invoke<LongTermTodo[]>("update_long_term_progress", { id, progress }),
  toggleLongTermSubtask: (id: string, subtaskId: string) =>
    invoke<LongTermTodo[]>("toggle_long_term_subtask", { id, subtaskId }),
  addLongTermSubtask: (id: string, title: string) =>
    invoke<LongTermTodo[]>("add_long_term_subtask", { id, title }),
  deleteLongTermSubtask: (id: string, subtaskId: string) =>
    invoke<LongTermTodo[]>("delete_long_term_subtask", { id, subtaskId }),
  reorderLongTermTodos: (orderedIds: string[]) =>
    invoke<LongTermTodo[]>("reorder_long_term_todos", { orderedIds }),
  pushLongTermToDaily: (input: {
    date: string;
    long_term_id: string;
    subtask_id?: string | null;
  }) => invoke<PushLongTermResult>("push_long_term_to_daily", { input }),
  aiBreakdownLongTermTodo: (input: {
    title: string;
    note?: string;
    start_date?: string | null;
    target_date?: string | null;
    existing_subtasks?: string[];
  }) => invoke<LongTermBreakdownResult>("ai_breakdown_long_term_todo", { input }),

  // AI & Summaries
  testAiConnection: (config: AiConfig) =>
    invoke<ConnectionTestResult>("test_ai_connection", { config }),
  listSummaries: () => invoke<SummaryRecord[]>("list_summaries"),
  getPeriodStats: (kind: "daily" | "weekly", periodKey: string) =>
    invoke<SummaryStats>("get_period_stats", { kind, periodKey }),
  saveSummaryContent: (
    kind: "daily" | "weekly",
    periodKey: string,
    content: string
  ) => invoke<SummaryRecord>("save_summary_content", { kind, periodKey, content }),
  generateDailySummary: (date: string) =>
    invoke<SummaryRecord>("generate_daily_summary_cmd", { date }),
  generateWeeklySummary: (weekKey: string) =>
    invoke<SummaryRecord>("generate_weekly_summary_cmd", { weekKey }),

  // Screenshot & AI Vision
  startScreenshotCapture: () => invoke<void>("start_screenshot_capture"),
  getCaptureSession: () => invoke<CaptureSessionPayload>("get_capture_session"),
  cancelScreenshotCapture: () => invoke<void>("cancel_screenshot_capture"),
  confirmScreenshotCrop: (params: {
    x: number;
    y: number;
    width: number;
    height: number;
    viewportWidth: number;
    viewportHeight: number;
  }) => invoke<void>("confirm_screenshot_crop", params),
  analyzeImageForTodos: (imageDataUrl: string, targetDate: string) =>
    invoke<ScreenshotExtractionResult>("analyze_image_for_todos", {
      imageDataUrl,
      targetDate,
    }),
  commitExtractedTodos: (input: {
    date: string;
    image_preview: string;
    recognized_text: string;
    brief_summary: string;
    todos: AiExtractedTodo[];
    long_term_todos?: CommitExtractedLongTermInput[];
  }) => invoke<CommitExtractedResult>("commit_extracted_todos", { input }),
  listCaptureHistory: () => invoke<CaptureHistoryItem[]>("list_capture_history"),
  deleteCaptureHistory: (id: string) =>
    invoke<CaptureHistoryItem[]>("delete_capture_history", { id }),

  // Settings & Shortcut
  getSettings: () => invoke<AppSettings>("get_settings"),
  saveSettings: (settings: AppSettings) =>
    invoke<ShortcutStatus>("save_settings", { settings }),
  getShortcutStatus: () => invoke<ShortcutStatus>("get_shortcut_status"),
  getAutoSummaryStatus: () =>
    invoke<AutoSummaryStatus>("get_auto_summary_status"),
  checkAutoSummaryNow: () =>
    invoke<AutoSummaryStatus>("check_auto_summary_now"),
};
