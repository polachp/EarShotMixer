//! The quick controls: a small window over the tray icon (the flyout), and the same page as a widget
//! on the desktop. Both only show what the main window tells them and send back the tray menu's ids
//! (`app/src/Quick.tsx`); this file makes the windows and puts them in their place.

use std::sync::atomic::{AtomicBool, Ordering::Relaxed};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Monitor, PhysicalPosition, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

pub const FLYOUT: &str = "flyout";
pub const WIDGET: &str = "widget";
/// Logical sizes until the page has measured itself (`fit_quick`).
const FLYOUT_SIZE: (f64, f64) = (150.0, 148.0);
const WIDGET_SIZE: (f64, f64) = (120.0, 67.0);
const MARGIN: f64 = 12.0;

/// Where the widget was left on one monitor: from the monitor's corner, in pixels at 100 % scaling.
#[derive(Clone, serde::Serialize, serde::Deserialize)]
pub struct Place {
    monitor: String,
    x: f64,
    y: f64,
}

/// Not from the main thread: building a webview there deadlocks on Windows.
fn build(app: &AppHandle, label: &str) -> tauri::Result<WebviewWindow> {
    let flyout = label == FLYOUT;
    let (width, height) = if flyout { FLYOUT_SIZE } else { WIDGET_SIZE };
    // WebView2 refuses a window whose browser arguments differ from the main window's.
    let args = app.config().app.windows.first().and_then(|w| w.additional_browser_args.clone()).unwrap_or_default();
    WebviewWindowBuilder::new(app, label, WebviewUrl::App(format!("index.html?{label}").into()))
        .title("EarShotMixer quick controls")
        .inner_size(width, height)
        .decorations(false)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .skip_taskbar(true)
        .always_on_top(flyout)
        .always_on_bottom(!flyout)
        .focused(flyout)
        .visible(false)
        .theme(Some(tauri::Theme::Dark))
        .background_color(tauri::window::Color(0x17, 0x18, 0x1b, 0xff))
        .additional_browser_args(&args)
        .build()
}

/// The nearest spot to `at` where the whole window is on the work area. Physical pixels.
fn inside(at: (f64, f64), size: (f64, f64), area: (f64, f64, f64, f64), margin: f64) -> (f64, f64) {
    let (x, y, w, h) = area;
    ((at.0).min(x + w - size.0 - margin).max(x + margin), (at.1).min(y + h - size.1 - margin).max(y + margin))
}

/// Windows keeps an invisible border around the window, for its shadow: how far the visible part is from the corner.
fn border(inner: tauri::Result<PhysicalPosition<i32>>, outer: tauri::Result<PhysicalPosition<i32>>) -> (f64, f64) {
    match (inner, outer) {
        (Ok(inner), Ok(outer)) => ((inner.x - outer.x) as f64, (inner.y - outer.y) as f64),
        _ => (0.0, 0.0),
    }
}

/// Puts the visible part of the window at `at`, or as near to it as the monitor's work area allows. Says where.
/// Physical pixels, but for the margin.
fn move_to(window: &WebviewWindow, monitor: &Monitor, at: (f64, f64), margin: f64) -> Option<(f64, f64)> {
    let (scale, area) = (monitor.scale_factor(), monitor.work_area());
    let size = window.inner_size().ok()?.to_logical::<f64>(window.scale_factor().ok()?);
    let area = (area.position.x as f64, area.position.y as f64, area.size.width as f64, area.size.height as f64);
    let (x, y) = inside(at, (size.width * scale, size.height * scale), area, margin * scale);
    let (left, top) = border(window.inner_position(), window.outer_position());
    let to = PhysicalPosition::new((x - left).round() as i32, (y - top).round() as i32);
    if window.outer_position().ok()? != to {
        let _ = window.set_position(to);
    }
    Some((x, y))
}

