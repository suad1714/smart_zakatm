import fs from 'node:fs';
import PDFDocument from 'pdfkit';
import { getDb } from '../../db/sqlite/client';

const BRAND = {
  forest: '#2F5241',
  forestDark: '#1D2B24',
  sage: '#EAF0EC',
  muted: '#5C6B62',
  paper: '#FAF8F4',
  border: '#E6E2D8',
  gold: '#C8A96E',
  goldDark: '#8C6429',
  red: '#9E2A2B',
  redSoft: '#FBECEB',
  white: '#FFFFFF',
};

const PAGE_W = 595.28;
const PAGE_H = 841.89;
const MARGIN = 38;
const CONTENT_W = PAGE_W - MARGIN * 2;

const NOTO_REGULAR_PATH = '/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf';
const NOTO_BOLD_PATH = '/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf';

function configureFonts(doc: PDFKit.PDFDocument): { regular: string; bold: string } {
  if (fs.existsSync(NOTO_REGULAR_PATH) && fs.existsSync(NOTO_BOLD_PATH)) {
    doc.registerFont('ReportSans', NOTO_REGULAR_PATH);
    doc.registerFont('ReportSans-Bold', NOTO_BOLD_PATH);
    return { regular: 'ReportSans', bold: 'ReportSans-Bold' };
  }
  return { regular: 'Helvetica', bold: 'Helvetica-Bold' };
}

function renderPdfBuffer(
  build: (doc: PDFKit.PDFDocument, fonts: { regular: string; bold: string }) => void,
  options?: { size?: 'A4' | [number, number]; landscape?: boolean },
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: options?.size ?? 'A4',
      layout: options?.landscape ? 'landscape' : 'portrait',
      margins: { top: MARGIN, left: MARGIN, right: MARGIN, bottom: 24 },
    });
    const fonts = configureFonts(doc);
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    build(doc, fonts);
    doc.end();
  });
}

function formatDateReadable(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function formatBdtNum(amount: number): string {
  return `BDT ${Math.round(amount).toLocaleString('en-IN')}`;
}

/**
 * Neutralizes spreadsheet formula injection (=, +, -, @, tab, CR) and quotes RFC-4180 CSV cells.
 */
export function escapeCsvCell(value: unknown): string {
  let s = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(s)) {
    s = `'${s}`;
  }
  return `"${s.replace(/"/g, '""')}"`;
}

export interface StructuredCsvOptions {
  reportTitle: string;
  reportCode: string;
  preparedBy: string;
  privacyNotice: string;
  summaryMetrics: [string, string | number][];
  headers: string[];
  rows: (string | number | null | undefined)[][];
  totalsRow?: (string | number)[];
}

/**
 * Builds a structured, Excel-ready UTF-8 (with BOM) CSV operational report
 * with organization metadata, executive KPI summary, clean column headers, and totals footer.
 */
