import fs from 'node:fs';
import PDFDocument from 'pdfkit';
import { Donation } from '../../../src/domain/types';
import type { ZakatHistorySummary } from '../../../src/domain/zakatSummary';

export interface DonorContactInfo {
  phone?: string | null;
  email?: string | null;
}

const BRAND = {
  forest: '#2F5241',
  forestDark: '#1D2B24',
  muted: '#5C6B62',
  cream: '#F7F5F0',
  paper: '#FAF8F4',
  sage: '#EAF0EC',
  border: '#E6E2D8',
  fieldLine: '#D4CEC0',
  gold: '#C8A96E',
  goldDark: '#8C6429',
  white: '#FFFFFF',
};

const PAGE_W = 595.28;
const PAGE_H = 841.89;
const MARGIN = 40;
const CONTENT_W = PAGE_W - MARGIN * 2;

const NOTO_REGULAR_PATH = '/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf';
const NOTO_BOLD_PATH = '/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf';

function configureFonts(doc: PDFKit.PDFDocument): { regular: string; bold: string } {
  if (fs.existsSync(NOTO_REGULAR_PATH) && fs.existsSync(NOTO_BOLD_PATH)) {
    doc.registerFont('SmartSans', NOTO_REGULAR_PATH);
    doc.registerFont('SmartSans-Bold', NOTO_BOLD_PATH);
    return { regular: 'SmartSans', bold: 'SmartSans-Bold' };
  }
  return { regular: 'Helvetica', bold: 'Helvetica-Bold' };
}

