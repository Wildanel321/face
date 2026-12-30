import fs from 'node:fs';
import path from 'node:path';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import type { ReportFilter, ReportResult } from '../../shared/types';
import { STATUS_LABELS } from '../../shared/i18n';
import type { Repositories } from '../db/repositories';

export class ExportService {
  constructor(private repos: Repositories) {}

  buildReport(filter: ReportFilter): ReportResult {
    const generatedAt = new Date().toISOString();
    const { type, startDate, endDate, employeeId, department } = filter;

    const titles: Record<ReportFilter['type'], string> = {
      daily: 'Laporan Absensi Harian',
      weekly: 'Laporan Absensi Mingguan',
      monthly: 'Laporan Absensi Bulanan',
      employee: 'Laporan Absensi Per Karyawan',
      department: 'Laporan Absensi Per Departemen',
      late: 'Laporan Keterlambatan',
      absence: 'Laporan Ketidakhadiran',
      leave: 'Laporan Cuti & Izin',
    };

    if (type === 'leave') {
      const leaves = this.repos.listLeaveRequests({
        startDate,
        endDate,
        employeeId: employeeId ?? undefined,
      }).filter((l) => (!department ? true : l.department === department));

      return {
        type,
        title: titles[type],
        generatedAt,
        columns: [
          { key: 'employeeCode', label: 'NIP / Kode' },
          { key: 'fullName', label: 'Nama Karyawan' },
          { key: 'department', label: 'Departemen' },
          { key: 'leaveType', label: 'Jenis Cuti' },
          { key: 'startDate', label: 'Tanggal Mulai' },
          { key: 'endDate', label: 'Tanggal Selesai' },
          { key: 'reason', label: 'Alasan' },
          { key: 'approvalStatus', label: 'Status' },
        ],
        rows: leaves.map((l) => ({
          employeeCode: l.employeeCode,
          fullName: l.fullName,
          department: l.department,
          leaveType: l.leaveType,
          startDate: l.startDate,
          endDate: l.endDate,
          reason: l.reason,
          approvalStatus: l.approvalStatus,
        })),
        summary: {
          TotalPengajuan: leaves.length,
          Disetujui: leaves.filter((l) => l.approvalStatus === 'APPROVED').length,
          Menunggu: leaves.filter((l) => l.approvalStatus === 'PENDING').length,
        },
      };
    }

    if (type === 'department') {
      const records = this.repos.listAttendance({
        startDate,
        endDate,
        department: department ?? undefined,
      });
      const map = new Map<string, { present: number; late: number; absent: number; leave: number; totalLateMin: number }>();
      for (const r of records) {
        const cur = map.get(r.department) ?? { present: 0, late: 0, absent: 0, leave: 0, totalLateMin: 0 };
        if (r.status === 'PRESENT') cur.present++;
        else if (r.status === 'LATE') {
          cur.late++;
          cur.totalLateMin += r.lateMinutes;
        } else if (r.status === 'ABSENT') cur.absent++;
        else if (r.status === 'LEAVE' || r.status === 'SICK') cur.leave++;
        map.set(r.department, cur);
      }
      const rows = Array.from(map.entries()).map(([dept, stats]) => ({
        department: dept,
        present: stats.present,
        late: stats.late,
        absent: stats.absent,
        leave: stats.leave,
        totalLateMinutes: stats.totalLateMin,
        totalRecords: stats.present + stats.late + stats.absent + stats.leave,
      }));
      return {
        type,
        title: titles[type],
        generatedAt,
        columns: [
          { key: 'department', label: 'Departemen' },
          { key: 'present', label: 'Hadir' },
          { key: 'late', label: 'Terlambat' },
          { key: 'absent', label: 'Tidak Hadir' },
          { key: 'leave', label: 'Cuti/Sakit' },
          { key: 'totalLateMinutes', label: 'Total Menit Terlambat' },
          { key: 'totalRecords', label: 'Total Data' },
        ],
        rows,
        summary: {
          Periode: `${startDate} s.d. ${endDate}`,
          TotalDepartemen: rows.length,
        },
      };
    }

    let records = this.repos.listAttendance({
      startDate,
      endDate,
      employeeId: employeeId ?? undefined,
      department: department ?? undefined,
    });
    if (type === 'late') records = records.filter((r) => r.status === 'LATE');
    if (type === 'absence') records = records.filter((r) => r.status === 'ABSENT');

    return {
      type,
      title: titles[type],
      generatedAt,
      columns: [
        { key: 'workDate', label: 'Tanggal' },
        { key: 'employeeCode', label: 'NIP / Kode' },
        { key: 'fullName', label: 'Nama Karyawan' },
        { key: 'department', label: 'Departemen' },
        { key: 'checkIn', label: 'Masuk' },
        { key: 'checkOut', label: 'Pulang' },
        { key: 'status', label: 'Status' },
        { key: 'lateMinutes', label: 'Terlambat (mnt)' },
        { key: 'method', label: 'Metode' },
      ],
      rows: records.map((r) => ({
        workDate: r.workDate,
        employeeCode: r.employeeCode,
        fullName: r.fullName,
        department: r.department,
        checkIn: r.checkIn ?? '-',
        checkOut: r.checkOut ?? '-',
        status: STATUS_LABELS.id[r.status] ?? r.status,
        lateMinutes: r.lateMinutes,
        method: r.verificationMethod,
      })),
      summary: {
        Periode: `${startDate} s.d. ${endDate}`,
        TotalBaris: records.length,
        Hadir: records.filter((r) => r.status === 'PRESENT').length,
        Terlambat: records.filter((r) => r.status === 'LATE').length,
      },
    };
  }

