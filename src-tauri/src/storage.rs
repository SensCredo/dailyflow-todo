use crate::models::{
    AppDatabase, DailyPage, DateOverview, DayStat, FixedTodoTemplate, LongTermStatus, LongTermTodo,
    Priority, RecurrenceRule, SummaryStats, TodoItem, TodoSource,
};
use chrono::{Datelike, Duration, Local, NaiveDate, Weekday};
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;
use uuid::Uuid;

pub struct AppState {
    pub db: Mutex<AppDatabase>,
    pub data_path: PathBuf,
}

impl AppState {
    pub fn load_or_init(data_dir: PathBuf) -> Self {
        let _ = fs::create_dir_all(&data_dir);
        let data_path = data_dir.join("dailyflow_data.json");

        let mut db = if data_path.exists() {
            match fs::read_to_string(&data_path) {
                Ok(raw) => serde_json::from_str::<AppDatabase>(&raw).unwrap_or_else(|_| create_initial_db()),
                Err(_) => create_initial_db(),
            }
        } else {
            create_initial_db()
        };

        // Ensure today's page is always ready on startup
        let today = today_str();
        ensure_daily_page_inner(&mut db, &today, false);

        let state = Self {
            db: Mutex::new(db),
            data_path,
        };
        let _ = state.save();
        state
    }

    pub fn save(&self) -> Result<(), String> {
        let db = self.db.lock().map_err(|e| format!("锁定数据失败: {e}"))?;
        self.save_db_locked(&db)
    }

    pub fn save_db_locked(&self, db: &AppDatabase) -> Result<(), String> {
        if let Some(parent) = self.data_path.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("创建数据目录失败: {e}"))?;
        }
        let json = serde_json::to_string_pretty(db).map_err(|e| format!("序列化数据失败: {e}"))?;
        let tmp_path = self.data_path.with_extension("json.tmp");
        fs::write(&tmp_path, json).map_err(|e| format!("写入临时文件失败: {e}"))?;
        fs::rename(&tmp_path, &self.data_path).map_err(|e| format!("保存数据文件失败: {e}"))?;
        Ok(())
    }
}

pub fn now_iso() -> String {
    Local::now().to_rfc3339()
}

pub fn today_str() -> String {
    Local::now().format("%Y-%m-%d").to_string()
}

#[allow(dead_code)]
pub fn current_iso_week_key() -> String {
    let today = Local::now().date_naive();
    date_to_week_key(today)
}

pub fn date_to_week_key(date: NaiveDate) -> String {
    let iso = date.iso_week();
    format!("{:04}-W{:02}", iso.year(), iso.week())
}

pub fn week_key_to_dates(week_key: &str) -> Result<Vec<String>, String> {
    let parts: Vec<&str> = week_key.split("-W").collect();
    if parts.len() != 2 {
        return Err(format!("无效的周格式: {week_key}，应为 YYYY-Www"));
    }
    let year: i32 = parts[0].parse().map_err(|_| format!("无效年份: {week_key}"))?;
    let week: u32 = parts[1].parse().map_err(|_| format!("无效周数: {week_key}"))?;
    let monday = NaiveDate::from_isoywd_opt(year, week, Weekday::Mon)
        .ok_or_else(|| format!("无法解析周日期: {week_key}"))?;
    Ok((0..7)
        .map(|offset| (monday + Duration::days(offset)).format("%Y-%m-%d").to_string())
        .collect())
}

