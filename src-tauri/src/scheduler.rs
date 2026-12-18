use crate::models::{AiConfig, AppDatabase, LongTermStatus, TodoSource};
use crate::storage::{date_to_week_key, now_iso, week_key_to_dates};
use chrono::{DateTime, Datelike, Duration, Local, Timelike};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex};
use std::time::Duration as StdDuration;
use tokio::sync::Notify;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SummaryJobKind {
    Daily,
    Weekly,
}

impl SummaryJobKind {
    pub fn as_str(&self) -> &'static str {
        match self {
            SummaryJobKind::Daily => "daily",
            SummaryJobKind::Weekly => "weekly",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DueSummaryJob {
    pub kind: SummaryJobKind,
    pub period_key: String,
    pub is_catch_up: bool,
}

impl DueSummaryJob {
    pub fn summary_key(&self) -> String {
        format!("{}:{}", self.kind.as_str(), self.period_key)
    }

    pub fn display_label(&self) -> String {
        match self.kind {
            SummaryJobKind::Daily => format!("{} 每日总结", self.period_key),
            SummaryJobKind::Weekly => format!("{} 周总结", self.period_key),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct AutoSummaryStatus {
    pub running: bool,
    pub daily_enabled: bool,
    pub daily_time: String,
    pub daily_done_today: bool,
    pub weekly_enabled: bool,
    pub weekly_day: u8,
    pub weekly_time: String,
    pub weekly_done_this_week: bool,
    pub active_job: Option<String>,
    pub last_checked_at: Option<String>,
    pub last_success_at: Option<String>,
    pub last_success_title: Option<String>,
    pub last_error: Option<String>,
    pub last_error_at: Option<String>,
    pub next_retry_at: Option<String>,
    pub block_reason: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AutoSummaryErrorPayload {
    pub kind: String,
    pub period_key: String,
    pub message: String,
}

#[derive(Debug, Clone)]
struct FailureBackoff {
    attempts: u32,
    next_retry_at: DateTime<Local>,
    last_notified_error: Option<String>,
}

#[derive(Default)]
struct SchedulerTracker {
    failures: HashMap<String, FailureBackoff>,
    active_job: Option<String>,
    last_checked_at: Option<String>,
    last_success_at: Option<String>,
    last_success_title: Option<String>,
    last_error: Option<String>,
    last_error_at: Option<String>,
}

pub struct InFlightGuard {
    in_flight: Arc<Mutex<HashSet<String>>>,
    key: String,
}

impl Drop for InFlightGuard {
    fn drop(&mut self) {
        if let Ok(mut guard) = self.in_flight.lock() {
            guard.remove(&self.key);
        }
    }
}

pub struct AutoSummarySchedulerState {
    wake_notify: Arc<Notify>,
    in_flight: Arc<Mutex<HashSet<String>>>,
    tracker: Mutex<SchedulerTracker>,
}

impl Default for AutoSummarySchedulerState {
    fn default() -> Self {
        Self {
            wake_notify: Arc::new(Notify::new()),
            in_flight: Arc::new(Mutex::new(HashSet::new())),
            tracker: Mutex::new(SchedulerTracker::default()),
        }
    }
}

impl AutoSummarySchedulerState {
    pub fn wake_notifier(&self) -> Arc<Notify> {
        Arc::clone(&self.wake_notify)
    }

    pub fn wake(&self) {
        self.wake_notify.notify_one();
    }

    /// Clears failure backoff/error state and immediately wakes the background loop.
    pub fn reset_failures_and_wake(&self) {
        if let Ok(mut tracker) = self.tracker.lock() {
            tracker.failures.clear();
            tracker.last_error = None;
            tracker.last_error_at = None;
        }
        self.wake();
    }

    pub fn try_acquire_job(&self, key: &str) -> Option<InFlightGuard> {
        let mut guard = self.in_flight.lock().ok()?;
        if guard.contains(key) {
            return None;
        }
        guard.insert(key.to_string());
        Some(InFlightGuard {
            in_flight: Arc::clone(&self.in_flight),
            key: key.to_string(),
        })
    }

    pub fn is_in_backoff(&self, key: &str, now: DateTime<Local>) -> bool {
        self.tracker
            .lock()
            .ok()
            .and_then(|t| t.failures.get(key).map(|f| now < f.next_retry_at))
            .unwrap_or(false)
    }

    pub fn mark_checked(&self, now: DateTime<Local>) {
        if let Ok(mut tracker) = self.tracker.lock() {
            tracker.last_checked_at = Some(now.to_rfc3339());
        }
    }

    pub fn set_active_job(&self, label: Option<String>) {
        if let Ok(mut tracker) = self.tracker.lock() {
            tracker.active_job = label;
        }
    }

    pub fn record_success(&self, key: &str, title: &str) {
        if let Ok(mut tracker) = self.tracker.lock() {
            tracker.failures.remove(key);
            tracker.last_success_at = Some(now_iso());
            tracker.last_success_title = Some(title.to_string());
            if tracker.failures.is_empty() {
                tracker.last_error = None;
                tracker.last_error_at = None;
            }
        }
    }

    /// Records a failure and returns `true` if the user should be notified (first failure
    /// or error message changed since last notification).
    pub fn record_failure(&self, key: &str, error: &str, now: DateTime<Local>) -> bool {
        if let Ok(mut tracker) = self.tracker.lock() {
            let entry = tracker
                .failures
                .entry(key.to_string())
                .or_insert_with(|| FailureBackoff {
                    attempts: 0,
                    next_retry_at: now,
                    last_notified_error: None,
                });
            entry.attempts = entry.attempts.saturating_add(1);
            let wait_secs = backoff_seconds(entry.attempts);
            entry.next_retry_at = now + Duration::seconds(wait_secs);
            let should_notify = entry.last_notified_error.as_deref() != Some(error);
            if should_notify {
                entry.last_notified_error = Some(error.to_string());
            }

            tracker.last_error = Some(error.to_string());
            tracker.last_error_at = Some(now.to_rfc3339());
            return should_notify;
        }
        true
    }

    pub fn prune_stale_failures(&self, active_keys: &HashSet<String>) {
        if let Ok(mut tracker) = self.tracker.lock() {
            tracker.failures.retain(|k, _| active_keys.contains(k));
            if tracker.failures.is_empty() && tracker.last_error.is_some() {
                // Keep historical last_error only while a failure is actively pending retry
                // or until cleared by a successful run / settings change.
            }
        }
    }

    pub fn snapshot(&self, db: &AppDatabase, now: DateTime<Local>) -> AutoSummaryStatus {
        let cur_date = now.date_naive();
        let today = cur_date.format("%Y-%m-%d").to_string();
        let week_key = date_to_week_key(cur_date);
        let block_reason = ai_auto_summary_block_reason(&db.settings.ai);

        let tracker = self.tracker.lock().ok();
        let next_retry_at = tracker.as_ref().and_then(|t| {
            t.failures
                .values()
                .map(|f| f.next_retry_at)
                .min()
                .map(|dt| dt.to_rfc3339())
        });

        AutoSummaryStatus {
            running: true,
            daily_enabled: db.settings.auto_daily_summary,
            daily_time: normalize_hh_mm(&db.settings.auto_daily_summary_time, "21:00"),
            daily_done_today: has_valid_summary(db, &format!("daily:{today}")),
            weekly_enabled: db.settings.auto_weekly_summary,
            weekly_day: db.settings.auto_weekly_summary_day.clamp(1, 7),
            weekly_time: normalize_hh_mm(&db.settings.auto_weekly_summary_time, "21:30"),
            weekly_done_this_week: has_valid_summary(db, &format!("weekly:{week_key}")),
            active_job: tracker.as_ref().and_then(|t| t.active_job.clone()),
            last_checked_at: tracker.as_ref().and_then(|t| t.last_checked_at.clone()),
            last_success_at: tracker.as_ref().and_then(|t| t.last_success_at.clone()),
            last_success_title: tracker.as_ref().and_then(|t| t.last_success_title.clone()),
            last_error: tracker.as_ref().and_then(|t| t.last_error.clone()),
            last_error_at: tracker.as_ref().and_then(|t| t.last_error_at.clone()),
            next_retry_at,
            block_reason,
        }
    }
}

pub fn backoff_seconds(attempts: u32) -> i64 {
    match attempts {
        0 | 1 => 120,  // 2 minutes
        2 => 300,      // 5 minutes
        3 => 900,      // 15 minutes
        _ => 1800,     // 30 minutes
    }
}

/// Parses `"HH:MM"` or `"HH:MM:SS"` (also tolerates full-width colon `：`).
pub fn parse_hh_mm(s: &str) -> Option<(u32, u32)> {
    let normalized = s.trim().replace('：', ":");
    let parts: Vec<&str> = normalized.split(':').collect();
    if parts.len() != 2 && parts.len() != 3 {
        return None;
    }
    let h: u32 = parts[0].trim().parse().ok()?;
    let m: u32 = parts[1].trim().parse().ok()?;
    if parts.len() == 3 {
        let sec: u32 = parts[2].trim().parse().ok()?;
        if sec >= 60 {
            return None;
        }
    }
    if h < 24 && m < 60 {
        Some((h, m))
    } else {
        None
    }
}

pub fn normalize_hh_mm(s: &str, fallback: &str) -> String {
    match parse_hh_mm(s) {
        Some((h, m)) => format!("{:02}:{:02}", h, m),
        None => fallback.to_string(),
    }
}

/// Sleeps at most 15 seconds, aligning to right after the next minute boundary
/// so scheduled times trigger within ~0.3s of the configured minute while staying
/// resilient to system sleep/wake and clock changes.
pub fn duration_until_next_tick(now: DateTime<Local>) -> StdDuration {
    let sec = now.second().min(59) as u64;
    let sub_ms = now.timestamp_subsec_millis().min(999) as u64;
    let elapsed_ms_in_min = sec * 1000 + sub_ms;
    let ms_to_next_min = 60_000u64.saturating_sub(elapsed_ms_in_min) + 250;
    StdDuration::from_millis(ms_to_next_min.min(15_000).max(500))
}

/// Returns `Some(reason)` if AI configuration is clearly incomplete for automatic
/// background summaries (missing base_url/model, or untouched factory OpenAI default
/// without an API key). Allows empty API key for local/self-hosted/custom endpoints.
pub fn ai_auto_summary_block_reason(ai: &AiConfig) -> Option<String> {
    if !ai.is_configured() {
        return Some("尚未配置 AI 访问链接或文本模型名称".to_string());
    }
    let normalized_url = ai.base_url.trim().trim_end_matches('/').to_lowercase();
    if normalized_url == "https://api.openai.com/v1" && ai.api_key.trim().is_empty() {
        return Some(
            "当前为默认 OpenAI 接口且未填写 API Key，请填写 API Key 或切换为本地模型接口"
                .to_string(),
        );
    }
    None
}

pub fn has_valid_summary(db: &AppDatabase, key: &str) -> bool {
    db.summaries
        .get(key)
        .map(|r| !r.content.trim().is_empty())
        .unwrap_or(false)
}

/// Returns true if `date` (`YYYY-MM-DD`) has real recorded activity on or before `date`,
/// avoiding false positives when a user merely peeks backward at an unused date in the calendar.
pub fn date_has_recorded_activity(db: &AppDatabase, date: &str) -> bool {
    if let Some(page) = db.daily_pages.get(date) {
        let has_real_daily_item = page.items.iter().any(|item| {
            item.completed
                || item.source != TodoSource::Fixed
                || item
                    .created_at
                    .get(0..10)
                    .map(|created_day| created_day <= date)
                    .unwrap_or(false)
        });
        if has_real_daily_item {
            return true;
        }
    }

    db.long_term_todos.iter().any(|lt| {
        let lt_completed_on_date = lt.status == LongTermStatus::Completed
            && lt
                .completed_at
                .as_deref()
                .map(|ts| ts.starts_with(date))
                .unwrap_or(false);
        let sub_completed_on_date = lt.subtasks.iter().any(|s| {
            s.completed
                && s.completed_at
                    .as_deref()
                    .map(|ts| ts.starts_with(date))
                    .unwrap_or(false)
        });
        lt_completed_on_date || sub_completed_on_date
    })
}

pub fn week_has_recorded_activity(db: &AppDatabase, week_key: &str) -> bool {
    match week_key_to_dates(week_key) {
        Ok(dates) => dates.iter().any(|d| date_has_recorded_activity(db, d)),
        Err(_) => false,
    }
}

/// Computes all auto-summary jobs due at `now` (ordered: catch-up daily -> today daily ->
/// catch-up previous week -> current week so weekly summaries can incorporate daily summaries).
pub fn evaluate_due_jobs(db: &AppDatabase, now: DateTime<Local>) -> Vec<DueSummaryJob> {
    if ai_auto_summary_block_reason(&db.settings.ai).is_some() {
        return Vec::new();
    }

    let cur_date = now.date_naive();
    let cur_minutes = now.hour() * 60 + now.minute();
    let cur_weekday = cur_date.weekday().number_from_monday() as u8;
    let today = cur_date.format("%Y-%m-%d").to_string();
    let yesterday = (cur_date - Duration::days(1))
        .format("%Y-%m-%d")
        .to_string();
    let week_key = date_to_week_key(cur_date);
    let prev_week_key = date_to_week_key(cur_date - Duration::days(7));

    let mut jobs = Vec::new();

    if db.settings.auto_daily_summary {
        if let Some((h, m)) = parse_hh_mm(&db.settings.auto_daily_summary_time) {
            let target_min = h * 60 + m;

            // 1. One-day catch-up for yesterday if the app was closed/asleep past trigger time
            if !has_valid_summary(db, &format!("daily:{yesterday}"))
                && date_has_recorded_activity(db, &yesterday)
            {
                jobs.push(DueSummaryJob {
                    kind: SummaryJobKind::Daily,
                    period_key: yesterday,
                    is_catch_up: true,
                });
            }

            // 2. Today's scheduled daily summary — never blocked by missing page or empty items
            if cur_minutes >= target_min && !has_valid_summary(db, &format!("daily:{today}")) {
                jobs.push(DueSummaryJob {
                    kind: SummaryJobKind::Daily,
                    period_key: today,
                    is_catch_up: false,
                });
            }
        }
    }

    if db.settings.auto_weekly_summary {
        if let Some((h, m)) = parse_hh_mm(&db.settings.auto_weekly_summary_time) {
            let target_day = db.settings.auto_weekly_summary_day.clamp(1, 7);
            let target_min = h * 60 + m;

            // 3. One-week catch-up for previous ISO week if missed
            if !has_valid_summary(db, &format!("weekly:{prev_week_key}"))
                && week_has_recorded_activity(db, &prev_week_key)
            {
                jobs.push(DueSummaryJob {
                    kind: SummaryJobKind::Weekly,
                    period_key: prev_week_key,
                    is_catch_up: true,
                });
            }

            // 4. Current ISO week scheduled summary (also triggers on later days of same week if missed)
            let reached_this_week_window =
                cur_weekday > target_day || (cur_weekday == target_day && cur_minutes >= target_min);
            if reached_this_week_window && !has_valid_summary(db, &format!("weekly:{week_key}")) {
                jobs.push(DueSummaryJob {
                    kind: SummaryJobKind::Weekly,
                    period_key: week_key,
                    is_catch_up: false,
                });
            }
        }
    }

    jobs
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{DailyPage, LongTermSubtask, LongTermTodo, Priority, SummaryRecord, SummaryStats, TodoItem};
    use chrono::TimeZone;

    fn local_dt(y: i32, m: u32, d: u32, hh: u32, mm: u32, ss: u32) -> DateTime<Local> {
        Local
            .with_ymd_and_hms(y, m, d, hh, mm, ss)
            .single()
            .expect("valid local datetime")
    }

    fn configured_db() -> AppDatabase {
        let mut db = AppDatabase::default();
        db.settings.ai.base_url = "http://127.0.0.1:8080/v1".to_string();
        db.settings.ai.model = "qwen-test".to_string();
        db.settings.auto_daily_summary = true;
        db.settings.auto_daily_summary_time = "21:00".to_string();
        db.settings.auto_weekly_summary = false;
        db
    }

    #[test]
    fn parses_standard_seconds_and_fullwidth_times() {
        assert_eq!(parse_hh_mm("21:00"), Some((21, 0)));
        assert_eq!(parse_hh_mm("09:05"), Some((9, 5)));
        assert_eq!(parse_hh_mm("21:00:00"), Some((21, 0)));
        assert_eq!(parse_hh_mm(" 21 ： 30 "), Some((21, 30)));
        assert_eq!(parse_hh_mm("24:00"), None);
        assert_eq!(parse_hh_mm("21:60"), None);
        assert_eq!(parse_hh_mm("21:00:60"), None);
        assert_eq!(parse_hh_mm(""), None);
        assert_eq!(normalize_hh_mm("9:5:00", "21:00"), "09:05");
        assert_eq!(normalize_hh_mm("", "21:00"), "21:00");
    }

    #[test]
    fn triggers_today_even_when_page_not_yet_created_or_empty() {
        // Overnight tray scenario: today's page is missing from db.daily_pages!
        let db = configured_db();
        let before = local_dt(2026, 12, 18, 20, 59, 50);
        assert!(evaluate_due_jobs(&db, before).is_empty());

        let at_time = local_dt(2026, 12, 18, 21, 0, 0);
        let jobs = evaluate_due_jobs(&db, at_time);
        assert_eq!(
            jobs,
            vec![DueSummaryJob {
                kind: SummaryJobKind::Daily,
                period_key: "2026-12-18".to_string(),
                is_catch_up: false,
            }]
        );
    }

    #[test]
    fn skips_today_when_valid_summary_exists_but_retries_if_content_blank() {
        let mut db = configured_db();
        let at_time = local_dt(2026, 12, 18, 21, 15, 0);

        // Blank summary should NOT block generation
        db.summaries.insert(
            "daily:2026-12-18".to_string(),
            SummaryRecord {
                id: "s1".to_string(),
                kind: "daily".to_string(),
                period_key: "2026-12-18".to_string(),
                title: "2026-12-18 每日总结".to_string(),
                content: "   ".to_string(),
                stats: SummaryStats::default(),
                auto_generated: true,
                created_at: "2026-12-18T21:00:00+08:00".to_string(),
                updated_at: "2026-12-18T21:00:00+08:00".to_string(),
            },
        );
        assert_eq!(evaluate_due_jobs(&db, at_time).len(), 1);

        // Non-empty summary blocks duplicate generation
        db.summaries.get_mut("daily:2026-12-18").unwrap().content = "### 今日概览\n完成良好".to_string();
        assert!(evaluate_due_jobs(&db, at_time).is_empty());
    }

    #[test]
    fn catches_up_yesterday_only_when_yesterday_had_real_activity() {
        let mut db = configured_db();
        let morning = local_dt(2026, 12, 18, 9, 0, 0);

        // Case 1: User merely peeked at yesterday from today (fixed item created on 2026-12-18)
        db.daily_pages.insert(
            "2026-12-17".to_string(),
            DailyPage {
                date: "2026-12-17".to_string(),
                items: vec![TodoItem {
                    id: "t1".to_string(),
                    title: "固定任务".to_string(),
                    note: String::new(),
                    completed: false,
                    priority: Priority::Medium,
                    tags: vec![],
                    source: TodoSource::Fixed,
                    template_id: Some("tpl-1".to_string()),
                    long_term_id: None,
                    long_term_subtask_id: None,
                    time_hint: None,
                    created_at: "2026-12-18T08:55:00+08:00".to_string(),
                    completed_at: None,
                }],
                applied_template_ids: vec!["tpl-1".to_string()],
                updated_at: "2026-12-18T08:55:00+08:00".to_string(),
            },
        );
        assert!(evaluate_due_jobs(&db, morning).is_empty());

        // Case 2: Yesterday genuinely had an item created on 2026-12-17
        db.daily_pages.get_mut("2026-12-17").unwrap().items[0].created_at =
            "2026-12-17T09:10:00+08:00".to_string();
        let jobs = evaluate_due_jobs(&db, morning);
        assert_eq!(
            jobs,
            vec![DueSummaryJob {
                kind: SummaryJobKind::Daily,
                period_key: "2026-12-17".to_string(),
                is_catch_up: true,
            }]
        );
    }

    #[test]
    fn catches_up_yesterday_for_long_term_subtask_activity() {
        let mut db = configured_db();
        let morning = local_dt(2026, 12, 18, 10, 0, 0);
        db.long_term_todos.push(LongTermTodo {
            id: "lt-1".to_string(),
            title: "年度目标".to_string(),
            note: String::new(),
            status: LongTermStatus::InProgress,
            priority: Priority::High,
            tags: vec![],
            start_date: None,
            target_date: None,
            progress: 50,
            subtasks: vec![LongTermSubtask {
                id: "s1".to_string(),
                title: "完成第一步".to_string(),
                completed: true,
                created_at: "2026-12-10T10:00:00+08:00".to_string(),
                completed_at: Some("2026-12-17T16:30:00+08:00".to_string()),
            }],
            order: 0,
            created_at: "2026-12-10T10:00:00+08:00".to_string(),
            updated_at: "2026-12-17T16:30:00+08:00".to_string(),
            completed_at: None,
        });

        let jobs = evaluate_due_jobs(&db, morning);
        assert_eq!(
            jobs,
            vec![DueSummaryJob {
                kind: SummaryJobKind::Daily,
                period_key: "2026-12-17".to_string(),
                is_catch_up: true,
            }]
        );
    }

    #[test]
    fn blocks_untouched_default_openai_without_api_key_but_allows_local_endpoint() {
        let default_db = AppDatabase::default();
        assert!(ai_auto_summary_block_reason(&default_db.settings.ai).is_some());
        assert!(evaluate_due_jobs(&default_db, local_dt(2026, 12, 18, 22, 0, 0)).is_empty());

        let local_db = configured_db();
        assert!(ai_auto_summary_block_reason(&local_db.settings.ai).is_none());
    }

    #[test]
    fn weekly_summary_triggers_on_scheduled_day_and_catches_up_previous_week() {
        let mut db = configured_db();
        db.settings.auto_daily_summary = false;
        db.settings.auto_weekly_summary = true;
        db.settings.auto_weekly_summary_day = 7; // Sunday
        db.settings.auto_weekly_summary_time = "21:30".to_string();

        // 2026-12-20 is Sunday of 2026-W51
        let sun_before = local_dt(2026, 12, 20, 21, 29, 0);
        assert!(evaluate_due_jobs(&db, sun_before).is_empty());

        let sun_due = local_dt(2026, 12, 20, 21, 30, 0);
        assert_eq!(
            evaluate_due_jobs(&db, sun_due),
            vec![DueSummaryJob {
                kind: SummaryJobKind::Weekly,
                period_key: "2026-W51".to_string(),
                is_catch_up: false,
            }]
        );

        // Monday 2026-12-21 (2026-W52) catches up 2026-W51 if 2026-W51 had activity
        db.daily_pages.insert(
            "2026-12-18".to_string(),
            DailyPage {
                date: "2026-12-18".to_string(),
                items: vec![TodoItem {
                    id: "t1".to_string(),
                    title: "周五发布".to_string(),
                    note: String::new(),
                    completed: true,
                    priority: Priority::High,
                    tags: vec![],
                    source: TodoSource::Manual,
                    template_id: None,
                    long_term_id: None,
                    long_term_subtask_id: None,
                    time_hint: None,
                    created_at: "2026-12-18T10:00:00+08:00".to_string(),
                    completed_at: Some("2026-12-18T17:00:00+08:00".to_string()),
                }],
                applied_template_ids: vec![],
                updated_at: "2026-12-18T17:00:00+08:00".to_string(),
            },
        );
        let mon_morning = local_dt(2026, 12, 21, 9, 0, 0);
        assert_eq!(
            evaluate_due_jobs(&db, mon_morning),
            vec![DueSummaryJob {
                kind: SummaryJobKind::Weekly,
                period_key: "2026-W51".to_string(),
                is_catch_up: true,
            }]
        );
    }

    #[test]
    fn tick_duration_aligns_to_minute_boundary_and_caps_at_15s() {
        let t1 = local_dt(2026, 12, 18, 20, 59, 50);
        let d1 = duration_until_next_tick(t1);
        assert!(d1 >= StdDuration::from_millis(10_000) && d1 <= StdDuration::from_millis(10_500));

        let t2 = local_dt(2026, 12, 18, 20, 59, 10);
        assert_eq!(duration_until_next_tick(t2), StdDuration::from_secs(15));
    }

    #[test]
    fn backoff_and_reset_work_correctly() {
        let state = AutoSummarySchedulerState::default();
        let now = local_dt(2026, 12, 18, 21, 0, 0);

        assert!(!state.is_in_backoff("daily:2026-12-18", now));
        // First error notifies
        assert!(state.record_failure("daily:2026-12-18", "connection refused", now));
        assert!(state.is_in_backoff("daily:2026-12-18", now + Duration::seconds(60)));
        assert!(!state.is_in_backoff("daily:2026-12-18", now + Duration::seconds(121)));

        // Identical error does not spam notifications
        assert!(!state.record_failure(
            "daily:2026-12-18",
            "connection refused",
            now + Duration::seconds(121)
        ));

        // Reset clears backoff immediately
        state.reset_failures_and_wake();
        assert!(!state.is_in_backoff("daily:2026-12-18", now + Duration::seconds(130)));
    }
}
