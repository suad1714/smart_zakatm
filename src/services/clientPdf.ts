import { Donation } from '../domain/types';

const PAGE_W = 595.28;
const PAGE_H = 841.89;
const MARGIN = 40;
const CONTENT_W = PAGE_W - MARGIN * 2;

function toAsciiSafe(input: string): string {
  return input
    .replace(/[\u2014\u2013]/g, '-')
    .replace(/\u00B7/g, '|')
    .replace(/\u2022/g, '*')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function pdfStr(input: string): string {
  const safe = toAsciiSafe(input)
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
  return `(${safe})`;
}

function hexRgb(hex: string): string {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  return `${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)}`;
}

// Convert top-down y (like PDFKit) to PDF bottom-up y
function py(topY: number): number {
  return PAGE_H - topY;
}

function formatBdtEnIn(amount: number): string {
  return `BDT ${Math.round(amount).toLocaleString('en-IN')}`;
}

function formatDateReadable(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

class PdfCanvas {
  private ops: string[] = [];

  rectFill(x: number, topY: number, w: number, h: number, hex: string) {
    this.ops.push(`${hexRgb(hex)} rg`);
    this.ops.push(`${x.toFixed(2)} ${(PAGE_H - topY - h).toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f`);
  }

  rectFillStroke(x: number, topY: number, w: number, h: number, fillHex: string, strokeHex: string, lineW = 1) {
    this.ops.push(`${hexRgb(fillHex)} rg ${hexRgb(strokeHex)} RG ${lineW.toFixed(2)} w`);
    this.ops.push(`${x.toFixed(2)} ${(PAGE_H - topY - h).toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re B`);
  }

  line(x1: number, topY1: number, x2: number, topY2: number, hex: string, lineW = 1) {
    this.ops.push(`${hexRgb(hex)} RG ${lineW.toFixed(2)} w`);
    this.ops.push(`${x1.toFixed(2)} ${py(topY1).toFixed(2)} m ${x2.toFixed(2)} ${py(topY2).toFixed(2)} l S`);
  }

  text(x: number, topY: number, content: string, size: number, hex: string, bold = false) {
    const font = bold ? '/F2' : '/F1';
    this.ops.push(`BT ${font} ${size.toFixed(1)} Tf ${hexRgb(hex)} rg ${x.toFixed(2)} ${py(topY).toFixed(2)} Td ${pdfStr(content)} Tj ET`);
  }

  drawLogo(x: number, topY: number, size = 40) {
    this.rectFill(x, topY, size, size, '#2F5241');
    const cx = x + size / 2;
    const tY = topY + size * 0.24;
    const bY = topY + size * 0.34;
    const pY = topY + size * 0.58;
    const baseY = topY + size * 0.76;
    const span = size * 0.28;
    const panW = size * 0.1;

    this.line(cx, tY, cx, baseY, '#FAF8F4', 1.6);
    this.line(cx - size * 0.18, baseY, cx + size * 0.18, baseY, '#FAF8F4', 1.6);
    this.line(cx - span, bY, cx + span, bY, '#FAF8F4', 1.6);
    this.line(cx - span, bY, cx - span - panW, pY, '#FAF8F4', 1.1);
    this.line(cx - span, bY, cx - span + panW, pY, '#FAF8F4', 1.1);
    this.line(cx - span - panW, pY, cx - span + panW, pY, '#FAF8F4', 1.3);
    this.line(cx + span, bY, cx + span - panW, pY, '#FAF8F4', 1.1);
    this.line(cx + span, bY, cx + span + panW, pY, '#FAF8F4', 1.1);
    this.line(cx + span - panW, pY, cx + span + panW, pY, '#FAF8F4', 1.3);
  }

  buildPdfBlob(): Blob {
    const stream = this.ops.join('\n');
    const encoder = new TextEncoder();
    const streamLen = encoder.encode(stream).length;

    const objects = [
      `1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`,
      `2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n`,
      `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>\nendobj\n`,
      `4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n`,
      `5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n`,
      `6 0 obj\n<< /Length ${streamLen} >>\nstream\n${stream}\nendstream\nendobj\n`,
    ];

    let pdf = '%PDF-1.4\n';
    const offsets: number[] = [0];
    for (const obj of objects) {
      offsets.push(encoder.encode(pdf).length);
      pdf += obj;
    }

    const xrefOffset = encoder.encode(pdf).length;
    pdf += `xref\n0 ${objects.length + 1}\n`;
    pdf += `0000000000 65535 f \n`;
    for (let i = 1; i <= objects.length; i++) {
      pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
    }
    pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

    return new Blob([encoder.encode(pdf)], { type: 'application/pdf' });
  }
}

export function buildClientReceiptPdfBlob(
  donation: Donation,
  donorName: string,
  donorContact?: { phone?: string | null; email?: string | null },
): Blob {
  const c = new PdfCanvas();
  const receiptRef = donation.receipt?.receiptRef ?? `TX-${donation.id}`;
  const isZakat = donation.type === 'zakat';

  // Background
  c.rectFill(0, 0, PAGE_W, PAGE_H, '#F7F5F0');
  c.rectFillStroke(MARGIN - 8, 28, CONTENT_W + 16, PAGE_H - 56, '#FFFFFF', '#E6E2D8', 1);

  // Header Banner
  c.rectFill(MARGIN, 36, CONTENT_W, 88, '#2F5241');
  c.rectFill(MARGIN, 121, CONTENT_W, 3, '#C8A96E');
  c.drawLogo(MARGIN + 18, 56, 42);

  c.text(MARGIN + 72, 66, 'Smart Zakat', 17, '#FFFFFF', true);
  c.text(MARGIN + 72, 82, 'Transparent Zakat & Hospital Bill Stewardship', 9, '#EAF0EC', false);
  c.text(MARGIN + 72, 96, 'Dhaka, Bangladesh | Verified Stewardship Record', 8, '#C8A96E', false);

  c.text(MARGIN + CONTENT_W - 150, 62, 'DONATION RECEIPT', 12, '#FFFFFF', true);
  c.text(MARGIN + CONTENT_W - 150, 82, `#${receiptRef}`, 15, '#C8A96E', true);
  c.text(MARGIN + CONTENT_W - 150, 100, donation.isSandbox ? 'SANDBOX RECORD' : 'VERIFIED PAYMENT', 8, '#EAF0EC', true);

  // Amount Highlight Card
  let y = 142;
  c.rectFillStroke(MARGIN + 12, y, CONTENT_W - 24, 58, '#EAF0EC', '#D4DFD7', 1);
  c.text(MARGIN + 26, y + 20, 'VERIFIED CONTRIBUTION AMOUNT', 8, '#5C6B62', true);
  c.text(MARGIN + 26, y + 44, formatBdtEnIn(donation.amountBdt), 20, '#1D2B24', true);
  c.text(
    MARGIN + CONTENT_W - 210,
    y + 22,
    isZakat ? 'Zakat (Obligatory Charity)' : 'General Donation (Sadaqah)',
    9.5,
    '#2F5241',
    true,
  );
  c.text(
    MARGIN + CONTENT_W - 210,
    y + 40,
    `Date: ${formatDateReadable(donation.date)} | ${donation.paymentMethod.replace('_', ' ').toUpperCase()}`,
    8.5,
    '#5C6B62',
    false,
  );

  // Donor Details Section
  y = 218;
  c.text(MARGIN + 12, y, 'DONOR & VERIFICATION DETAILS', 9, '#2F5241', true);
  y += 10;
  c.rectFillStroke(MARGIN + 12, y, CONTENT_W - 24, 72, '#FAF8F4', '#E6E2D8', 1);

  const safeDonorName = donation.anonymous ? 'Anonymous Donor (Private Record)' : donorName;
  const contactLabel = donorContact?.phone?.trim() || donorContact?.email?.trim() || 'Verified Account';
  const providerRef = donation.providerReference || receiptRef;

  c.text(MARGIN + 24, y + 20, 'Donor Name:', 8.5, '#5C6B62', false);
  c.text(MARGIN + 100, y + 20, safeDonorName, 9.5, '#1D2B24', true);
  c.text(MARGIN + 290, y + 20, 'Contact:', 8.5, '#5C6B62', false);
  c.text(MARGIN + 345, y + 20, contactLabel.slice(0, 28), 9, '#1D2B24', false);

  c.line(MARGIN + 24, y + 34, MARGIN + CONTENT_W - 36, y + 34, '#E6E2D8', 0.8);

  c.text(MARGIN + 24, y + 54, 'Provider Ref:', 8.5, '#5C6B62', false);
  c.text(MARGIN + 100, y + 54, providerRef.slice(0, 28), 9, '#1D2B24', true);
  c.text(MARGIN + 290, y + 54, 'Status:', 8.5, '#5C6B62', false);
  c.text(MARGIN + 345, y + 54, 'Payment Verified & Settled', 9, '#2F5241', true);

  // Where Your Money Went Section
  y = 320;
  c.text(MARGIN + 12, y, 'WHERE YOUR MONEY WENT', 10, '#2F5241', true);
  c.text(MARGIN + 170, y, `(${donation.allocations.length} verified allocation${donation.allocations.length === 1 ? '' : 's'})`, 8.5, '#5C6B62', false);
  y += 12;

  // Table header
  c.rectFill(MARGIN + 12, y, CONTENT_W - 24, 24, '#2F5241');
  c.text(MARGIN + 22, y + 16, 'NO.', 8, '#FFFFFF', true);
  c.text(MARGIN + 52, y + 16, 'RECIPIENT / BILL REFERENCE', 8, '#FFFFFF', true);
  c.text(MARGIN + CONTENT_W - 165, y + 16, 'SHARE', 8, '#FFFFFF', true);
  c.text(MARGIN + CONTENT_W - 105, y + 16, 'AMOUNT', 8, '#FFFFFF', true);
  y += 24;

  const allocs = donation.allocations.slice(0, 10);
  allocs.forEach((alloc, idx) => {
    const bg = idx % 2 === 0 ? '#FFFFFF' : '#FAF8F4';
    c.rectFillStroke(MARGIN + 12, y, CONTENT_W - 24, 34, bg, '#E6E2D8', 0.6);
    c.text(MARGIN + 22, y + 15, String(idx + 1).padStart(2, '0'), 8.5, '#2F5241', true);
    c.text(MARGIN + 52, y + 15, alloc.billOrCampaignRef.slice(0, 48), 8.5, '#1D2B24', true);
    if (alloc.anonymisedPatientId) {
      c.text(MARGIN + 52, y + 27, `Anonymised Patient Ref: ${alloc.anonymisedPatientId}`, 7.5, '#5C6B62', false);
    } else {
      c.text(MARGIN + 52, y + 27, 'Verified Partner Allocation', 7.5, '#5C6B62', false);
    }
    c.text(MARGIN + CONTENT_W - 165, y + 18, `${alloc.percent}%`, 8.5, '#5C6B62', false);
    c.text(MARGIN + CONTENT_W - 105, y + 18, formatBdtEnIn(alloc.amountBdt), 8.5, '#1D2B24', true);
    y += 34;
  });

  // Total row
  c.rectFillStroke(MARGIN + 12, y, CONTENT_W - 24, 28, '#EAF0EC', '#C6D8CC', 0.8);
  c.text(MARGIN + 52, y + 18, 'TOTAL VERIFIED DISTRIBUTION', 8.5, '#2F5241', true);
  c.text(MARGIN + CONTENT_W - 165, y + 18, '100%', 8.5, '#2F5241', true);
  c.text(MARGIN + CONTENT_W - 105, y + 18, formatBdtEnIn(donation.amountBdt), 9.5, '#1D2B24', true);

  // Scholar & Privacy Footer Note
  y += 48;
  c.rectFillStroke(MARGIN + 12, y, CONTENT_W - 24, 52, '#FAF8F4', '#E6E2D8', 0.8);
  c.text(
    MARGIN + 24,
    y + 18,
    isZakat
      ? 'Scholar-reviewed Zakat distribution paid directly to verified providers.'
      : 'Voluntary Sadaqah contribution processed directly for verified partner care.',
    8.5,
    '#2F5241',
    true,
  );
  c.text(
    MARGIN + 24,
    y + 34,
    'Patient identities and medical records remain anonymised to protect privacy.',
    8,
    '#5C6B62',
    false,
  );

  // Bottom bar
  c.line(MARGIN + 12, PAGE_H - 64, MARGIN + CONTENT_W - 12, PAGE_H - 64, '#E6E2D8', 0.8);
  c.text(MARGIN + 12, PAGE_H - 46, `Smart Zakat | Receipt #${receiptRef}`, 8, '#5C6B62', false);
  c.text(MARGIN + CONTENT_W - 160, PAGE_H - 46, 'Owner-Only Stewardship Copy', 8, '#5C6B62', false);

  return c.buildPdfBlob();
}

export function buildClientYearlyStatementPdfBlob(
  donations: Donation[],
  year: number,
  donorName: string,
  donorContact?: { phone?: string | null; email?: string | null },
): Blob {
  const c = new PdfCanvas();
  const totalZakat = donations.reduce((sum, d) => sum + d.amountBdt, 0);

  c.rectFill(0, 0, PAGE_W, PAGE_H, '#F7F5F0');
  c.rectFillStroke(MARGIN - 8, 28, CONTENT_W + 16, PAGE_H - 56, '#FFFFFF', '#E6E2D8', 1);

  // Header
  c.rectFill(MARGIN, 36, CONTENT_W, 88, '#2F5241');
  c.rectFill(MARGIN, 121, CONTENT_W, 3, '#C8A96E');
  c.drawLogo(MARGIN + 18, 56, 42);

  c.text(MARGIN + 72, 66, 'Smart Zakat', 17, '#FFFFFF', true);
  c.text(MARGIN + 72, 82, 'Annual Verified Zakat Stewardship Summary', 9, '#EAF0EC', false);
  c.text(MARGIN + 72, 96, 'Dhaka, Bangladesh | Zakat-Only Statement', 8, '#C8A96E', false);

  c.text(MARGIN + CONTENT_W - 170, 64, 'YEARLY STATEMENT', 11.5, '#FFFFFF', true);
  c.text(MARGIN + CONTENT_W - 170, 84, `Tax Year ${year}`, 15, '#C8A96E', true);
  c.text(MARGIN + CONTENT_W - 170, 100, 'VERIFIED ZAKAT GIFTS ONLY', 7.5, '#EAF0EC', true);

  let y = 142;
  c.rectFillStroke(MARGIN + 12, y, CONTENT_W - 24, 62, '#EAF0EC', '#D4DFD7', 1);
  c.text(MARGIN + 24, y + 20, 'DONOR NAME', 7.5, '#5C6B62', true);
  c.text(MARGIN + 24, y + 36, donorName, 11, '#1D2B24', true);
  c.text(
    MARGIN + 24,
    y + 50,
    donorContact?.phone || donorContact?.email || 'Verified Account',
    8,
    '#5C6B62',
    false,
  );

  c.text(MARGIN + CONTENT_W - 190, y + 20, `TOTAL VERIFIED ZAKAT (${year})`, 7.5, '#5C6B62', true);
  c.text(MARGIN + CONTENT_W - 190, y + 44, formatBdtEnIn(totalZakat), 17, '#2F5241', true);

  y = 224;
  c.text(MARGIN + 12, y, `VERIFIED ZAKAT TRANSACTIONS (${donations.length})`, 9.5, '#2F5241', true);
  y += 12;

  c.rectFill(MARGIN + 12, y, CONTENT_W - 24, 24, '#2F5241');
  c.text(MARGIN + 22, y + 16, 'DATE', 8, '#FFFFFF', true);
  c.text(MARGIN + 100, y + 16, 'RECEIPT REF', 8, '#FFFFFF', true);
  c.text(MARGIN + 190, y + 16, 'RECIPIENT SUMMARY', 8, '#FFFFFF', true);
  c.text(MARGIN + CONTENT_W - 105, y + 16, 'AMOUNT', 8, '#FFFFFF', true);
  y += 24;

  if (donations.length === 0) {
    c.rectFillStroke(MARGIN + 12, y, CONTENT_W - 24, 34, '#FAF8F4', '#E6E2D8', 0.8);
    c.text(MARGIN + 24, y + 21, `No verified Zakat-type gifts recorded for ${year}.`, 9, '#5C6B62', false);
    y += 34;
  } else {
    donations.slice(0, 14).forEach((d, idx) => {
      const bg = idx % 2 === 0 ? '#FFFFFF' : '#FAF8F4';
      c.rectFillStroke(MARGIN + 12, y, CONTENT_W - 24, 28, bg, '#E6E2D8', 0.6);
      c.text(MARGIN + 22, y + 18, formatDateReadable(d.date), 8, '#5C6B62', false);
      c.text(MARGIN + 100, y + 18, d.receipt?.receiptRef ?? `TX-${d.id}`, 8, '#2F5241', true);
      c.text(MARGIN + 190, y + 18, d.summaryLabel.slice(0, 36), 8.5, '#1D2B24', false);
      c.text(MARGIN + CONTENT_W - 105, y + 18, formatBdtEnIn(d.amountBdt), 8.5, '#1D2B24', true);
      y += 28;
    });
  }

  c.rectFillStroke(MARGIN + 12, y, CONTENT_W - 24, 28, '#EAF0EC', '#C6D8CC', 0.8);
  c.text(MARGIN + 22, y + 18, `TOTAL VERIFIED ZAKAT FOR ${year}`, 8.5, '#2F5241', true);
  c.text(MARGIN + CONTENT_W - 105, y + 18, formatBdtEnIn(totalZakat), 9.5, '#1D2B24', true);

  c.line(MARGIN + 12, PAGE_H - 64, MARGIN + CONTENT_W - 12, PAGE_H - 64, '#E6E2D8', 0.8);
  c.text(
    MARGIN + 12,
    PAGE_H - 46,
    'General donations (Sadaqah) are excluded from this Zakat statement.',
    8,
    '#5C6B62',
    false,
  );

  return c.buildPdfBlob();
}