fn create_initial_db() -> AppDatabase {
    let now = now_iso();
    let templates = vec![
        FixedTodoTemplate {
            id: Uuid::new_v4().to_string(),
            title: "晨间梳理今日核心 3 件要事".to_string(),
            note: "确认今日优先级与截止时间，先做最重要的一件事".to_string(),
            priority: Priority::High,
            tags: vec!["规划".to_string()],
            time_hint: Some("09:00".to_string()),
            recurrence: RecurrenceRule::Daily,
            enabled: true,
            order: 0,
            created_at: now.clone(),
        },
        FixedTodoTemplate {
            id: Uuid::new_v4().to_string(),
            title: "清理未读消息与重要邮件".to_string(),
            note: "遇到需要跟进的事项，可直接按截图快捷键提取为待办".to_string(),
            priority: Priority::Medium,
            tags: vec!["沟通".to_string()],
            time_hint: Some("10:30".to_string()),
            recurrence: RecurrenceRule::Weekdays,
            enabled: true,
            order: 1,
            created_at: now.clone(),
        },
        FixedTodoTemplate {
            id: Uuid::new_v4().to_string(),
            title: "晚间复盘并查看 AI 每日总结".to_string(),
            note: "回顾今日完成情况，把未完成任务整理至明日".to_string(),
            priority: Priority::Low,
            tags: vec!["复盘".to_string()],
            time_hint: Some("20:30".to_string()),
            recurrence: RecurrenceRule::Daily,
            enabled: true,
            order: 2,
            created_at: now,
        },
    ];

    AppDatabase {
        fixed_templates: templates,
        ..AppDatabase::default()
    }
}

/// Ensures a DailyPage exists for `date`, populating enabled matching fixed templates
/// that have not yet been applied to this date.
pub fn ensure_daily_page_inner(
    db: &mut AppDatabase,
    date: &str,
    force_apply_new_templates: bool,
) -> DailyPage {
    let weekday_num = NaiveDate::parse_from_str(date, "%Y-%m-%d")
        .map(|d| d.weekday().number_from_monday() as u8)
        .unwrap_or(1);

    let is_new_page = !db.daily_pages.contains_key(date);
    if is_new_page {
        db.daily_pages.insert(
            date.to_string(),
            DailyPage {
                date: date.to_string(),
                items: Vec::new(),
                applied_template_ids: Vec::new(),
                updated_at: now_iso(),
            },
        );
    }

    if is_new_page || force_apply_new_templates {
        let mut templates = db.fixed_templates.clone();
        templates.sort_by_key(|t| t.order);

        if let Some(page) = db.daily_pages.get_mut(date) {
            let mut changed = false;
            for tpl in templates {
                if !tpl.enabled {
                    continue;
                }
                if !tpl.recurrence.matches_weekday(weekday_num) {
                    continue;
                }
                if page.applied_template_ids.contains(&tpl.id) {
                    continue;
                }
                page.items.push(TodoItem {
                    id: Uuid::new_v4().to_string(),
                    title: tpl.title.clone(),
                    note: tpl.note.clone(),
                    completed: false,
                    priority: tpl.priority.clone(),
                    tags: tpl.tags.clone(),
                    source: TodoSource::Fixed,
                    template_id: Some(tpl.id.clone()),
                    long_term_id: None,
                    long_term_subtask_id: None,
                    time_hint: tpl.time_hint.clone(),
                    created_at: now_iso(),
                    completed_at: None,
                });
                page.applied_template_ids.push(tpl.id);
                changed = true;
            }
            if changed {
                page.updated_at = now_iso();
            }
        }
    }

    db.daily_pages.get(date).cloned().unwrap()
}

pub fn compute_daily_stats(page: &DailyPage) -> SummaryStats {
    let total = page.items.len();
    let completed = page.items.iter().filter(|i| i.completed).count();
    let pending = total.saturating_sub(completed);
    let completion_rate = if total == 0 {
        0.0
    } else {
        (completed as f64 / total as f64) * 100.0
    };
    let fixed_total = page
        .items
        .iter()
        .filter(|i| i.source == TodoSource::Fixed)
        .count();
    let fixed_completed = page
        .items
        .iter()
        .filter(|i| i.source == TodoSource::Fixed && i.completed)
        .count();
    let high_priority_total = page
        .items
        .iter()
        .filter(|i| i.priority == Priority::High)
        .count();
    let high_priority_completed = page
        .items
        .iter()
        .filter(|i| i.priority == Priority::High && i.completed)
        .count();
    let ai_extracted_count = page
        .items
        .iter()
        .filter(|i| i.source == TodoSource::ScreenshotAi)
        .count();

    SummaryStats {
        total,
        completed,
        pending,
        completion_rate: (completion_rate * 10.0).round() / 10.0,
        fixed_total,
        fixed_completed,
        high_priority_total,
        high_priority_completed,
        ai_extracted_count,
        daily_breakdown: vec![DayStat {
            date: page.date.clone(),
            total,
            completed,
        }],
    }
}

