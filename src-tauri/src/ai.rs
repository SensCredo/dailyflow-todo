use crate::models::{
    AiConfig, AiExtractedTodo, ConnectionTestResult, DailyPage, LongTermBreakdownResult,
    LongTermStatus, LongTermTodo, Priority, ScreenshotExtractionResult, SummaryRecord,
    SummaryStats, TodoSource,
};
use chrono::NaiveDate;
use reqwest::Client;
use serde_json::{json, Value};
use std::time::{Duration, Instant};

fn build_chat_endpoint(base_url: &str) -> Result<String, String> {
    let trimmed = base_url.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return Err("尚未配置 AI 访问链接 (Base URL)，请先在设置中填写。".to_string());
    }
    if trimmed.ends_with("/chat/completions") {
        Ok(trimmed.to_string())
    } else {
        Ok(format!("{trimmed}/chat/completions"))
    }
}

fn build_client(timeout_secs: u64) -> Result<Client, String> {
    Client::builder()
        .connect_timeout(Duration::from_secs(20))
        .timeout(Duration::from_secs(timeout_secs))
        .build()
        .map_err(|e| format!("初始化 HTTP 客户端失败: {e}"))
}

fn truncate_chars(s: &str, max_chars: usize) -> String {
    let mut iter = s.chars();
    let preview: String = iter.by_ref().take(max_chars).collect();
    if iter.next().is_some() {
        format!("{preview}...")
    } else {
        preview
    }
}

async fn send_chat_request_with_timeout(
    base_url: &str,
    api_key: &str,
    payload: Value,
    timeout_secs: u64,
) -> Result<String, String> {
    let endpoint = build_chat_endpoint(base_url)?;
    let client = build_client(timeout_secs)?;

    let mut req = client
        .post(&endpoint)
        .header("Content-Type", "application/json");
    if !api_key.trim().is_empty() {
        req = req.bearer_auth(api_key.trim());
    }

    let resp = req
        .json(&payload)
        .send()
        .await
        .map_err(|e| format!("请求 AI 接口失败 ({endpoint}): {e}"))?;

    let status = resp.status();
    let body_text = resp
        .text()
        .await
        .map_err(|e| format!("读取 AI 响应失败: {e}"))?;

    if !status.is_success() {
        let preview = truncate_chars(&body_text, 400);
        return Err(format!("AI 接口返回错误 HTTP {}: {}", status.as_u16(), preview));
    }

    let parsed: Value =
        serde_json::from_str(&body_text).map_err(|e| format!("解析 AI JSON 响应失败: {e}"))?;

    let content = parsed
        .pointer("/choices/0/message/content")
        .ok_or_else(|| "AI 响应中缺少 choices[0].message.content 字段".to_string())?;

    let text = if let Some(s) = content.as_str() {
        s.trim().to_string()
    } else if let Some(arr) = content.as_array() {
        let joined: Vec<String> = arr
            .iter()
            .filter_map(|part| part.get("text").and_then(|t| t.as_str()).map(|s| s.to_string()))
            .collect();
        joined.join("\n").trim().to_string()
    } else {
        return Err("无法识别的 AI 返回内容格式".to_string());
    };

    if text.is_empty() {
        return Err("AI 返回了空内容，请检查模型状态或重试".to_string());
    }

    Ok(text)
}

async fn send_chat_request(
    base_url: &str,
    api_key: &str,
    payload: Value,
) -> Result<String, String> {
    send_chat_request_with_timeout(base_url, api_key, payload, 180).await
}

pub async fn test_connection(config: &AiConfig) -> ConnectionTestResult {
    let start = Instant::now();
    if config.model.trim().is_empty() {
        return ConnectionTestResult {
            ok: false,
            message: "请先填写文本模型名称".to_string(),
            latency_ms: 0,
        };
    }

    let payload = json!({
        "model": config.model.trim(),
        "messages": [
            { "role": "user", "content": "请仅回复：连接成功" }
        ],
        "max_tokens": 32,
        "temperature": 0.1
    });

    match send_chat_request_with_timeout(&config.base_url, &config.api_key, payload, 45).await {
        Ok(reply) => ConnectionTestResult {
            ok: true,
            message: format!("连接成功！模型响应：{}", reply),
            latency_ms: start.elapsed().as_millis(),
        },
        Err(err) => ConnectionTestResult {
            ok: false,
            message: err,
            latency_ms: start.elapsed().as_millis(),
        },
    }
}

