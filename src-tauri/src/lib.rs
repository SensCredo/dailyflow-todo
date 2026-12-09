mod ai;
mod capture;
mod models;
mod storage;

use crate::capture::{
    bring_main_window_to_front, crop_pending_capture, emit_to_main, start_screenshot_overlay,
    CaptureSessionPayload, CaptureState,
};
use crate::models::{
    AiConfig, AiExtractedTodo, AppSettings, CaptureHistoryItem, ConnectionTestResult, DailyPage,
    DateOverview, FixedTodoTemplate, Priority, RecurrenceRule, ScreenshotExtractionResult,
    SummaryRecord, SummaryStats, TodoItem, TodoSource,
};
use crate::storage::{
    build_date_overviews, compute_daily_stats, compute_weekly_stats, current_iso_week_key,
    ensure_daily_page_inner, now_iso, today_str, week_key_to_dates, AppState,
};
use chrono::{Datelike, Local, Timelike};
use serde::{Deserialize, Serialize};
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
    let cloned = page.clone();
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
        db.summaries.insert(key, rec.clone());
        rec
    };

    state.save_db_locked(&db)?;
    Ok(record)
}

async fn run_daily_summary_internal(
    app: &AppHandle,
    date: String,
    auto_generated: bool,
) -> Result<SummaryRecord, String> {
    let state = app.state::<AppState>();
    let (ai_cfg, page, stats) = {
        let mut db = state.db.lock().map_err(|e| format!("锁定数据失败: {e}"))?;
        let page = ensure_daily_page_inner(&mut db, &date, false);
        let stats = compute_daily_stats(&page);
        let ai_cfg = db.settings.ai.clone();
        (ai_cfg, page, stats)
    };

    let content = ai::generate_daily_summary(&ai_cfg, &date, &page, &stats).await?;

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

    let (ai_cfg, pages, daily_summaries, stats) = {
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
        (ai_cfg, pages, daily_summaries, stats)
    };

    let content =
        ai::generate_weekly_summary(&ai_cfg, &week_key, &dates, pages, daily_summaries, &stats)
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
    run_daily_summary_internal(&app, date, false).await
}

#[tauri::command]
async fn generate_weekly_summary_cmd(
    app: AppHandle,
    week_key: String,
) -> Result<SummaryRecord, String> {
    run_weekly_summary_internal(&app, week_key, false).await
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
struct CommitExtractedTodosInput {
    date: String,
    image_preview: String,
    recognized_text: String,
    #[serde(default)]
    brief_summary: String,
    todos: Vec<AiExtractedTodo>,
}

#[tauri::command]
fn commit_extracted_todos(
    state: State<'_, AppState>,
    input: CommitExtractedTodosInput,
) -> Result<DailyPage, String> {
    let mut db = state.db.lock().map_err(|e| format!("锁定数据失败: {e}"))?;
    ensure_daily_page_inner(&mut db, &input.date, false);
    let mut added_count = 0usize;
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
                time_hint: t.time_hint.clone(),
                created_at: now_iso(),
                completed_at: None,
            });
            added_count += 1;
        }
        page.updated_at = now_iso();
    }

    db.capture_history.insert(
        0,
        CaptureHistoryItem {
            id: Uuid::new_v4().to_string(),
            date: input.date.clone(),
            image_preview: input.image_preview,
            recognized_text: input.recognized_text,
            brief_summary: input.brief_summary,
            extracted_todos: input.todos,
            added_count,
            created_at: now_iso(),
        },
    );
    db.capture_history.truncate(30);

    let page = db.daily_pages.get(&input.date).cloned().unwrap();
    state.save_db_locked(&db)?;
    Ok(page)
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
    settings: AppSettings,
) -> Result<ShortcutStatus, String> {
    let shortcut = settings.screenshot_shortcut.clone();
    {
        let mut db = state.db.lock().map_err(|e| format!("锁定数据失败: {e}"))?;
        db.settings = settings;
        state.save_db_locked(&db)?;
    }
    let status = register_capture_shortcut(&app, &shortcut);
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

// ==================== Background Auto Summary Scheduler ====================

fn parse_hh_mm(s: &str) -> Option<(u32, u32)> {
    let parts: Vec<&str> = s.trim().split(':').collect();
    if parts.len() != 2 {
        return None;
    }
    let h: u32 = parts[0].parse().ok()?;
    let m: u32 = parts[1].parse().ok()?;
    if h < 24 && m < 60 {
        Some((h, m))
    } else {
        None
    }
}

fn spawn_auto_summary_scheduler(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut interval = tokio::time::interval(std::time::Duration::from_secs(60));
        loop {
            interval.tick().await;
            let now = Local::now();
            let cur_minutes = now.hour() * 60 + now.minute();
            let cur_weekday = now.weekday().number_from_monday() as u8;
            let today = today_str();
            let week_key = current_iso_week_key();

            let (should_run_daily, should_run_weekly) = {
                let state = app.state::<AppState>();
                let db = match state.db.lock() {
                    Ok(g) => g,
                    Err(_) => continue,
                };
                if !db.settings.ai.is_configured() {
                    continue;
                }

                let daily_due = if db.settings.auto_daily_summary {
                    if let Some((h, m)) = parse_hh_mm(&db.settings.auto_daily_summary_time) {
                        let target_min = h * 60 + m;
                        let has_today_summary = db.summaries.contains_key(&format!("daily:{today}"));
                        let has_tasks = db
                            .daily_pages
                            .get(&today)
                            .map(|p| !p.items.is_empty())
                            .unwrap_or(false);
                        cur_minutes >= target_min && !has_today_summary && has_tasks
                    } else {
                        false
                    }
                } else {
                    false
                };

                let weekly_due = if db.settings.auto_weekly_summary
                    && cur_weekday == db.settings.auto_weekly_summary_day
                {
                    if let Some((h, m)) = parse_hh_mm(&db.settings.auto_weekly_summary_time) {
                        let target_min = h * 60 + m;
                        let has_week_summary =
                            db.summaries.contains_key(&format!("weekly:{week_key}"));
                        cur_minutes >= target_min && !has_week_summary
                    } else {
                        false
                    }
                } else {
                    false
                };

                (daily_due, weekly_due)
            };

            if should_run_daily {
                if let Ok(rec) = run_daily_summary_internal(&app, today.clone(), true).await {
                    send_desktop_notification(
                        &app,
                        "DailyFlow 每日总结已自动生成",
                        &format!("{}（完成率 {:.1}%）", rec.title, rec.stats.completion_rate),
                    );
                }
            }

            if should_run_weekly {
                if let Ok(rec) = run_weekly_summary_internal(&app, week_key.clone(), true).await {
                    send_desktop_notification(
                        &app,
                        "DailyFlow 本周总结已自动生成",
                        &format!("{}（完成率 {:.1}%）", rec.title, rec.stats.completion_rate),
                    );
                }
            }
        }
    });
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
            "show" => bring_main_window_to_front(app),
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
                bring_main_window_to_front(tray.app_handle());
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
                if let WindowEvent::CloseRequested { api, .. } = event {
                    let minimize_to_tray = window
                        .app_handle()
                        .state::<AppState>()
                        .db
                        .lock()
                        .map(|db| db.settings.minimize_to_tray)
                        .unwrap_or(true);
                    if minimize_to_tray {
                        api.prevent_close();
                        let _ = window.hide();
                    }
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
        ])
        .run(tauri::generate_context!())
        .expect("error while running DailyFlow Tauri application");
}