/// Centred over the tray icon, or in the corner where the tray usually is when Windows won't say.
fn over_tray(window: &WebviewWindow) {
    let app = window.app_handle();
    let icon = app.tray_by_id(crate::TRAY).and_then(|t| t.rect().ok().flatten()).map(|r| {
        let (at, size) = (r.position.to_physical::<f64>(1.0), r.size.to_physical::<f64>(1.0));
        (at.x + size.width / 2.0, at.y)
    });
    let on = icon.and_then(|(x, y)| app.monitor_from_point(x, y).ok().flatten());
    let Some(monitor) = on.or_else(|| app.primary_monitor().ok().flatten()) else { return };
    let (Ok(size), Ok(scale)) = (window.inner_size(), window.scale_factor()) else { return };
    let size = size.to_logical::<f64>(scale);
    let (x, y) = icon.unwrap_or((f64::MAX, f64::MAX));
    let scale = monitor.scale_factor();
    move_to(window, &monitor, (x - size.width * scale / 2.0, y - (size.height + MARGIN) * scale), MARGIN);
}

/// Brings the widget back when part of it is off the screen: a monitor went away, or its resolution or the
/// taskbar changed. Windows doesn't tell us about all of those, so `follow_engine` asks every second.
pub fn keep_on_screen(app: &AppHandle) {
    let Some(window) = app.get_webview_window(WIDGET) else { return };
    if let (Ok(at), Ok(Some(monitor))) = (window.inner_position(), window.current_monitor()) {
        move_to(&window, &monitor, (at.x as f64, at.y as f64), 0.0);
    }
}

/// When the flyout last lost the focus and closed. A right-click on the tray icon while it is open closes it
/// that way first, and must not open it again.
static CLOSED: Mutex<Option<Instant>> = Mutex::new(None);
/// The "More" menu is open over the flyout, which must stay under it.
static MENU_OPEN: AtomicBool = AtomicBool::new(false);

/// The flyout lost the focus: a click elsewhere, usually.
pub fn blurred(app: &AppHandle) {
    if !MENU_OPEN.load(Relaxed) {
        *CLOSED.lock().unwrap() = Some(Instant::now());
        crate::hide_flyout(app);
    }
}

/// A right-click on the tray icon.
pub fn tray_clicked(app: &AppHandle) {
    if CLOSED.lock().unwrap().is_none_or(|t| t.elapsed() > Duration::from_millis(400)) {
        toggle(app);
    }
}

/// Opens the flyout, or closes it when it is open.
pub fn toggle(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        let window = match app.get_webview_window(FLYOUT) {
            Some(open) if open.is_visible().unwrap_or(false) => return crate::set_shown(&open, false),
            Some(hidden) => hidden,
            None => match build(&app, FLYOUT) {
                Ok(new) => new,
                Err(e) => return log::warn!("quick controls: {e}"),
            },
        };
        let _ = app.emit("tray", "hello"); // the UI looks at the devices again and says what is so now
        over_tray(&window);
        crate::set_shown(&window, true);
        let _ = window.set_focus();
    });
}

/// The page says how large it is: a fault, a second row of devices or one more of them takes more room.
#[tauri::command]
pub fn fit_quick(window: WebviewWindow, width: f64, height: f64) {
    let _ = window.set_size(LogicalSize::new(width, height));
    if window.label() == FLYOUT {
        over_tray(&window);
    } else {
        keep_on_screen(window.app_handle());
    }
}

/// The "More" menu under the flyout's button, at `x`, `y` in the window: what the flyout itself doesn't show, Quit
/// included. Async, because the menu holds the main thread until it closes and that must not be inside a call
/// from the webview. The flyout goes with it, as a menu does.
#[tauri::command(async)]
pub fn quick_menu(window: WebviewWindow, items: State<crate::TrayItems>, x: f64, y: f64) -> Result<(), String> {
    let menu = crate::tray_menu(&window, &items.0.lock().unwrap()).map_err(|e| e.to_string())?;
    MENU_OPEN.store(true, Relaxed);
    let shown = window.popup_menu_at(&menu, LogicalPosition::new(x, y));
    MENU_OPEN.store(false, Relaxed);
    crate::hide_flyout(window.app_handle());
    shown.map_err(|e| e.to_string())
}