fn format_priority_cn(p: &Priority) -> &'static str {
    match p {
        Priority::High => "高",
        Priority::Medium => "中",
        Priority::Low => "低",
    }
}

fn format_source_cn(s: &TodoSource) -> &'static str {
    match s {
        TodoSource::Manual => "手动",
        TodoSource::Fixed => "每日固定",
        TodoSource::ScreenshotAi => "截图AI提取",
        TodoSource::LongTerm => "长期任务",
    }
}

fn format_long_term_status_cn(s: &LongTermStatus) -> &'static str {
    match s {
        LongTermStatus::NotStarted => "未开始",
        LongTermStatus::InProgress => "进行中",
        LongTermStatus::Paused => "已暂停",
        LongTermStatus::Completed => "已完成",
    }
}

fn format_deadline_hint(ref_date: &str, target_date: Option<&str>) -> String {
    let Some(target) = target_date.filter(|t| !t.trim().is_empty()) else {
        return "无截止日".to_string();
    };
    let parsed_ref = NaiveDate::parse_from_str(ref_date, "%Y-%m-%d").ok();
    let parsed_target = NaiveDate::parse_from_str(target, "%Y-%m-%d").ok();
    match (parsed_ref, parsed_target) {
        (Some(r), Some(t)) => {
            let diff = (t - r).num_days();
            if diff < 0 {
                format!("截止 {}（已逾期 {} 天）", target, -diff)
            } else if diff == 0 {
                format!("截止 {}（当日到期）", target)
            } else if diff <= 7 {
                format!("截止 {}（剩余 {} 天，临近）", target, diff)
            } else {
                format!("截止 {}（剩余 {} 天）", target, diff)
            }
        }
        _ => format!("截止 {}", target),
    }
}

pub fn build_daily_long_term_context(
    date: &str,
    page: &DailyPage,
    long_term_todos: &[LongTermTodo],
) -> String {
    if long_term_todos.is_empty() {
        return String::new();
    }

    let mut progress_lines = Vec::new();
    let mut active_lines = Vec::new();

    for lt in long_term_todos {
        let mut today_done_subs: Vec<&str> = lt
            .subtasks
            .iter()
            .filter(|s| {
                s.completed
                    && s.completed_at
                        .as_deref()
                        .map(|ts| ts.starts_with(date))
                        .unwrap_or(false)
            })
            .map(|s| s.title.as_str())
            .collect();

        let pushed_done = page
            .items
            .iter()
            .filter(|i| {
                i.long_term_id.as_deref() == Some(lt.id.as_str())
                    && i.long_term_subtask_id.is_none()
                    && i.completed
            })
            .count();

        let completed_today = lt.status == LongTermStatus::Completed
            && lt
                .completed_at
                .as_deref()
                .map(|ts| ts.starts_with(date))
                .unwrap_or(false);

        if completed_today || !today_done_subs.is_empty() || pushed_done > 0 {
            today_done_subs.sort();
            today_done_subs.dedup();
            let mut detail = Vec::new();
            if completed_today {
                detail.push("今日已完结".to_string());
            }
            if !today_done_subs.is_empty() {
                detail.push(format!("完成步骤：{}", today_done_subs.join("；")));
            }
            if pushed_done > 0 {
                detail.push("完成当日推进安排".to_string());
            }
            progress_lines.push(format!(
                "- {}（总进度 {}%，{}）：{}",
                lt.title,
                lt.progress,
                format_deadline_hint(date, lt.target_date.as_deref()),
                detail.join("；")
            ));
        }

        if lt.status == LongTermStatus::InProgress || lt.status == LongTermStatus::NotStarted {
            let sub_info = if lt.subtasks.is_empty() {
                format!("进度 {}%", lt.progress)
            } else {
                let done = lt.subtasks.iter().filter(|s| s.completed).count();
                format!("进度 {}% ({}/{}步骤)", lt.progress, done, lt.subtasks.len())
            };
            active_lines.push(format!(
                "- [{}][优先级:{}] {} — {}，{}",
                format_long_term_status_cn(&lt.status),
                format_priority_cn(&lt.priority),
                lt.title,
                sub_info,
                format_deadline_hint(date, lt.target_date.as_deref())
            ));
        }
    }

    if progress_lines.is_empty() && active_lines.is_empty() {
        return String::new();
    }

    let mut sections = Vec::new();
    if !progress_lines.is_empty() {
        sections.push(format!("今日长期任务推进：\n{}", progress_lines.join("\n")));
    }
    if !active_lines.is_empty() {
        let top_active: Vec<String> = active_lines.into_iter().take(6).collect();
        sections.push(format!("当前活跃长期任务：\n{}", top_active.join("\n")));
    }

    format!("\n\n【长期任务进展与提醒】\n{}", sections.join("\n\n"))
}

