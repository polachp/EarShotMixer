//! The quick controls: a small window over the tray icon (the flyout), and the same page as a widget
//! on the desktop. Both only show what the main window tells them and send back the tray menu's ids
//! (`app/src/Quick.tsx`); this file makes the windows and puts them in their place.

use tauri::{AppHandle, Emitter, LogicalSize, Manager, Monitor, PhysicalPosition, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

pub const FLYOUT: &str = "flyout";
pub const WIDGET: &str = "widget";
const WIDTH: f64 = 264.0;
/// Until the page has measured itself (`fit_quick`).
const HEIGHT: f64 = 292.0;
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
    // WebView2 refuses a window whose browser arguments differ from the main window's.
    let args = app.config().app.windows.first().and_then(|w| w.additional_browser_args.clone()).unwrap_or_default();
    WebviewWindowBuilder::new(app, label, WebviewUrl::App(format!("index.html?{label}").into()))
        .title("EarShotMixer quick controls")
        .inner_size(WIDTH, HEIGHT)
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

/// `at` and the work area are about the visible part of the window.
fn move_to(window: &WebviewWindow, monitor: &Monitor, at: (f64, f64), height: f64, margin: f64) {
    let (scale, area) = (monitor.scale_factor(), monitor.work_area());
    let area = (area.position.x as f64, area.position.y as f64, area.size.width as f64, area.size.height as f64);
    let (x, y) = inside(at, (WIDTH * scale, height * scale), area, margin * scale);
    let (left, top) = border(window.inner_position(), window.outer_position());
    let _ = window.set_position(PhysicalPosition::new((x - left).round() as i32, (y - top).round() as i32));
}

/// Centred over the tray icon, or in the corner where the tray usually is when Windows won't say.
fn over_tray(window: &WebviewWindow, height: f64) {
    let app = window.app_handle();
    let icon = app.tray_by_id(crate::TRAY).and_then(|t| t.rect().ok().flatten()).map(|r| {
        let (at, size) = (r.position.to_physical::<f64>(1.0), r.size.to_physical::<f64>(1.0));
        (at.x + size.width / 2.0, at.y)
    });
    let on = icon.and_then(|(x, y)| app.monitor_from_point(x, y).ok().flatten());
    let Some(monitor) = on.or_else(|| app.primary_monitor().ok().flatten()) else { return };
    let (x, y) = icon.unwrap_or((f64::MAX, f64::MAX));
    let scale = monitor.scale_factor();
    move_to(window, &monitor, (x - WIDTH * scale / 2.0, y - (height + MARGIN) * scale), height, MARGIN);
}

fn height(window: &WebviewWindow) -> f64 {
    window.inner_size().map_or(HEIGHT, |s| s.height as f64 / window.scale_factor().unwrap_or(1.0))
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
        over_tray(&window, height(&window));
        crate::set_shown(&window, true);
        let _ = window.set_focus();
    });
}

/// The page says how tall it is: a fault or a second row of devices takes more room.
#[tauri::command]
pub fn fit_quick(window: WebviewWindow, height: f64) {
    let _ = window.set_size(LogicalSize::new(WIDTH, height));
    if window.label() == FLYOUT {
        over_tray(&window, height);
    }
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
        move_to(&window, monitor, (corner.x as f64 + place.x * scale, corner.y as f64 + place.y * scale), HEIGHT, 0.0);
    } else if let Ok(Some(monitor)) = app.primary_monitor() {
        move_to(&window, &monitor, (f64::MAX, f64::MIN), HEIGHT, MARGIN * 2.0);
    }
    window.show().map_err(|e| e.to_string())
}

/// The widget moved. Only a drag counts, and then the pointer is on it: Windows also moves it by itself
/// when a monitor goes away, and that is not where the user wants it.
pub fn widget_moved(window: &tauri::Window, to: PhysicalPosition<i32>) {
    let (Ok(cursor), Ok(size)) = (window.cursor_position(), window.inner_size()) else { return };
    let (left, top) = border(window.inner_position(), window.outer_position());
    let (x, y) = (to.x as f64 + left, to.y as f64 + top);
    let (w, h) = (size.width as f64, size.height as f64);
    if cursor.x < x || cursor.y < y || cursor.x > x + w || cursor.y > y + h {
        return;
    }
    let Ok(Some(monitor)) = window.monitor_from_point(x + w / 2.0, y + h / 2.0) else { return };
    let Some(name) = monitor.name() else { return };
    let (corner, scale) = (monitor.position(), monitor.scale_factor());
    let _ = window.app_handle().emit("widget-moved", Place { monitor: name.clone(), x: (x - corner.x as f64) / scale, y: (y - corner.y as f64) / scale });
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
    }
}