function renderPdfBuffer(
  build: (doc: PDFKit.PDFDocument, fonts: { regular: string; bold: string }) => void,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margins: { top: MARGIN, left: MARGIN, right: MARGIN, bottom: 20 },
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

function drawBrandLogo(doc: PDFKit.PDFDocument, x: number, y: number, size = 42): void {
  // Warm cream badge matching the Manobshetu (মানবসেতু) brand emblem
  doc.save();
  doc.roundedRect(x, y, size, size, 9).fillAndStroke('#F4EBDD', '#E0D3BC');

  const s = size / 100;
  const px = (vx: number) => x + vx * s;
  const py = (vy: number) => y + vy * s;

  // Halo arcs
  doc.strokeColor('#9CB7A5').lineWidth(3.2 * s).lineCap('round');
  doc.moveTo(px(36), py(50)).bezierCurveTo(px(34), py(26), px(58), py(18), px(72), py(31)).stroke();
  doc.strokeColor('#D8C7A6').lineWidth(2.6 * s).lineCap('round');
  doc.moveTo(px(47), py(30)).bezierCurveTo(px(62), py(26), px(73), py(38), px(70), py(54)).stroke();

  // Bridge arches
  doc.strokeColor('#274837').lineWidth(4.8 * s).lineCap('round');
  doc.moveTo(px(19), py(82)).bezierCurveTo(px(31), py(58), px(46), py(51), px(58), py(51)).stroke();
  doc.strokeColor('#6B8575').lineWidth(3.8 * s).lineCap('round');
  doc.moveTo(px(29), py(82)).bezierCurveTo(px(38), py(64), px(48), py(58), px(57), py(58)).stroke();

  // Right piers
  doc.strokeColor('#274837').lineWidth(4.2 * s);
  doc.moveTo(px(67), py(69)).lineTo(px(76), py(82)).stroke();
  doc.strokeColor('#6B8575').lineWidth(3.6 * s);
  doc.moveTo(px(73), py(65)).lineTo(px(84), py(82)).stroke();

  // Three stylized arching figures
  doc.circle(px(29), py(40), 4.6 * s).fill('#274837');
  doc.strokeColor('#274837').lineWidth(4 * s).lineCap('round');
  doc.moveTo(px(16), py(38)).bezierCurveTo(px(22), py(45), px(27), py(49), px(31), py(56)).stroke();

  doc.circle(px(55), py(36), 4.8 * s).fill('#274837');
  doc.strokeColor('#274837').lineWidth(4.4 * s).lineCap('round');
  doc.moveTo(px(44), py(37)).bezierCurveTo(px(62), py(46), px(67), py(66), px(48), py(75)).stroke();

  doc.circle(px(71), py(39), 4.6 * s).fill('#6B8575');
  doc.strokeColor('#6B8575').lineWidth(4.2 * s).lineCap('round');
  doc.moveTo(px(84), py(36)).bezierCurveTo(px(75), py(50), px(72), py(72), px(49), py(76)).stroke();

  doc.restore();
}

function drawHeaderBand(
  doc: PDFKit.PDFDocument,
  fonts: { regular: string; bold: string },
  titleRight: string,
  refText: string,
  statusText: string,
): void {
  // Top brand accent strip
  doc.rect(0, 0, PAGE_W, 8).fill(BRAND.forest);
  doc.rect(0, 8, PAGE_W, 2).fill(BRAND.gold);

  // Logo + Organization Details (top-left)
  drawBrandLogo(doc, MARGIN, 28, 42);

  doc
    .font(fonts.bold)
    .fontSize(17.5)
    .fillColor(BRAND.forestDark)
    .text('Manobshetu', MARGIN + 54, 26, { lineBreak: false });
  doc
    .font(fonts.regular)
    .fontSize(9)
    .fillColor(BRAND.muted)
    .text('Humanitarian Support, Zakat & Medical Relief', MARGIN + 54, 49, { lineBreak: false });
  doc
    .font(fonts.regular)
    .fontSize(8.2)
    .fillColor(BRAND.muted)
    .text('Dhaka, Bangladesh  ·  Scholar-Reviewed Ledger', MARGIN + 54, 62, { lineBreak: false });

  // Receipt Title + Reference Number (top-right, matching reference structure)
  doc
    .font(fonts.bold)
    .fontSize(13)
    .fillColor(BRAND.forest)
    .text(titleRight, 310, 26, { width: PAGE_W - MARGIN - 310, align: 'right', lineBreak: false });

  doc
    .font(fonts.bold)
    .fontSize(19)
    .fillColor(BRAND.forestDark)
    .text(refText, 310, 44, { width: PAGE_W - MARGIN - 310, align: 'right', lineBreak: false });

  doc
    .font(fonts.bold)
    .fontSize(8)
    .fillColor(BRAND.goldDark)
    .text(statusText, 310, 69, { width: PAGE_W - MARGIN - 310, align: 'right', lineBreak: false });

  // Gold hairline separator
  doc
    .strokeColor(BRAND.gold)
    .lineWidth(1)
    .moveTo(MARGIN, 88)
    .lineTo(PAGE_W - MARGIN, 88)
    .stroke();
}

function drawReceiptField(
  doc: PDFKit.PDFDocument,
  fonts: { regular: string; bold: string },
  x: number,
  y: number,
  width: number,
  label: string,
  value: string,
  valueColor = BRAND.forestDark,
  boldValue = false,
): void {
  doc.font(fonts.regular).fontSize(8.5).fillColor(BRAND.muted).text(label, x, y, { lineBreak: false });
  const labelW = doc.widthOfString(label) + 7;
  doc
    .font(boldValue ? fonts.bold : fonts.regular)
    .fontSize(9.5)
    .fillColor(valueColor)
    .text(value, x + labelW, y - 1.5, {
      width: Math.max(40, width - labelW),
      height: 13,
      ellipsis: true,
    });

  // Clean horizontal field line matching classic receipt layout
  doc
    .strokeColor(BRAND.fieldLine)
    .lineWidth(0.75)
    .moveTo(x + labelW, y + 13)
    .lineTo(x + width, y + 13)
    .stroke();
}

function formatReceiptDate(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function drawFooter(
  doc: PDFKit.PDFDocument,
  fonts: { regular: string; bold: string },
  verificationToken?: string | null,
): void {
  const footerY = PAGE_H - 64;
  doc
    .strokeColor(BRAND.border)
    .lineWidth(0.75)
    .moveTo(MARGIN, footerY)
    .lineTo(PAGE_W - MARGIN, footerY)
    .stroke();

  doc
    .font(fonts.regular)
    .fontSize(7.8)
    .fillColor(BRAND.muted)
    .text(
      'Privacy Safeguard: Patient identities and clinical documents are anonymised across all donor receipts.',
      MARGIN,
      footerY + 8,
      { width: CONTENT_W, lineBreak: false },
    );

  const rightFooter = verificationToken
    ? `Token: ${verificationToken}  ·  Amounts in BDT`
    : 'Manobshetu  ·  Amounts recorded in BDT';
  doc
    .font(fonts.regular)
    .fontSize(7.8)
    .fillColor(BRAND.muted)
    .text('Manobshetu — Official Proof of Payment', MARGIN, footerY + 21, { lineBreak: false });
  doc
    .font(fonts.regular)
    .fontSize(7.8)
    .fillColor(BRAND.muted)
    .text(rightFooter, MARGIN, footerY + 21, { width: CONTENT_W, align: 'right', lineBreak: false });
}

export async function generateReceiptPdf(
  donation: Donation,
  donorName: string,
  donorContact?: DonorContactInfo,
): Promise<Buffer> {
  return renderPdfBuffer((doc, fonts) => {
    const receiptRef = donation.receipt?.receiptRef ?? `TX-${donation.id}`;
    const statusLabel = `PAYMENT VERIFIED${donation.isSandbox ? '  ·  SANDBOX' : ''}`;

    drawHeaderBand(doc, fonts, 'DONATION RECEIPT', receiptRef, statusLabel);

    // Structured Donor & Gift Details Card (inspired by classic receipt grid)
    const cardY = 104;
    const cardH = 192;
    doc.roundedRect(MARGIN, cardY, CONTENT_W, cardH, 10).fillAndStroke(BRAND.paper, BRAND.border);

    const leftX = MARGIN + 18;
    const rightX = MARGIN + 272;
    const colWLeft = 240;
    const colWRight = 225;

    const cleanName = donorName.trim() || 'Registered Donor';
    const displayedDonorName = donation.anonymous ? `${cleanName} (Publicly Anonymous)` : cleanName;
    const contactValue =
      donorContact?.phone?.trim() || donorContact?.email?.trim() || 'Verified Account';
    const giftTypeLabel =
      donation.type === 'zakat' ? 'Zakat (Obligatory Charity)' : 'General Donation (Sadaqah)';
    const amountLabel = `BDT ${donation.amountBdt.toLocaleString('en-IN')}`;
    const methodLabel = donation.paymentMethod.replace('_', ' ').toUpperCase();
    const providerRefLabel = donation.providerReference || receiptRef;

    // Row 1: Date & Status
    drawReceiptField(doc, fonts, leftX, cardY + 18, colWLeft, 'Date:', formatReceiptDate(donation.date));
    drawReceiptField(
      doc,
      fonts,
      rightX,
      cardY + 18,
      colWRight,
      'Receipt Status:',
      donation.isSandbox ? 'Verified (Sandbox)' : 'Verified Payment',
      BRAND.forest,
      true,
    );

    // Row 2: Donor Name & Phone / Contact (explicitly matching uploaded receipt template)
    drawReceiptField(
      doc,
      fonts,
      leftX,
      cardY + 52,
      colWLeft,
      'Donor Name:',
      displayedDonorName,
      BRAND.forestDark,
      true,
    );
    drawReceiptField(doc, fonts, rightX, cardY + 52, colWRight, 'Phone / Contact:', contactValue);

    // Row 3: Gift Classification & Amount
    drawReceiptField(
      doc,
      fonts,
      leftX,
      cardY + 86,
      colWLeft,
      'Classification:',
      giftTypeLabel,
      BRAND.forest,
      true,
    );
    drawReceiptField(
      doc,
      fonts,
      rightX,
      cardY + 86,
      colWRight,
      'Amount (BDT):',
      amountLabel,
      BRAND.forest,
      true,
    );

    // Row 4: Payment Method & Reference / Verified By
    drawReceiptField(
      doc,
      fonts,
      leftX,
      cardY + 120,
      colWLeft,
      'Payment Method:',
      `${methodLabel} (${providerRefLabel})`,
    );
    drawReceiptField(doc, fonts, rightX, cardY + 120, colWRight, 'Authorized Office:', 'Manobshetu Verification');

    // Bottom Eligibility / Classification Callout Strip inside card
    const noteText =
      donation.type === 'zakat' && donation.receipt?.scholarEligibilityNote
        ? `Zakat Eligibility: ${donation.receipt.scholarEligibilityNote}`
        : 'Sadaqah Notice: Voluntary general donation tracked separately and never counted as Zakat.';
    doc.roundedRect(leftX, cardY + 150, CONTENT_W - 36, 28, 6).fill(BRAND.sage);
    doc
      .font(fonts.bold)
      .fontSize(8.2)
      .fillColor(BRAND.forest)
      .text(noteText, leftX + 10, cardY + 158, {
        width: CONTENT_W - 56,
        height: 14,
        ellipsis: true,
      });

    // "Where your money went" Section
    let cursorY = cardY + cardH + 24;
    doc
      .font(fonts.bold)
      .fontSize(13)
      .fillColor(BRAND.forestDark)
      .text('Where your money went', MARGIN, cursorY);
    doc
      .font(fonts.regular)
      .fontSize(8.8)
      .fillColor(BRAND.muted)
      .text(
        'Recipient breakdown, hospital bill or campaign reference, anonymised patient ID, and allocated share.',
        MARGIN,
        cursorY + 19,
      );

    cursorY += 40;

    // Table Header
    const colIdxW = 24;
    const colDescW = 248;
    const colPatientW = 86;
    const colShareW = 54;
    const colAmtW = 87;

    const drawTableHeader = (y: number) => {
      doc.roundedRect(MARGIN, y, CONTENT_W, 26, 5).fill(BRAND.forest);
      doc.font(fonts.bold).fontSize(8.2).fillColor(BRAND.white);
      doc.text('#', MARGIN + 10, y + 8, { width: colIdxW });
      doc.text('Recipient & Bill / Campaign Reference', MARGIN + 34, y + 8, { width: colDescW });
      doc.text('Patient Ref', MARGIN + 286, y + 8, { width: colPatientW });
      doc.text('Share', MARGIN + 374, y + 8, { width: colShareW, align: 'right' });
      doc.text('Amount (BDT)', MARGIN + 428, y + 8, { width: colAmtW - 8, align: 'right' });
    };

    drawTableHeader(cursorY);
    cursorY += 26;

    const allocations = donation.allocations;
    if (allocations.length === 0) {
      doc.rect(MARGIN, cursorY, CONTENT_W, 30).fillAndStroke(BRAND.white, BRAND.border);
      doc
        .font(fonts.regular)
        .fontSize(9.2)
        .fillColor(BRAND.forestDark)
        .text(donation.summaryLabel || 'Verified Partner Allocation', MARGIN + 12, cursorY + 9, {
          width: 340,
        });
      doc
        .font(fonts.bold)
        .fontSize(9.2)
        .text('100%', MARGIN + 374, cursorY + 9, { width: colShareW, align: 'right' });
      doc.text(amountLabel, MARGIN + 428, cursorY + 9, { width: colAmtW - 8, align: 'right' });
      cursorY += 30;
    } else {
      allocations.forEach((alloc, idx) => {
        doc.font(fonts.bold).fontSize(9);
        const textH = doc.heightOfString(alloc.billOrCampaignRef, { width: colDescW - 6 });
        const rowH = Math.max(30, textH + 16);

        if (cursorY + rowH > PAGE_H - 120) {
          drawFooter(doc, fonts, donation.receipt?.verificationToken);
          doc.addPage();
          cursorY = MARGIN + 12;
          drawTableHeader(cursorY);
          cursorY += 26;
        }

        const bg = idx % 2 === 0 ? BRAND.white : BRAND.paper;
        doc.rect(MARGIN, cursorY, CONTENT_W, rowH).fill(bg);
        doc
          .strokeColor(BRAND.border)
          .lineWidth(0.75)
          .moveTo(MARGIN, cursorY + rowH)
          .lineTo(PAGE_W - MARGIN, cursorY + rowH)
          .stroke();

        const patientLabel = alloc.anonymisedPatientId ? alloc.anonymisedPatientId : 'Campaign';

        doc
          .font(fonts.regular)
          .fontSize(8.8)
          .fillColor(BRAND.muted)
          .text(String(idx + 1), MARGIN + 10, cursorY + 9.5, { width: colIdxW });
        doc
          .font(fonts.bold)
          .fontSize(9)
          .fillColor(BRAND.forestDark)
          .text(alloc.billOrCampaignRef, MARGIN + 34, cursorY + 9, { width: colDescW - 6 });
        doc
          .font(fonts.regular)
          .fontSize(8.8)
          .fillColor(BRAND.muted)
          .text(patientLabel, MARGIN + 286, cursorY + 9.5, { width: colPatientW });
        doc
          .font(fonts.regular)
          .fontSize(9)
          .fillColor(BRAND.forestDark)
          .text(`${alloc.percent}%`, MARGIN + 374, cursorY + 9.5, {
            width: colShareW,
            align: 'right',
          });
        doc
          .font(fonts.bold)
          .fontSize(9)
          .fillColor(BRAND.forest)
          .text(`BDT ${alloc.amountBdt.toLocaleString('en-US')}`, MARGIN + 428, cursorY + 9.5, {
            width: colAmtW - 8,
            align: 'right',
          });

        cursorY += rowH;
      });
    }

    // Total Summary Row
    doc.roundedRect(MARGIN, cursorY, CONTENT_W, 30, 4).fill(BRAND.sage);
    doc
      .font(fonts.bold)
      .fontSize(9)
      .fillColor(BRAND.forestDark)
      .text('Total Verified Allocation', MARGIN + 12, cursorY + 9.5, { width: 165 });
    doc
      .font(fonts.regular)
      .fontSize(8.2)
      .fillColor(BRAND.muted)
      .text(
        `Estimated lives positively affected: ${donation.peopleHelpedEstimate}`,
        MARGIN + 180,
        cursorY + 10,
        { width: 195 },
      );
    doc
      .font(fonts.bold)
      .fontSize(9)
      .fillColor(BRAND.forestDark)
      .text('100%', MARGIN + 374, cursorY + 9.5, { width: colShareW, align: 'right' });
    doc
      .font(fonts.bold)
      .fontSize(9.5)
      .fillColor(BRAND.forest)
      .text(amountLabel, MARGIN + 428, cursorY + 9, { width: colAmtW - 8, align: 'right' });

    cursorY += 46;

    // Verification & Record Note Box
    if (cursorY < PAGE_H - 115) {
      doc.roundedRect(MARGIN, cursorY, CONTENT_W, 46, 8).fillAndStroke(BRAND.paper, BRAND.border);
      doc
        .font(fonts.bold)
        .fontSize(8.8)
        .fillColor(BRAND.forestDark)
        .text('Record & Verification Summary', MARGIN + 14, cursorY + 9);
      doc
        .font(fonts.regular)
        .fontSize(8.2)
        .fillColor(BRAND.muted)
        .text(
          `Keep this receipt for your personal records. Verification Token: ${
            donation.receipt?.verificationToken ?? 'N/A'
          }`,
          MARGIN + 14,
          cursorY + 24,
          { width: CONTENT_W - 28 },
        );
    }

    drawFooter(doc, fonts, donation.receipt?.verificationToken);
  });
}

export async function generateYearlyZakatStatementPdf(
  zakatDonations: Donation[],
  year: number,
  donorName: string,
  donorContact?: DonorContactInfo,
): Promise<Buffer> {
  return renderPdfBuffer((doc, fonts) => {
    drawHeaderBand(
      doc,
      fonts,
      'YEARLY ZAKAT STATEMENT',
      String(year),
      'VERIFIED ZAKAT GIFTS ONLY  ·  SRS BR-16',
    );

    const total = zakatDonations.reduce((sum, d) => sum + d.amountBdt, 0);
    const totalLives = zakatDonations.reduce((sum, d) => sum + (d.peopleHelpedEstimate || 0), 0);

    // Donor & Summary Card
    const cardY = 104;
    doc.roundedRect(MARGIN, cardY, CONTENT_W, 112, 10).fillAndStroke(BRAND.paper, BRAND.border);
    const leftX = MARGIN + 18;
    const rightX = MARGIN + 272;
    const colWLeft = 240;
    const colWRight = 225;
    const contactValue =
      donorContact?.phone?.trim() || donorContact?.email?.trim() || 'Verified Account';

    drawReceiptField(
      doc,
      fonts,
      leftX,
      cardY + 18,
      colWLeft,
      'Prepared For:',
      donorName.trim() || 'Registered Donor',
      BRAND.forestDark,
      true,
    );
    drawReceiptField(doc, fonts, rightX, cardY + 18, colWRight, 'Phone / Contact:', contactValue);

    drawReceiptField(
      doc,
      fonts,
      leftX,
      cardY + 52,
      colWLeft,
      `Total Zakat (${year}):`,
      `BDT ${total.toLocaleString('en-US')}`,
      BRAND.forest,
      true,
    );
    drawReceiptField(
      doc,
      fonts,
      rightX,
      cardY + 52,
      colWRight,
      'Lives Positively Affected:',
      String(totalLives),
      BRAND.forestDark,
      true,
    );

    doc.roundedRect(leftX, cardY + 78, CONTENT_W - 36, 22, 5).fill(BRAND.sage);
    doc
      .font(fonts.bold)
      .fontSize(7.8)
      .fillColor(BRAND.forest)
      .text(
        'General donations (Sadaqah) are tracked separately and excluded from this yearly Zakat statement.',
        leftX + 10,
        cardY + 84,
      );

    let cursorY = cardY + 132;
    doc
      .font(fonts.bold)
      .fontSize(12.5)
      .fillColor(BRAND.forestDark)
      .text(`Verified Zakat Contributions (${year})`, MARGIN, cursorY);
    cursorY += 22;

    const drawStmtHeader = (y: number) => {
      doc.roundedRect(MARGIN, y, CONTENT_W, 25, 5).fill(BRAND.forest);
      doc.font(fonts.bold).fontSize(8.2).fillColor(BRAND.white);
      doc.text('Date', MARGIN + 10, y + 7.5, { width: 72 });
      doc.text('Receipt Ref', MARGIN + 86, y + 7.5, { width: 78 });
      doc.text('Recipient Allocation Summary', MARGIN + 170, y + 7.5, { width: 175 });
      doc.text('Method', MARGIN + 350, y + 7.5, { width: 65 });
      doc.text('Amount (BDT)', MARGIN + 418, y + 7.5, { width: 88, align: 'right' });
    };

    if (zakatDonations.length === 0) {
      doc.roundedRect(MARGIN, cursorY, CONTENT_W, 48, 8).fillAndStroke(BRAND.white, BRAND.border);
      doc
        .font(fonts.regular)
        .fontSize(9.5)
        .fillColor(BRAND.muted)
        .text(`No verified Zakat gifts recorded for ${year}.`, MARGIN + 16, cursorY + 17);
    } else {
      drawStmtHeader(cursorY);
      cursorY += 25;

      zakatDonations.forEach((d, idx) => {
        if (cursorY + 30 > PAGE_H - 90) {
          drawFooter(doc, fonts);
          doc.addPage();
          cursorY = MARGIN + 12;
          drawStmtHeader(cursorY);
          cursorY += 25;
        }
        const ref = d.receipt?.receiptRef ?? `TX-${d.id}`;
        const dateStr = formatReceiptDate(d.date);
        const bg = idx % 2 === 0 ? BRAND.white : BRAND.paper;
        doc.rect(MARGIN, cursorY, CONTENT_W, 28).fill(bg);
        doc
          .strokeColor(BRAND.border)
          .lineWidth(0.75)
          .moveTo(MARGIN, cursorY + 28)
          .lineTo(PAGE_W - MARGIN, cursorY + 28)
          .stroke();

        doc
          .font(fonts.regular)
          .fontSize(8.8)
          .fillColor(BRAND.muted)
          .text(dateStr, MARGIN + 10, cursorY + 8.5, { width: 72 });
        doc
          .font(fonts.bold)
          .fontSize(8.8)
          .fillColor(BRAND.forestDark)
          .text(ref, MARGIN + 86, cursorY + 8.5, { width: 78 });
        doc
          .font(fonts.regular)
          .fontSize(8.8)
          .fillColor(BRAND.forestDark)
          .text(d.summaryLabel, MARGIN + 170, cursorY + 8.5, {
            width: 175,
            height: 13,
            ellipsis: true,
          });
        doc
          .font(fonts.regular)
          .fontSize(8.2)
          .fillColor(BRAND.muted)
          .text(d.paymentMethod.replace('_', ' ').toUpperCase(), MARGIN + 350, cursorY + 9, {
            width: 65,
          });
        doc
          .font(fonts.bold)
          .fontSize(9)
          .fillColor(BRAND.forest)
          .text(`BDT ${d.amountBdt.toLocaleString('en-US')}`, MARGIN + 418, cursorY + 8.5, {
            width: 88,
            align: 'right',
          });

        cursorY += 28;
      });

      doc.roundedRect(MARGIN, cursorY, CONTENT_W, 28, 4).fill(BRAND.sage);
      doc
        .font(fonts.bold)
        .fontSize(9)
        .fillColor(BRAND.forestDark)
        .text(`Total Verified Zakat (${year})`, MARGIN + 10, cursorY + 8.5, { width: 250 });
      doc
        .font(fonts.bold)
        .fontSize(9.5)
        .fillColor(BRAND.forest)
        .text(`BDT ${total.toLocaleString('en-US')}`, MARGIN + 418, cursorY + 8, {
          width: 88,
          align: 'right',
        });
    }

    drawFooter(doc, fonts);
  });
}

function formatMethodLabel(method: string): string {
  if (method === 'bkash') return 'bKash';
  if (method === 'nagad') return 'Nagad';
  if (method === 'card') return 'Card';
  if (method === 'bank_transfer') return 'Bank Transfer';
  return method.replace(/_/g, ' ').toUpperCase();
}

function formatBdtAmount(amount: number): string {
  return `BDT ${Math.round(amount).toLocaleString('en-IN')}`;
}

export async function generateZakatHistorySummaryPdf(
  summary: ZakatHistorySummary,
  donorName: string,
  donorContact?: DonorContactInfo,
): Promise<Buffer> {
  return renderPdfBuffer((doc, fonts) => {
    const ensurePageSpace = (requiredHeight: number, currentY: number): number => {
      if (currentY + requiredHeight > PAGE_H - 86) {
        drawFooter(doc, fonts);
        doc.addPage();
        return MARGIN + 12;
      }
      return currentY;
    };

    drawHeaderBand(
      doc,
      fonts,
      'ZAKAT PAYMENT HISTORY',
      summary.periodCode,
      'PERSONAL FINANCIAL TRACKING  ·  VERIFIED ZAKAT ONLY',
    );

    // 1. Account & Financial Summary Card
    const cardY = 104;
    const cardH = 160;
    doc.roundedRect(MARGIN, cardY, CONTENT_W, cardH, 10).fillAndStroke(BRAND.paper, BRAND.border);

    const leftX = MARGIN + 18;
    const rightX = MARGIN + 272;
    const colWLeft = 240;
    const colWRight = 225;
    const cleanName = donorName.trim() || 'Registered Donor';
    const contactValue =
      donorContact?.phone?.trim() || donorContact?.email?.trim() || 'Verified Account';

    drawReceiptField(doc, fonts, leftX, cardY + 16, colWLeft, 'Prepared For:', cleanName, BRAND.forestDark, true);
    drawReceiptField(doc, fonts, rightX, cardY + 16, colWRight, 'Phone / Contact:', contactValue);

    drawReceiptField(doc, fonts, leftX, cardY + 48, colWLeft, 'Reporting Period:', summary.periodLabel, BRAND.forestDark, true);
    drawReceiptField(doc, fonts, rightX, cardY + 48, colWRight, 'Generated On:', formatReceiptDate(summary.generatedAt));

    drawReceiptField(
      doc,
      fonts,
      leftX,
      cardY + 80,
      colWLeft,
      'Total Zakat Paid:',
      formatBdtAmount(summary.totalZakatPaidBdt),
      BRAND.forest,
      true,
    );
    drawReceiptField(
      doc,
      fonts,
      rightX,
      cardY + 80,
      colWRight,
      'Verified Payments:',
      `${summary.transactionCount} (Avg ${formatBdtAmount(summary.averagePaymentBdt)})`,
      BRAND.forestDark,
      true,
    );

    // Obligation tracking banner inside card
    const obText =
      summary.latestZakatDueBdt > 0
        ? `${summary.currentYear} Obligation Tracking (${(summary.latestNisabBasis || 'silver').toUpperCase()} Nisab): Calculated Due ${formatBdtAmount(summary.latestZakatDueBdt)}  ·  Paid ${formatBdtAmount(summary.currentYearZakatPaidBdt)} (${summary.obligationFulfillmentPercent}%)  ·  Remaining ${formatBdtAmount(summary.remainingObligationBdt)}`
        : `${summary.currentYear} Obligation Tracking: Paid ${formatBdtAmount(summary.currentYearZakatPaidBdt)} this year  ·  Save a Zakat calculation in Manobshetu to track remaining annual balance.`;

    doc.roundedRect(leftX, cardY + 114, CONTENT_W - 36, 32, 6).fill(BRAND.sage);
    doc
      .font(fonts.bold)
      .fontSize(7.8)
      .fillColor(BRAND.forest)
      .text(obText, leftX + 10, cardY + 122, {
        width: CONTENT_W - 56,
        lineGap: 2,
      });

    let cursorY = cardY + cardH + 20;

    // 2. Side-by-side Annual Breakdown & Payment Method Breakdown
    if (summary.payments.length > 0) {
      const halfGap = 14;
      const halfW = (CONTENT_W - halfGap) / 2;
      const leftBoxX = MARGIN;
      const rightBoxX = MARGIN + halfW + halfGap;

      const annualRows = summary.yearlyBreakdown.slice(0, 6);
      const methodRows = summary.paymentMethodBreakdown.slice(0, 6);
      const maxRows = Math.max(annualRows.length, methodRows.length, 1);
      const blockH = 44 + maxRows * 22 + 12;

      cursorY = ensurePageSpace(blockH, cursorY);

      // Left box: Annual Breakdown
      doc.roundedRect(leftBoxX, cursorY, halfW, blockH, 8).fillAndStroke(BRAND.white, BRAND.border);
      doc
        .font(fonts.bold)
        .fontSize(9.5)
        .fillColor(BRAND.forestDark)
        .text('Annual Zakat Breakdown', leftBoxX + 12, cursorY + 11);
      doc
        .font(fonts.bold)
        .fontSize(7.5)
        .fillColor(BRAND.muted)
        .text('Year', leftBoxX + 12, cursorY + 29, { width: 42 })
        .text('Gifts', leftBoxX + 56, cursorY + 29, { width: 32, align: 'right' })
        .text('Amount', leftBoxX + 94, cursorY + 29, { width: 96, align: 'right' })
        .text('Share', leftBoxX + 194, cursorY + 29, { width: 44, align: 'right' });

      doc
        .strokeColor(BRAND.border)
        .lineWidth(0.75)
        .moveTo(leftBoxX + 10, cursorY + 41)
        .lineTo(leftBoxX + halfW - 10, cursorY + 41)
        .stroke();

      annualRows.forEach((row, idx) => {
        const ry = cursorY + 47 + idx * 22;
        doc
          .font(fonts.bold)
          .fontSize(8.4)
          .fillColor(BRAND.forestDark)
          .text(String(row.year), leftBoxX + 12, ry, { width: 42 });
        doc
          .font(fonts.regular)
          .fontSize(8.4)
          .fillColor(BRAND.muted)
          .text(String(row.paymentCount), leftBoxX + 56, ry, { width: 32, align: 'right' });
        doc
          .font(fonts.bold)
          .fontSize(8.4)
          .fillColor(BRAND.forest)
          .text(formatBdtAmount(row.totalBdt), leftBoxX + 94, ry, { width: 96, align: 'right' });
        doc
          .font(fonts.regular)
          .fontSize(8.2)
          .fillColor(BRAND.muted)
          .text(`${row.sharePercent}%`, leftBoxX + 194, ry, { width: 44, align: 'right' });
      });

      // Right box: Payment Method Breakdown
      doc.roundedRect(rightBoxX, cursorY, halfW, blockH, 8).fillAndStroke(BRAND.white, BRAND.border);
      doc
        .font(fonts.bold)
        .fontSize(9.5)
        .fillColor(BRAND.forestDark)
        .text('Payment Method Summary', rightBoxX + 12, cursorY + 11);
      doc
        .font(fonts.bold)
        .fontSize(7.5)
        .fillColor(BRAND.muted)
        .text('Method', rightBoxX + 12, cursorY + 29, { width: 72 })
        .text('Gifts', rightBoxX + 84, cursorY + 29, { width: 28, align: 'right' })
        .text('Amount', rightBoxX + 114, cursorY + 29, { width: 80, align: 'right' })
        .text('Share', rightBoxX + 196, cursorY + 29, { width: 42, align: 'right' });

      doc
        .strokeColor(BRAND.border)
        .lineWidth(0.75)
        .moveTo(rightBoxX + 10, cursorY + 41)
        .lineTo(rightBoxX + halfW - 10, cursorY + 41)
        .stroke();

      methodRows.forEach((row, idx) => {
        const ry = cursorY + 47 + idx * 22;
        doc
          .font(fonts.bold)
          .fontSize(8.4)
          .fillColor(BRAND.forestDark)
          .text(formatMethodLabel(row.method), rightBoxX + 12, ry, {
            width: 72,
            height: 12,
            ellipsis: true,
          });
        doc
          .font(fonts.regular)
          .fontSize(8.4)
          .fillColor(BRAND.muted)
          .text(String(row.paymentCount), rightBoxX + 84, ry, { width: 28, align: 'right' });
        doc
          .font(fonts.bold)
          .fontSize(8.4)
          .fillColor(BRAND.forest)
          .text(formatBdtAmount(row.totalBdt), rightBoxX + 114, ry, { width: 80, align: 'right' });
        doc
          .font(fonts.regular)
          .fontSize(8.2)
          .fillColor(BRAND.muted)
          .text(`${row.sharePercent}%`, rightBoxX + 196, ry, { width: 42, align: 'right' });
      });

      cursorY += blockH + 18;

      // 3. Recipient & Hospital Allocation Summary
      if (summary.recipientBreakdown.length > 0) {
        const recipientsToShow = summary.recipientBreakdown.slice(0, 6);
        const recBoxH = 42 + recipientsToShow.length * 22 + 10;
        cursorY = ensurePageSpace(recBoxH, cursorY);

        doc.roundedRect(MARGIN, cursorY, CONTENT_W, recBoxH, 8).fillAndStroke(BRAND.white, BRAND.border);
        doc
          .font(fonts.bold)
          .fontSize(9.5)
          .fillColor(BRAND.forestDark)
          .text('Zakat-Eligible Recipient Allocation Summary', MARGIN + 12, cursorY + 11);
        doc
          .font(fonts.regular)
          .fontSize(7.8)
          .fillColor(BRAND.muted)
          .text(
            `Estimated lives supported: ${summary.totalLivesAffected.toLocaleString('en-IN')}`,
            MARGIN + 250,
            cursorY + 12,
            { width: CONTENT_W - 262, align: 'right' },
          );

        doc
          .strokeColor(BRAND.border)
          .lineWidth(0.75)
          .moveTo(MARGIN + 10, cursorY + 34)
          .lineTo(PAGE_W - MARGIN - 10, cursorY + 34)
          .stroke();

        recipientsToShow.forEach((rec, idx) => {
          const ry = cursorY + 41 + idx * 22;
          doc
            .font(fonts.bold)
            .fontSize(8.5)
            .fillColor(BRAND.forestDark)
            .text(rec.recipientLabel, MARGIN + 12, ry, {
              width: 265,
              height: 12,
              ellipsis: true,
            });
          doc
            .font(fonts.regular)
            .fontSize(8.2)
            .fillColor(BRAND.muted)
            .text(`${rec.allocationCount} allocation(s)`, MARGIN + 282, ry, {
              width: 80,
              align: 'right',
            });
          doc
            .font(fonts.bold)
            .fontSize(8.5)
            .fillColor(BRAND.forest)
            .text(formatBdtAmount(rec.totalBdt), MARGIN + 368, ry, {
              width: 88,
              align: 'right',
            });
          doc
            .font(fonts.regular)
            .fontSize(8.2)
            .fillColor(BRAND.muted)
            .text(`${rec.sharePercent}%`, MARGIN + 460, ry, {
              width: 42,
              align: 'right',
            });
        });

        cursorY += recBoxH + 18;
      }
    }

    // 4. Complete Zakat Payment Ledger
    cursorY = ensurePageSpace(78, cursorY);
    doc
      .font(fonts.bold)
      .fontSize(12)
      .fillColor(BRAND.forestDark)
      .text('Complete Verified Zakat Payment Ledger', MARGIN, cursorY);
    doc
      .font(fonts.regular)
      .fontSize(8.2)
      .fillColor(BRAND.muted)
      .text(
        summary.excludedSadaqahCount > 0
          ? `Includes only succeeded Zakat transactions (${summary.excludedSadaqahCount} separate Sadaqah gift(s) excluded).`
          : 'Includes only succeeded, verified Zakat transactions for personal financial & religious record-keeping.',
        MARGIN,
        cursorY + 16,
      );
    cursorY += 34;

    const drawLedgerHeader = (y: number) => {
      doc.roundedRect(MARGIN, y, CONTENT_W, 25, 5).fill(BRAND.forest);
      doc.font(fonts.bold).fontSize(8).fillColor(BRAND.white);
      doc.text('Date', MARGIN + 10, y + 7.5, { width: 68 });
      doc.text('Receipt Ref', MARGIN + 82, y + 7.5, { width: 76 });
      doc.text('Allocation Summary', MARGIN + 162, y + 7.5, { width: 162 });
      doc.text('Method', MARGIN + 328, y + 7.5, { width: 84 });
      doc.text('Amount (BDT)', MARGIN + 416, y + 7.5, { width: 90, align: 'right' });
    };

    if (summary.payments.length === 0) {
      doc.roundedRect(MARGIN, cursorY, CONTENT_W, 52, 8).fillAndStroke(BRAND.white, BRAND.border);
      doc
        .font(fonts.regular)
        .fontSize(9.2)
        .fillColor(BRAND.muted)
        .text(
          `No verified Zakat payments were recorded during ${summary.periodLabel}.`,
          MARGIN + 16,
          cursorY + 19,
          { width: CONTENT_W - 32 },
        );
    } else {
      drawLedgerHeader(cursorY);
      cursorY += 25;

      summary.payments.forEach((payment, idx) => {
        if (cursorY + 30 > PAGE_H - 90) {
          drawFooter(doc, fonts);
          doc.addPage();
          cursorY = MARGIN + 12;
          drawLedgerHeader(cursorY);
          cursorY += 25;
        }

        const ref = payment.receipt?.receiptRef ?? `TX-${payment.id}`;
        const dateStr = formatReceiptDate(payment.date);
        const bg = idx % 2 === 0 ? BRAND.white : BRAND.paper;
        doc.rect(MARGIN, cursorY, CONTENT_W, 28).fill(bg);
        doc
          .strokeColor(BRAND.border)
          .lineWidth(0.75)
          .moveTo(MARGIN, cursorY + 28)
          .lineTo(PAGE_W - MARGIN, cursorY + 28)
          .stroke();

        doc
          .font(fonts.regular)
          .fontSize(8.4)
          .fillColor(BRAND.muted)
          .text(dateStr, MARGIN + 10, cursorY + 8.5, { width: 68 });
        doc
          .font(fonts.bold)
          .fontSize(8.4)
          .fillColor(BRAND.forestDark)
          .text(ref, MARGIN + 82, cursorY + 8.5, { width: 76 });
        doc
          .font(fonts.regular)
          .fontSize(8.4)
          .fillColor(BRAND.forestDark)
          .text(payment.summaryLabel || 'Verified Zakat Allocation', MARGIN + 162, cursorY + 8.5, {
            width: 162,
            height: 13,
            ellipsis: true,
          });
        doc
          .font(fonts.regular)
          .fontSize(8)
          .fillColor(BRAND.muted)
          .text(
            `${formatMethodLabel(payment.paymentMethod)}${payment.isSandbox ? ' · Test' : ''}`,
            MARGIN + 328,
            cursorY + 9,
            { width: 84, height: 12, ellipsis: true },
          );
        doc
          .font(fonts.bold)
          .fontSize(8.8)
          .fillColor(BRAND.forest)
          .text(formatBdtAmount(payment.amountBdt), MARGIN + 416, cursorY + 8.5, {
            width: 90,
            align: 'right',
          });

        cursorY += 28;
      });

      cursorY = ensurePageSpace(36, cursorY);
      doc.roundedRect(MARGIN, cursorY, CONTENT_W, 30, 4).fill(BRAND.sage);
      doc
        .font(fonts.bold)
        .fontSize(9)
        .fillColor(BRAND.forestDark)
        .text(
          `Total Verified Zakat (${summary.transactionCount} payment${summary.transactionCount === 1 ? '' : 's'})`,
          MARGIN + 10,
          cursorY + 9,
          { width: 290 },
        );
      doc
        .font(fonts.bold)
        .fontSize(9.5)
        .fillColor(BRAND.forest)
        .text(formatBdtAmount(summary.totalZakatPaidBdt), MARGIN + 416, cursorY + 8.5, {
          width: 90,
          align: 'right',
        });
    }

    drawFooter(doc, fonts);
  });
}