pub fn build_weekly_long_term_context(
    dates: &[String],
    long_term_todos: &[LongTermTodo],
) -> String {
    if long_term_todos.is_empty() {
        return String::new();
    }

    let ref_date = dates.last().map(|s| s.as_str()).unwrap_or("");
    let first_date = dates.first().map(|s| s.as_str()).unwrap_or("");
    let is_in_week = |ts: Option<&str>| -> bool {
        let Some(s) = ts else { return false };
        let day = s.get(0..10).unwrap_or("");
        !day.is_empty() && day >= first_date && day <= ref_date
    };

    let mut lines = Vec::new();
    for lt in long_term_todos {
        let week_done_subs: Vec<&str> = lt
            .subtasks
            .iter()
            .filter(|s| s.completed && is_in_week(s.completed_at.as_deref()))
            .map(|s| s.title.as_str())
            .collect();
        let completed_this_week =
            lt.status == LongTermStatus::Completed && is_in_week(lt.completed_at.as_deref());

        let is_relevant = lt.status != LongTermStatus::Completed
            || completed_this_week
            || !week_done_subs.is_empty();
        if !is_relevant {
            continue;
        }

        let sub_summary = if lt.subtasks.is_empty() {
            format!("进度 {}%", lt.progress)
        } else {
            let done = lt.subtasks.iter().filter(|s| s.completed).count();
            format!("进度 {}% ({}/{}步骤)", lt.progress, done, lt.subtasks.len())
        };

        let week_note = if completed_this_week {
            "本周已完成".to_string()
        } else if !week_done_subs.is_empty() {
            format!(
                "本周推进 {} 个步骤（{}）",
                week_done_subs.len(),
                week_done_subs.join("；")
            )
        } else if lt.status == LongTermStatus::InProgress {
            "本周暂无子步骤打卡推进".to_string()
        } else {
            String::new()
        };

        let deadline = if lt.status == LongTermStatus::Completed {
            lt.target_date
                .as_deref()
                .map(|d| format!("原目标 {d}"))
                .unwrap_or_else(|| "无截止日".to_string())
        } else {
            format_deadline_hint(ref_date, lt.target_date.as_deref())
        };

        let mut parts = vec![sub_summary, deadline];
        if !week_note.is_empty() {
            parts.push(week_note);
        }

        lines.push(format!(
            "- [{}][优先级:{}] {} — {}",
            format_long_term_status_cn(&lt.status),
            format_priority_cn(&lt.priority),
            lt.title,
            parts.join(" | ")
        ));
    }

    if lines.is_empty() {
        return String::new();
    }

    format!("\n\n【长期任务推进快照】\n{}", lines.join("\n"))
}