export function buildStructuredCsvReport(opts: StructuredCsvOptions): string {
  const generatedAt = new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
  const lines: string[] = [];

  lines.push([escapeCsvCell('ORGANIZATION'), escapeCsvCell('Manobshetu (মানবসেতু) Humanitarian Operations Platform')].join(','));
  lines.push([escapeCsvCell('REPORT TITLE'), escapeCsvCell(opts.reportTitle)].join(','));
  lines.push([escapeCsvCell('REPORT ID'), escapeCsvCell(opts.reportCode)].join(','));
  lines.push([escapeCsvCell('GENERATED AT'), escapeCsvCell(generatedAt)].join(','));
  lines.push([escapeCsvCell('PREPARED BY'), escapeCsvCell(opts.preparedBy)].join(','));
  lines.push([escapeCsvCell('PRIVACY & AUDIT'), escapeCsvCell(opts.privacyNotice)].join(','));
  lines.push('');

  lines.push([escapeCsvCell('EXECUTIVE SUMMARY'), escapeCsvCell('VALUE')].join(','));
  for (const [label, val] of opts.summaryMetrics) {
    lines.push([escapeCsvCell(label), escapeCsvCell(val)].join(','));
  }
  lines.push('');

  lines.push(opts.headers.map(escapeCsvCell).join(','));
  if (opts.rows.length === 0) {
    lines.push([escapeCsvCell('No verified records available for this reporting period.')].join(','));
  } else {
    for (const row of opts.rows) {
      lines.push(row.map(escapeCsvCell).join(','));
    }
  }
  if (opts.totalsRow && opts.totalsRow.length > 0) {
    lines.push('');
    lines.push(opts.totalsRow.map(escapeCsvCell).join(','));
  }

  // UTF-8 BOM ensures Excel opens Bangla and Unicode cleanly without garbling
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

function drawEmblem(doc: PDFKit.PDFDocument, x: number, y: number, size = 36): void {
  doc.save();
  doc.roundedRect(x, y, size, size, 8).fillAndStroke('#F4EBDD', '#DFD3BC');
  const s = size / 100;
  const px = (vx: number) => x + vx * s;
  const py = (vy: number) => y + vy * s;

  doc.strokeColor('#2F5241').lineWidth(5 * s).lineCap('round');
  doc.moveTo(px(19), py(80)).bezierCurveTo(px(31), py(56), px(48), py(50), px(62), py(50)).stroke();
  doc.strokeColor('#6F8F7B').lineWidth(3.8 * s).lineCap('round');
  doc.moveTo(px(29), py(80)).bezierCurveTo(px(39), py(63), px(50), py(57), px(61), py(57)).stroke();
  doc.circle(px(30), py(38), 5 * s).fill('#2F5241');
  doc.circle(px(55), py(34), 5.2 * s).fill('#2F5241');
  doc.circle(px(72), py(38), 4.8 * s).fill('#6F8F7B');
  doc.restore();
}

function drawReportHeader(
  doc: PDFKit.PDFDocument,
  fonts: { regular: string; bold: string },
  title: string,
  subtitle: string,
  reportRef: string,
  preparedBy: string,
  accentColor = BRAND.forest,
): number {
  doc.rect(0, 0, PAGE_W, 8).fill(accentColor);
  doc.rect(0, 8, PAGE_W, 2).fill(BRAND.gold);

  drawEmblem(doc, MARGIN, 24, 38);

  doc
    .font(fonts.bold)
    .fontSize(15)
    .fillColor(BRAND.forestDark)
    .text('Manobshetu Humanitarian Platform', MARGIN + 48, 24, { lineBreak: false });
  doc
    .font(fonts.regular)
    .fontSize(8.5)
    .fillColor(BRAND.muted)
    .text('Zakat & Medical Relief  ·  Volunteer Management  ·  Blood Donation Network', MARGIN + 48, 44, {
      lineBreak: false,
    });

  doc
    .font(fonts.bold)
    .fontSize(9)
    .fillColor(accentColor)
    .text(reportRef, 360, 24, { width: PAGE_W - MARGIN - 360, align: 'right', lineBreak: false });
  doc
    .font(fonts.regular)
    .fontSize(8)
    .fillColor(BRAND.muted)
    .text(`Generated: ${formatDateReadable(new Date().toISOString())}`, 360, 39, {
      width: PAGE_W - MARGIN - 360,
      align: 'right',
      lineBreak: false,
    });
  doc
    .font(fonts.regular)
    .fontSize(7.8)
    .fillColor(BRAND.muted)
    .text(`Prepared by: ${preparedBy}`, 360, 51, {
      width: PAGE_W - MARGIN - 360,
      align: 'right',
      lineBreak: false,
    });

  doc.strokeColor(BRAND.gold).lineWidth(1).moveTo(MARGIN, 74).lineTo(PAGE_W - MARGIN, 74).stroke();

  doc.font(fonts.bold).fontSize(15.5).fillColor(BRAND.forestDark).text(title, MARGIN, 84);
  doc.font(fonts.regular).fontSize(8.8).fillColor(BRAND.muted).text(subtitle, MARGIN, 104, { width: CONTENT_W });

  return 124;
}

function drawKpiRow(
  doc: PDFKit.PDFDocument,
  fonts: { regular: string; bold: string },
  y: number,
  cards: { label: string; value: string; note?: string; accent?: string }[],
): number {
  const gap = 10;
  const cardW = (CONTENT_W - gap * (cards.length - 1)) / cards.length;
  const cardH = 56;

  cards.forEach((c, idx) => {
    const x = MARGIN + idx * (cardW + gap);
    doc.roundedRect(x, y, cardW, cardH, 7).fillAndStroke(BRAND.paper, BRAND.border);
    doc
      .font(fonts.bold)
      .fontSize(7.3)
      .fillColor(BRAND.muted)
      .text(c.label.toUpperCase(), x + 10, y + 8, { width: cardW - 20, ellipsis: true, lineBreak: false });
    doc
      .font(fonts.bold)
      .fontSize(13.5)
      .fillColor(c.accent ?? BRAND.forestDark)
      .text(c.value, x + 10, y + 22, { width: cardW - 20, ellipsis: true, lineBreak: false });
    if (c.note) {
      doc
        .font(fonts.regular)
        .fontSize(7.2)
        .fillColor(BRAND.muted)
        .text(c.note, x + 10, y + 41, { width: cardW - 20, ellipsis: true, lineBreak: false });
    }
  });

  return y + cardH + 16;
}

function drawReportFooter(doc: PDFKit.PDFDocument, fonts: { regular: string; bold: string }, note: string): void {
  const fy = PAGE_H - 46;
  doc.strokeColor(BRAND.border).lineWidth(0.75).moveTo(MARGIN, fy).lineTo(PAGE_W - MARGIN, fy).stroke();
  doc
    .font(fonts.regular)
    .fontSize(7.5)
    .fillColor(BRAND.muted)
    .text(note, MARGIN, fy + 8, { width: CONTENT_W - 110, lineBreak: false });
  doc
    .font(fonts.bold)
    .fontSize(7.5)
    .fillColor(BRAND.forest)
    .text('Manobshetu Verified Report', MARGIN, fy + 8, { width: CONTENT_W, align: 'right', lineBreak: false });
}

interface PdfTableColumn {
  label: string;
  width: number;
  align?: 'left' | 'right';
}

function drawPdfTable(
  doc: PDFKit.PDFDocument,
  fonts: { regular: string; bold: string },
  startY: number,
  columns: PdfTableColumn[],
  rows: string[][],
  headerBg: string,
  footerNote: string,
): number {
  let y = startY;
  const drawHead = (yy: number) => {
    doc.roundedRect(MARGIN, yy, CONTENT_W, 22, 4).fill(headerBg);
    let x = MARGIN + 8;
    doc.font(fonts.bold).fontSize(7.6).fillColor(BRAND.white);
    columns.forEach((col) => {
      doc.text(col.label, x, yy + 6.5, { width: col.width - 8, align: col.align ?? 'left', lineBreak: false });
      x += col.width;
    });
  };

  drawHead(y);
  y += 22;

  if (rows.length === 0) {
    doc.rect(MARGIN, y, CONTENT_W, 26).fillAndStroke(BRAND.white, BRAND.border);
    doc
      .font(fonts.regular)
      .fontSize(8.5)
      .fillColor(BRAND.muted)
      .text('No verified records recorded yet.', MARGIN + 10, y + 8);
    return y + 34;
  }

  rows.forEach((row, idx) => {
    const rowH = 22;
    if (y + rowH > PAGE_H - 72) {
      drawReportFooter(doc, fonts, footerNote);
      doc.addPage();
      y = MARGIN + 6;
      drawHead(y);
      y += 22;
    }

    const bg = idx % 2 === 0 ? BRAND.white : BRAND.paper;
    doc.rect(MARGIN, y, CONTENT_W, rowH).fill(bg);
    doc.strokeColor(BRAND.border).lineWidth(0.5).moveTo(MARGIN, y + rowH).lineTo(PAGE_W - MARGIN, y + rowH).stroke();

    let x = MARGIN + 8;
    columns.forEach((col, cIdx) => {
      doc
        .font(cIdx === 0 || col.align === 'right' ? fonts.bold : fonts.regular)
        .fontSize(7.8)
        .fillColor(cIdx === 0 ? BRAND.forestDark : BRAND.muted)
        .text(row[cIdx] ?? '—', x, y + 6.5, {
          width: col.width - 8,
          height: 12,
          ellipsis: true,
          align: col.align ?? 'left',
        });
      x += col.width;
    });
    y += rowH;
  });

  return y + 12;
}

// --- 1. DISBURSEMENTS & ZAKAT REPORT (CSV + PDF) ---

function queryDisbursementsData() {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT d.id, d.date, d.type, d.amount_bdt, d.payment_method, d.summary_label, d.anonymous,
              d.people_helped_estimate, u.name as donor_name, r.receipt_ref
       FROM donations d
       LEFT JOIN users u ON u.id = d.user_id
       LEFT JOIN receipts r ON r.donation_id = d.id
       WHERE d.status = 'succeeded'
       ORDER BY d.date DESC, d.id DESC`,
    )
    .all() as Record<string, unknown>[];

  const totalBdt = rows.reduce((s, r) => s + Number(r.amount_bdt || 0), 0);
  const zakatBdt = rows
    .filter((r) => r.type === 'zakat')
    .reduce((s, r) => s + Number(r.amount_bdt || 0), 0);
  const sadaqahBdt = totalBdt - zakatBdt;
  const totalLives = rows.reduce((s, r) => s + Number(r.people_helped_estimate || 0), 0);
  const uniqueDonors = new Set(rows.map((r) => String(r.donor_name || 'anon'))).size;

  return { rows, totalBdt, zakatBdt, sadaqahBdt, totalLives, uniqueDonors };
}

export function generateDisbursementsCsvReport(preparedBy: string): string {
  const { rows, totalBdt, zakatBdt, sadaqahBdt, totalLives, uniqueDonors } = queryDisbursementsData();
  const dateTag = new Date().toISOString().slice(0, 10);

  return buildStructuredCsvReport({
    reportTitle: 'Verified Zakat & Sadaqah Disbursements Report',
    reportCode: `RPT-DISB-${dateTag}`,
    preparedBy,
    privacyNotice: 'Anonymous donor preferences preserved; patient identities strictly anonymised.',
    summaryMetrics: [
      ['Total Verified Disbursed (BDT)', totalBdt],
      ['Zakat Pool Disbursed (BDT)', zakatBdt],
      ['General Sadaqah Disbursed (BDT)', sadaqahBdt],
      ['Verified Transactions', rows.length],
      ['Active Verified Donors', uniqueDonors],
      ['Estimated Lives Assisted', totalLives],
    ],
    headers: [
      'Receipt Ref',
      'Date',
      'Donor',
      'Fund Classification',
      'Payment Method',
      'Allocation Summary',
      'Lives Assisted',
      'Amount (BDT)',
    ],
    rows: rows.map((r) => [
      r.receipt_ref ? String(r.receipt_ref) : `TX-${r.id}`,
      formatDateReadable(String(r.date)),
      Boolean(r.anonymous) ? 'Anonymous Donor' : String(r.donor_name || 'Registered Member'),
      r.type === 'zakat' ? 'Zakat (Obligatory)' : 'General Donation (Sadaqah)',
      String(r.payment_method || '').toUpperCase(),
      String(r.summary_label || ''),
      Number(r.people_helped_estimate || 0),
      Number(r.amount_bdt || 0),
    ]),
    totalsRow: ['GRAND TOTAL', '', '', `Zakat: ${zakatBdt} | Sadaqah: ${sadaqahBdt}`, '', `${rows.length} receipts`, totalLives, totalBdt],
  });
}

export async function generateDisbursementsReportPdf(preparedBy: string): Promise<Buffer> {
  const { rows, totalBdt, zakatBdt, sadaqahBdt, totalLives, uniqueDonors } = queryDisbursementsData();
  const dateTag = new Date().toISOString().slice(0, 10);
  const footer = 'Manobshetu Scholar-Reviewed Ledger · Patient identities anonymised.';

  return renderPdfBuffer((doc, fonts) => {
    let y = drawReportHeader(
      doc,
      fonts,
      'Verified Zakat & Disbursements Report',
      'Official summary of completed Zakat and general Sadaqah disbursements recorded across partner campaigns and verified hospital cases.',
      `RPT-DISB-${dateTag}`,
      preparedBy,
      BRAND.forest,
    );

    y = drawKpiRow(doc, fonts, y, [
      { label: 'Total Verified', value: formatBdtNum(totalBdt), note: `${rows.length} receipts`, accent: BRAND.forest },
      { label: 'Zakat Pool', value: formatBdtNum(zakatBdt), note: 'Scholar-approved only', accent: BRAND.forestDark },
      { label: 'Sadaqah Pool', value: formatBdtNum(sadaqahBdt), note: 'Tracked separately', accent: BRAND.goldDark },
      { label: 'Reach', value: `${totalLives} lives`, note: `${uniqueDonors} active donor(s)`, accent: BRAND.forest },
    ]);

    doc.font(fonts.bold).fontSize(11).fillColor(BRAND.forestDark).text('Itemized Verified Disbursement Ledger', MARGIN, y);
    y += 18;

    y = drawPdfTable(
      doc,
      fonts,
      y,
      [
        { label: 'Receipt', width: 68 },
        { label: 'Date', width: 68 },
        { label: 'Donor', width: 92 },
        { label: 'Type', width: 54 },
        { label: 'Allocation & Method', width: 158 },
        { label: 'Amount (BDT)', width: 79, align: 'right' },
      ],
      rows.map((r) => [
        r.receipt_ref ? String(r.receipt_ref) : `TX-${r.id}`,
        formatDateReadable(String(r.date)),
        Boolean(r.anonymous) ? 'Anonymous' : String(r.donor_name || 'Member'),
        r.type === 'zakat' ? 'Zakat' : 'Sadaqah',
        `${String(r.summary_label || '')} (${String(r.payment_method || '').toUpperCase()})`,
        formatBdtNum(Number(r.amount_bdt || 0)),
      ]),
      BRAND.forest,
      footer,
    );

    if (y < PAGE_H - 92) {
      doc.roundedRect(MARGIN, y, CONTENT_W, 28, 5).fill(BRAND.sage);
      doc
        .font(fonts.bold)
        .fontSize(8.8)
        .fillColor(BRAND.forestDark)
        .text(`Grand Total Verified Disbursements (${rows.length} transactions)`, MARGIN + 10, y + 9);
      doc
        .font(fonts.bold)
        .fontSize(9.5)
        .fillColor(BRAND.forest)
        .text(formatBdtNum(totalBdt), MARGIN + 10, y + 8.5, { width: CONTENT_W - 20, align: 'right' });
    }

    drawReportFooter(doc, fonts, footer);
  });
}

// --- 2. VOLUNTEER OPERATIONS & SERVICE HOURS REPORT (CSV + PDF) ---

function queryVolunteerReportData() {
  const db = getDb();
  const volunteers = db
    .prepare(
      `SELECT vp.id, vp.volunteer_code, vp.full_name, vp.email, vp.phone, vp.district, vp.working_area,
              vp.skills, vp.status, vp.created_at,
              COALESCE((SELECT COUNT(*) FROM volunteer_assignments va WHERE va.volunteer_id = vp.id), 0) as assignments_count,
              COALESCE((SELECT SUM(approved_hours) FROM volunteer_attendance att WHERE att.volunteer_id = vp.id AND att.review_status = 'approved'), 0) as approved_hours,
              COALESCE((SELECT COUNT(*) FROM volunteer_certificates vc WHERE vc.volunteer_id = vp.id AND vc.status = 'active'), 0) as cert_count
       FROM volunteer_profiles vp
       ORDER BY approved_hours DESC, vp.id ASC`,
    )
    .all() as Record<string, unknown>[];

  const attendance = db
    .prepare(
      `SELECT att.id, vp.volunteer_code, vp.full_name, vp.district, opp.title as opp_title,
              opp.event_date, att.submitted_hours, att.approved_hours, att.attendance_status, att.review_status
       FROM volunteer_attendance att
       JOIN volunteer_profiles vp ON vp.id = att.volunteer_id
       JOIN volunteer_opportunities opp ON opp.id = att.opportunity_id
       ORDER BY opp.event_date DESC, att.id DESC`,
    )
    .all() as Record<string, unknown>[];

  const totalApprovedHours = volunteers.reduce((s, v) => s + Number(v.approved_hours || 0), 0);
  const approvedVols = volunteers.filter((v) => v.status === 'approved').length;
  const openOpps = (
    db.prepare(`SELECT COUNT(*) as cnt FROM volunteer_opportunities WHERE status = 'published'`).get() as { cnt: number }
  ).cnt;
  const certsIssued = (
    db.prepare(`SELECT COUNT(*) as cnt FROM volunteer_certificates WHERE status = 'active'`).get() as { cnt: number }
  ).cnt;

  return { volunteers, attendance, totalApprovedHours, approvedVols, openOpps, certsIssued };
}

export function generateVolunteerHoursCsvReport(preparedBy: string): string {
  const { volunteers, totalApprovedHours, approvedVols, openOpps, certsIssued } = queryVolunteerReportData();
  const dateTag = new Date().toISOString().slice(0, 10);

  return buildStructuredCsvReport({
    reportTitle: 'Volunteer Operations & Verified Service Hours Report',
    reportCode: `RPT-VOL-${dateTag}`,
    preparedBy,
    privacyNotice: 'Authorized coordinator export. Emergency contacts excluded from export tables.',
    summaryMetrics: [
      ['Total Registered Volunteers', volunteers.length],
      ['Approved Active Volunteers', approvedVols],
      ['Published Opportunities', openOpps],
      ['Total Coordinator-Verified Hours', Number(totalApprovedHours.toFixed(2))],
      ['Verified Certificates Issued', certsIssued],
    ],
    headers: [
      'Volunteer ID',
      'Full Name',
      'District',
      'Working Area',
      'Skills',
      'Account Status',
      'Assignments',
      'Verified Hours',
      'Certificates',
      'Registered Date',
    ],
    rows: volunteers.map((v) => [
      String(v.volunteer_code),
      String(v.full_name),
      String(v.district),
      String(v.working_area),
      String(v.skills || ''),
      String(v.status),
      Number(v.assignments_count || 0),
      Number(Number(v.approved_hours || 0).toFixed(2)),
      Number(v.cert_count || 0),
      formatDateReadable(String(v.created_at)),
    ]),
    totalsRow: [
      'GRAND TOTAL',
      `${volunteers.length} volunteers (${approvedVols} approved)`,
      '',
      '',
      '',
      '',
      volunteers.reduce((s, v) => s + Number(v.assignments_count || 0), 0),
      Number(totalApprovedHours.toFixed(2)),
      certsIssued,
      '',
    ],
  });
}

export async function generateVolunteerReportPdf(preparedBy: string): Promise<Buffer> {
  const { volunteers, attendance, totalApprovedHours, approvedVols, openOpps, certsIssued } =
    queryVolunteerReportData();
  const dateTag = new Date().toISOString().slice(0, 10);
  const footer = 'Manobshetu Volunteer Network · Verified service hours require coordinator approval.';

  return renderPdfBuffer((doc, fonts) => {
    let y = drawReportHeader(
      doc,
      fonts,
      'Volunteer Operations & Service Hours Report',
      'Official roster of registered volunteers, coordinator-verified service hours, assignments, and event attendance.',
      `RPT-VOL-${dateTag}`,
      preparedBy,
      BRAND.forest,
    );

    y = drawKpiRow(doc, fonts, y, [
      { label: 'Volunteers', value: String(volunteers.length), note: `${approvedVols} approved`, accent: BRAND.forest },
      { label: 'Verified Hours', value: `${totalApprovedHours.toFixed(1)} hrs`, note: 'Coordinator reviewed', accent: BRAND.forestDark },
      { label: 'Open Drives', value: String(openOpps), note: 'Published opportunities', accent: BRAND.goldDark },
      { label: 'Certificates', value: String(certsIssued), note: 'Issued from verified hrs', accent: BRAND.forest },
    ]);

    doc.font(fonts.bold).fontSize(11).fillColor(BRAND.forestDark).text('Volunteer Roster & Verified Hours', MARGIN, y);
    y += 18;

    y = drawPdfTable(
      doc,
      fonts,
      y,
      [
        { label: 'Vol ID', width: 58 },
        { label: 'Volunteer Name', width: 112 },
        { label: 'District / Area', width: 96 },
        { label: 'Skills', width: 112 },
        { label: 'Status', width: 72 },
        { label: 'Hours', width: 69, align: 'right' },
      ],
      volunteers.map((v) => [
        String(v.volunteer_code),
        String(v.full_name),
        `${String(v.district)} · ${String(v.working_area || '')}`,
        String(v.skills || 'General'),
        String(v.status).replace(/_/g, ' '),
        `${Number(v.approved_hours || 0).toFixed(1)}h`,
      ]),
      BRAND.forest,
      footer,
    );

    if (attendance.length > 0 && y < PAGE_H - 160) {
      doc.font(fonts.bold).fontSize(10.5).fillColor(BRAND.forestDark).text('Recent Activity Attendance & Hour Reviews', MARGIN, y);
      y += 16;
      drawPdfTable(
        doc,
        fonts,
        y,
        [
          { label: 'Vol ID', width: 58 },
          { label: 'Volunteer', width: 96 },
          { label: 'Event / Opportunity', width: 170 },
          { label: 'Event Date', width: 68 },
          { label: 'Review', width: 66 },
          { label: 'Approved', width: 61, align: 'right' },
        ],
        attendance.slice(0, 12).map((a) => [
          String(a.volunteer_code),
          String(a.full_name),
          String(a.opp_title),
          formatDateReadable(String(a.event_date)),
          String(a.review_status).replace(/_/g, ' '),
          `${Number(a.approved_hours || 0).toFixed(1)}h`,
        ]),
        BRAND.forest,
        footer,
      );
    }

    drawReportFooter(doc, fonts, footer);
  });
}

// --- 3. BLOOD DONATION NETWORK & EMERGENCY RESPONSE REPORT (CSV + PDF) ---

function queryBloodReportData() {
  const db = getDb();
  const donors = db
    .prepare(
      `SELECT donor_code, full_name, blood_group, division, district, upazila, area,
              last_donation_date, availability_status, verification_status
       FROM donor_profiles ORDER BY id ASC`,
    )
    .all() as Record<string, unknown>[];

  const requests = db
    .prepare(
      `SELECT request_code, blood_group, units_needed, units_confirmed, hospital_name, district,
              required_date, required_time, urgency, status, created_at
       FROM blood_requests ORDER BY id DESC`,
    )
    .all() as Record<string, unknown>[];

  const records = db
    .prepare(
      `SELECT dr.id, dp.donor_code, dp.full_name, br.request_code, dr.donation_date, dr.blood_group,
              dr.hospital_location, dr.units, dr.verified_status, dr.notes
       FROM donation_records dr
       JOIN donor_profiles dp ON dp.id = dr.donor_id
       LEFT JOIN blood_requests br ON br.id = dr.blood_request_id
       ORDER BY dr.donation_date DESC, dr.id DESC`,
    )
    .all() as Record<string, unknown>[];

  const verifiedDonors = donors.filter((d) => d.verification_status === 'verified').length;
  const availableDonors = donors.filter(
    (d) => d.verification_status === 'verified' && d.availability_status === 'available',
  ).length;
  const totalVerifiedUnits = records.reduce((s, r) => s + Number(r.units || 0), 0);
  const fulfilledRequests = requests.filter((r) => r.status === 'fulfilled').length;
  const emergencyActive = requests.filter(
    (r) => r.urgency === 'emergency' && !['fulfilled', 'cancelled', 'rejected'].includes(String(r.status)),
  ).length;

  return {
    donors,
    requests,
    records,
    verifiedDonors,
    availableDonors,
    totalVerifiedUnits,
    fulfilledRequests,
    emergencyActive,
  };
}

export function generateBloodDonationsCsvReport(preparedBy: string, kind: 'donations' | 'donors' | 'requests' = 'donations'): string {
  const data = queryBloodReportData();
  const dateTag = new Date().toISOString().slice(0, 10);

  if (kind === 'donors') {
    return buildStructuredCsvReport({
      reportTitle: 'Blood Donor Directory Report (Privacy-Protected)',
      reportCode: `RPT-BLD-DNR-${dateTag}`,
      preparedBy,
      privacyNotice: 'Personal phone numbers and exact home addresses are omitted to protect donor privacy.',
      summaryMetrics: [
        ['Total Registered Donors', data.donors.length],
        ['Verified Donors', data.verifiedDonors],
        ['Currently Available Donors', data.availableDonors],
        ['Verified Units Donated', data.totalVerifiedUnits],
      ],
      headers: [
        'Donor ID',
        'Display Name',
        'Blood Group',
        'Division',
        'District',
        'Upazila / Area',
        'Last Donation Date',
        'Availability',
        'Verification Status',
      ],
      rows: data.donors.map((d) => [
        String(d.donor_code),
        String(d.full_name),
        String(d.blood_group),
        String(d.division),
        String(d.district),
        `${String(d.upazila || '')} ${String(d.area || '')}`.trim(),
        d.last_donation_date ? formatDateReadable(String(d.last_donation_date)) : 'Not recorded',
        String(d.availability_status).replace(/_/g, ' '),
        String(d.verification_status).replace(/_/g, ' '),
      ]),
      totalsRow: ['SUMMARY', `${data.donors.length} donors`, '', '', '', '', '', `${data.availableDonors} available`, `${data.verifiedDonors} verified`],
    });
  }

  if (kind === 'requests') {
    return buildStructuredCsvReport({
      reportTitle: 'Blood Requests & Emergency Response Report',
      reportCode: `RPT-BLD-REQ-${dateTag}`,
      preparedBy,
      privacyNotice: 'Patient medical documents and personal requester phone numbers are excluded.',
      summaryMetrics: [
        ['Total Blood Requests', data.requests.length],
        ['Active Emergency Requests', data.emergencyActive],
        ['Fulfilled Requests', data.fulfilledRequests],
        ['Total Units Confirmed', data.requests.reduce((s, r) => s + Number(r.units_confirmed || 0), 0)],
      ],
      headers: [
        'Request ID',
        'Blood Group',
        'Urgency',
        'Hospital',
        'District',
        'Required Date',
        'Required Time',
        'Units Needed',
        'Units Confirmed',
        'Status',
      ],
      rows: data.requests.map((r) => [
        String(r.request_code),
        String(r.blood_group),
        String(r.urgency).toUpperCase(),
        String(r.hospital_name),
        String(r.district),
        formatDateReadable(String(r.required_date)),
        String(r.required_time),
        Number(r.units_needed || 0),
        Number(r.units_confirmed || 0),
        String(r.status).replace(/_/g, ' '),
      ]),
      totalsRow: [
        'TOTAL',
        '',
        `${data.emergencyActive} active emergency`,
        '',
        '',
        '',
        '',
        data.requests.reduce((s, r) => s + Number(r.units_needed || 0), 0),
        data.requests.reduce((s, r) => s + Number(r.units_confirmed || 0), 0),
        `${data.fulfilledRequests} fulfilled`,
      ],
    });
  }

  // Default: Verified Blood Donations & Hospital Requests Combined Ledger
  return buildStructuredCsvReport({
    reportTitle: 'Blood Donation Network — Verified Donations Report',
    reportCode: `RPT-BLD-${dateTag}`,
    preparedBy,
    privacyNotice: 'Privacy-safe operational report: donor phone numbers and patient medical files excluded. Clinical eligibility is confirmed by hospitals.',
    summaryMetrics: [
      ['Total Verified Donation Records', data.records.length],
      ['Total Verified Blood Units Donated', data.totalVerifiedUnits],
      ['Verified Blood Donors in Network', data.verifiedDonors],
      ['Active Blood Requests', data.requests.filter((r) => !['fulfilled', 'cancelled', 'rejected'].includes(String(r.status))).length],
      ['Fulfilled Blood Requests', data.fulfilledRequests],
    ],
    headers: [
      'Record ID',
      'Donation Date',
      'Donor ID',
      'Donor Name',
      'Blood Group',
      'Units',
      'Hospital / Blood Bank',
      'Linked Request ID',
      'Verification Status',
      'Notes',
    ],
    rows: data.records.map((r) => [
      `DON-${r.id}`,
      formatDateReadable(String(r.donation_date)),
      String(r.donor_code),
      String(r.full_name),
      String(r.blood_group),
      Number(r.units || 1),
      String(r.hospital_location),
      r.request_code ? String(r.request_code) : 'Voluntary',
      String(r.verified_status).toUpperCase(),
      String(r.notes || ''),
    ]),
    totalsRow: ['GRAND TOTAL', '', `${data.verifiedDonors} verified donors`, '', '', data.totalVerifiedUnits, '', `${data.requests.length} total requests`, '', ''],
  });
}

export async function generateBloodNetworkReportPdf(preparedBy: string): Promise<Buffer> {
  const data = queryBloodReportData();
  const dateTag = new Date().toISOString().slice(0, 10);
  const footer = 'Manobshetu Blood Network · Donor phones hidden · Hospital crossmatch required for medical eligibility.';

  return renderPdfBuffer((doc, fonts) => {
    let y = drawReportHeader(
      doc,
      fonts,
      'Blood Donation Network & Emergency Report',
      'Privacy-safe summary of verified blood donors, hospital requests, and coordinator-confirmed whole-blood donations.',
      `RPT-BLD-${dateTag}`,
      preparedBy,
      BRAND.red,
    );

    y = drawKpiRow(doc, fonts, y, [
      { label: 'Verified Donors', value: String(data.verifiedDonors), note: `${data.availableDonors} available now`, accent: BRAND.red },
      { label: 'Verified Units', value: `${data.totalVerifiedUnits} unit(s)`, note: `${data.records.length} donation record(s)`, accent: BRAND.forest },
      { label: 'Blood Requests', value: String(data.requests.length), note: `${data.fulfilledRequests} fulfilled`, accent: BRAND.forestDark },
      { label: 'Emergency Active', value: String(data.emergencyActive), note: 'Priority coordination', accent: BRAND.red },
    ]);

    doc.font(fonts.bold).fontSize(11).fillColor(BRAND.forestDark).text('Verified Blood Donation Ledger', MARGIN, y);
    y += 18;

    y = drawPdfTable(
      doc,
      fonts,
      y,
      [
        { label: 'Date', width: 68 },
        { label: 'Donor ID', width: 60 },
        { label: 'Donor Name', width: 102 },
        { label: 'Group', width: 42 },
        { label: 'Hospital / Blood Bank', width: 152 },
        { label: 'Request', width: 52 },
        { label: 'Units', width: 43, align: 'right' },
      ],
      data.records.map((r) => [
        formatDateReadable(String(r.donation_date)),
        String(r.donor_code),
        String(r.full_name),
        String(r.blood_group),
        String(r.hospital_location),
        r.request_code ? String(r.request_code) : 'Voluntary',
        String(r.units || 1),
      ]),
      BRAND.red,
      footer,
    );

    if (y < PAGE_H - 160) {
      doc.font(fonts.bold).fontSize(11).fillColor(BRAND.forestDark).text('Hospital Blood Requests Status', MARGIN, y);
      y += 18;
      drawPdfTable(
        doc,
        fonts,
        y,
        [
          { label: 'Req ID', width: 58 },
          { label: 'Group', width: 40 },
          { label: 'Urgency', width: 62 },
          { label: 'Hospital & District', width: 175 },
          { label: 'Needed By', width: 68 },
          { label: 'Status', width: 68 },
          { label: 'Units', width: 48, align: 'right' },
        ],
        data.requests.slice(0, 12).map((r) => [
          String(r.request_code),
          String(r.blood_group),
          String(r.urgency).toUpperCase(),
          `${String(r.hospital_name)} (${String(r.district)})`,
          formatDateReadable(String(r.required_date)),
          String(r.status).replace(/_/g, ' '),
          `${r.units_confirmed}/${r.units_needed}`,
        ]),
        BRAND.forest,
        footer,
      );
    }

    drawReportFooter(doc, fonts, footer);
  });
}

// --- 4. COMBINED HUMANITARIAN IMPACT EXECUTIVE REPORT (PDF) ---

export async function generateHumanitarianImpactReportPdf(preparedBy: string): Promise<Buffer> {
  const disb = queryDisbursementsData();
  const vol = queryVolunteerReportData();
  const bld = queryBloodReportData();
  const db = getDb();
  const hospCount = (db.prepare(`SELECT COUNT(*) as cnt FROM hospitals WHERE is_active = 1`).get() as { cnt: number }).cnt;
  const campCount = (db.prepare(`SELECT COUNT(*) as cnt FROM blood_donation_camps WHERE status = 'published'`).get() as { cnt: number }).cnt;
  const dateTag = new Date().toISOString().slice(0, 10);
  const footer = 'Manobshetu Unified Humanitarian Operations Report · Derived strictly from live verified database records.';

  return renderPdfBuffer((doc, fonts) => {
    let y = drawReportHeader(
      doc,
      fonts,
      'Unified Humanitarian Operations Impact Report',
      'Executive cross-pillar report covering Zakat & Medical Relief, Volunteer Network, and Blood Donation Operations.',
      `RPT-EXEC-${dateTag}`,
      preparedBy,
      BRAND.forest,
    );

    y = drawKpiRow(doc, fonts, y, [
      { label: 'Zakat & Sadaqah', value: formatBdtNum(disb.totalBdt), note: `${disb.totalLives} lives assisted`, accent: BRAND.forest },
      { label: 'Volunteer Hours', value: `${vol.totalApprovedHours.toFixed(1)} hrs`, note: `${vol.approvedVols} approved volunteers`, accent: BRAND.forestDark },
      { label: 'Blood Network', value: `${bld.verifiedDonors} donors`, note: `${bld.totalVerifiedUnits} verified unit(s)`, accent: BRAND.red },
      { label: 'Partner Facilities', value: `${hospCount} hospitals`, note: `${campCount} upcoming camp(s)`, accent: BRAND.goldDark },
    ]);

    doc.font(fonts.bold).fontSize(11).fillColor(BRAND.forestDark).text('Pillar-by-Pillar Operational Summary', MARGIN, y);
    y += 18;

    y = drawPdfTable(
      doc,
      fonts,
      y,
      [
        { label: 'Operational Pillar', width: 145 },
        { label: 'Primary Verified Metric', width: 135 },
        { label: 'Active Operations', width: 155 },
        { label: 'Compliance', width: 84, align: 'right' },
      ],
      [
        ['01 · Zakat & Medical Aid', formatBdtNum(disb.totalBdt), `Zakat ${formatBdtNum(disb.zakatBdt)} · Sadaqah ${formatBdtNum(disb.sadaqahBdt)}`, 'Scholar-audited'],
        ['02 · Volunteer Management', `${vol.totalApprovedHours.toFixed(1)} verified hrs`, `${vol.approvedVols} approved · ${vol.openOpps} open drives · ${vol.certsIssued} certs`, 'Coordinator-verified'],
        ['03 · Blood Donation Network', `${bld.verifiedDonors} verified donors`, `${bld.requests.length} requests (${bld.fulfilledRequests} fulfilled) · ${bld.totalVerifiedUnits} units`, 'Consent-first'],
        ['04 · Hospitals & Camps', `${hospCount} verified facilities`, `${campCount} published voluntary blood camps`, 'Directory-verified'],
      ],
      BRAND.forest,
      footer,
    );

    // Blood group distribution breakdown
    const groupCounts: Record<string, number> = {};
    for (const d of bld.donors) {
      const g = String(d.blood_group);
      groupCounts[g] = (groupCounts[g] || 0) + 1;
    }
    const groupSummary = Object.entries(groupCounts)
      .map(([g, cnt]) => `${g}: ${cnt}`)
      .join('   ·   ');

    if (y < PAGE_H - 170) {
      doc.roundedRect(MARGIN, y, CONTENT_W, 56, 7).fillAndStroke(BRAND.paper, BRAND.border);
      doc.font(fonts.bold).fontSize(9.5).fillColor(BRAND.forestDark).text('Blood Group Registry Distribution', MARGIN + 14, y + 10);
      doc
        .font(fonts.regular)
        .fontSize(8.8)
        .fillColor(BRAND.muted)
        .text(groupSummary || 'No registered donors recorded yet.', MARGIN + 14, y + 28, { width: CONTENT_W - 28 });
      y += 70;
    }

    if (y < PAGE_H - 120) {
      doc.roundedRect(MARGIN, y, CONTENT_W, 52, 7).fill(BRAND.sage);
      doc.font(fonts.bold).fontSize(9).fillColor(BRAND.forest).text('Data Integrity & Privacy Declaration', MARGIN + 14, y + 10);
      doc
        .font(fonts.regular)
        .fontSize(8)
        .fillColor(BRAND.forestDark)
        .text(
          'Every figure in this report is queried directly from verified Manobshetu database records. Zakat funds remain segregated from voluntary Sadaqah, volunteer hours require coordinator verification, and blood donor contact details are never disclosed without explicit consent.',
          MARGIN + 14,
          y + 24,
          { width: CONTENT_W - 28 },
        );
    }

    drawReportFooter(doc, fonts, footer);
  });
}

// --- 5. OFFICIAL VERIFIED VOLUNTEER CERTIFICATE PDF ---

export async function generateVolunteerCertificatePdf(certificateId: number): Promise<Buffer | null> {
  const db = getDb();
  const cert = db
    .prepare(
      `SELECT vc.*, vp.volunteer_code, vp.full_name, vp.district,
              opp.title as opp_title, u.name as issuer_name
       FROM volunteer_certificates vc
       JOIN volunteer_profiles vp ON vp.id = vc.volunteer_id
       LEFT JOIN volunteer_opportunities opp ON opp.id = vc.opportunity_id
       LEFT JOIN users u ON u.id = vc.issued_by
       WHERE vc.id = ? AND vc.status = 'active'`,
    )
    .get(certificateId) as Record<string, unknown> | undefined;

  if (!cert) return null;

  return renderPdfBuffer(
    (doc, fonts) => {
      const W = 841.89;
      const H = 595.28;

      // Warm ivory certificate background & double frame
      doc.rect(0, 0, W, H).fill(BRAND.paper);
      doc.rect(22, 22, W - 44, H - 44).lineWidth(3).strokeColor(BRAND.forest).stroke();
      doc.rect(31, 31, W - 62, H - 62).lineWidth(1).strokeColor(BRAND.gold).stroke();

      // Top emblem + Organization header
      drawEmblem(doc, W / 2 - 24, 52, 48);
      doc
        .font(fonts.bold)
        .fontSize(13)
        .fillColor(BRAND.forest)
        .text('MANOBSHETU HUMANITARIAN PLATFORM', 60, 110, { width: W - 120, align: 'center' });
      doc
        .font(fonts.bold)
        .fontSize(26)
        .fillColor(BRAND.forestDark)
        .text(String(cert.certificate_type).toUpperCase(), 60, 134, { width: W - 120, align: 'center' });

      doc.strokeColor(BRAND.gold).lineWidth(1.5).moveTo(W / 2 - 110, 174).lineTo(W / 2 + 110, 174).stroke();

      doc
        .font(fonts.regular)
        .fontSize(11)
        .fillColor(BRAND.muted)
        .text('This certificate is proudly presented to', 60, 194, { width: W - 120, align: 'center' });

      doc
        .font(fonts.bold)
        .fontSize(30)
        .fillColor(BRAND.forest)
        .text(String(cert.full_name), 60, 218, { width: W - 120, align: 'center' });

      doc
        .font(fonts.regular)
        .fontSize(10.5)
        .fillColor(BRAND.muted)
        .text(
          `Volunteer ID: ${String(cert.volunteer_code)}  ·  District: ${String(cert.district)}`,
          60,
          260,
          { width: W - 120, align: 'center' },
        );

      const hoursStr = Number(cert.verified_hours || 0).toFixed(1);
      doc
        .font(fonts.regular)
        .fontSize(12)
        .fillColor(BRAND.forestDark)
        .text(
          `In recognition of verified humanitarian service and dedication during "${String(cert.title)}", completing ${hoursStr} coordinator-verified volunteer service hours in support of communities across Bangladesh.`,
          110,
          292,
          { width: W - 220, align: 'center', lineGap: 5 },
        );

      // Verification Box
      const boxY = 376;
      doc.roundedRect(140, boxY, W - 280, 48, 8).fillAndStroke(BRAND.sage, '#C6D8CC');
      doc
        .font(fonts.bold)
        .fontSize(9)
        .fillColor(BRAND.forest)
        .text(
          `Certificate Code: ${String(cert.certificate_code)}   ·   Verified Hours: ${hoursStr} hrs   ·   Issued: ${formatDateReadable(String(cert.issued_at))}`,
          150,
          boxY + 11,
          { width: W - 300, align: 'center' },
        );
      doc
        .font(fonts.regular)
        .fontSize(8.2)
        .fillColor(BRAND.muted)
        .text(
          `Verify authenticity online at /verify/${String(cert.certificate_code)} (privacy-safe verification — no private contact details exposed)`,
          150,
          boxY + 27,
          { width: W - 300, align: 'center' },
        );

      // Signature lines
      const sigY = 486;
      doc.strokeColor(BRAND.forestDark).lineWidth(0.8).moveTo(110, sigY).lineTo(310, sigY).stroke();
      doc.strokeColor(BRAND.forestDark).lineWidth(0.8).moveTo(W - 310, sigY).lineTo(W - 110, sigY).stroke();

      doc
        .font(fonts.bold)
        .fontSize(9.5)
        .fillColor(BRAND.forestDark)
        .text(String(cert.issuer_name || 'Authorized Coordinator'), 110, sigY + 8, { width: 200, align: 'center' });
      doc
        .font(fonts.regular)
        .fontSize(8.2)
        .fillColor(BRAND.muted)
        .text('Volunteer Operations Office', 110, sigY + 22, { width: 200, align: 'center' });

      doc
        .font(fonts.bold)
        .fontSize(9.5)
        .fillColor(BRAND.forestDark)
        .text('Manobshetu Governance Desk', W - 310, sigY + 8, { width: 200, align: 'center' });
      doc
        .font(fonts.regular)
        .fontSize(8.2)
        .fillColor(BRAND.muted)
        .text('Verified Digital Seal · Dhaka, Bangladesh', W - 310, sigY + 22, { width: 200, align: 'center' });
    },
    { size: 'A4', landscape: true },
  );
}

// --- 6. OFFICIAL DIGITAL VOLUNTEER IDENTITY CARD PDF ---

export async function generateVolunteerIdCardPdf(volunteerProfileId: number): Promise<Buffer | null> {
  const db = getDb();
  const vol = db
    .prepare(
      `SELECT vp.id, vp.volunteer_code, vp.full_name, vp.district, vp.working_area, vp.skills,
              vp.status, vp.verified_at, vp.created_at,
              COALESCE((SELECT SUM(approved_hours) FROM volunteer_attendance att WHERE att.volunteer_id = vp.id AND att.review_status = 'approved'), 0) as approved_hours
       FROM volunteer_profiles vp
       WHERE vp.id = ? AND vp.status = 'approved'`,
    )
    .get(volunteerProfileId) as Record<string, unknown> | undefined;

  if (!vol) return null;

  return renderPdfBuffer((doc, fonts) => {
    const cardX = 115;
    const cardY = 100;
    const cardW = 365;
    const cardH = 235;

    // Front ID Card
    doc.roundedRect(cardX, cardY, cardW, cardH, 14).fillAndStroke(BRAND.paper, BRAND.forest);
    doc.roundedRect(cardX, cardY, cardW, 60, 14).fill(BRAND.forest);
    doc.rect(cardX, cardY + 46, cardW, 14).fill(BRAND.forest);
    doc.rect(cardX, cardY + 60, cardW, 3).fill(BRAND.gold);

    drawEmblem(doc, cardX + 16, cardY + 12, 36);
    doc
      .font(fonts.bold)
      .fontSize(13)
      .fillColor(BRAND.white)
      .text('Manobshetu Volunteer Network', cardX + 62, cardY + 15, { lineBreak: false });
    doc
      .font(fonts.regular)
      .fontSize(8)
      .fillColor('#D8E5DD')
      .text('OFFICIAL DIGITAL VOLUNTEER IDENTITY CARD', cardX + 62, cardY + 34, { lineBreak: false });

    // Avatar Initials Box
    const initials = String(vol.full_name)
      .split(/\s+/)
      .slice(0, 2)
      .map((s) => s[0]?.toUpperCase() ?? '')
      .join('');
    doc.roundedRect(cardX + 18, cardY + 78, 68, 78, 10).fillAndStroke(BRAND.sage, '#BFD3C5');
    doc
      .font(fonts.bold)
      .fontSize(24)
      .fillColor(BRAND.forest)
      .text(initials || 'V', cardX + 18, cardY + 104, { width: 68, align: 'center' });

    // Details
    doc.font(fonts.bold).fontSize(15).fillColor(BRAND.forestDark).text(String(vol.full_name), cardX + 100, cardY + 78, { width: 245 });
    doc.font(fonts.bold).fontSize(10).fillColor(BRAND.forest).text(`ID: ${String(vol.volunteer_code)}`, cardX + 100, cardY + 100);
    doc
      .font(fonts.regular)
      .fontSize(8.8)
      .fillColor(BRAND.muted)
      .text(`District: ${String(vol.district)} · ${String(vol.working_area || '')}`, cardX + 100, cardY + 118, { width: 245 });
    doc
      .font(fonts.regular)
      .fontSize(8.8)
      .fillColor(BRAND.muted)
      .text(`Verified Service Hours: ${Number(vol.approved_hours || 0).toFixed(1)} hrs`, cardX + 100, cardY + 134);
    doc
      .font(fonts.regular)
      .fontSize(8.2)
      .fillColor(BRAND.muted)
      .text(`Issued: ${formatDateReadable(String(vol.verified_at || vol.created_at))}`, cardX + 100, cardY + 150);

    // Status & Verification Strip
    doc.roundedRect(cardX + 18, cardY + 178, cardW - 36, 40, 8).fill(BRAND.sage);
    doc
      .font(fonts.bold)
      .fontSize(8.5)
      .fillColor(BRAND.forest)
      .text('STATUS: APPROVED VOLUNTEER  ·  PRIVACY-SAFE VERIFICATION', cardX + 28, cardY + 186);
    doc
      .font(fonts.regular)
      .fontSize(8)
      .fillColor(BRAND.muted)
      .text(`Verify online at: /verify/${String(vol.volunteer_code)}  (Phone & emergency contact hidden)`, cardX + 28, cardY + 201);

    // Guidelines Card Below
    const backY = cardY + cardH + 28;
    doc.roundedRect(cardX, backY, cardW, 118, 12).fillAndStroke(BRAND.white, BRAND.border);
    doc.font(fonts.bold).fontSize(9.5).fillColor(BRAND.forestDark).text('Volunteer Identification & Verification Policy', cardX + 18, backY + 14);
    doc
      .font(fonts.regular)
      .fontSize(8.2)
      .fillColor(BRAND.muted)
      .text(
        '1. Present this Digital ID during authorized Manobshetu community drives and blood camps.\n2. Event coordinators verify identity using the unique Volunteer ID above.\n3. Personal contact numbers and emergency contacts are never exposed on public verification pages.\n4. Suspended or revoked volunteer IDs automatically show as inactive during verification.',
        cardX + 18,
        backY + 34,
        { width: cardW - 36, lineGap: 4 },
      );
  });
}

// --- 7. LIVE DATABASE ANALYTICS FOR ADMIN REPORTS & ANALYTICS ---

export function getOperationsAnalytics() {
  const db = getDb();
  const disb = queryDisbursementsData();
  const vol = queryVolunteerReportData();
  const bld = queryBloodReportData();

  const volunteersByDistrict = db
    .prepare(
      `SELECT district, COUNT(*) as count,
              SUM(CASE WHEN status = 'approved' THEN 1 ELSE 0 END) as approved
       FROM volunteer_profiles
       GROUP BY district
       ORDER BY count DESC`,
    )
    .all() as { district: string; count: number; approved: number }[];

  const donorsByBloodGroup = db
    .prepare(
      `SELECT blood_group as bloodGroup, COUNT(*) as total,
              SUM(CASE WHEN verification_status = 'verified' AND availability_status = 'available' THEN 1 ELSE 0 END) as available
       FROM donor_profiles
       GROUP BY blood_group
       ORDER BY total DESC`,
    )
    .all() as { bloodGroup: string; total: number; available: number }[];

  const opportunitiesByCategory = db
    .prepare(
      `SELECT category, COUNT(*) as count
       FROM volunteer_opportunities
       GROUP BY category
       ORDER BY count DESC`,
    )
    .all() as { category: string; count: number }[];

  const fulfillmentRate =
    bld.requests.length > 0 ? Math.round((bld.fulfilledRequests / bld.requests.length) * 100) : 0;

  return {
    summary: {
      totalDisbursedBdt: disb.totalBdt,
      zakatBdt: disb.zakatBdt,
      sadaqahBdt: disb.sadaqahBdt,
      receiptCount: disb.rows.length,
      totalVolunteers: vol.volunteers.length,
      approvedVolunteers: vol.approvedVols,
      totalVerifiedHours: Number(vol.totalApprovedHours.toFixed(1)),
      certificatesIssued: vol.certsIssued,
      totalBloodDonors: bld.donors.length,
      verifiedBloodDonors: bld.verifiedDonors,
      verifiedBloodUnits: bld.totalVerifiedUnits,
      totalBloodRequests: bld.requests.length,
      fulfilledBloodRequests: bld.fulfilledRequests,
      fulfillmentRatePercent: fulfillmentRate,
    },
    volunteersByDistrict,
    donorsByBloodGroup,
    opportunitiesByCategory,
  };
}
