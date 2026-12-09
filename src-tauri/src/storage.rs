use crate::models::{
    AppDatabase, DailyPage, DateOverview, DayStat, FixedTodoTemplate, Priority, RecurrenceRule,
    SummaryStats, TodoItem, TodoSource,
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
}