pub async fn generate_daily_summary(
    config: &AiConfig,
    date: &str,
    page: &DailyPage,
    stats: &SummaryStats,
    long_term_todos: &[LongTermTodo],
) -> Result<String, String> {
    if !config.is_configured() {
        return Err("请先在设置页配置 AI 访问链接、API Key 和模型名称。".to_string());
    }

    let mut completed_lines = Vec::new();
    let mut pending_lines = Vec::new();

    for item in &page.items {
        let tags = if item.tags.is_empty() {
            String::new()
        } else {
            format!(" [标签: {}]", item.tags.join(", "))
        };
        let note = if item.note.trim().is_empty() {
            String::new()
        } else {
            format!(" — 备注: {}", item.note.trim())
        };
        let time = item
            .time_hint
            .as_deref()
            .filter(|t| !t.trim().is_empty())
            .map(|t| format!(" (时间: {t})"))
            .unwrap_or_default();
        let line = format!(
            "- [优先级:{}][来源:{}] {}{}{}{}",
            format_priority_cn(&item.priority),
            format_source_cn(&item.source),
            item.title,
            time,
            tags,
            note
        );
        if item.completed {
            completed_lines.push(line);
        } else {
            pending_lines.push(line);
        }
    }

    let completed_block = if completed_lines.is_empty() {
        "（无）".to_string()
    } else {
        completed_lines.join("\n")
    };
    let pending_block = if pending_lines.is_empty() {
        if completed_lines.is_empty() {
            "（无）".to_string()
        } else {
            "（无，全部已完成！）".to_string()
        }
    } else {
        pending_lines.join("\n")
    };

    let extra_instruction = if config.summary_prompt_extra.trim().is_empty() {
        String::new()
    } else {
        format!("\n用户个性化要求：{}", config.summary_prompt_extra.trim())
    };

    let long_term_block = build_daily_long_term_context(date, page, long_term_todos);
    let long_term_hint = if long_term_block.is_empty() {
        ""
    } else {
        "（若有长期任务推进或临期截止项，请在亮点与明日建议中顺带体现）"
    };

    let system_prompt = "你是一位专业、克制且富有洞察力的个人效率复盘教练。请根据用户当日的 TODO 执行记录与长期任务进展，用清晰简洁的中文 Markdown 输出每日总结。不要编造不存在的任务。";
    let user_prompt = format!(
        "请为 {date} 生成一份每日工作/生活复盘总结。\n\n\
         【数据概览】\n\
         - 总任务数：{}\n\
         - 已完成：{}（完成率 {:.1}%）\n\
         - 未完成：{}\n\
         - 每日固定项完成：{}/{}\n\
         - 高优先级完成：{}/{}\n\
         - 截图 AI 提取任务数：{}\n\n\
         【已完成事项】\n{completed_block}\n\n\
         【未完成事项】\n{pending_block}{long_term_block}\n\n\
         请按以下 Markdown 结构输出{long_term_hint}：\n\
         ### 今日概览\n（2-3 句话客观评价今日执行节奏与核心产出）\n\n\
         ### 核心完成亮点\n（提炼最重要的产出、固定习惯打卡与长期任务推进）\n\n\
         ### 未完成项与原因分析\n（梳理遗留任务，给出是否顺延到明日或拆解的建议）\n\n\
         ### 明日行动建议\n（给出 2-3 条具体、可执行的明日建议）{extra_instruction}",
        stats.total,
        stats.completed,
        stats.completion_rate,
        stats.pending,
        stats.fixed_completed,
        stats.fixed_total,
        stats.high_priority_completed,
        stats.high_priority_total,
        stats.ai_extracted_count
    );

    let payload = json!({
        "model": config.model.trim(),
        "messages": [
            { "role": "system", "content": system_prompt },
            { "role": "user", "content": user_prompt }
        ],
        "temperature": 0.4
    });

    send_chat_request(&config.base_url, &config.api_key, payload).await
}

