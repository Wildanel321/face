use crate::types::ReportResult;
use std::fs;
use std::path::Path;

fn escape_pdf_text(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '\\' => out.push_str("\\\\"),
            '(' => out.push_str("\\("),
            ')' => out.push_str("\\)"),
            c if c.is_ascii() && (c as u8) >= 32 => out.push(c),
            '–' | '—' => out.push('-'),
            '•' => out.push('*'),
            _ => out.push(' '),
        }
    }
    out
}

fn truncate(s: &str, max_chars: usize) -> String {
    if s.chars().count() <= max_chars {
        s.to_string()
    } else {
        let mut t: String = s.chars().take(max_chars.saturating_sub(2)).collect();
        t.push_str("..");
        t
    }
}

/// Pure-Rust zero-dependency PDF 1.4 landscape table writer.
/// Uses built-in Helvetica fonts — zero font embedding bloat, ultra-low RAM.
pub fn write_report_pdf(report: &ReportResult, file_path: &Path) -> Result<(), String> {
    if let Some(parent) = file_path.parent() {
        let _ = fs::create_dir_all(parent);
    }

    let page_w = 842.0_f32; // A4 landscape
    let page_h = 595.0_f32;
    let margin = 36.0_f32;
    let usable_w = page_w - margin * 2.0;
    let col_count = report.columns.len().max(1);
    let col_w = usable_w / col_count as f32;
    let max_chars = ((col_w - 6.0) / 4.2).floor().max(6.0) as usize;

    let summary_text = report
        .summary
        .iter()
        .map(|(k, v)| format!("{k}: {}", val_str(v)))
        .collect::<Vec<_>>()
        .join("   |   ");

    let mut pages_content: Vec<String> = Vec::new();
    let mut row_idx = 0usize;

    loop {
        let mut s = String::with_capacity(4096);
        let mut y = page_h - 32.0;

        // Dark header bar
        s.push_str("0.06 0.09 0.16 rg\n");
        s.push_str(&format!("{margin:.1} {:.1} {usable_w:.1} 40 re f\n", y - 40.0));
        s.push_str("BT /F2 13 Tf 1 1 1 rg ");
        s.push_str(&format!("1 0 0 1 {:.1} {:.1} Tm (WILDAN FACE ATTENDANCE) Tj ET\n", margin + 10.0, y - 18.0));
        s.push_str("BT /F1 9 Tf 0.65 0.72 0.82 rg ");
        s.push_str(&format!(
            "1 0 0 1 {:.1} {:.1} Tm ({}) Tj ET\n",
            margin + 10.0,
            y - 31.0,
            escape_pdf_text(&report.title)
        ));
        y -= 54.0;

        if pages_content.is_empty() {
            s.push_str("BT /F1 8.5 Tf 0.15 0.2 0.3 rg ");
            s.push_str(&format!(
                "1 0 0 1 {margin:.1} {y:.1} Tm ({}) Tj ET\n",
                escape_pdf_text(&summary_text)
            ));
            y -= 18.0;
        }

        // Table header
        s.push_str("0.11 0.31 0.85 rg\n");
        s.push_str(&format!("{margin:.1} {:.1} {usable_w:.1} 20 re f\n", y - 16.0));
        s.push_str("1 1 1 rg\n");
        for (i, col) in report.columns.iter().enumerate() {
            let x = margin + i as f32 * col_w + 4.0;
            s.push_str(&format!(
                "BT /F2 7.5 Tf 1 0 0 1 {x:.1} {:.1} Tm ({}) Tj ET\n",
                y - 10.0,
                escape_pdf_text(&truncate(&col.label, max_chars))
            ));
        }
        y -= 20.0;

        let mut rows_on_page = 0usize;
        while row_idx < report.rows.len() && y > margin + 28.0 {
            if rows_on_page % 2 == 1 {
                s.push_str("0.94 0.96 0.98 rg\n");
                s.push_str(&format!("{margin:.1} {:.1} {usable_w:.1} 16 re f\n", y - 12.0));
            }
            s.push_str("0.08 0.1 0.14 rg\n");
            let row = &report.rows[row_idx];
            for (i, col) in report.columns.iter().enumerate() {
                let x = margin + i as f32 * col_w + 4.0;
                let text = row.get(&col.key).map(val_str).unwrap_or_default();
                s.push_str(&format!(
                    "BT /F1 7.2 Tf 1 0 0 1 {x:.1} {:.1} Tm ({}) Tj ET\n",
                    y - 8.0,
                    escape_pdf_text(&truncate(&text, max_chars))
                ));
            }
            y -= 16.0;
            row_idx += 1;
            rows_on_page += 1;
        }

        if report.rows.is_empty() {
            s.push_str("BT /F1 9 Tf 0.4 0.45 0.55 rg ");
            s.push_str(&format!(
                "1 0 0 1 {margin:.1} {:.1} Tm (Tidak ada data untuk rentang filter ini.) Tj ET\n",
                y - 16.0
            ));
        }

        // Footer
        s.push_str("BT /F1 7 Tf 0.45 0.5 0.6 rg ");
        s.push_str(&format!(
            "1 0 0 1 {margin:.1} 18 Tm (Halaman {}  |  Wildan Face Attendance v1.0.0 Offline) Tj ET\n",
            pages_content.len() + 1
        ));

        pages_content.push(s);
        if row_idx >= report.rows.len() {
            break;
        }
    }

    // Assemble PDF 1.4 objects
    let mut objects: Vec<Vec<u8>> = Vec::new();
    // 1: Catalog, 2: Pages, 3: F1 Helvetica, 4: F2 Helvetica-Bold
    objects.push(b"<< /Type /Catalog /Pages 2 0 R >>".to_vec());
    let kids: Vec<String> = (0..pages_content.len())
        .map(|i| format!("{} 0 R", 5 + i * 2))
        .collect();
    objects.push(
        format!(
            "<< /Type /Pages /Kids [{}] /Count {} >>",
            kids.join(" "),
            pages_content.len()
        )
        .into_bytes(),
    );
    objects.push(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>".to_vec());
    objects.push(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>".to_vec());

    for (i, content) in pages_content.iter().enumerate() {
        let content_id = 6 + i * 2;
        objects.push(
            format!(
                "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {page_w:.0} {page_h:.0}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents {content_id} 0 R >>"
            )
            .into_bytes(),
        );
        let bytes = content.as_bytes();
        let mut stream = format!("<< /Length {} >>\nstream\n", bytes.len()).into_bytes();
        stream.extend_from_slice(bytes);
        stream.extend_from_slice(b"\nendstream");
        objects.push(stream);
    }

    let mut pdf: Vec<u8> = Vec::new();
    pdf.extend_from_slice(b"%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");
    let mut offsets: Vec<usize> = Vec::with_capacity(objects.len());
    for (idx, obj) in objects.iter().enumerate() {
        offsets.push(pdf.len());
        pdf.extend_from_slice(format!("{} 0 obj\n", idx + 1).as_bytes());
        pdf.extend_from_slice(obj);
        pdf.extend_from_slice(b"\nendobj\n");
    }

    let xref_offset = pdf.len();
    pdf.extend_from_slice(format!("xref\n0 {}\n0000000000 65535 f \n", objects.len() + 1).as_bytes());
    for off in offsets {
        pdf.extend_from_slice(format!("{off:010} 00000 n \n").as_bytes());
    }
    pdf.extend_from_slice(
        format!(
            "trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{xref_offset}\n%%EOF\n",
            objects.len() + 1
        )
        .as_bytes(),
    );

    fs::write(file_path, pdf).map_err(|e| e.to_string())
}

fn val_str(v: &serde_json::Value) -> String {
    match v {
        serde_json::Value::String(s) => s.clone(),
        serde_json::Value::Number(n) => n.to_string(),
        serde_json::Value::Bool(b) => b.to_string(),
        serde_json::Value::Null => String::new(),
        other => other.to_string(),
    }
}
