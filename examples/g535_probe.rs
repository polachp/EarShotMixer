//! Asks a Logitech G535's USB receiver for the battery every 2 s and prints every byte that comes back.
//! Read only: `11 ff 05 0d` is the battery request HeadsetControl documents. `cargo run --example g535_probe -- 300`
use std::time::{Duration, Instant};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let seconds = std::env::args().nth(1).and_then(|s| s.parse().ok()).unwrap_or(10);
    let api = hidapi::HidApi::new()?;
    let mut links = vec![];
    for d in api.device_list().filter(|d| d.vendor_id() == 0x046d && d.product_id() == 0x0ac4) {
        let path = d.path().to_string_lossy().to_lowercase();
        let col = path.split('#').nth(1).unwrap_or("?").to_string();
        let opened = api.open_path(d.path());
        println!("{col} usage {:04x}:{:04x} {}", d.usage_page(), d.usage(), if opened.is_ok() { "open" } else { "cannot open" });
        if let Ok(link) = opened {
            links.push((col, link));
        }
    }
    let start = Instant::now();
    let mut asked: Option<Instant> = None;
    let mut buf = [0u8; 64];
    while start.elapsed() < Duration::from_secs(seconds) {
        if asked.is_none_or(|at| at.elapsed() >= Duration::from_secs(2)) {
            asked = Some(Instant::now());
            let mut request = [0u8; 20];
            request[..4].copy_from_slice(&[0x11, 0xff, 0x05, 0x0d]);
            for (col, link) in links.iter().filter(|(col, _)| col.contains("col02")) {
                if let Err(e) = link.write(&request) {
                    println!("{:6.1} {col} write failed: {e}", start.elapsed().as_secs_f32());
                }
            }
        }
        for (col, link) in &links {
            let n = link.read_timeout(&mut buf, 50)?;
            if n > 0 {
                let hex: Vec<String> = buf[..n].iter().map(|b| format!("{b:02x}")).collect();
                println!("{:6.1} {} {}", start.elapsed().as_secs_f32(), &col[col.len() - 5..], hex.join(" "));
            }
        }
    }
    Ok(())
}