pub async fn generate_weekly_summary(
    config: &AiConfig,
    week_key: &str,
    dates: &[String],
    pages: Vec<DailyPage>,
    existing_daily_summaries: Vec<SummaryRecord>,
    stats: &SummaryStats,
    long_term_todos: &[LongTermTodo],
) -> Result<String, String> {
    if !config.is_configured() {
        return Err("请先在设置页配置 AI 访问链接、API Key 和模型名称。".to_string());
    }

    let range_str = if let (Some(first), Some(last)) = (dates.first(), dates.last()) {
        format!("{first} 至 {last}")
    } else {
        week_key.to_string()
    };

    let mut day_details = Vec::new();
    for page in &pages {
        let done: Vec<String> = page
            .items
            .iter()
            .filter(|i| i.completed)
            .map(|i| format!("✓ {}", i.title))
            .collect();
        let todo: Vec<String> = page
            .items
            .iter()
            .filter(|i| !i.completed)
            .map(|i| format!("○ {}", i.title))
            .collect();
        day_details.push(format!(
            "#### {}（完成 {}/{}）\n已完成：{}\n未完成：{}",
            page.date,
            done.len(),
            page.items.len(),
            if done.is_empty() {
                "无".to_string()
            } else {
                done.join("；")
            },
            if todo.is_empty() {
                "无".to_string()
            } else {
                todo.join("；")
            }
        ));
    }

    let daily_records_block = if day_details.is_empty() {
        "（本周暂无任何任务记录）".to_string()
    } else {
        day_details.join("\n\n")
    };

    let daily_summary_notes = if existing_daily_summaries.is_empty() {
        String::new()
    } else {
        let snippets: Vec<String> = existing_daily_summaries
            .iter()
            .map(|s| format!("- {}：{}", s.period_key, s.content.chars().take(180).collect::<String>()))
            .collect();
        format!("\n\n【已有每日总结摘录】\n{}", snippets.join("\n"))
    };

    let extra_instruction = if config.summary_prompt_extra.trim().is_empty() {
        String::new()
    } else {
        format!("\n用户个性化要求：{}", config.summary_prompt_extra.trim())
    };

    let long_term_block = build_weekly_long_term_context(dates, long_term_todos);
    let long_term_section = if long_term_block.is_empty() {
        ""
    } else {
        "\n\n         ### 长期任务推进与风险提示\n（评估各长期任务的本周推进度，点出停滞、临近截止或逾期的风险，并建议下周优先拆解/推进的步骤）"
    };

    let system_prompt = "你是一位资深的个人效率与目标管理顾问。请基于用户一整周的每日 TODO 数据与长期任务进展，生成结构清晰、有洞察力的中文 Markdown 周总结。忠实于数据，不要凭空编造。";
    let user_prompt = format!(
        "请为 {week_key}（{range_str}）生成周度复盘总结。\n\n\
         【本周统计】\n\
         - 总任务数：{}\n\
         - 已完成：{}（总体完成率 {:.1}%）\n\
         - 未完成：{}\n\
         - 每日固定习惯完成：{}/{}\n\
         - 高优先级完成：{}/{}\n\
         - 通过截图 AI 提取新增任务：{}\n\n\
         【逐日任务明细】\n{daily_records_block}{daily_summary_notes}{long_term_block}\n\n\
         请按以下 Markdown 结构输出：\n\
         ### 本周总览与执行节奏\n（概括本周整体推进情况与高效/低谷日分布）\n\n\
         ### 本周关键成果\n（按主题归纳本周完成的最有价值事项）\n\n\
         ### 每日固定习惯打卡分析\n（评价固定 TODO 的坚持度与可优化点）\n\n\
         ### 积压事项与改进方向\n（识别反复推迟或未完成的任务，分析瓶颈）{long_term_section}\n\n\
         ### 下周重点建议\n（提出 3 条聚焦、可落地的下周行动计划）{extra_instruction}",
        stats.total,
        stats.completed,
        stats.completion_rate,
        stats.pending,
        stats.fixed_completed,
        stats.fixed_total,
        stats.high_priority_completed,
        stats.high_priority_total,
        stats.ai_extracted_count
    );

    let payload = json!({
        "model": config.model.trim(),
        "messages": [
            { "role": "system", "content": system_prompt },
            { "role": "user", "content": user_prompt }
        ],
        "temperature": 0.4
    });

    send_chat_request(&config.base_url, &config.api_key, payload).await
}