#[tauri::command]
pub fn open_app(app: AppHandle) {
    crate::show_main(&app);
}

/// Puts the widget on the desktop or takes it away. `places`: where it was left, the latest last. It goes
/// to the latest one whose monitor is there, or the main monitor's top right corner.
#[tauri::command(async)]
pub fn set_widget(app: AppHandle, on: bool, places: Vec<Place>) -> Result<(), String> {
    let open = app.get_webview_window(WIDGET);
    if !on {
        return open.map_or(Ok(()), |w| w.destroy().map_err(|e| e.to_string()));
    }
    if open.is_some() {
        return Ok(());
    }
    let window = build(&app, WIDGET).map_err(|e| {
        log::warn!("desktop widget: {e}");
        e.to_string()
    })?;
    let monitors = app.available_monitors().unwrap_or_default();
    let left = places.iter().rev().find_map(|p| monitors.iter().find(|m| m.name() == Some(&p.monitor)).map(|m| (m, p)));
    if let Some((monitor, place)) = left {
        let (corner, scale) = (monitor.position(), monitor.scale_factor());
        move_to(&window, monitor, (corner.x as f64 + place.x * scale, corner.y as f64 + place.y * scale), 0.0);
    } else if let Ok(Some(monitor)) = app.primary_monitor() {
        move_to(&window, &monitor, (f64::MAX, f64::MIN), MARGIN * 2.0);
    }
    window.show().map_err(|e| e.to_string())
}

/// The widget moved. It stays whole on the monitor the pointer is on, and that is its place there from now on.
/// Only a drag counts, and then the pointer is on it: when Windows moves it (a monitor went away), that is not
/// where the user wants it, and `keep_on_screen` sees to the rest.
pub fn widget_moved(app: &AppHandle, to: PhysicalPosition<i32>) {
    let Some(window) = app.get_webview_window(WIDGET) else { return };
    let (Ok(cursor), Ok(size)) = (window.cursor_position(), window.inner_size()) else { return };
    let (left, top) = border(window.inner_position(), window.outer_position());
    let (x, y) = (to.x as f64 + left, to.y as f64 + top);
    if cursor.x < x || cursor.y < y || cursor.x > x + size.width as f64 || cursor.y > y + size.height as f64 {
        return;
    }
    let Ok(Some(monitor)) = window.monitor_from_point(cursor.x, cursor.y) else { return };
    let Some((x, y)) = move_to(&window, &monitor, (x, y), 0.0) else { return };
    let Some(name) = monitor.name() else { return };
    let (corner, scale) = (monitor.position(), monitor.scale_factor());
    let _ = app.emit("widget-moved", Place { monitor: name.clone(), x: (x - corner.x as f64) / scale, y: (y - corner.y as f64) / scale });
}

#[cfg(test)]
mod tests {
    use super::inside;

    #[test]
    fn the_window_stays_on_the_work_area() {
        let (size, screen) = ((264.0, 250.0), (0.0, 0.0, 1920.0, 1032.0));
        assert_eq!(inside((1500.0, 770.0), size, screen, 12.0), (1500.0, 770.0), "over the icon");
        assert_eq!(inside((1800.0, 900.0), size, screen, 12.0), (1644.0, 770.0), "an icon by the corner");
        assert_eq!(inside((1500.0, -240.0), size, (0.0, 48.0, 1920.0, 1032.0), 12.0), (1500.0, 60.0), "a taskbar on top");
        assert_eq!(inside((-3000.0, 100.0), size, (-1920.0, 0.0, 1920.0, 1080.0), 0.0), (-1920.0, 100.0), "a monitor on the left");
        assert_eq!(inside((f64::MAX, f64::MIN), size, screen, 24.0), (1632.0, 24.0), "the widget's first place");
        let widget = (176.0, 66.0);
        assert_eq!(inside((1850.0, 1000.0), widget, screen, 0.0), (1744.0, 966.0), "dragged over the corner");
        assert_eq!(inside((3000.0, 500.0), widget, (0.0, 0.0, 1280.0, 672.0), 0.0), (1104.0, 500.0), "the resolution went down");
    }
}
