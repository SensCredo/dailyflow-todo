use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Priority {
    Low,
    Medium,
    High,
}

impl Default for Priority {
    fn default() -> Self {
        Priority::Medium
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum TodoSource {
    Manual,
    Fixed,
    ScreenshotAi,
    LongTerm,
}

impl Default for TodoSource {
    fn default() -> Self {
        TodoSource::Manual
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TodoItem {
    pub id: String,
    pub title: String,
    #[serde(default)]
    pub note: String,
    #[serde(default)]
    pub completed: bool,
    #[serde(default)]
    pub priority: Priority,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub source: TodoSource,
    #[serde(default)]
    pub template_id: Option<String>,
    #[serde(default)]
    pub long_term_id: Option<String>,
    #[serde(default)]
    pub long_term_subtask_id: Option<String>,
    #[serde(default)]
    pub time_hint: Option<String>,
    pub created_at: String,
    #[serde(default)]
    pub completed_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DailyPage {
    pub date: String, // YYYY-MM-DD
    #[serde(default)]
    pub items: Vec<TodoItem>,
    #[serde(default)]
    pub applied_template_ids: Vec<String>,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum RecurrenceRule {
    Daily,
    Weekdays,
    Weekends,
    /// 1 = Monday ... 7 = Sunday
    Custom { days: Vec<u8> },
}

impl Default for RecurrenceRule {
    fn default() -> Self {
        RecurrenceRule::Daily
    }
}

impl RecurrenceRule {
    pub fn matches_weekday(&self, weekday_num_from_mon: u8) -> bool {
        match self {
            RecurrenceRule::Daily => true,
            RecurrenceRule::Weekdays => (1..=5).contains(&weekday_num_from_mon),
            RecurrenceRule::Weekends => weekday_num_from_mon == 6 || weekday_num_from_mon == 7,
            RecurrenceRule::Custom { days } => days.contains(&weekday_num_from_mon),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FixedTodoTemplate {
    pub id: String,
    pub title: String,
    #[serde(default)]
    pub note: String,
    #[serde(default)]
    pub priority: Priority,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub time_hint: Option<String>,
    #[serde(default)]
    pub recurrence: RecurrenceRule,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default)]
    pub order: i32,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum LongTermStatus {
    NotStarted,
    InProgress,
    Paused,
    Completed,
}

impl Default for LongTermStatus {
    fn default() -> Self {
        LongTermStatus::InProgress
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LongTermSubtask {
    pub id: String,
    pub title: String,
    #[serde(default)]
    pub completed: bool,
    pub created_at: String,
    #[serde(default)]
    pub completed_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LongTermTodo {
    pub id: String,
    pub title: String,
    #[serde(default)]
    pub note: String,
    #[serde(default)]
    pub status: LongTermStatus,
    #[serde(default)]
    pub priority: Priority,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub start_date: Option<String>,
    #[serde(default)]
    pub target_date: Option<String>,
    #[serde(default)]
    pub progress: u8,
    #[serde(default)]
    pub subtasks: Vec<LongTermSubtask>,
    #[serde(default)]
    pub order: i32,
    pub created_at: String,
    pub updated_at: String,
    #[serde(default)]
    pub completed_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LongTermBreakdownResult {
    #[serde(default)]
    pub brief_advice: String,
    #[serde(default)]
    pub subtasks: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct DayStat {
    pub date: String,
    pub total: usize,
    pub completed: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct SummaryStats {
    pub total: usize,
    pub completed: usize,
    pub pending: usize,
    pub completion_rate: f64,
    pub fixed_total: usize,
    pub fixed_completed: usize,
    pub high_priority_total: usize,
    pub high_priority_completed: usize,
    pub ai_extracted_count: usize,
    #[serde(default)]
    pub daily_breakdown: Vec<DayStat>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SummaryRecord {
    pub id: String,
    pub kind: String,       // "daily" | "weekly"
    pub period_key: String, // "YYYY-MM-DD" or "YYYY-Www"
    pub title: String,
    pub content: String,
    pub stats: SummaryStats,
    #[serde(default)]
    pub auto_generated: bool,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AiExtractedTodo {
    pub title: String,
    #[serde(default)]
    pub note: String,
    #[serde(default)]
    pub priority: Priority,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub time_hint: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScreenshotExtractionResult {
    pub recognized_text: String,
    #[serde(default)]
    pub brief_summary: String,
    #[serde(default)]
    pub todos: Vec<AiExtractedTodo>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CaptureHistoryItem {
    pub id: String,
    pub date: String,
    pub image_preview: String,
    pub recognized_text: String,
    #[serde(default)]
    pub brief_summary: String,
    #[serde(default)]
    pub extracted_todos: Vec<AiExtractedTodo>,
    #[serde(default)]
    pub added_count: usize,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AiConfig {
    #[serde(default = "default_base_url")]
    pub base_url: String,
    #[serde(default)]
    pub api_key: String,
    #[serde(default = "default_model")]
    pub model: String,
    /// Optional separate vision model name (defaults to `model` if blank)
    #[serde(default)]
    pub vision_model: String,
    /// Optional separate vision API base URL (defaults to `base_url` if blank)
    #[serde(default)]
    pub vision_base_url: String,
    /// Optional separate vision API key (defaults to `api_key` if blank)
    #[serde(default)]
    pub vision_api_key: String,
    #[serde(default)]
    pub summary_prompt_extra: String,
}

impl Default for AiConfig {
    fn default() -> Self {
        Self {
            base_url: default_base_url(),
            api_key: String::new(),
            model: default_model(),
            vision_model: String::new(),
            vision_base_url: String::new(),
            vision_api_key: String::new(),
            summary_prompt_extra: String::new(),
        }
    }
}

impl AiConfig {
    pub fn is_configured(&self) -> bool {
        !self.base_url.trim().is_empty() && !self.model.trim().is_empty()
    }

    pub fn effective_vision_base_url(&self) -> &str {
        if self.vision_base_url.trim().is_empty() {
            self.base_url.trim()
        } else {
            self.vision_base_url.trim()
        }
    }

    pub fn effective_vision_api_key(&self) -> &str {
        if self.vision_api_key.trim().is_empty() {
            self.api_key.trim()
        } else {
            self.vision_api_key.trim()
        }
    }

    pub fn effective_vision_model(&self) -> &str {
        if self.vision_model.trim().is_empty() {
            self.model.trim()
        } else {
            self.vision_model.trim()
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppSettings {
    #[serde(default)]
    pub ai: AiConfig,
    #[serde(default = "default_shortcut")]
    pub screenshot_shortcut: String,
    #[serde(default)]
    pub screenshot_auto_add: bool,
    #[serde(default = "default_true")]
    pub auto_daily_summary: bool,
    #[serde(default = "default_daily_time")]
    pub auto_daily_summary_time: String,
    #[serde(default = "default_true")]
    pub auto_weekly_summary: bool,
    /// 1 = Monday ... 7 = Sunday
    #[serde(default = "default_weekly_day")]
    pub auto_weekly_summary_day: u8,
    #[serde(default = "default_weekly_time")]
    pub auto_weekly_summary_time: String,
    #[serde(default = "default_true")]
    pub minimize_to_tray: bool,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            ai: AiConfig::default(),
            screenshot_shortcut: default_shortcut(),
            screenshot_auto_add: false,
            auto_daily_summary: true,
            auto_daily_summary_time: default_daily_time(),
            auto_weekly_summary: true,
            auto_weekly_summary_day: default_weekly_day(),
            auto_weekly_summary_time: default_weekly_time(),
            minimize_to_tray: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct AppDatabase {
    #[serde(default)]
    pub daily_pages: BTreeMap<String, DailyPage>,
    #[serde(default)]
    pub fixed_templates: Vec<FixedTodoTemplate>,
    #[serde(default)]
    pub long_term_todos: Vec<LongTermTodo>,
    #[serde(default)]
    pub summaries: BTreeMap<String, SummaryRecord>,
    #[serde(default)]
    pub capture_history: Vec<CaptureHistoryItem>,
    #[serde(default)]
    pub settings: AppSettings,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DateOverview {
    pub date: String,
    pub total: usize,
    pub completed: usize,
    pub has_summary: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConnectionTestResult {
    pub ok: bool,
    pub message: String,
    pub latency_ms: u128,
}

fn default_true() -> bool {
    true
}

fn default_base_url() -> String {
    "https://api.openai.com/v1".to_string()
}

fn default_model() -> String {
    "gpt-4o-mini".to_string()
}

fn default_shortcut() -> String {
    "Alt+Shift+S".to_string()
}

fn default_daily_time() -> String {
    "21:00".to_string()
}

fn default_weekly_day() -> u8 {
    7
}

fn default_weekly_time() -> String {
    "21:30".to_string()
}
