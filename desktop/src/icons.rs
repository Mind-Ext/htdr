use std::io::Cursor;
use tray_icon::{BadIcon, Icon};

const TRAY_RUNNING_PNG: &[u8] = include_bytes!("../icons/tray-running.png");
const TRAY_STOPPED_PNG: &[u8] = include_bytes!("../icons/tray-stopped.png");
const TRAY_ERROR_PNG: &[u8] = include_bytes!("../icons/tray-error.png");

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TrayIconState {
    Running,
    Stopped,
    Error,
}

impl TrayIconState {
    /// Returns the embedded pre-rendered 64x64 RGBA PNG bytes generated from
    /// the unified `HTDR_LOGO_GEOMETRY` / `HTDR_STATUS_COLORS` in `src/ui/icons.ts`.
    fn png_bytes(self) -> &'static [u8] {
        match self {
            TrayIconState::Running => TRAY_RUNNING_PNG,
            TrayIconState::Stopped => TRAY_STOPPED_PNG,
            TrayIconState::Error => TRAY_ERROR_PNG,
        }
    }
}

/// Decodes the embedded pre-rendered tray PNG for `state` into tightly packed RGBA8 pixels.
pub fn decode_tray_rgba(state: TrayIconState) -> (Vec<u8>, u32, u32) {
    let mut decoder = png::Decoder::new(Cursor::new(state.png_bytes()));
    decoder.set_transformations(png::Transformations::EXPAND | png::Transformations::ALPHA);
    let mut reader = decoder
        .read_info()
        .expect("embedded tray icon PNG must be valid");
    let mut buf = vec![0u8; reader.output_buffer_size().expect("PNG buffer size")];
    let info = reader
        .next_frame(&mut buf)
        .expect("embedded tray icon PNG frame must decode");
    buf.truncate(info.buffer_size());
    (buf, info.width, info.height)
}

/// Builds a crisp 64x64 RGBA `tray_icon::Icon` from the pre-rendered unified icon assets.
pub fn build_tray_icon(state: TrayIconState) -> Result<Icon, BadIcon> {
    let (rgba, width, height) = decode_tray_rgba(state);
    Icon::from_rgba(rgba, width, height)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pixel_at(buf: &[u8], width: u32, x: u32, y: u32) -> (u8, u8, u8, u8) {
        let idx = ((y * width + x) * 4) as usize;
        (buf[idx], buf[idx + 1], buf[idx + 2], buf[idx + 3])
    }

    #[test]
    fn decodes_distinct_status_underline_colors() {
        let (running, rw, rh) = decode_tray_rgba(TrayIconState::Running);
        let (stopped, sw, sh) = decode_tray_rgba(TrayIconState::Stopped);
        let (error, ew, eh) = decode_tray_rgba(TrayIconState::Error);

        assert_eq!((rw, rh), (64, 64));
        assert_eq!((sw, sh), (64, 64));
        assert_eq!((ew, eh), (64, 64));

        // Center of underline bar in 32x32 viewBox is (16.0, 25.3) -> pixel (32, 50) in 64x64
        assert_eq!(pixel_at(&running, rw, 32, 50), (0x74, 0xb8, 0x16, 255));
        assert_eq!(pixel_at(&stopped, sw, 32, 50), (0xf5, 0x9f, 0x00, 255));
        assert_eq!(pixel_at(&error, ew, 32, 50), (0xf0, 0x3e, 0x3e, 255));

        // Corner (0, 0) outside rounded paper tile should be transparent
        assert_eq!(pixel_at(&running, rw, 0, 0).3, 0);

        // Paper background inside tile at viewBox (16, 6) -> pixel (32, 12) should be #f8f9fa
        assert_eq!(pixel_at(&running, rw, 32, 12), (0xf8, 0xf9, 0xfa, 255));

        // Glyph stem at viewBox (9.2, 10.0) -> pixel (18, 20) should be #212529
        assert_eq!(pixel_at(&running, rw, 18, 20), (0x21, 0x25, 0x29, 255));
    }
}