pub async fn extract_todos_from_image(
    config: &AiConfig,
    image_data_url: &str,
    target_date: &str,
) -> Result<ScreenshotExtractionResult, String> {
    let base_url = config.effective_vision_base_url();
    let api_key = config.effective_vision_api_key();
    let model = config.effective_vision_model();

    if base_url.is_empty() || model.is_empty() {
        return Err("请先在设置页配置支持图像识别的 AI 模型（Base URL、API Key 与模型名称）。".to_string());
    }

    let system_prompt = r#"你是一个精准的截图文字识别（OCR）与待办事项（TODO）提取助手。
用户会给你一张屏幕框选截图（可能是聊天记录、邮件、会议纪要、文档、网页通知、工单或备忘录）。
你的任务：
1. 准确识别图片中的所有关键文字内容，存入 recognized_text。
2. 用一句话概括这段截图的核心背景，存入 brief_summary。
3. 从识别内容中整理出用户需要完成的具体行动项（TODO），存入 todos 数组。
   - title：简洁明确的行动标题（动词开头，20-40字内，例如“回复张三关于接口联调的时间安排”）
   - note：补充细节、联系人、上下文或验收标准（可选）
   - priority：根据紧急/重要程度判断为 "high"、"medium" 或 "low"
   - tags：1-2个简短中文分类标签，如 ["工作","沟通"]
   - time_hint：如果原文提到了明确时间或截止点（如"今天17:00前"、"下午3点"），填入该字段，否则 null
4. 如果图片中确实没有任何需要完成的待办事项，todos 返回空数组 []。
5. 必须严格输出合法 JSON 对象，不要包含 JSON 以外的多余解释文字，格式如下：
{
  "recognized_text": "识别出的完整文字...",
  "brief_summary": "一句话概括...",
  "todos": [
    {
      "title": "待办标题",
      "note": "补充说明",
      "priority": "medium",
      "tags": ["工作"],
      "time_hint": null
    }
  ]
}"#;

    let user_text = format!(
        "请识别这张截图中的文字内容，并提取需要添加到 {target_date} TODO 清单中的具体待办事项。严格按 JSON 格式返回。"
    );

    let payload = json!({
        "model": model,
        "messages": [
            { "role": "system", "content": system_prompt },
            {
                "role": "user",
                "content": [
                    { "type": "text", "text": user_text },
                    {
                        "type": "image_url",
                        "image_url": {
                            "url": image_data_url,
                            "detail": "high"
                        }
                    }
                ]
            }
        ],
        "temperature": 0.2
    });

    let raw = send_chat_request(base_url, api_key, payload).await?;
    parse_extraction_json(&raw)
}

pub async fn breakdown_long_term_todo(
    config: &AiConfig,
    title: &str,
    note: &str,
    start_date: Option<&str>,
    target_date: Option<&str>,
    existing_subtasks: &[String],
) -> Result<LongTermBreakdownResult, String> {
    if !config.is_configured() {
        return Err("请先在设置页配置 AI 访问链接、API Key 和模型名称。".to_string());
    }
    let clean_title = title.trim();
    if clean_title.is_empty() {
        return Err("请先填写长期任务标题后再使用 AI 拆解".to_string());
    }

    let time_context = match (
        start_date.filter(|s| !s.trim().is_empty()),
        target_date.filter(|s| !s.trim().is_empty()),
    ) {
        (Some(s), Some(t)) => format!("计划时间：{s} 至 {t}"),
        (None, Some(t)) => format!("目标截止日期：{t}"),
        (Some(s), None) => format!("开始日期：{s}（暂未设固定截止日）"),
        (None, None) => "时间跨度：未指定固定日期".to_string(),
    };

    let note_context = if note.trim().is_empty() {
        "背景与验收标准：（未填写）".to_string()
    } else {
        format!("背景与验收标准：{}", note.trim())
    };

    let existing_context = if existing_subtasks.is_empty() {
        String::new()
    } else {
        let joined = existing_subtasks
            .iter()
            .map(|s| format!("- {}", s.trim()))
            .collect::<Vec<_>>()
            .join("\n");
        format!("\n已有子步骤（请勿重复，仅补充缺失或后续阶段步骤）：\n{joined}")
    };

    let system_prompt = r#"你是一位擅长项目拆解与目标落地的个人效率教练。
请将用户的长期任务拆解为 4-8 个清晰、可执行、按先后顺序推进的阶段子步骤（里程碑）。
要求：
1. 每个子步骤使用动词开头、具体可验收、字数控制在 10-32 字以内。
2. 步骤粒度适合在 1-3 天内落地推进，避免过于宏大空泛。
3. 给出 1-2 句简明扼要的节奏或避坑建议（brief_advice）。
4. 严格输出合法 JSON，不要包含额外解释文字，格式如下：
{
  "brief_advice": "推进节奏建议...",
  "subtasks": [
    "第一步具体行动",
    "第二步具体行动"
  ]
}"#;

    let user_prompt = format!(
        "长期任务标题：{clean_title}\n{note_context}\n{time_context}{existing_context}\n\n请按严格 JSON 格式输出拆解结果。"
    );

    let payload = json!({
        "model": config.model.trim(),
        "messages": [
            { "role": "system", "content": system_prompt },
            { "role": "user", "content": user_prompt }
        ],
        "temperature": 0.3
    });

    let raw = send_chat_request(&config.base_url, &config.api_key, payload).await?;
    Ok(parse_breakdown_json(&raw, existing_subtasks))
}