pub fn compute_weekly_stats(db: &AppDatabase, dates: &[String]) -> SummaryStats {
    let mut total = 0;
    let mut completed = 0;
    let mut fixed_total = 0;
    let mut fixed_completed = 0;
    let mut high_priority_total = 0;
    let mut high_priority_completed = 0;
    let mut ai_extracted_count = 0;
    let mut daily_breakdown = Vec::new();

    for d in dates {
        if let Some(page) = db.daily_pages.get(d) {
            let st = compute_daily_stats(page);
            total += st.total;
            completed += st.completed;
            fixed_total += st.fixed_total;
            fixed_completed += st.fixed_completed;
            high_priority_total += st.high_priority_total;
            high_priority_completed += st.high_priority_completed;
            ai_extracted_count += st.ai_extracted_count;
            daily_breakdown.push(DayStat {
                date: d.clone(),
                total: st.total,
                completed: st.completed,
            });
        } else {
            daily_breakdown.push(DayStat {
                date: d.clone(),
                total: 0,
                completed: 0,
            });
        }
    }

    let pending = total.saturating_sub(completed);
    let completion_rate = if total == 0 {
        0.0
    } else {
        ((completed as f64 / total as f64) * 1000.0).round() / 10.0
    };

    SummaryStats {
        total,
        completed,
        pending,
        completion_rate,
        fixed_total,
        fixed_completed,
        high_priority_total,
        high_priority_completed,
        ai_extracted_count,
        daily_breakdown,
    }
}

pub fn build_date_overviews(db: &AppDatabase) -> Vec<DateOverview> {
    db.daily_pages
        .values()
        .map(|page| {
            let total = page.items.len();
            let completed = page.items.iter().filter(|i| i.completed).count();
            let has_summary = db.summaries.contains_key(&format!("daily:{}", page.date));
            DateOverview {
                date: page.date.clone(),
                total,
                completed,
                has_summary,
            }
        })
        .collect()
}

/// Recomputes progress from subtasks when subtasks exist; otherwise clamps manual progress to 0..=100.
pub fn recompute_long_term_progress(todo: &mut LongTermTodo) {
    if todo.subtasks.is_empty() {
        todo.progress = todo.progress.min(100);
    } else {
        let total = todo.subtasks.len();
        let done = todo.subtasks.iter().filter(|s| s.completed).count();
        let pct = ((done * 100) + (total / 2)) / total;
        todo.progress = (pct as u8).min(100);
    }
}

/// Updates status and keeps `completed_at` and manual progress consistent.
pub fn apply_long_term_status(todo: &mut LongTermTodo, status: LongTermStatus, now: &str) {
    todo.status = status.clone();
    match status {
        LongTermStatus::Completed => {
            if todo.completed_at.is_none() {
                todo.completed_at = Some(now.to_string());
            }
            if todo.subtasks.is_empty() {
                todo.progress = 100;
            }
        }
        LongTermStatus::NotStarted => {
            todo.completed_at = None;
            if todo.subtasks.is_empty() {
                todo.progress = 0;
            }
        }
        LongTermStatus::InProgress | LongTermStatus::Paused => {
            todo.completed_at = None;
        }
    }
    todo.updated_at = now.to_string();
}

/// Syncs a long-term task when its linked daily item is toggled in DailyView.
pub fn sync_long_term_from_daily_toggle(
    db: &mut AppDatabase,
    long_term_id: &str,
    subtask_id: Option<&str>,
    completed: bool,
) {
    let now = now_iso();
    if let Some(todo) = db.long_term_todos.iter_mut().find(|t| t.id == long_term_id) {
        if let Some(sid) = subtask_id {
            if let Some(sub) = todo.subtasks.iter_mut().find(|s| s.id == sid) {
                sub.completed = completed;
                sub.completed_at = if completed { Some(now.clone()) } else { None };
                recompute_long_term_progress(todo);
                if completed && todo.status == LongTermStatus::NotStarted {
                    todo.status = LongTermStatus::InProgress;
                } else if !completed && todo.status == LongTermStatus::Completed {
                    todo.status = LongTermStatus::InProgress;
                    todo.completed_at = None;
                }
                todo.updated_at = now;
            }
        } else if completed && todo.status == LongTermStatus::NotStarted {
            todo.status = LongTermStatus::InProgress;
            todo.updated_at = now;
        }
    }
}

