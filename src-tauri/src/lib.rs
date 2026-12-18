mod ai;
mod capture;
mod models;
mod scheduler;
mod storage;

use crate::capture::{
    bring_main_window_to_front, crop_pending_capture, emit_to_main, start_screenshot_overlay,
    CaptureSessionPayload, CaptureState,
};
use crate::models::{
    AiConfig, AiExtractedTodo, AppSettings, CaptureHistoryItem, ConnectionTestResult, DailyPage,
    DateOverview, FixedTodoTemplate, LongTermBreakdownResult, LongTermStatus, LongTermSubtask,
    LongTermTodo, Priority, RecurrenceRule, ScreenshotExtractionResult, SummaryRecord,
    SummaryStats, TodoItem, TodoSource,
};
use crate::scheduler::{
    duration_until_next_tick, evaluate_due_jobs, normalize_hh_mm, AutoSummaryErrorPayload,
    AutoSummarySchedulerState, AutoSummaryStatus, SummaryJobKind,
};
use crate::storage::{
    apply_long_term_status, build_date_overviews, compute_daily_stats, compute_weekly_stats,
    ensure_daily_page_inner, now_iso, push_long_term_to_daily_inner, recompute_long_term_progress,
    sync_daily_from_subtask_toggle, sync_long_term_from_daily_toggle, today_str, week_key_to_dates,
    AppState,
};
use chrono::Local;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, State, WindowEvent};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use tauri_plugin_notification::NotificationExt;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ShortcutStatus {
    pub shortcut: String,
    pub registered: bool,
    pub message: String,
}

#[derive(Default)]
pub struct ShortcutStateStore {
    pub status: Mutex<ShortcutStatus>,
}

