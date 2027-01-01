//! Windows PDF and image export through Microsoft Edge / WebView2 headless
//! rendering. macOS keeps the existing WKWebView + PDFKit path.

#![cfg(windows)]

use std::{
    fs,
    path::{Path, PathBuf},
    process::Command,
    time::{SystemTime, UNIX_EPOCH},
};

use image::ImageEncoder;

use crate::image_export::{ImageExportRequest, ImageExportResult, ImageFormat};
use crate::windows_integration::find_edge_executable;

pub fn write_pdf_file(
    path: &str,
    html: &str,
    paper_width_mm: f64,
    paper_height_mm: f64,
) -> Result<(), String> {
    let _ = (paper_width_mm, paper_height_mm);
    let output = Path::new(path);
    if let Some(parent) = output.parent()
        && !parent.as_os_str().is_empty()
    {
        fs::create_dir_all(parent).map_err(|error| {
            format!(
                "Could not create export directory '{}': {error}",
                parent.display()
            )
        })?;
    }
    let html_path = write_temp_html(html)?;
    let edge = find_edge_executable()
        .ok_or_else(|| "Microsoft Edge is required for PDF export on Windows".to_string())?;
    let status = Command::new(edge)
        .args([
            "--headless=new",
            "--disable-gpu",
            "--no-first-run",
            "--no-pdf-header-footer",
            "--virtual-time-budget=15000",
            &format!("--print-to-pdf={}", output.display()),
            &file_url(&html_path),
        ])
        .status()
        .map_err(|error| format!("Could not start Microsoft Edge for PDF export: {error}"))?;
    let _ = fs::remove_file(&html_path);
    if !status.success() {
        return Err(format!("Microsoft Edge PDF export failed ({status})"));
    }
    if !output.is_file() {
        return Err("Microsoft Edge did not write the PDF file".to_string());
    }
    Ok(())
}

pub fn write_image_file(request: &ImageExportRequest) -> Result<ImageExportResult, String> {
    if request.path.trim().is_empty() {
        return Err("Choose an image export path".to_string());
    }
    if request.html.trim().is_empty() {
        return Err("Image export HTML cannot be empty".to_string());
    }
    let html_path = write_temp_html(&request.html)?;
    let width = mm_to_css_pixels(request.paper_width_mm, request.scale);
    let height = mm_to_css_pixels(request.paper_height_mm, request.scale).max(1);
    let screenshot = temp_path("png");
    let edge = find_edge_executable()
        .ok_or_else(|| "Microsoft Edge is required for image export on Windows".to_string())?;
    let status = Command::new(edge)
        .args([
            "--headless=new",
            "--disable-gpu",
            "--no-first-run",
            "--hide-scrollbars",
            "--virtual-time-budget=15000",
            &format!("--window-size={width},{height}"),
            &format!("--screenshot={}", screenshot.display()),
            &file_url(&html_path),
        ])
        .status()
        .map_err(|error| format!("Could not start Microsoft Edge for image export: {error}"))?;
    let _ = fs::remove_file(&html_path);
    if !status.success() {
        let _ = fs::remove_file(&screenshot);
        return Err(format!("Microsoft Edge image export failed ({status})"));
    }
    let decoded = image::open(&screenshot)
        .map_err(|error| format!("Could not read the Edge image snapshot: {error}"))?;
    let _ = fs::remove_file(&screenshot);
    let rgba = decoded.to_rgba8();
    let (out_width, out_height) = rgba.dimensions();
    let encoded = encode_image(request, out_width, out_height, rgba.as_raw())?;
    let target = PathBuf::from(&request.path);
    if let Some(parent) = target.parent()
        && !parent.as_os_str().is_empty()
    {
        fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    fs::write(&target, encoded).map_err(|error| error.to_string())?;
    Ok(ImageExportResult {
        paths: vec![target.to_string_lossy().into_owned()],
        width: out_width,
        height: out_height,
        page_count: 1,
    })
}

fn encode_image(
    request: &ImageExportRequest,
    width: u32,
    height: u32,
    rgba: &[u8],
) -> Result<Vec<u8>, String> {
    match request.format {
        ImageFormat::Png => {
            let mut buffer = Vec::new();
            image::codecs::png::PngEncoder::new(&mut buffer)
                .write_image(rgba, width, height, image::ExtendedColorType::Rgba8)
                .map_err(|error| error.to_string())?;
            Ok(buffer)
        }
        ImageFormat::Jpeg => {
            let rgb: Vec<u8> = rgba
                .chunks_exact(4)
                .flat_map(|pixel| [pixel[0], pixel[1], pixel[2]])
                .collect();
            let mut buffer = Vec::new();
            image::codecs::jpeg::JpegEncoder::new_with_quality(&mut buffer, request.quality)
                .write_image(&rgb, width, height, image::ExtendedColorType::Rgb8)
                .map_err(|error| error.to_string())?;
            Ok(buffer)
        }
        ImageFormat::Webp => webpx::EncoderConfig::new()
            .quality(f32::from(request.quality))
            .encode_rgba(rgba, width, height, webpx::Unstoppable)
            .map_err(|error| error.to_string()),
    }
}

fn mm_to_css_pixels(mm: f64, scale: u8) -> u32 {
    let pixels = (mm * 96.0 / 25.4 * f64::from(scale.max(1))).round();
    pixels.clamp(1.0, 16_000.0) as u32
}

fn write_temp_html(html: &str) -> Result<PathBuf, String> {
    let path = temp_path("html");
    fs::write(&path, html).map_err(|error| format!("Could not stage export HTML: {error}"))?;
    Ok(path)
}

fn temp_path(extension: &str) -> PathBuf {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_nanos())
        .unwrap_or(0);
    std::env::temp_dir().join(format!(
        "markdowner-export-{}-{nanos}.{extension}",
        std::process::id()
    ))
}

fn file_url(path: &Path) -> String {
    let raw = path.to_string_lossy().replace('\\', "/");
    if raw.starts_with('/') {
        format!("file://{raw}")
    } else {
        format!("file:///{raw}")
    }
}
