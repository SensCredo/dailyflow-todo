export type Priority = "low" | "medium" | "high";
export type TodoSource = "manual" | "fixed" | "screenshot_ai" | "long_term";

export interface TodoItem {
  id: string;
  title: string;
  note: string;
  completed: boolean;
  priority: Priority;
  tags: string[];
  source: TodoSource;
  template_id?: string | null;
  long_term_id?: string | null;
  long_term_subtask_id?: string | null;
  time_hint?: string | null;
  created_at: string;
  completed_at?: string | null;
}

export interface DailyPage {
  date: string; // YYYY-MM-DD
  items: TodoItem[];
  applied_template_ids: string[];
  updated_at: string;
}

export type RecurrenceRule =
  | { type: "daily" }
  | { type: "weekdays" }
  | { type: "weekends" }
  | { type: "custom"; days: number[] };

export interface FixedTodoTemplate {
  id: string;
  title: string;
  note: string;
  priority: Priority;
  tags: string[];
  time_hint?: string | null;
  recurrence: RecurrenceRule;
  enabled: boolean;
  order: number;
  created_at: string;
}

export type LongTermStatus =
  | "not_started"
  | "in_progress"
  | "paused"
  | "completed";

export interface LongTermSubtask {
  id: string;
  title: string;
  completed: boolean;
  created_at: string;
  completed_at?: string | null;
}

export interface LongTermTodo {
  id: string;
  title: string;
  note: string;
  status: LongTermStatus;
  priority: Priority;
  tags: string[];
  start_date?: string | null;
  target_date?: string | null;
  progress: number;
  subtasks: LongTermSubtask[];
  order: number;
  created_at: string;
  updated_at: string;
  completed_at?: string | null;
}

export interface PushLongTermResult {
  page: DailyPage;
  added: boolean;
  long_term_todos: LongTermTodo[];
}

export interface LongTermBreakdownResult {
  brief_advice: string;
  subtasks: string[];
}

export interface CommitExtractedLongTermInput {
  title: string;
  note: string;
  priority: Priority;
  tags: string[];
  target_date?: string | null;
}

export interface CommitExtractedResult {
  page: DailyPage;
  long_term_todos: LongTermTodo[];
  daily_added: number;
  long_term_added: number;
}

export interface DayStat {
  date: string;
  total: number;
  completed: number;
}

export interface SummaryStats {
  total: number;
  completed: number;
  pending: number;
  completion_rate: number;
  fixed_total: number;
  fixed_completed: number;
  high_priority_total: number;
  high_priority_completed: number;
  ai_extracted_count: number;
  daily_breakdown: DayStat[];
}

export interface SummaryRecord {
  id: string;
  kind: "daily" | "weekly";
  period_key: string;
  title: string;
  content: string;
  stats: SummaryStats;
  auto_generated: boolean;
  created_at: string;
  updated_at: string;
}

export interface AiExtractedTodo {
  title: string;
  note: string;
  priority: Priority;
  tags: string[];
  time_hint?: string | null;
}

export interface ScreenshotExtractionResult {
  recognized_text: string;
  brief_summary: string;
  todos: AiExtractedTodo[];
}

export interface CaptureHistoryItem {
  id: string;
  date: string;
  image_preview: string;
  recognized_text: string;
  brief_summary: string;
  extracted_todos: AiExtractedTodo[];
  added_count: number;
  created_at: string;
}

export interface AiConfig {
  base_url: string;
  api_key: string;
  model: string;
  vision_model: string;
  vision_base_url: string;
  vision_api_key: string;
  summary_prompt_extra: string;
}

export interface AppSettings {
  ai: AiConfig;
  screenshot_shortcut: string;
  screenshot_auto_add: boolean;
  auto_daily_summary: boolean;
  auto_daily_summary_time: string;
  auto_weekly_summary: boolean;
  auto_weekly_summary_day: number;
  auto_weekly_summary_time: string;
  minimize_to_tray: boolean;
}

export interface DateOverview {
  date: string;
  total: number;
  completed: number;
  has_summary: boolean;
}

export interface ConnectionTestResult {
  ok: boolean;
  message: string;
  latency_ms: number;
}

export interface ShortcutStatus {
  shortcut: string;
  registered: boolean;
  message: string;
}

export interface CaptureSessionPayload {
  image_data_url: string;
  image_width: number;
  image_height: number;
  scale_factor: number;
}

export interface CroppedImageEvent {
  image_data_url: string;
  width: number;
  height: number;
}

export interface AutoCaptureNotificationPayload {
  date: string;
  added_count: number;
  brief_summary: string;
  error?: string | null;
}

export interface AutoSummaryStatus {
  running: boolean;
  daily_enabled: boolean;
  daily_time: string;
  daily_done_today: boolean;
  weekly_enabled: boolean;
  weekly_day: number;
  weekly_time: string;
  weekly_done_this_week: boolean;
  active_job?: string | null;
  last_checked_at?: string | null;
  last_success_at?: string | null;
  last_success_title?: string | null;
  last_error?: string | null;
  last_error_at?: string | null;
  next_retry_at?: string | null;
  block_reason?: string | null;
}

export interface AutoSummaryErrorPayload {
  kind: "daily" | "weekly" | string;
  period_key: string;
  message: string;
}

export interface MainWindowActivatedPayload {
  jump_to_today: boolean;
  today: string;
}