  exportCSV(report: ReportResult, filePath: string): string {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const escape = (v: unknown): string => {
      const s = String(v ?? '');
      // Guard against CSV formula injection in Excel
      const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
      return `"${safe.replace(/"/g, '""')}"`;
    };
    const header = report.columns.map((c) => escape(c.label)).join(',');
    const lines = report.rows.map((row) => report.columns.map((c) => escape(row[c.key])).join(','));
    const bom = '\uFEFF'; // UTF-8 BOM for clean Excel opening
    fs.writeFileSync(filePath, bom + [header, ...lines].join('\r\n'), 'utf8');
    return filePath;
  }

  async exportXLSX(report: ReportResult, filePath: string): Promise<string> {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Wildan Face Attendance';
    wb.created = new Date();
    const sheet = wb.addWorksheet('Laporan');

    sheet.mergeCells(1, 1, 1, report.columns.length);
    const titleCell = sheet.getCell(1, 1);
    titleCell.value = `WILDAN FACE ATTENDANCE — ${report.title}`;
    titleCell.font = { size: 14, bold: true, color: { argb: 'FFFFFFFF' } };
    titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
    titleCell.alignment = { vertical: 'middle', horizontal: 'left' };
    sheet.getRow(1).height = 28;

    sheet.mergeCells(2, 1, 2, report.columns.length);
    const metaCell = sheet.getCell(2, 1);
    metaCell.value = Object.entries(report.summary)
      .map(([k, v]) => `${k}: ${v}`)
      .join('   |   ');
    metaCell.font = { size: 10, italic: true, color: { argb: 'FF334155' } };
    sheet.getRow(2).height = 20;

    const headerRow = sheet.addRow(report.columns.map((c) => c.label));
    headerRow.eachCell((cell) => {
      cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1D4ED8' } };
      cell.alignment = { vertical: 'middle', horizontal: 'center' };
      cell.border = {
        top: { style: 'thin' },
        left: { style: 'thin' },
        bottom: { style: 'thin' },
        right: { style: 'thin' },
      };
    });

    for (const row of report.rows) {
      const dataRow = sheet.addRow(report.columns.map((c) => row[c.key] ?? ''));
      dataRow.eachCell((cell) => {
        cell.border = {
          top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          right: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        };
      });
    }

    report.columns.forEach((_, idx) => {
      const col = sheet.getColumn(idx + 1);
      col.width = Math.max(14, Math.min(34, report.columns[idx].label.length + 8));
    });

    await wb.xlsx.writeFile(filePath);
    return filePath;
  }

  async exportPDF(report: ReportResult, filePath: string): Promise<string> {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    return new Promise<string>((resolve, reject) => {
      const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 36 });
      const stream = fs.createWriteStream(filePath);
      doc.pipe(stream);

      // Header bar
      doc.rect(36, 32, doc.page.width - 72, 42).fill('#0F172A');
      doc.fillColor('#FFFFFF').fontSize(15).font('Helvetica-Bold').text('WILDAN FACE ATTENDANCE', 48, 42);
      doc.fillColor('#94A3B8').fontSize(10).font('Helvetica').text(report.title, 48, 59);
      doc
        .fillColor('#CBD5E1')
        .fontSize(8)
        .text(`Dicetak: ${new Date(report.generatedAt).toLocaleString('id-ID')}`, doc.page.width - 230, 50, {
          width: 180,
          align: 'right',
        });

      let y = 90;
      const summaryText = Object.entries(report.summary)
        .map(([k, v]) => `${k}: ${v}`)
        .join('   •   ');
      doc.fillColor('#1E293B').fontSize(9).font('Helvetica').text(summaryText, 36, y);
      y += 22;

      const usableW = doc.page.width - 72;
      const colW = usableW / report.columns.length;

      const drawHeader = () => {
        doc.rect(36, y, usableW, 20).fill('#1D4ED8');
        doc.fillColor('#FFFFFF').fontSize(8).font('Helvetica-Bold');
        report.columns.forEach((col, i) => {
          doc.text(col.label, 40 + i * colW, y + 6, { width: colW - 8, ellipsis: true });
        });
        y += 22;
      };

      drawHeader();

      doc.font('Helvetica').fontSize(7.5);
      report.rows.forEach((row, rIdx) => {
        if (y > doc.page.height - 56) {
          doc.addPage({ size: 'A4', layout: 'landscape', margin: 36 });
          y = 36;
          drawHeader();
          doc.font('Helvetica').fontSize(7.5);
        }
        if (rIdx % 2 === 1) {
          doc.rect(36, y - 2, usableW, 17).fill('#F1F5F9');
        }
        doc.fillColor('#0F172A');
        report.columns.forEach((col, i) => {
          doc.text(String(row[col.key] ?? ''), 40 + i * colW, y + 2, { width: colW - 8, ellipsis: true });
        });
        y += 17;
      });

      if (report.rows.length === 0) {
        doc.fillColor('#64748B').fontSize(9).text('Tidak ada data untuk rentang filter ini.', 36, y + 12);
      }

      doc.end();
      stream.on('finish', () => resolve(filePath));
      stream.on('error', reject);
    });
  }
}