fn parse_breakdown_json(raw: &str, existing_subtasks: &[String]) -> LongTermBreakdownResult {
    let cleaned = strip_code_fences(raw);
    if let Ok(parsed) = serde_json::from_str::<LongTermBreakdownResult>(cleaned) {
        return sanitize_breakdown(parsed, existing_subtasks);
    }

    if let (Some(start), Some(end)) = (cleaned.find('{'), cleaned.rfind('}')) {
        if start < end {
            let slice = &cleaned[start..=end];
            if let Ok(parsed) = serde_json::from_str::<LongTermBreakdownResult>(slice) {
                return sanitize_breakdown(parsed, existing_subtasks);
            }
        }
    }

    // Graceful fallback: parse bulleted or numbered lines from plain text response
    let fallback_steps: Vec<String> = raw
        .lines()
        .map(|l| l.trim())
        .filter(|l| !l.is_empty())
        .filter_map(|line| {
            let stripped = line
                .trim_start_matches(|c: char| {
                    c.is_ascii_digit() || matches!(c, '.' | '、' | ')' | '-' | '*' | '•' | ' ')
                })
                .trim();
            if stripped.len() >= 2 && !stripped.starts_with('{') && !stripped.starts_with('}') {
                Some(stripped.to_string())
            } else {
                None
            }
        })
        .collect();

    sanitize_breakdown(
        LongTermBreakdownResult {
            brief_advice: String::new(),
            subtasks: fallback_steps,
        },
        existing_subtasks,
    )
}

fn sanitize_breakdown(
    mut res: LongTermBreakdownResult,
    existing_subtasks: &[String],
) -> LongTermBreakdownResult {
    res.brief_advice = res.brief_advice.trim().to_string();
    let existing_lower: Vec<String> = existing_subtasks
        .iter()
        .map(|s| s.trim().to_lowercase())
        .filter(|s| !s.is_empty())
        .collect();

    let mut deduped = Vec::new();
    let mut seen_lower = Vec::new();

    for step in res.subtasks {
        let cleaned = step
            .trim()
            .trim_start_matches(|c: char| matches!(c, '-' | '*' | '•' | ' '))
            .trim()
            .to_string();
        if cleaned.is_empty() {
            continue;
        }
        let lower = cleaned.to_lowercase();
        if existing_lower.contains(&lower) || seen_lower.contains(&lower) {
            continue;
        }
        seen_lower.push(lower);
        deduped.push(cleaned);
        if deduped.len() >= 12 {
            break;
        }
    }

    res.subtasks = deduped;
    res
}

fn parse_extraction_json(raw: &str) -> Result<ScreenshotExtractionResult, String> {
    let cleaned = strip_code_fences(raw);
    if let Ok(parsed) = serde_json::from_str::<ScreenshotExtractionResult>(cleaned) {
        return Ok(sanitize_extraction(parsed));
    }

    // Fallback: extract substring from first '{' to last '}'
    if let (Some(start), Some(end)) = (cleaned.find('{'), cleaned.rfind('}')) {
        if start < end {
            let slice = &cleaned[start..=end];
            if let Ok(parsed) = serde_json::from_str::<ScreenshotExtractionResult>(slice) {
                return Ok(sanitize_extraction(parsed));
            }
        }
    }

    // Graceful fallback so user still sees the AI text
    Ok(ScreenshotExtractionResult {
        recognized_text: raw.trim().to_string(),
        brief_summary: "AI 返回了非标准 JSON，已保留原始识别文本".to_string(),
        todos: Vec::new(),
    })
}

fn sanitize_extraction(mut res: ScreenshotExtractionResult) -> ScreenshotExtractionResult {
    res.todos = res
        .todos
        .into_iter()
        .filter(|t| !t.title.trim().is_empty())
        .map(|mut t| {
            t.title = t.title.trim().to_string();
            t.note = t.note.trim().to_string();
            t.tags = t
                .tags
                .into_iter()
                .map(|x| x.trim().to_string())
                .filter(|x| !x.is_empty())
                .take(4)
                .collect();
            if let Some(ref th) = t.time_hint {
                if th.trim().is_empty() {
                    t.time_hint = None;
                }
            }
            AiExtractedTodo { ..t }
        })
        .collect();
    res
}

