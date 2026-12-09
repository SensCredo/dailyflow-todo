use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use image::imageops::FilterType;
use image::{DynamicImage, ImageFormat, RgbaImage};
use serde::{Deserialize, Serialize};
use std::io::Cursor;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindowBuilder};
use xcap::Monitor;

pub struct PendingCapture {
    pub image: RgbaImage,
    pub preview_data_url: String,
    pub width: u32,
    pub height: u32,
    pub scale_factor: f32,
}

#[derive(Default)]
pub struct CaptureState {
    pub pending: Mutex<Option<PendingCapture>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CaptureSessionPayload {
    pub image_data_url: String,
    pub image_width: u32,
    pub image_height: u32,
    pub scale_factor: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CroppedImageEvent {
    pub image_data_url: String,
    pub width: u32,
    pub height: u32,
}

#[cfg(windows)]
fn get_cursor_position() -> Option<(i32, i32)> {
    use windows_sys::Win32::Foundation::POINT;
    use windows_sys::Win32::UI::WindowsAndMessaging::GetCursorPos;
    let mut pt = POINT { x: 0, y: 0 };
    let ok = unsafe { GetCursorPos(&mut pt) };
    if ok != 0 {
        Some((pt.x, pt.y))
    } else {
        None
    }
}

#[cfg(not(windows))]
fn get_cursor_position() -> Option<(i32, i32)> {
    None
}

fn find_target_monitor() -> Result<Monitor, String> {
    if let Some((cx, cy)) = get_cursor_position() {
        if let Ok(m) = Monitor::from_point(cx, cy) {
            return Ok(m);
        }
    }
    let monitors = Monitor::all().map_err(|e| format!("获取显示器信息失败: {e}"))?;
    if let Some(primary) = monitors.iter().find(|m| m.is_primary().unwrap_or(false)) {
        return Ok(primary.clone());
    }
    monitors
        .into_iter()
        .next()
        .ok_or_else(|| "未检测到可用显示器".to_string())
}

fn encode_jpeg_data_url(img: &RgbaImage, quality: u8) -> Result<String, String> {
    let rgb = DynamicImage::ImageRgba8(img.clone()).to_rgb8();
    let mut buf = Cursor::new(Vec::new());
    let mut encoder = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut buf, quality);
    encoder
        .encode_image(&rgb)
        .map_err(|e| format!("编码屏幕预览图失败: {e}"))?;
    Ok(format!("data:image/jpeg;base64,{}", BASE64.encode(buf.into_inner())))
}

pub fn encode_png_data_url(img: &DynamicImage) -> Result<String, String> {
    let mut buf = Cursor::new(Vec::new());
    img.write_to(&mut buf, ImageFormat::Png)
        .map_err(|e| format!("编码 PNG 图像失败: {e}"))?;
    Ok(format!("data:image/png;base64,{}", BASE64.encode(buf.into_inner())))
}

pub fn start_screenshot_overlay(app: &AppHandle) -> Result<(), String> {
    // If an overlay is already open, close it first so we don't capture the overlay itself
    if let Some(existing) = app.get_webview_window("screenshot") {
        let _ = existing.destroy();
        std::thread::sleep(std::time::Duration::from_millis(80));
    }

    let monitor = find_target_monitor()?;
    let mon_x = monitor.x().unwrap_or(0);
    let mon_y = monitor.y().unwrap_or(0);
    let mon_w = monitor.width().unwrap_or(1920);
    let mon_h = monitor.height().unwrap_or(1080);
    let scale = monitor.scale_factor().unwrap_or(1.0);

    let captured = monitor
        .capture_image()
        .map_err(|e| format!("截取屏幕失败: {e}"))?;

    let img_w = captured.width();
    let img_h = captured.height();
    let preview_data_url = encode_jpeg_data_url(&captured, 92)?;

    {
        let capture_state = app.state::<CaptureState>();
        let mut guard = capture_state
            .pending
            .lock()
            .map_err(|e| format!("锁定截图状态失败: {e}"))?;
        *guard = Some(PendingCapture {
            image: captured,
            preview_data_url,
            width: img_w,
            height: img_h,
            scale_factor: scale,
        });
    }

    let overlay = WebviewWindowBuilder::new(
        app,
        "screenshot",
        WebviewUrl::App("screenshot.html".into()),
    )
    .title("DailyFlow 截图框选")
    .decorations(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .resizable(false)
    .shadow(false)
    .visible(false)
    .build()
    .map_err(|e| format!("创建截图窗口失败: {e}"))?;

    let _ = overlay.set_position(PhysicalPosition::new(mon_x, mon_y));
    let _ = overlay.set_size(PhysicalSize::new(mon_w, mon_h));
    let _ = overlay.show();
    let _ = overlay.set_focus();

    Ok(())
}

pub fn crop_pending_capture(
    app: &AppHandle,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    viewport_width: f64,
    viewport_height: f64,
) -> Result<CroppedImageEvent, String> {
    let pending = {
        let capture_state = app.state::<CaptureState>();
        let mut guard = capture_state
            .pending
            .lock()
            .map_err(|e| format!("锁定截图状态失败: {e}"))?;
        guard
            .take()
            .ok_or_else(|| "当前没有待处理的截图会话".to_string())?
    };

    if let Some(win) = app.get_webview_window("screenshot") {
        let _ = win.destroy();
    }

    if viewport_width <= 0.0 || viewport_height <= 0.0 || width < 4.0 || height < 4.0 {
        return Err("选区过小，请重新框选".to_string());
    }

    let ratio_x = pending.width as f64 / viewport_width;
    let ratio_y = pending.height as f64 / viewport_height;

    let px = (x * ratio_x).round().max(0.0) as u32;
    let py = (y * ratio_y).round().max(0.0) as u32;
    let pw = (width * ratio_x)
        .round()
        .max(1.0)
        .min((pending.width.saturating_sub(px)) as f64) as u32;
    let ph = (height * ratio_y)
        .round()
        .max(1.0)
        .min((pending.height.saturating_sub(py)) as f64) as u32;

    if pw < 4 || ph < 4 {
        return Err("裁剪区域无效，请重新框选".to_string());
    }

    let cropped = DynamicImage::ImageRgba8(pending.image).crop_imm(px, py, pw, ph);

    // Keep text sharp while preventing overly huge API payloads
    let max_dim = 1920u32;
    let final_img = if cropped.width() > max_dim || cropped.height() > max_dim {
        cropped.resize(max_dim, max_dim, FilterType::Lanczos3)
    } else {
        cropped
    };

    let out_w = final_img.width();
    let out_h = final_img.height();
    let data_url = encode_png_data_url(&final_img)?;

    Ok(CroppedImageEvent {
        image_data_url: data_url,
        width: out_w,
        height: out_h,
    })
}

pub fn bring_main_window_to_front(app: &AppHandle) {
    if let Some(main_win) = app.get_webview_window("main") {
        let _ = main_win.unminimize();
        let _ = main_win.show();
        let _ = main_win.set_focus();
    }
}

pub fn emit_to_main<T: Serialize + Clone>(app: &AppHandle, event: &str, payload: T) {
    if let Some(main_win) = app.get_webview_window("main") {
        let _ = main_win.emit(event, payload);
    } else {
        let _ = app.emit(event, payload);
    }
}