#[derive(Default)]
pub struct MainWindowBackgroundState {
    pub in_background: AtomicBool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MainWindowActivatedPayload {
    pub jump_to_today: bool,
    pub today: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AutoCaptureNotificationPayload {
    pub date: String,
    pub added_count: usize,
    pub brief_summary: String,
    pub error: Option<String>,
}

fn send_desktop_notification(app: &AppHandle, title: &str, body: &str) {
    let _ = app
        .notification()
        .builder()
        .title(title)
        .body(body)
        .show();
}

fn register_capture_shortcut(app: &AppHandle, shortcut_str: &str) -> ShortcutStatus {
    let cleaned = shortcut_str.trim().to_string();
    let _ = app.global_shortcut().unregister_all();

    if cleaned.is_empty() {
        let st = ShortcutStatus {
            shortcut: cleaned,
            registered: false,
            message: "未设置全局截图快捷键".to_string(),
        };
        if let Ok(mut guard) = app.state::<ShortcutStateStore>().status.lock() {
            *guard = st.clone();
        }
        return st;
    }

    let result = app
        .global_shortcut()
        .on_shortcut(cleaned.as_str(), move |app_handle, _shortcut, event| {
            if event.state() == ShortcutState::Pressed {
                let handle = app_handle.clone();
                std::thread::spawn(move || {
                    if let Err(err) = start_screenshot_overlay(&handle) {
                        send_desktop_notification(&handle, "截图启动失败", &err);
                        emit_to_main(&handle, "capture-error", err);
                    }
                });
            }
        });

    let status = match result {
        Ok(()) => ShortcutStatus {
            shortcut: cleaned.clone(),
            registered: true,
            message: format!("全局快捷键 {} 已生效", cleaned),
        },
        Err(e) => ShortcutStatus {
            shortcut: cleaned.clone(),
            registered: false,
            message: format!("快捷键 {} 注册失败（可能与其他软件冲突）：{}", cleaned, e),
        },
    };

    if let Ok(mut guard) = app.state::<ShortcutStateStore>().status.lock() {
        *guard = status.clone();
    }
    status
}

// ==================== Daily TODO Commands ====================

#[tauri::command]
fn get_daily_page(state: State<'_, AppState>, date: String) -> Result<DailyPage, String> {
    let mut db = state.db.lock().map_err(|e| format!("锁定数据失败: {e}"))?;
    let page = ensure_daily_page_inner(&mut db, &date, false);
    state.save_db_locked(&db)?;
    Ok(page)
}

#[tauri::command]
fn sync_fixed_templates(state: State<'_, AppState>, date: String) -> Result<DailyPage, String> {
    let mut db = state.db.lock().map_err(|e| format!("锁定数据失败: {e}"))?;
    let page = ensure_daily_page_inner(&mut db, &date, true);
    state.save_db_locked(&db)?;
    Ok(page)
}

#[tauri::command]
fn list_date_overviews(state: State<'_, AppState>) -> Result<Vec<DateOverview>, String> {
    let db = state.db.lock().map_err(|e| format!("锁定数据失败: {e}"))?;
    Ok(build_date_overviews(&db))
}

#[derive(Debug, Deserialize)]
struct AddTodoInput {
    date: String,
    title: String,
    #[serde(default)]
    note: String,
    #[serde(default)]
    priority: Priority,
    #[serde(default)]
    tags: Vec<String>,
    #[serde(default)]
    time_hint: Option<String>,
    #[serde(default)]
    source: TodoSource,
}

#[tauri::command]
fn add_todo(state: State<'_, AppState>, input: AddTodoInput) -> Result<DailyPage, String> {
    let title = input.title.trim().to_string();
    if title.is_empty() {
        return Err("待办标题不能为空".to_string());
    }
    let mut db = state.db.lock().map_err(|e| format!("锁定数据失败: {e}"))?;
    ensure_daily_page_inner(&mut db, &input.date, false);
    let page = db
        .daily_pages
        .get_mut(&input.date)
        .ok_or_else(|| "无法获取当日清单".to_string())?;
    let item = TodoItem {
        id: Uuid::new_v4().to_string(),
        title,
        note: input.note.trim().to_string(),
        completed: false,
        priority: input.priority,
        tags: input
            .tags
            .into_iter()
            .map(|t| t.trim().to_string())
            .filter(|t| !t.is_empty())
            .collect(),
        source: input.source,
        template_id: None,
        long_term_id: None,
        long_term_subtask_id: None,
        time_hint: input.time_hint.filter(|t| !t.trim().is_empty()),
        created_at: now_iso(),
        completed_at: None,
    };
    page.items.push(item);
    page.updated_at = now_iso();
    let cloned = page.clone();
    state.save_db_locked(&db)?;
    Ok(cloned)
}

#[derive(Debug, Deserialize)]
struct UpdateTodoInput {
    date: String,
    id: String,
    title: String,
    #[serde(default)]
    note: String,
    #[serde(default)]
    priority: Priority,
    #[serde(default)]
    tags: Vec<String>,
    #[serde(default)]
    time_hint: Option<String>,
}

#[tauri::command]
fn update_todo(state: State<'_, AppState>, input: UpdateTodoInput) -> Result<DailyPage, String> {
    let title = input.title.trim().to_string();
    if title.is_empty() {
        return Err("待办标题不能为空".to_string());
    }
    let mut db = state.db.lock().map_err(|e| format!("锁定数据失败: {e}"))?;
    let page = db
        .daily_pages
        .get_mut(&input.date)
        .ok_or_else(|| "未找到该日期清单".to_string())?;
    let item = page
        .items
        .iter_mut()
        .find(|i| i.id == input.id)
        .ok_or_else(|| "未找到指定待办项".to_string())?;
    item.title = title;
    item.note = input.note.trim().to_string();
    item.priority = input.priority;
    item.tags = input
        .tags
        .into_iter()
        .map(|t| t.trim().to_string())
        .filter(|t| !t.is_empty())
        .collect();
    item.time_hint = input.time_hint.filter(|t| !t.trim().is_empty());
    page.updated_at = now_iso();
    let cloned = page.clone();
    state.save_db_locked(&db)?;
    Ok(cloned)
}

#[tauri::command]
fn toggle_todo(
    state: State<'_, AppState>,
    date: String,
    id: String,
) -> Result<DailyPage, String> {
    let mut db = state.db.lock().map_err(|e| format!("锁定数据失败: {e}"))?;
    let sync_target = {
        let page = db
            .daily_pages
            .get_mut(&date)
            .ok_or_else(|| "未找到该日期清单".to_string())?;
        let item = page
            .items
            .iter_mut()
            .find(|i| i.id == id)
            .ok_or_else(|| "未找到指定待办项".to_string())?;
        item.completed = !item.completed;
        item.completed_at = if item.completed {
            Some(now_iso())
        } else {
            None
        };
        page.updated_at = now_iso();
        item.long_term_id
            .clone()
            .map(|lt_id| (lt_id, item.long_term_subtask_id.clone(), item.completed))
    };

    if let Some((lt_id, sub_id, completed)) = sync_target {
        sync_long_term_from_daily_toggle(&mut db, &lt_id, sub_id.as_deref(), completed);
    }

    let cloned = db
        .daily_pages
        .get(&date)
        .cloned()
        .ok_or_else(|| "未找到该日期清单".to_string())?;
    state.save_db_locked(&db)?;
    Ok(cloned)
}

#[tauri::command]
fn delete_todo(
    state: State<'_, AppState>,
    date: String,
    id: String,
) -> Result<DailyPage, String> {
    let mut db = state.db.lock().map_err(|e| format!("锁定数据失败: {e}"))?;
    let page = db
        .daily_pages
        .get_mut(&date)
        .ok_or_else(|| "未找到该日期清单".to_string())?;
    page.items.retain(|i| i.id != id);
    page.updated_at = now_iso();
    let cloned = page.clone();
    state.save_db_locked(&db)?;
    Ok(cloned)
}

#[tauri::command]
fn carry_over_pending_todos(
    state: State<'_, AppState>,
    from_date: String,
    to_date: String,
) -> Result<usize, String> {
    if from_date == to_date {
        return Ok(0);
    }
    let mut db = state.db.lock().map_err(|e| format!("锁定数据失败: {e}"))?;
    let pending_items: Vec<TodoItem> = db
        .daily_pages
        .get(&from_date)
        .map(|p| p.items.iter().filter(|i| !i.completed).cloned().collect())
        .unwrap_or_default();

    if pending_items.is_empty() {
        return Ok(0);
    }

    ensure_daily_page_inner(&mut db, &to_date, false);
    let target = db.daily_pages.get_mut(&to_date).unwrap();
    let mut added = 0;
    for mut item in pending_items {
        let already_exists = target.items.iter().any(|x| x.title == item.title);
        if already_exists {
            continue;
        }
        item.id = Uuid::new_v4().to_string();
        item.created_at = now_iso();
        item.completed = false;
        item.completed_at = None;
        target.items.push(item);
        added += 1;
    }
    target.updated_at = now_iso();
    state.save_db_locked(&db)?;
    Ok(added)
}

// ==================== Fixed Template Commands ====================

#[tauri::command]
fn list_fixed_templates(state: State<'_, AppState>) -> Result<Vec<FixedTodoTemplate>, String> {
    let db = state.db.lock().map_err(|e| format!("锁定数据失败: {e}"))?;
    let mut list = db.fixed_templates.clone();
    list.sort_by_key(|t| t.order);
    Ok(list)
}

#[derive(Debug, Deserialize)]
struct UpsertTemplateInput {
    id: Option<String>,
    title: String,
    #[serde(default)]
    note: String,
    #[serde(default)]
    priority: Priority,
    #[serde(default)]
    tags: Vec<String>,
    #[serde(default)]
    time_hint: Option<String>,
    #[serde(default)]
    recurrence: RecurrenceRule,
    #[serde(default = "default_true")]
    enabled: bool,
}

fn default_true() -> bool {
    true
}

#[tauri::command]
fn upsert_fixed_template(
    state: State<'_, AppState>,
    input: UpsertTemplateInput,
) -> Result<Vec<FixedTodoTemplate>, String> {
    let title = input.title.trim().to_string();
    if title.is_empty() {
        return Err("固定任务标题不能为空".to_string());
    }
    let mut db = state.db.lock().map_err(|e| format!("锁定数据失败: {e}"))?;
    let clean_tags: Vec<String> = input
        .tags
        .into_iter()
        .map(|t| t.trim().to_string())
        .filter(|t| !t.is_empty())
        .collect();
    let clean_time = input.time_hint.filter(|t| !t.trim().is_empty());

    if let Some(id) = input.id {
        if let Some(existing) = db.fixed_templates.iter_mut().find(|t| t.id == id) {
            existing.title = title;
            existing.note = input.note.trim().to_string();
            existing.priority = input.priority;
            existing.tags = clean_tags;
            existing.time_hint = clean_time;
            existing.recurrence = input.recurrence;
            existing.enabled = input.enabled;
        }
    } else {
        let next_order = db
            .fixed_templates
            .iter()
            .map(|t| t.order)
            .max()
            .unwrap_or(-1)
            + 1;
        db.fixed_templates.push(FixedTodoTemplate {
            id: Uuid::new_v4().to_string(),
            title,
            note: input.note.trim().to_string(),
            priority: input.priority,
            tags: clean_tags,
            time_hint: clean_time,
            recurrence: input.recurrence,
            enabled: input.enabled,
            order: next_order,
            created_at: now_iso(),
        });
    }

    db.fixed_templates.sort_by_key(|t| t.order);
    let cloned = db.fixed_templates.clone();
    state.save_db_locked(&db)?;
    Ok(cloned)
}

#[tauri::command]
fn delete_fixed_template(
    state: State<'_, AppState>,
    id: String,
) -> Result<Vec<FixedTodoTemplate>, String> {
    let mut db = state.db.lock().map_err(|e| format!("锁定数据失败: {e}"))?;
    db.fixed_templates.retain(|t| t.id != id);
    db.fixed_templates.sort_by_key(|t| t.order);
    let cloned = db.fixed_templates.clone();
    state.save_db_locked(&db)?;
    Ok(cloned)
}

#[tauri::command]
fn reorder_fixed_templates(
    state: State<'_, AppState>,
    ordered_ids: Vec<String>,
) -> Result<Vec<FixedTodoTemplate>, String> {
    let mut db = state.db.lock().map_err(|e| format!("锁定数据失败: {e}"))?;
    for (idx, id) in ordered_ids.iter().enumerate() {
        if let Some(tpl) = db.fixed_templates.iter_mut().find(|t| &t.id == id) {
            tpl.order = idx as i32;
        }
    }
    db.fixed_templates.sort_by_key(|t| t.order);
    let cloned = db.fixed_templates.clone();
    state.save_db_locked(&db)?;
    Ok(cloned)
}

// ==================== Long-Term TODO Commands ====================

#[tauri::command]
fn list_long_term_todos(state: State<'_, AppState>) -> Result<Vec<LongTermTodo>, String> {
    let db = state.db.lock().map_err(|e| format!("锁定数据失败: {e}"))?;
    let mut list = db.long_term_todos.clone();
    list.sort_by_key(|t| t.order);
    Ok(list)
}

#[derive(Debug, Deserialize)]
struct UpsertLongTermSubtaskInput {
    id: Option<String>,
    title: String,
    #[serde(default)]
    completed: bool,
}

#[derive(Debug, Deserialize)]
struct UpsertLongTermTodoInput {
    id: Option<String>,
    title: String,
    #[serde(default)]
    note: String,
    #[serde(default)]
    status: LongTermStatus,
    #[serde(default)]
    priority: Priority,
    #[serde(default)]
    tags: Vec<String>,
    #[serde(default)]
    start_date: Option<String>,
    #[serde(default)]
    target_date: Option<String>,
    #[serde(default)]
    progress: u8,
    #[serde(default)]
    subtasks: Vec<UpsertLongTermSubtaskInput>,
}

#[tauri::command]
fn upsert_long_term_todo(
    state: State<'_, AppState>,
    input: UpsertLongTermTodoInput,
) -> Result<Vec<LongTermTodo>, String> {
    let title = input.title.trim().to_string();
    if title.is_empty() {
        return Err("长期任务标题不能为空".to_string());
    }

    let mut db = state.db.lock().map_err(|e| format!("锁定数据失败: {e}"))?;
    let now = now_iso();
    let clean_tags: Vec<String> = input
        .tags
        .into_iter()
        .map(|t| t.trim().to_string())
        .filter(|t| !t.is_empty())
        .collect();
    let clean_start = input
        .start_date
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let clean_target = input
        .target_date
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let mut synced_subtasks: Vec<(String, String, bool)> = Vec::new();

    if let Some(id) = input.id {
        if let Some(existing) = db.long_term_todos.iter_mut().find(|t| t.id == id) {
            let old_subtasks = existing.subtasks.clone();
            let next_subtasks: Vec<LongTermSubtask> = input
                .subtasks
                .into_iter()
                .filter_map(|sub| {
                    let sub_title = sub.title.trim().to_string();
                    if sub_title.is_empty() {
                        return None;
                    }
                    if let Some(sub_id) = sub.id {
                        if let Some(prev) = old_subtasks.iter().find(|o| o.id == sub_id) {
                            let completed_at = if sub.completed {
                                prev.completed_at.clone().or_else(|| Some(now.clone()))
                            } else {
                                None
                            };
                            if prev.completed != sub.completed {
                                synced_subtasks.push((id.clone(), sub_id.clone(), sub.completed));
                            }
                            return Some(LongTermSubtask {
                                id: sub_id,
                                title: sub_title,
                                completed: sub.completed,
                                created_at: prev.created_at.clone(),
                                completed_at,
                            });
                        }
                    }
                    Some(LongTermSubtask {
                        id: Uuid::new_v4().to_string(),
                        title: sub_title,
                        completed: sub.completed,
                        created_at: now.clone(),
                        completed_at: if sub.completed {
                            Some(now.clone())
                        } else {
                            None
                        },
                    })
                })
                .collect();

            existing.title = title;
            existing.note = input.note.trim().to_string();
            existing.priority = input.priority;
            existing.tags = clean_tags;
            existing.start_date = clean_start;
            existing.target_date = clean_target;
            existing.progress = input.progress.min(100);
            existing.subtasks = next_subtasks;
            recompute_long_term_progress(existing);
            apply_long_term_status(existing, input.status, &now);
        } else {
            return Err("未找到指定的长期任务".to_string());
        }
    } else {
        let next_order = db
            .long_term_todos
            .iter()
            .map(|t| t.order)
            .max()
            .unwrap_or(-1)
            + 1;
        let subtasks: Vec<LongTermSubtask> = input
            .subtasks
            .into_iter()
            .filter_map(|sub| {
                let sub_title = sub.title.trim().to_string();
                if sub_title.is_empty() {
                    return None;
                }
                Some(LongTermSubtask {
                    id: Uuid::new_v4().to_string(),
                    title: sub_title,
                    completed: sub.completed,
                    created_at: now.clone(),
                    completed_at: if sub.completed {
                        Some(now.clone())
                    } else {
                        None
                    },
                })
            })
            .collect();

        let mut todo = LongTermTodo {
            id: Uuid::new_v4().to_string(),
            title,
            note: input.note.trim().to_string(),
            status: input.status.clone(),
            priority: input.priority,
            tags: clean_tags,
            start_date: clean_start,
            target_date: clean_target,
            progress: input.progress.min(100),
            subtasks,
            order: next_order,
            created_at: now.clone(),
            updated_at: now.clone(),
            completed_at: None,
        };
        recompute_long_term_progress(&mut todo);
        apply_long_term_status(&mut todo, input.status, &now);
        db.long_term_todos.push(todo);
    }

    let today = today_str();
    for (lt_id, sub_id, completed) in synced_subtasks {
        sync_daily_from_subtask_toggle(&mut db, &lt_id, &sub_id, completed, &today);
    }

    db.long_term_todos.sort_by_key(|t| t.order);
    let cloned = db.long_term_todos.clone();
    state.save_db_locked(&db)?;
    Ok(cloned)
}

#[tauri::command]
fn delete_long_term_todo(
    state: State<'_, AppState>,
    id: String,
) -> Result<Vec<LongTermTodo>, String> {
    let mut db = state.db.lock().map_err(|e| format!("锁定数据失败: {e}"))?;
    db.long_term_todos.retain(|t| t.id != id);
    db.long_term_todos.sort_by_key(|t| t.order);
    let cloned = db.long_term_todos.clone();
    state.save_db_locked(&db)?;
    Ok(cloned)
}

#[tauri::command]
fn update_long_term_status(
    state: State<'_, AppState>,
    id: String,
    status: LongTermStatus,
) -> Result<Vec<LongTermTodo>, String> {
    let mut db = state.db.lock().map_err(|e| format!("锁定数据失败: {e}"))?;
    let now = now_iso();
    let todo = db
        .long_term_todos
        .iter_mut()
        .find(|t| t.id == id)
        .ok_or_else(|| "未找到指定的长期任务".to_string())?;
    apply_long_term_status(todo, status, &now);
    db.long_term_todos.sort_by_key(|t| t.order);
    let cloned = db.long_term_todos.clone();
    state.save_db_locked(&db)?;
    Ok(cloned)
}

#[tauri::command]
fn update_long_term_progress(
    state: State<'_, AppState>,
    id: String,
    progress: u8,
) -> Result<Vec<LongTermTodo>, String> {
    let mut db = state.db.lock().map_err(|e| format!("锁定数据失败: {e}"))?;
    let now = now_iso();
    let todo = db
        .long_term_todos
        .iter_mut()
        .find(|t| t.id == id)
        .ok_or_else(|| "未找到指定的长期任务".to_string())?;
    if !todo.subtasks.is_empty() {
        return Err("包含子步骤的任务会自动根据子步骤计算进度".to_string());
    }
    let clamped = progress.min(100);
    todo.progress = clamped;
    if clamped > 0 && todo.status == LongTermStatus::NotStarted {
        todo.status = LongTermStatus::InProgress;
    } else if clamped < 100 && todo.status == LongTermStatus::Completed {
        todo.status = LongTermStatus::InProgress;
        todo.completed_at = None;
    }
    todo.updated_at = now;
    db.long_term_todos.sort_by_key(|t| t.order);
    let cloned = db.long_term_todos.clone();
    state.save_db_locked(&db)?;
    Ok(cloned)
}

#[tauri::command]
fn toggle_long_term_subtask(
    state: State<'_, AppState>,
    id: String,
    subtask_id: String,
) -> Result<Vec<LongTermTodo>, String> {
    let mut db = state.db.lock().map_err(|e| format!("锁定数据失败: {e}"))?;
    let now = now_iso();
    let next_completed = {
        let todo = db
            .long_term_todos
            .iter_mut()
            .find(|t| t.id == id)
            .ok_or_else(|| "未找到指定的长期任务".to_string())?;
        let sub = todo
            .subtasks
            .iter_mut()
            .find(|s| s.id == subtask_id)
            .ok_or_else(|| "未找到指定的子步骤".to_string())?;
        sub.completed = !sub.completed;
        sub.completed_at = if sub.completed {
            Some(now.clone())
        } else {
            None
        };
        let state_after = sub.completed;
        recompute_long_term_progress(todo);
        if state_after && todo.status == LongTermStatus::NotStarted {
            todo.status = LongTermStatus::InProgress;
        } else if !state_after && todo.status == LongTermStatus::Completed {
            todo.status = LongTermStatus::InProgress;
            todo.completed_at = None;
        }
        todo.updated_at = now;
        state_after
    };

    let today = today_str();
    sync_daily_from_subtask_toggle(&mut db, &id, &subtask_id, next_completed, &today);

    db.long_term_todos.sort_by_key(|t| t.order);
    let cloned = db.long_term_todos.clone();
    state.save_db_locked(&db)?;
    Ok(cloned)
}

#[tauri::command]
fn add_long_term_subtask(
    state: State<'_, AppState>,
    id: String,
    title: String,
) -> Result<Vec<LongTermTodo>, String> {
    let clean_title = title.trim().to_string();
    if clean_title.is_empty() {
        return Err("子步骤标题不能为空".to_string());
    }
    let mut db = state.db.lock().map_err(|e| format!("锁定数据失败: {e}"))?;
    let now = now_iso();
    let todo = db
        .long_term_todos
        .iter_mut()
        .find(|t| t.id == id)
        .ok_or_else(|| "未找到指定的长期任务".to_string())?;
    todo.subtasks.push(LongTermSubtask {
        id: Uuid::new_v4().to_string(),
        title: clean_title,
        completed: false,
        created_at: now.clone(),
        completed_at: None,
    });
    recompute_long_term_progress(todo);
    if todo.status == LongTermStatus::Completed {
        todo.status = LongTermStatus::InProgress;
        todo.completed_at = None;
    }
    todo.updated_at = now;
    db.long_term_todos.sort_by_key(|t| t.order);
    let cloned = db.long_term_todos.clone();
    state.save_db_locked(&db)?;
    Ok(cloned)
}

#[tauri::command]
fn delete_long_term_subtask(
    state: State<'_, AppState>,
    id: String,
    subtask_id: String,
) -> Result<Vec<LongTermTodo>, String> {
    let mut db = state.db.lock().map_err(|e| format!("锁定数据失败: {e}"))?;
    let now = now_iso();
    let todo = db
        .long_term_todos
        .iter_mut()
        .find(|t| t.id == id)
        .ok_or_else(|| "未找到指定的长期任务".to_string())?;
    todo.subtasks.retain(|s| s.id != subtask_id);
    recompute_long_term_progress(todo);
    todo.updated_at = now;
    db.long_term_todos.sort_by_key(|t| t.order);
    let cloned = db.long_term_todos.clone();
    state.save_db_locked(&db)?;
    Ok(cloned)
}

#[tauri::command]
fn reorder_long_term_todos(
    state: State<'_, AppState>,
    ordered_ids: Vec<String>,
) -> Result<Vec<LongTermTodo>, String> {
    let mut db = state.db.lock().map_err(|e| format!("锁定数据失败: {e}"))?;
    for (idx, id) in ordered_ids.iter().enumerate() {
        if let Some(todo) = db.long_term_todos.iter_mut().find(|t| &t.id == id) {
            todo.order = idx as i32;
        }
    }
    db.long_term_todos.sort_by_key(|t| t.order);
    let cloned = db.long_term_todos.clone();
    state.save_db_locked(&db)?;
    Ok(cloned)
}

#[derive(Debug, Deserialize)]
struct PushLongTermToDailyInput {
    date: String,
    long_term_id: String,
    #[serde(default)]
    subtask_id: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
struct PushLongTermResult {
    page: DailyPage,
    added: bool,
    long_term_todos: Vec<LongTermTodo>,
}

#[tauri::command]
fn push_long_term_to_daily(
    state: State<'_, AppState>,
    input: PushLongTermToDailyInput,
) -> Result<PushLongTermResult, String> {
    let mut db = state.db.lock().map_err(|e| format!("锁定数据失败: {e}"))?;
    let (page, added) = push_long_term_to_daily_inner(
        &mut db,
        &input.date,
        &input.long_term_id,
        input.subtask_id.as_deref(),
    )?;
    db.long_term_todos.sort_by_key(|t| t.order);
    let long_term_todos = db.long_term_todos.clone();
    state.save_db_locked(&db)?;
    Ok(PushLongTermResult {
        page,
        added,
        long_term_todos,
    })
}

#[derive(Debug, Deserialize)]
struct AiBreakdownLongTermInput {
    title: String,
    #[serde(default)]
    note: String,
    #[serde(default)]
    start_date: Option<String>,
    #[serde(default)]
    target_date: Option<String>,
    #[serde(default)]
    existing_subtasks: Vec<String>,
}

#[tauri::command]
async fn ai_breakdown_long_term_todo(
    state: State<'_, AppState>,
    input: AiBreakdownLongTermInput,
) -> Result<LongTermBreakdownResult, String> {
    let ai_cfg = {
        let db = state.db.lock().map_err(|e| format!("锁定数据失败: {e}"))?;
        db.settings.ai.clone()
    };
    ai::breakdown_long_term_todo(
        &ai_cfg,
        &input.title,
        &input.note,
        input.start_date.as_deref(),
        input.target_date.as_deref(),
        &input.existing_subtasks,
    )
    .await
}

// ==================== AI & Summary Commands ====================

#[tauri::command]
async fn test_ai_connection(config: AiConfig) -> Result<ConnectionTestResult, String> {
    Ok(ai::test_connection(&config).await)
}

#[tauri::command]
fn list_summaries(state: State<'_, AppState>) -> Result<Vec<SummaryRecord>, String> {
    let db = state.db.lock().map_err(|e| format!("锁定数据失败: {e}"))?;
    let mut list: Vec<SummaryRecord> = db.summaries.values().cloned().collect();
    list.sort_by(|a, b| b.period_key.cmp(&a.period_key));
    Ok(list)
}

#[tauri::command]
fn get_period_stats(
    state: State<'_, AppState>,
    kind: String,
    period_key: String,
) -> Result<SummaryStats, String> {
    let mut db = state.db.lock().map_err(|e| format!("锁定数据失败: {e}"))?;
    if kind == "daily" {
        let page = ensure_daily_page_inner(&mut db, &period_key, false);
        Ok(compute_daily_stats(&page))
    } else if kind == "weekly" {
        let dates = week_key_to_dates(&period_key)?;
        Ok(compute_weekly_stats(&db, &dates))
    } else {
        Err(format!("未知总结类型: {kind}"))
    }
}

#[tauri::command]
fn save_summary_content(
    app: AppHandle,
    state: State<'_, AppState>,
    kind: String,
    period_key: String,
    content: String,
) -> Result<SummaryRecord, String> {
    let mut db = state.db.lock().map_err(|e| format!("锁定数据失败: {e}"))?;
    let key = format!("{kind}:{period_key}");
    let stats = if kind == "daily" {
        let page = ensure_daily_page_inner(&mut db, &period_key, false);
        compute_daily_stats(&page)
    } else {
        let dates = week_key_to_dates(&period_key)?;
        compute_weekly_stats(&db, &dates)
    };
    let now = now_iso();
    let title = if kind == "daily" {
        format!("{period_key} 每日总结")
    } else {
        format!("{period_key} 周度总结")
    };

    let record = if let Some(existing) = db.summaries.get_mut(&key) {
        existing.content = content;
        existing.stats = stats;
        existing.updated_at = now;
        existing.clone()
    } else {
        let rec = SummaryRecord {
            id: Uuid::new_v4().to_string(),
            kind,
            period_key,
            title,
            content,
            stats,
            auto_generated: false,
            created_at: now.clone(),
            updated_at: now,
        };
        db.summaries.insert(key.clone(), rec.clone());
        rec
    };

    state.save_db_locked(&db)?;
    drop(db);
    if !record.content.trim().is_empty() {
        app.state::<AutoSummarySchedulerState>()
            .record_success(&key, &record.title);
    }
    emit_auto_summary_status(&app);
    Ok(record)
}

async fn run_daily_summary_internal(
    app: &AppHandle,
    date: String,
    auto_generated: bool,
) -> Result<SummaryRecord, String> {
    let state = app.state::<AppState>();
    let (ai_cfg, page, stats, long_term_todos) = {
        let mut db = state.db.lock().map_err(|e| format!("锁定数据失败: {e}"))?;
        let page = ensure_daily_page_inner(&mut db, &date, false);
        let stats = compute_daily_stats(&page);
        let ai_cfg = db.settings.ai.clone();
        let mut lt = db.long_term_todos.clone();
        lt.sort_by_key(|t| t.order);
        (ai_cfg, page, stats, lt)
    };

    let content =
        ai::generate_daily_summary(&ai_cfg, &date, &page, &stats, &long_term_todos).await?;

    let record = {
        let mut db = state.db.lock().map_err(|e| format!("锁定数据失败: {e}"))?;
        let key = format!("daily:{date}");
        let now = now_iso();
        let rec = SummaryRecord {
            id: db
                .summaries
                .get(&key)
                .map(|r| r.id.clone())
                .unwrap_or_else(|| Uuid::new_v4().to_string()),
            kind: "daily".to_string(),
            period_key: date.clone(),
            title: format!("{date} 每日总结"),
            content,
            stats,
            auto_generated,
            created_at: db
                .summaries
                .get(&key)
                .map(|r| r.created_at.clone())
                .unwrap_or_else(|| now.clone()),
            updated_at: now,
        };
        db.summaries.insert(key, rec.clone());
        state.save_db_locked(&db)?;
        rec
    };

    emit_to_main(app, "summary-updated", record.clone());
    Ok(record)
}

async fn run_weekly_summary_internal(
    app: &AppHandle,
    week_key: String,
    auto_generated: bool,
) -> Result<SummaryRecord, String> {
    let dates = week_key_to_dates(&week_key)?;
    let state = app.state::<AppState>();

    let (ai_cfg, pages, daily_summaries, stats, long_term_todos) = {
        let db = state.db.lock().map_err(|e| format!("锁定数据失败: {e}"))?;
        let ai_cfg = db.settings.ai.clone();
        let pages: Vec<DailyPage> = dates
            .iter()
            .filter_map(|d| db.daily_pages.get(d).cloned())
            .collect();
        let daily_summaries: Vec<SummaryRecord> = dates
            .iter()
            .filter_map(|d| db.summaries.get(&format!("daily:{d}")).cloned())
            .collect();
        let stats = compute_weekly_stats(&db, &dates);
        let mut lt = db.long_term_todos.clone();
        lt.sort_by_key(|t| t.order);
        (ai_cfg, pages, daily_summaries, stats, lt)
    };

    let content = ai::generate_weekly_summary(
        &ai_cfg,
        &week_key,
        &dates,
        pages,
        daily_summaries,
        &stats,
        &long_term_todos,
    )
    .await?;

    let record = {
        let mut db = state.db.lock().map_err(|e| format!("锁定数据失败: {e}"))?;
        let key = format!("weekly:{week_key}");
        let now = now_iso();
        let range_label = format!(
            "{} ~ {}",
            dates.first().cloned().unwrap_or_default(),
            dates.last().cloned().unwrap_or_default()
        );
        let rec = SummaryRecord {
            id: db
                .summaries
                .get(&key)
                .map(|r| r.id.clone())
                .unwrap_or_else(|| Uuid::new_v4().to_string()),
            kind: "weekly".to_string(),
            period_key: week_key.clone(),
            title: format!("{week_key} 周总结 ({range_label})"),
            content,
            stats,
            auto_generated,
            created_at: db
                .summaries
                .get(&key)
                .map(|r| r.created_at.clone())
                .unwrap_or_else(|| now.clone()),
            updated_at: now,
        };
        db.summaries.insert(key, rec.clone());
        state.save_db_locked(&db)?;
        rec
    };

    emit_to_main(app, "summary-updated", record.clone());
    Ok(record)
}

#[tauri::command]
async fn generate_daily_summary_cmd(
    app: AppHandle,
    date: String,
) -> Result<SummaryRecord, String> {
    let key = format!("daily:{date}");
    let _guard = app
        .state::<AutoSummarySchedulerState>()
        .try_acquire_job(&key)
        .ok_or_else(|| "该日期的 AI 总结正在生成中，请稍候".to_string())?;
    let res = run_daily_summary_internal(&app, date, false).await;
    if let Ok(ref rec) = res {
        app.state::<AutoSummarySchedulerState>()
            .record_success(&key, &rec.title);
        emit_auto_summary_status(&app);
    }
    res
}

#[tauri::command]
async fn generate_weekly_summary_cmd(
    app: AppHandle,
    week_key: String,
) -> Result<SummaryRecord, String> {
    let key = format!("weekly:{week_key}");
    let _guard = app
        .state::<AutoSummarySchedulerState>()
        .try_acquire_job(&key)
        .ok_or_else(|| "该周的 AI 总结正在生成中，请稍候".to_string())?;
    let res = run_weekly_summary_internal(&app, week_key, false).await;
    if let Ok(ref rec) = res {
        app.state::<AutoSummarySchedulerState>()
            .record_success(&key, &rec.title);
        emit_auto_summary_status(&app);
    }
    res
}

// ==================== Screenshot & AI Extraction Commands ====================

#[tauri::command]
fn start_screenshot_capture(app: AppHandle) -> Result<(), String> {
    // Hide main window briefly if it's focused so user can screenshot behind it cleanly
    let handle = app.clone();
    std::thread::spawn(move || {
        if let Some(main_win) = handle.get_webview_window("main") {
            let _ = main_win.hide();
        }
        std::thread::sleep(std::time::Duration::from_millis(180));
        if let Err(err) = start_screenshot_overlay(&handle) {
            bring_main_window_to_front(&handle);
            emit_to_main(&handle, "capture-error", err);
        }
    });
    Ok(())
}

#[tauri::command]
fn get_capture_session(capture_state: State<'_, CaptureState>) -> Result<CaptureSessionPayload, String> {
    let guard = capture_state
        .pending
        .lock()
        .map_err(|e| format!("锁定截图状态失败: {e}"))?;
    let pending = guard
        .as_ref()
        .ok_or_else(|| "没有可用的屏幕截图".to_string())?;
    Ok(CaptureSessionPayload {
        image_data_url: pending.preview_data_url.clone(),
        image_width: pending.width,
        image_height: pending.height,
        scale_factor: pending.scale_factor,
    })
}

#[tauri::command]
fn cancel_screenshot_capture(app: AppHandle) -> Result<(), String> {
    if let Ok(mut guard) = app.state::<CaptureState>().pending.lock() {
        *guard = None;
    }
    if let Some(win) = app.get_webview_window("screenshot") {
        let _ = win.destroy();
    }
    bring_main_window_to_front(&app);
    Ok(())
}

#[tauri::command]
async fn confirm_screenshot_crop(
    app: AppHandle,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    viewport_width: f64,
    viewport_height: f64,
) -> Result<(), String> {
    let cropped = crop_pending_capture(&app, x, y, width, height, viewport_width, viewport_height)?;

    let (auto_add, ai_cfg) = {
        let state = app.state::<AppState>();
        let db = state.db.lock().map_err(|e| format!("锁定数据失败: {e}"))?;
        (db.settings.screenshot_auto_add, db.settings.ai.clone())
    };

    if auto_add {
        // Automatic background recognition & direct insertion into today's TODO list
        let app_clone = app.clone();
        let data_url = cropped.image_data_url.clone();
        tauri::async_runtime::spawn(async move {
            let today = today_str();
            match ai::extract_todos_from_image(&ai_cfg, &data_url, &today).await {
                Ok(result) => {
                    let added_count = {
                        let state = app_clone.state::<AppState>();
                        let mut db = match state.db.lock() {
                            Ok(g) => g,
                            Err(_) => return,
                        };
                        ensure_daily_page_inner(&mut db, &today, false);
                        let mut count = 0usize;
                        if let Some(page) = db.daily_pages.get_mut(&today) {
                            for t in &result.todos {
                                page.items.push(TodoItem {
                                    id: Uuid::new_v4().to_string(),
                                    title: t.title.clone(),
                                    note: t.note.clone(),
                                    completed: false,
                                    priority: t.priority.clone(),
                                    tags: t.tags.clone(),
                                    source: TodoSource::ScreenshotAi,
                                    template_id: None,
                                    long_term_id: None,
                                    long_term_subtask_id: None,
                                    time_hint: t.time_hint.clone(),
                                    created_at: now_iso(),
                                    completed_at: None,
                                });
                                count += 1;
                            }
                            page.updated_at = now_iso();
                        }
                        db.capture_history.insert(
                            0,
                            CaptureHistoryItem {
                                id: Uuid::new_v4().to_string(),
                                date: today.clone(),
                                image_preview: data_url,
                                recognized_text: result.recognized_text.clone(),
                                brief_summary: result.brief_summary.clone(),
                                extracted_todos: result.todos.clone(),
                                added_count: count,
                                created_at: now_iso(),
                            },
                        );
                        db.capture_history.truncate(30);
                        let _ = state.save_db_locked(&db);
                        count
                    };
                    let msg = if added_count > 0 {
                        format!("已识别并自动添加 {} 条待办到今日清单", added_count)
                    } else {
                        "截图已识别，但未发现需要新增的待办事项".to_string()
                    };
                    send_desktop_notification(&app_clone, "DailyFlow 截图识别完成", &msg);
                    emit_to_main(
                        &app_clone,
                        "auto-capture-completed",
                        AutoCaptureNotificationPayload {
                            date: today,
                            added_count,
                            brief_summary: result.brief_summary,
                            error: None,
                        },
                    );
                }
                Err(err) => {
                    send_desktop_notification(&app_clone, "DailyFlow 截图识别失败", &err);
                    bring_main_window_to_front(&app_clone);
                    emit_to_main(
                        &app_clone,
                        "auto-capture-completed",
                        AutoCaptureNotificationPayload {
                            date: today,
                            added_count: 0,
                            brief_summary: String::new(),
                            error: Some(err),
                        },
                    );
                }
            }
        });
    } else {
        bring_main_window_to_front(&app);
        emit_to_main(&app, "screenshot-cropped", cropped);
    }

    Ok(())
}

#[tauri::command]
async fn analyze_image_for_todos(
    state: State<'_, AppState>,
    image_data_url: String,
    target_date: String,
) -> Result<ScreenshotExtractionResult, String> {
    let ai_cfg = {
        let db = state.db.lock().map_err(|e| format!("锁定数据失败: {e}"))?;
        db.settings.ai.clone()
    };
    ai::extract_todos_from_image(&ai_cfg, &image_data_url, &target_date).await
}

#[derive(Debug, Deserialize)]
struct CommitExtractedLongTermInput {
    title: String,
    #[serde(default)]
    note: String,
    #[serde(default)]
    priority: Priority,
    #[serde(default)]
    tags: Vec<String>,
    #[serde(default)]
    target_date: Option<String>,
}

#[derive(Debug, Deserialize)]
struct CommitExtractedTodosInput {
    date: String,
    image_preview: String,
    recognized_text: String,
    #[serde(default)]
    brief_summary: String,
    #[serde(default)]
    todos: Vec<AiExtractedTodo>,
    #[serde(default)]
    long_term_todos: Vec<CommitExtractedLongTermInput>,
}

#[derive(Debug, Clone, Serialize)]
struct CommitExtractedResult {
    page: DailyPage,
    long_term_todos: Vec<LongTermTodo>,
    daily_added: usize,
    long_term_added: usize,
}

#[tauri::command]
fn commit_extracted_todos(
    state: State<'_, AppState>,
    input: CommitExtractedTodosInput,
) -> Result<CommitExtractedResult, String> {
    let mut db = state.db.lock().map_err(|e| format!("锁定数据失败: {e}"))?;
    let now = now_iso();
    let today = today_str();
    ensure_daily_page_inner(&mut db, &input.date, false);

    let mut daily_added = 0usize;
    if let Some(page) = db.daily_pages.get_mut(&input.date) {
        for t in &input.todos {
            if t.title.trim().is_empty() {
                continue;
            }
            page.items.push(TodoItem {
                id: Uuid::new_v4().to_string(),
                title: t.title.trim().to_string(),
                note: t.note.trim().to_string(),
                completed: false,
                priority: t.priority.clone(),
                tags: t.tags.clone(),
                source: TodoSource::ScreenshotAi,
                template_id: None,
                long_term_id: None,
                long_term_subtask_id: None,
                time_hint: t.time_hint.clone(),
                created_at: now.clone(),
                completed_at: None,
            });
            daily_added += 1;
        }
        if daily_added > 0 {
            page.updated_at = now.clone();
        }
    }

    let mut long_term_added = 0usize;
    let mut next_order = db
        .long_term_todos
        .iter()
        .map(|t| t.order)
        .max()
        .unwrap_or(-1)
        + 1;
    let mut history_todos: Vec<AiExtractedTodo> = input.todos;

    for lt in input.long_term_todos {
        let title = lt.title.trim().to_string();
        if title.is_empty() {
            continue;
        }
        let clean_tags: Vec<String> = lt
            .tags
            .into_iter()
            .map(|t| t.trim().to_string())
            .filter(|t| !t.is_empty())
            .collect();
        let clean_target = lt
            .target_date
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let note = lt.note.trim().to_string();

        history_todos.push(AiExtractedTodo {
            title: title.clone(),
            note: note.clone(),
            priority: lt.priority.clone(),
            tags: clean_tags.clone(),
            time_hint: clean_target.clone(),
        });

        db.long_term_todos.push(LongTermTodo {
            id: Uuid::new_v4().to_string(),
            title,
            note,
            status: LongTermStatus::InProgress,
            priority: lt.priority,
            tags: clean_tags,
            start_date: Some(today.clone()),
            target_date: clean_target,
            progress: 0,
            subtasks: Vec::new(),
            order: next_order,
            created_at: now.clone(),
            updated_at: now.clone(),
            completed_at: None,
        });
        next_order += 1;
        long_term_added += 1;
    }

    db.capture_history.insert(
        0,
        CaptureHistoryItem {
            id: Uuid::new_v4().to_string(),
            date: input.date.clone(),
            image_preview: input.image_preview,
            recognized_text: input.recognized_text,
            brief_summary: input.brief_summary,
            extracted_todos: history_todos,
            added_count: daily_added + long_term_added,
            created_at: now,
        },
    );
    db.capture_history.truncate(30);

    db.long_term_todos.sort_by_key(|t| t.order);
    let page = db.daily_pages.get(&input.date).cloned().unwrap();
    let long_term_todos = db.long_term_todos.clone();
    state.save_db_locked(&db)?;
    Ok(CommitExtractedResult {
        page,
        long_term_todos,
        daily_added,
        long_term_added,
    })
}

#[tauri::command]
fn list_capture_history(state: State<'_, AppState>) -> Result<Vec<CaptureHistoryItem>, String> {
    let db = state.db.lock().map_err(|e| format!("锁定数据失败: {e}"))?;
    Ok(db.capture_history.clone())
}

#[tauri::command]
fn delete_capture_history(
    state: State<'_, AppState>,
    id: String,
) -> Result<Vec<CaptureHistoryItem>, String> {
    let mut db = state.db.lock().map_err(|e| format!("锁定数据失败: {e}"))?;
    db.capture_history.retain(|h| h.id != id);
    let cloned = db.capture_history.clone();
    state.save_db_locked(&db)?;
    Ok(cloned)
}

// ==================== Settings & Shortcut Commands ====================

#[tauri::command]
fn get_settings(state: State<'_, AppState>) -> Result<AppSettings, String> {
    let db = state.db.lock().map_err(|e| format!("锁定数据失败: {e}"))?;
    Ok(db.settings.clone())
}

#[tauri::command]
fn save_settings(
    app: AppHandle,
    state: State<'_, AppState>,
    mut settings: AppSettings,
) -> Result<ShortcutStatus, String> {
    settings.auto_daily_summary_time =
        normalize_hh_mm(&settings.auto_daily_summary_time, "21:00");
    settings.auto_weekly_summary_time =
        normalize_hh_mm(&settings.auto_weekly_summary_time, "21:30");
    settings.auto_weekly_summary_day = settings.auto_weekly_summary_day.clamp(1, 7);

    let shortcut = settings.screenshot_shortcut.clone();
    {
        let mut db = state.db.lock().map_err(|e| format!("锁定数据失败: {e}"))?;
        db.settings = settings;
        state.save_db_locked(&db)?;
    }
    let status = register_capture_shortcut(&app, &shortcut);
    app.state::<AutoSummarySchedulerState>()
        .reset_failures_and_wake();
    emit_auto_summary_status(&app);
    Ok(status)
}

#[tauri::command]
fn get_shortcut_status(
    shortcut_state: State<'_, ShortcutStateStore>,
) -> Result<ShortcutStatus, String> {
    let guard = shortcut_state
        .status
        .lock()
        .map_err(|e| format!("读取快捷键状态失败: {e}"))?;
    Ok(guard.clone())
}

#[tauri::command]
fn get_auto_summary_status(
    state: State<'_, AppState>,
    scheduler: State<'_, AutoSummarySchedulerState>,
) -> Result<AutoSummaryStatus, String> {
    let db = state.db.lock().map_err(|e| format!("锁定数据失败: {e}"))?;
    Ok(scheduler.snapshot(&db, Local::now()))
}

#[tauri::command]
fn check_auto_summary_now(
    app: AppHandle,
    state: State<'_, AppState>,
    scheduler: State<'_, AutoSummarySchedulerState>,
) -> Result<AutoSummaryStatus, String> {
    scheduler.reset_failures_and_wake();
    let db = state.db.lock().map_err(|e| format!("锁定数据失败: {e}"))?;
    let snapshot = scheduler.snapshot(&db, Local::now());
    drop(db);
    emit_to_main(&app, "auto-summary-status", snapshot.clone());
    Ok(snapshot)
}

// ==================== Background Auto Summary Scheduler ====================

fn emit_auto_summary_status(app: &AppHandle) {
    let state = app.state::<AppState>();
    let scheduler = app.state::<AutoSummarySchedulerState>();
    let status = match state.db.lock() {
        Ok(db) => scheduler.snapshot(&db, Local::now()),
        Err(_) => return,
    };
    emit_to_main(app, "auto-summary-status", status);
}

async fn run_auto_summary_tick(app: &AppHandle, emit_when_idle: bool) {
    let now = Local::now();
    let today = now.date_naive().format("%Y-%m-%d").to_string();
    let scheduler = app.state::<AutoSummarySchedulerState>();
    scheduler.mark_checked(now);

    let (due_jobs, rolled_over_day) = {
        let state = app.state::<AppState>();
        let mut db = match state.db.lock() {
            Ok(g) => g,
            Err(_) => return,
        };

        // Ensure today's daily page exists across midnight rollovers even while minimized to tray
        let mut created_today_page = false;
        if !db.daily_pages.contains_key(&today) {
            ensure_daily_page_inner(&mut db, &today, false);
            let _ = state.save_db_locked(&db);
            created_today_page = true;
        }

        let jobs = evaluate_due_jobs(&db, now);
        (jobs, created_today_page)
    };

    if rolled_over_day {
        emit_to_main(app, "daily-page-updated", today);
    }

    let due_keys: HashSet<String> = due_jobs.iter().map(|j| j.summary_key()).collect();
    scheduler.prune_stale_failures(&due_keys);

    if due_jobs.is_empty() {
        if emit_when_idle || rolled_over_day {
            emit_auto_summary_status(app);
        }
        return;
    }

    for job in due_jobs {
        let key = job.summary_key();
        let check_now = Local::now();
        if scheduler.is_in_backoff(&key, check_now) {
            continue;
        }
        let Some(_in_flight_guard) = scheduler.try_acquire_job(&key) else {
            continue;
        };

        scheduler.set_active_job(Some(job.display_label()));
        emit_auto_summary_status(app);

        // Execute in an isolated subtask so an unexpected panic cannot kill the scheduler loop
        let app_for_job = app.clone();
        let job_for_task = job.clone();
        let join_result = tauri::async_runtime::spawn(async move {
            match job_for_task.kind {
                SummaryJobKind::Daily => {
                    run_daily_summary_internal(&app_for_job, job_for_task.period_key, true).await
                }
                SummaryJobKind::Weekly => {
                    run_weekly_summary_internal(&app_for_job, job_for_task.period_key, true).await
                }
            }
        })
        .await;

        scheduler.set_active_job(None);

        match join_result {
            Ok(Ok(rec)) => {
                scheduler.record_success(&key, &rec.title);
                let title = match (job.kind, job.is_catch_up) {
                    (SummaryJobKind::Daily, false) => "DailyFlow 每日总结已自动生成",
                    (SummaryJobKind::Daily, true) => "DailyFlow 每日总结已自动补生成",
                    (SummaryJobKind::Weekly, false) => "DailyFlow 本周总结已自动生成",
                    (SummaryJobKind::Weekly, true) => "DailyFlow 上周总结已自动补生成",
                };
                send_desktop_notification(
                    app,
                    title,
                    &format!("{}（完成率 {:.1}%）", rec.title, rec.stats.completion_rate),
                );
            }
            Ok(Err(err)) => {
                let should_notify = scheduler.record_failure(&key, &err, Local::now());
                if should_notify {
                    emit_to_main(
                        app,
                        "auto-summary-error",
                        AutoSummaryErrorPayload {
                            kind: job.kind.as_str().to_string(),
                            period_key: job.period_key.clone(),
                            message: err.clone(),
                        },
                    );
                    send_desktop_notification(
                        app,
                        "DailyFlow 自动总结失败",
                        &format!("{}：{}", job.display_label(), err),
                    );
                }
            }
            Err(join_err) => {
                let err = format!("后台总结任务异常终止: {join_err}");
                let should_notify = scheduler.record_failure(&key, &err, Local::now());
                if should_notify {
                    emit_to_main(
                        app,
                        "auto-summary-error",
                        AutoSummaryErrorPayload {
                            kind: job.kind.as_str().to_string(),
                            period_key: job.period_key.clone(),
                            message: err.clone(),
                        },
                    );
                    send_desktop_notification(
                        app,
                        "DailyFlow 自动总结异常",
                        &format!("{}：{}", job.display_label(), err),
                    );
                }
            }
        }

        emit_auto_summary_status(app);
    }
}

fn spawn_auto_summary_scheduler(app: AppHandle) {
    let wake_notify = app.state::<AutoSummarySchedulerState>().wake_notifier();
    tauri::async_runtime::spawn(async move {
        // Brief startup delay so main webview & frontend event listeners finish mounting
        tokio::select! {
            _ = tokio::time::sleep(std::time::Duration::from_secs(3)) => {}
            _ = wake_notify.notified() => {}
        }

        let mut first_tick = true;
        loop {
            run_auto_summary_tick(&app, first_tick).await;
            first_tick = false;

            let sleep_dur = duration_until_next_tick(Local::now());
            tokio::select! {
                _ = tokio::time::sleep(sleep_dur) => {}
                _ = wake_notify.notified() => {}
            }
        }
    });
}

fn restore_main_window_from_tray(app: &AppHandle) {
    app.state::<MainWindowBackgroundState>()
        .in_background
        .store(false, Ordering::SeqCst);
    bring_main_window_to_front(app);
    emit_to_main(
        app,
        "main-window-activated",
        MainWindowActivatedPayload {
            jump_to_today: true,
            today: today_str(),
        },
    );
    app.state::<AutoSummarySchedulerState>().wake();
}

fn setup_tray(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let show_item = MenuItem::with_id(app, "show", "打开 DailyFlow 主窗口", true, None::<&str>)?;
    let capture_item = MenuItem::with_id(
        app,
        "capture",
        "截图框选识别 TODO",
        true,
        None::<&str>,
    )?;
    let quit_item = MenuItem::with_id(app, "quit", "退出程序", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show_item, &capture_item, &quit_item])?;

    let mut builder = TrayIconBuilder::new()
        .menu(&menu)
        .tooltip("DailyFlow - AI 每日 TODO")
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => {
                restore_main_window_from_tray(app);
            }
            "capture" => {
                let handle = app.clone();
                std::thread::spawn(move || {
                    if let Err(err) = start_screenshot_overlay(&handle) {
                        send_desktop_notification(&handle, "截图启动失败", &err);
                    }
                });
            }
            "quit" => {
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                restore_main_window_from_tray(tray.app_handle());
            }
        });

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }

    builder.build(app)?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_notification::init())
        .manage(CaptureState::default())
        .manage(ShortcutStateStore::default())
        .manage(MainWindowBackgroundState::default())
        .manage(AutoSummarySchedulerState::default())
        .setup(|app| {
            let data_dir = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| std::env::current_dir().unwrap_or_default());
            let app_state = AppState::load_or_init(data_dir);
            let initial_shortcut = app_state
                .db
                .lock()
                .map(|db| db.settings.screenshot_shortcut.clone())
                .unwrap_or_else(|_| "Alt+Shift+S".to_string());
            app.manage(app_state);

            let _ = setup_tray(app.handle());
            let _ = register_capture_shortcut(app.handle(), &initial_shortcut);
            spawn_auto_summary_scheduler(app.handle().clone());

            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == "main" {
                let app_handle = window.app_handle();
                match event {
                    WindowEvent::CloseRequested { api, .. } => {
                        let minimize_to_tray = app_handle
                            .state::<AppState>()
                            .db
                            .lock()
                            .map(|db| db.settings.minimize_to_tray)
                            .unwrap_or(true);
                        if minimize_to_tray {
                            api.prevent_close();
                            app_handle
                                .state::<MainWindowBackgroundState>()
                                .in_background
                                .store(true, Ordering::SeqCst);
                            let _ = window.hide();
                        }
                    }
                    WindowEvent::Resized(_) | WindowEvent::Focused(false) => {
                        if window.is_minimized().unwrap_or(false) {
                            app_handle
                                .state::<MainWindowBackgroundState>()
                                .in_background
                                .store(true, Ordering::SeqCst);
                        }
                    }
                    WindowEvent::Focused(true) => {
                        let was_in_background = app_handle
                            .state::<MainWindowBackgroundState>()
                            .in_background
                            .swap(false, Ordering::SeqCst);
                        emit_to_main(
                            app_handle,
                            "main-window-activated",
                            MainWindowActivatedPayload {
                                jump_to_today: was_in_background,
                                today: today_str(),
                            },
                        );
                        if was_in_background {
                            app_handle.state::<AutoSummarySchedulerState>().wake();
                        }
                    }
                    _ => {}
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_daily_page,
            sync_fixed_templates,
            list_date_overviews,
            add_todo,
            update_todo,
            toggle_todo,
            delete_todo,
            carry_over_pending_todos,
            list_fixed_templates,
            upsert_fixed_template,
            delete_fixed_template,
            reorder_fixed_templates,
            list_long_term_todos,
            upsert_long_term_todo,
            delete_long_term_todo,
            update_long_term_status,
            update_long_term_progress,
            toggle_long_term_subtask,
            add_long_term_subtask,
            delete_long_term_subtask,
            reorder_long_term_todos,
            push_long_term_to_daily,
            ai_breakdown_long_term_todo,
            test_ai_connection,
            list_summaries,
            get_period_stats,
            save_summary_content,
            generate_daily_summary_cmd,
            generate_weekly_summary_cmd,
            start_screenshot_capture,
            get_capture_session,
            cancel_screenshot_capture,
            confirm_screenshot_crop,
            analyze_image_for_todos,
            commit_extracted_todos,
            list_capture_history,
            delete_capture_history,
            get_settings,
            save_settings,
            get_shortcut_status,
            get_auto_summary_status,
            check_auto_summary_now,
        ])
        .run(tauri::generate_context!())
        .expect("error while running DailyFlow Tauri application");
}