fn strip_code_fences(s: &str) -> &str {
    let trimmed = s.trim();
    if let Some(rest) = trimmed.strip_prefix("```json") {
        rest.trim().trim_end_matches("```").trim()
    } else if let Some(rest) = trimmed.strip_prefix("```") {
        rest.trim().trim_end_matches("```").trim()
    } else {
        trimmed
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_fenced_vision_json_response() {
        let raw = r#"```json
{
  "recognized_text": "小李：请今天下午5点前把测试报告发我一下",
  "brief_summary": "小李催促发送测试报告",
  "todos": [
    {
      "title": "发送测试报告给小李",
      "note": "来自聊天截图",
      "priority": "high",
      "tags": ["工作", "沟通"],
      "time_hint": "今天17:00前"
    }
  ]
}
```"#;
        let parsed = parse_extraction_json(raw).expect("should parse");
        assert_eq!(parsed.todos.len(), 1);
        assert_eq!(parsed.todos[0].title, "发送测试报告给小李");
        assert_eq!(parsed.todos[0].priority, Priority::High);
        assert_eq!(parsed.todos[0].time_hint.as_deref(), Some("今天17:00前"));
    }

    #[test]
    fn normalizes_chat_endpoints() {
        assert_eq!(
            build_chat_endpoint("https://api.openai.com/v1/").unwrap(),
            "https://api.openai.com/v1/chat/completions"
        );
        assert_eq!(
            build_chat_endpoint("https://api.openai.com/v1/chat/completions").unwrap(),
            "https://api.openai.com/v1/chat/completions"
        );
    }

    #[test]
    fn parses_fenced_breakdown_json_and_deduplicates_existing() {
        let raw = r#"```json
{
  "brief_advice": "建议每周推进 2 个节点，留出联调缓冲。",
  "subtasks": [
    "梳理现有模块依赖",
    "设计新数据表结构",
    "完成核心接口迁移",
    "设计新数据表结构"
  ]
}
```"#;
        let existing = vec!["梳理现有模块依赖".to_string()];
        let parsed = parse_breakdown_json(raw, &existing);
        assert!(parsed.brief_advice.contains("每周推进"));
        assert_eq!(
            parsed.subtasks,
            vec!["设计新数据表结构", "完成核心接口迁移"]
        );
    }

    #[test]
    fn builds_weekly_long_term_summary_context() {
        use crate::models::LongTermSubtask;

        let dates: Vec<String> = vec![
            "2026-12-07",
            "2026-12-08",
            "2026-12-09",
            "2026-12-10",
            "2026-12-11",
            "2026-12-12",
            "2026-12-13",
        ]
        .into_iter()
        .map(String::from)
        .collect();

        let lt = LongTermTodo {
            id: "lt-1".to_string(),
            title: "完成个人知识库搭建".to_string(),
            note: String::new(),
            status: LongTermStatus::InProgress,
            priority: Priority::High,
            tags: vec!["效率".to_string()],
            start_date: Some("2026-12-01".to_string()),
            target_date: Some("2026-12-15".to_string()),
            progress: 50,
            subtasks: vec![
                LongTermSubtask {
                    id: "s1".to_string(),
                    title: "确定目录规范".to_string(),
                    completed: true,
                    created_at: "2026-12-01T10:00:00+08:00".to_string(),
                    completed_at: Some("2026-12-09T18:00:00+08:00".to_string()),
                },
                LongTermSubtask {
                    id: "s2".to_string(),
                    title: "导入历史笔记".to_string(),
                    completed: false,
                    created_at: "2026-12-01T10:00:00+08:00".to_string(),
                    completed_at: None,
                },
            ],
            order: 0,
            created_at: "2026-12-01T10:00:00+08:00".to_string(),
            updated_at: "2026-12-09T18:00:00+08:00".to_string(),
            completed_at: None,
        };

        let ctx = build_weekly_long_term_context(&dates, &[lt]);
        assert!(ctx.contains("完成个人知识库搭建"));
        assert!(ctx.contains("本周推进 1 个步骤（确定目录规范）"));
        assert!(ctx.contains("剩余 2 天，临近"));
    }

    #[test]
    fn truncates_multibyte_error_text_without_panicking() {
        let long_cn = "错误提示信息".repeat(120); // > 400 bytes & > 400 chars
        let truncated = truncate_chars(&long_cn, 400);
        assert!(truncated.ends_with("..."));
        assert_eq!(truncated.chars().count(), 403);
    }
}