/// Syncs matching linked daily items on `date >= min_date` when a subtask is toggled in LongTermView.
pub fn sync_daily_from_subtask_toggle(
    db: &mut AppDatabase,
    long_term_id: &str,
    subtask_id: &str,
    completed: bool,
    min_date: &str,
) {
    let now = now_iso();
    for (date, page) in db.daily_pages.iter_mut() {
        if date.as_str() < min_date {
            continue;
        }
        let mut page_changed = false;
        for item in page.items.iter_mut() {
            if item.long_term_id.as_deref() == Some(long_term_id)
                && item.long_term_subtask_id.as_deref() == Some(subtask_id)
                && item.completed != completed
            {
                item.completed = completed;
                item.completed_at = if completed { Some(now.clone()) } else { None };
                page_changed = true;
            }
        }
        if page_changed {
            page.updated_at = now.clone();
        }
    }
}

/// Pushes a long-term task (or one of its subtasks) into the specified daily page.
/// Returns `(updated_page, added)` where `added == false` means an identical linked item already exists on `date`.
pub fn push_long_term_to_daily_inner(
    db: &mut AppDatabase,
    date: &str,
    long_term_id: &str,
    subtask_id: Option<&str>,
) -> Result<(DailyPage, bool), String> {
    let todo_snapshot = db
        .long_term_todos
        .iter()
        .find(|t| t.id == long_term_id)
        .cloned()
        .ok_or_else(|| "未找到对应的长期任务".to_string())?;

    let (title, note, linked_subtask_id, sub_completed) = if let Some(sid) = subtask_id {
        let sub = todo_snapshot
            .subtasks
            .iter()
            .find(|s| s.id == sid)
            .ok_or_else(|| "未找到对应的子步骤".to_string())?;
        (
            format!("{} · {}", todo_snapshot.title, sub.title),
            String::new(),
            Some(sub.id.clone()),
            sub.completed,
        )
    } else {
        (
            todo_snapshot.title.clone(),
            todo_snapshot.note.clone(),
            None,
            false,
        )
    };

    ensure_daily_page_inner(db, date, false);
    let now = now_iso();

    let already_exists = db
        .daily_pages
        .get(date)
        .map(|page| {
            page.items.iter().any(|item| {
                item.long_term_id.as_deref() == Some(long_term_id)
                    && item.long_term_subtask_id.as_deref() == linked_subtask_id.as_deref()
            })
        })
        .unwrap_or(false);

    if already_exists {
        let page = db.daily_pages.get(date).cloned().unwrap();
        return Ok((page, false));
    }

    if let Some(page) = db.daily_pages.get_mut(date) {
        page.items.push(TodoItem {
            id: Uuid::new_v4().to_string(),
            title,
            note,
            completed: sub_completed,
            priority: todo_snapshot.priority,
            tags: todo_snapshot.tags,
            source: TodoSource::LongTerm,
            template_id: None,
            long_term_id: Some(todo_snapshot.id.clone()),
            long_term_subtask_id: linked_subtask_id,
            time_hint: None,
            created_at: now.clone(),
            completed_at: if sub_completed {
                Some(now.clone())
            } else {
                None
            },
        });
        page.updated_at = now.clone();
    }

    if let Some(todo) = db.long_term_todos.iter_mut().find(|t| t.id == long_term_id) {
        if todo.status == LongTermStatus::NotStarted {
            todo.status = LongTermStatus::InProgress;
            todo.updated_at = now;
        }
    }

    let page = db.daily_pages.get(date).cloned().unwrap();
    Ok((page, true))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn daily_page_seeds_fixed_templates_by_recurrence_and_is_idempotent() {
        let mut db = create_initial_db();
        // 2026-12-09 is a Wednesday (weekday = 3) -> matches Daily & Weekdays (3 templates)
        let wed = ensure_daily_page_inner(&mut db, "2026-12-09", false);
        assert_eq!(wed.items.len(), 3);
        assert_eq!(wed.applied_template_ids.len(), 3);

        // Calling sync again should not duplicate already-applied templates
        let wed_again = ensure_daily_page_inner(&mut db, "2026-12-09", true);
        assert_eq!(wed_again.items.len(), 3);

        // 2026-12-12 is a Saturday (weekday = 6) -> matches only Daily (2 templates), skips Weekdays
        let sat = ensure_daily_page_inner(&mut db, "2026-12-12", false);
        assert_eq!(sat.items.len(), 2);
    }

    #[test]
    fn week_key_parses_seven_consecutive_days() {
        let dates = week_key_to_dates("2026-W50").expect("valid ISO week");
        assert_eq!(dates.len(), 7);
        assert_eq!(dates[0], "2026-12-07");
        assert_eq!(dates[6], "2026-12-13");
    }

    #[test]
    fn legacy_database_json_deserializes_with_empty_long_term_todos() {
        let legacy_json = r#"{
            "daily_pages": {},
            "fixed_templates": [],
            "summaries": {},
            "capture_history": []
        }"#;
        let db: AppDatabase = serde_json::from_str(legacy_json).expect("legacy json should parse");
        assert!(db.long_term_todos.is_empty());
    }

    #[test]
    fn long_term_push_and_bidirectional_subtask_sync() {
        use crate::models::LongTermSubtask;

        let mut db = AppDatabase::default();
        let now = now_iso();
        db.long_term_todos.push(LongTermTodo {
            id: "lt-1".to_string(),
            title: "Q2 架构重构".to_string(),
            note: "分阶段上线".to_string(),
            status: LongTermStatus::NotStarted,
            priority: Priority::High,
            tags: vec!["研发".to_string()],
            start_date: Some("2026-12-01".to_string()),
            target_date: Some("2026-12-31".to_string()),
            progress: 0,
            subtasks: vec![
                LongTermSubtask {
                    id: "sub-1".to_string(),
                    title: "梳理核心接口".to_string(),
                    completed: false,
                    created_at: now.clone(),
                    completed_at: None,
                },
                LongTermSubtask {
                    id: "sub-2".to_string(),
                    title: "编写迁移脚本".to_string(),
                    completed: false,
                    created_at: now.clone(),
                    completed_at: None,
                },
            ],
            order: 0,
            created_at: now.clone(),
            updated_at: now,
            completed_at: None,
        });

        // Push subtask to daily page -> auto-promotes NotStarted to InProgress
        let (page, added) =
            push_long_term_to_daily_inner(&mut db, "2026-12-12", "lt-1", Some("sub-1"))
                .expect("push should succeed");
        assert!(added);
        assert_eq!(page.items.len(), 1);
        assert_eq!(page.items[0].source, TodoSource::LongTerm);
        assert_eq!(page.items[0].title, "Q2 架构重构 · 梳理核心接口");
        assert_eq!(db.long_term_todos[0].status, LongTermStatus::InProgress);

        // Second push of the same subtask on the same date is deduplicated
        let (_page2, added_again) =
            push_long_term_to_daily_inner(&mut db, "2026-12-12", "lt-1", Some("sub-1"))
                .expect("dedup push should succeed");
        assert!(!added_again);

        // Toggling daily item syncs back to long-term subtask and recomputes progress to 50%
        sync_long_term_from_daily_toggle(&mut db, "lt-1", Some("sub-1"), true);
        assert!(db.long_term_todos[0].subtasks[0].completed);
        assert_eq!(db.long_term_todos[0].progress, 50);

        // Reverse sync from LongTermView updates today/future daily page items
        sync_daily_from_subtask_toggle(&mut db, "lt-1", "sub-1", true, "2026-12-12");
        assert!(db.daily_pages.get("2026-12-12").unwrap().items[0].completed);

        // Historical date before min_date is not retroactively modified
        push_long_term_to_daily_inner(&mut db, "2026-12-10", "lt-1", Some("sub-2")).unwrap();
        sync_daily_from_subtask_toggle(&mut db, "lt-1", "sub-2", true, "2026-12-12");
        assert!(!db.daily_pages.get("2026-12-10").unwrap().items[0].completed);
    }
}
