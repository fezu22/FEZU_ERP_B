import { whatsappService } from './whatsappService.js'
import { customerNews, khataEntries } from '../domain/whatsappEvents.js'
import { normalizeWhatsAppNumber } from '../utils/whatsappPhone.js'

// The Worker hands in the font files.
let urduFonts = []
export const setUrduFonts = (...fonts) => { urduFonts = fonts.map((font) => Buffer.from(font)) }

function formatCurrency(value) {
  return `Rs. ${Number(value || 0).toLocaleString()}`
}

function todayPK() {
  return new Date().toLocaleDateString('en-PK', { timeZone: 'Asia/Karachi', year: 'numeric', month: 'short', day: 'numeric' })
}

function buildCustomerCreatedMessage(record, shopName) {
  const shop = shopName || 'Fazal Clothes'
  const balance = Number(record.openingBalance || record.balance || 0)
  const L = []
  L.push(`*${shop}*`)
  L.push('')
  L.push(`\u0627\u0644\u0633\u0644\u0627\u0645 \u0639\u0644\u06cc\u06a9\u0645 *${record.name}*`)
  L.push('')
  L.push(`\u0622\u067e \u06a9\u0627 \u06a9\u06be\u0627\u062a\u0627 *${shop}* \u06a9\u06d2 \u0633\u0627\u0641\u0679 \u0648\u06cc\u0626\u0631 \u0645\u06cc\u06ba \u0628\u0646\u0627 \u062f\u06cc\u0627 \u06af\u06cc\u0627 \u06c1\u06d2\u06d4`)
  L.push(`Your account has been created.`)
  if (balance > 0) {
    L.push('')
    L.push(`\u0634\u0631\u0648\u0639\u0627\u062a\u06cc \u0628\u0642\u0627\u06cc\u0627:  *${formatCurrency(balance)}*`)
    L.push(`Opening Balance:  *${formatCurrency(balance)}*`)
  }
  L.push('')
  L.push(`\u0622\u067e \u06a9\u0648 \u06c1\u0631 \u0644\u06cc\u0646 \u062f\u06cc\u0646 \u06a9\u06cc \u0627\u0637\u0644\u0627\u0639 WhatsApp \u067e\u0631 \u0645\u0644\u062a\u06cc \u0631\u06c1\u06d2 \u06af\u06cc\u06d4`)
  L.push('')
  L.push(`_${shop}_`)
  return L.join('\n')
}

const methodName = (method) => method === 'bank' ? 'بینک / Bank' : 'نقد / Cash'
const chequeLines = (cheque) => [
  `چیک کی رقم:  *${formatCurrency(cheque.amount)}*`,
  ...(cheque.number ? [`چیک نمبر:  ${cheque.number}`] : []),
  ...(cheque.bank ? [`بینک:  ${cheque.bank}`] : []),
]
const refundLine = (type) => type === 'cash' ? 'رقم نقد واپس کر دی گئی / Refunded in cash' : 'رقم کھاتے سے کم کر دی گئی / Taken off your account'
const refundLines = (sale) => [
  ...(Number(sale.subtotal || 0) > 0 ? [`نیا مال:  ${formatCurrency(sale.subtotal)}`] : []),
  ...(Number(sale.discount || 0) > 0 ? [`رعایت:  ${formatCurrency(sale.discount)}`] : []),
  `واپس مال:  ${formatCurrency(sale.returnTotal)}`,
  `رقم:  *${formatCurrency(sale.refund)}*`,
  refundLine(sale.refundType),
  ...(sale.number ? [`بل نمبر:  #${sale.number}`] : []),
  ...(sale.date ? [`بل کی تاریخ:  ${sale.date}`] : []),
]
const billLines = (sale) => {
  const paid = Number(sale.paid || sale.amountPaid || 0)
  const unpaid = Number(sale.total || 0) - paid
  const cheque = Number(sale.payments?.cheque || 0)
  return [
    `بل:  *${formatCurrency(sale.total)}*`,
    ...(paid > 0 ? [`ادا:  ${formatCurrency(paid)}`] : []),
    ...(cheque > 0 ? [`چیک (کلیئر ہونا باقی):  ${formatCurrency(cheque)}`] : []),
    ...(unpaid > 0 ? [`باقی:  ${formatCurrency(unpaid)}`] : []),
    ...(sale.number ? [`بل نمبر:  #${sale.number}`] : []),
    ...(sale.date ? [`بل کی تاریخ:  ${sale.date}`] : []),
  ]
}

// Urdu heading, English heading, then the details of each kind of news.
const NEWS = {
  sale: ({ sale }, name) => Number(sale.refund || 0) > 0
    ? [`${name} آپ کا مال واپس لے لیا گیا`, 'Return received', refundLines(sale)]
    : Number(sale.total || 0) - Number(sale.paid || sale.amountPaid || 0) > 0
    ? [`${name} کے کھاتے میں رقم شامل ہوئی`, 'Amount added to your account', billLines(sale)]
    : [`${name} آپ کا بل بن گیا، رقم پوری ادا ہے`, 'Your bill, fully paid', billLines(sale)],
  'bill-changed': ({ sale, old }, name) => [`${name} آپ کے بل میں تبدیلی ہوئی ہے`, 'Your bill was changed', [`پہلے بل:  ${formatCurrency(old.total)}`, ...billLines(sale)]],
  'bill-removed': ({ sale }, name) => [`${name} یہ بل آپ کے کھاتے سے ہٹا دیا گیا ہے`, 'This bill was removed from your account', billLines(sale)],
  payment: ({ payment }, name) => [`${name} سے رقم وصول ہوئی`, 'Payment received', [`رقم:  *${formatCurrency(payment.amount)}*`, `ذریعہ:  ${methodName(payment.method)}`]],
  adjustment: ({ entry }, name) => entry.direction === 'debit'
    ? [`${name} کے کھاتے میں رقم شامل ہوئی`, 'Amount added to your account', [`رقم:  *${formatCurrency(entry.amount)}*`]]
    : [`${name} کے کھاتے سے رقم کم ہوئی`, 'Amount taken off your account', [`رقم:  *${formatCurrency(entry.amount)}*`]],
  return: ({ entry }, name) => [`${name} آپ کا مال واپس لے لیا گیا`, 'Return received', [
    ...(entry.itemName ? [`آئٹم:  ${entry.itemName}`] : []),
    `تعداد:  ${entry.quantity}`,
    `رقم:  *${formatCurrency(entry.amount)}*`,
    refundLine(entry.refundType),
    ...(entry.saleNumber ? [`بل نمبر:  #${entry.saleNumber}`] : []),
  ]],
  'cheque-received': ({ cheque }, name) => [`${name} سے چیک وصول ہوا`, 'Cheque received', [...chequeLines(cheque), 'چیک کلیئر ہونے پر رقم کھاتے سے کم ہوگی', 'Your balance goes down when the cheque clears']],
  'cheque-cleared': ({ payment }, name) => [`${name} آپ کا چیک کلیئر ہو گیا`, 'Your cheque cleared', [`رقم:  *${formatCurrency(payment.amount)}*`]],
  'cheque-returned': ({ cheque }, name) => [`${name} آپ کا چیک واپس (باؤنس) ہو گیا ہے`, 'Your cheque was returned unpaid', chequeLines(cheque)],
  'cheque-cancelled': ({ cheque }, name) => [`${name} آپ کا چیک منسوخ کر دیا گیا ہے`, 'Your cheque was cancelled', chequeLines(cheque)],
}

export function buildMessage(news, shopName) {
  const shop = shopName || 'Fazal Clothes'
  const { customer, kind, statement } = news
  if (kind === 'welcome') return buildCustomerCreatedMessage(news.newWithBill ? { ...customer, balance: 0, openingBalance: 0 } : customer, shop)
  const [urdu, english, details] = NEWS[kind](news, `*${customer.name}*`)
  const balance = Number(customer.balance || 0)
  const total = balance > 0 ? [`کل باقی رقم:  *${formatCurrency(balance)}*`, `Total Balance:  *${formatCurrency(balance)}*`]
    : balance < 0 ? [`پیشگی:  *${formatCurrency(-balance)}*`, `Advance:  *${formatCurrency(-balance)}*`]
      : ['✅ حساب برابر ہے', '✅ Balance Clear']
  return [`*${shop}*`, `_${todayPK()}_`, '', urdu, english, '', ...details, '', ...total, '', ...(statement ? ['📄 اسٹیٹمنٹ منسلک ہے', ''] : []), `_${shop}_`].join('\n')
}

function formatNum(value) {
  return Number(value || 0).toLocaleString()
}

export async function generateStatementPDF(customer, transactions, shopName) {
  const [{ default: PDFDocument, registerStdFonts }, { default: helvetica }, { default: helveticaBold }] = await Promise.all([
    import('pdfkit'), import('pdfkit/standard-fonts/Helvetica'), import('pdfkit/standard-fonts/HelveticaBold'),
  ])
  registerStdFonts?.(helvetica, helveticaBold)
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 40 })
    const chunks = []
    doc.on('data', (chunk) => chunks.push(chunk))
    doc.on('end', () => resolve(Buffer.concat(chunks)))
    doc.on('error', reject)

    doc.registerFont('Urdu', urduFonts[0])
    doc.registerFont('Urdu-Bold', urduFonts[1])

    const balance = Number(customer.balance || 0)
    const pageW = 515
    const left = 40
    const right = left + pageW

    // ── Header band ──
    doc.rect(left, 30, pageW, 50).fill('#1a1a2e')
    doc.fontSize(20).font('Helvetica-Bold').fillColor('#ffffff')
    doc.text(shopName || 'Fazal Clothes', left + 15, 42)
    doc.fontSize(9).font('Helvetica').fillColor('#cccccc')
    doc.text('Account Statement', left + 15, 62)
    // Urdu header on right side
    doc.font('Urdu').fontSize(14).fillColor('#ffffff')
    doc.text('\u06a9\u06be\u0627\u062a\u0627 \u0627\u0633\u0679\u06cc\u0679\u0645\u0646\u0679', left, 44, { width: pageW - 15, align: 'right' })

    doc.fillColor('#000000')
    let y = 95

    // ── Customer info box ──
    doc.roundedRect(left, y, pageW, 60, 4).fill('#f8f9fa')
    doc.fillColor('#333333')
    y += 10
    doc.fontSize(12).font('Helvetica-Bold').text(customer.name, left + 12, y)
    y += 16
    doc.fontSize(9).font('Helvetica').fillColor('#666666')
    const infoParts = []
    if (customer.phone) infoParts.push(customer.phone)
    if (customer.city) infoParts.push(customer.city)
    infoParts.push(todayPK())
    doc.text(infoParts.join('  |  '), left + 12, y)
    y += 14
    // Balance badge
    const balText = balance > 0 ? `Balance: Rs. ${formatNum(balance)}` : balance < 0 ? `Advance: Rs. ${formatNum(Math.abs(balance))}` : 'Balance Clear'
    const balColor = balance > 0 ? '#e74c3c' : '#27ae60'
    doc.fontSize(10).font('Helvetica-Bold').fillColor(balColor)
    doc.text(balText, left + 12, y)

    doc.fillColor('#000000')
    y += 30

    // ── Table ──
    const col = { date: left, desc: left + 80, debit: left + 300, credit: left + 380, bal: left + 450 }
    const colW = { date: 75, desc: 215, debit: 75, credit: 65, bal: 65 }

    // Table header
    doc.rect(left, y, pageW, 22).fill('#1a1a2e')
    doc.fillColor('#ffffff').fontSize(8).font('Helvetica-Bold')
    doc.text('DATE', col.date + 8, y + 6, { width: colW.date })
    doc.text('DESCRIPTION', col.desc + 4, y + 6, { width: colW.desc })
    doc.text('DEBIT', col.debit, y + 6, { width: colW.debit, align: 'right' })
    doc.text('CREDIT', col.credit, y + 6, { width: colW.credit, align: 'right' })
    doc.text('BALANCE', col.bal, y + 6, { width: colW.bal, align: 'right' })
    y += 22

    // Table rows
    let runBal = 0
    doc.fillColor('#000000')
    for (let i = 0; i < transactions.length; i++) {
      const tx = transactions[i]
      if (y > 740) { doc.addPage(); y = 40 }
      runBal += tx.debit - tx.credit
      const dateStr = String(tx.date || '').slice(0, 10)
      const desc = `${tx.type}${tx.number ? ' #' + tx.number : ''}`

      if (i % 2 === 0) doc.rect(left, y, pageW, 20).fill('#f8f9fa').fillColor('#000000')
      else doc.fillColor('#000000')

      doc.fontSize(8).font('Helvetica')
      doc.text(dateStr, col.date + 8, y + 5, { width: colW.date })
      doc.text(desc, col.desc + 4, y + 5, { width: colW.desc })

      if (tx.debit > 0) {
        doc.fillColor('#e74c3c').text(formatNum(tx.debit), col.debit, y + 5, { width: colW.debit, align: 'right' })
      } else {
        doc.fillColor('#999999').text('-', col.debit, y + 5, { width: colW.debit, align: 'right' })
      }

      if (tx.credit > 0) {
        doc.fillColor('#27ae60').text(formatNum(tx.credit), col.credit, y + 5, { width: colW.credit, align: 'right' })
      } else {
        doc.fillColor('#999999').text('-', col.credit, y + 5, { width: colW.credit, align: 'right' })
      }

      doc.fillColor('#333333').text(formatNum(runBal), col.bal, y + 5, { width: colW.bal, align: 'right' })
      y += 20
    }

    // Bottom border
    doc.moveTo(left, y).lineTo(right, y).lineWidth(1).stroke('#1a1a2e')
    y += 8

    // ── Totals row ──
    let totalDebit = 0, totalCredit = 0
    for (const tx of transactions) { totalDebit += tx.debit; totalCredit += tx.credit }
    doc.rect(left, y, pageW, 22).fill('#e8e8e8')
    doc.fillColor('#333333').fontSize(9).font('Helvetica-Bold')
    doc.text('TOTAL', col.desc + 4, y + 6, { width: colW.desc })
    doc.fillColor('#e74c3c').text(formatNum(totalDebit), col.debit, y + 6, { width: colW.debit, align: 'right' })
    doc.fillColor('#27ae60').text(formatNum(totalCredit), col.credit, y + 6, { width: colW.credit, align: 'right' })
    const balColor2 = balance > 0 ? '#e74c3c' : '#27ae60'
    doc.fillColor(balColor2).text(formatNum(Math.abs(balance)), col.bal, y + 6, { width: colW.bal, align: 'right' })
    y += 32

    // ── Balance summary box ──
    const boxColor = balance > 0 ? '#fdf2f2' : '#f0fdf4'
    const borderColor = balance > 0 ? '#e74c3c' : '#27ae60'
    doc.roundedRect(left, y, pageW, 55, 4).fill(boxColor)
    doc.roundedRect(left, y, pageW, 55, 4).lineWidth(1).stroke(borderColor)

    // English balance
    doc.fontSize(13).font('Helvetica-Bold').fillColor(borderColor)
    if (balance > 0) {
      doc.text(`Remaining Balance: Rs. ${formatNum(balance)}`, left + 15, y + 10)
    } else if (balance < 0) {
      doc.text(`Advance Balance: Rs. ${formatNum(Math.abs(balance))}`, left + 15, y + 10)
    } else {
      doc.text('Balance Clear', left + 15, y + 10)
    }

    // Urdu balance (separate line, no mixing)
    doc.font('Urdu-Bold').fontSize(16).fillColor(borderColor)
    if (balance > 0) {
      doc.text('\u0628\u0627\u0642\u06cc \u0631\u0642\u0645', left, y + 30, { width: pageW - 15, align: 'right' })
    } else if (balance < 0) {
      doc.text('\u067e\u06cc\u0634\u06af\u06cc', left, y + 30, { width: pageW - 15, align: 'right' })
    } else {
      doc.text('\u062d\u0633\u0627\u0628 \u0628\u0631\u0627\u0628\u0631', left, y + 30, { width: pageW - 15, align: 'right' })
    }

    y += 70

    // ── Footer ──
    doc.fillColor('#aaaaaa').fontSize(7).font('Helvetica')
    doc.text(`Generated by Fezu ERP  |  ${todayPK()}`, left, y, { align: 'center', width: pageW })

    doc.end()
  })
}

export async function sendCustomerWhatsAppNotification(command, record, actor, { before, after } = {}) {
  if (!actor?._id) return
  try {
    const news = customerNews(command, record, before, after)
    if (!news.length) return
    // Staff bills go out through the shop's linked phone, whoever linked it.
    const userId = await whatsappService.senderFor(String(actor._id))
    if (!userId) return
    const shopName = after.settings?.shopName || 'Fazal Clothes'
    for (const item of news) {
      const { customer } = item
      try {
        const to = normalizeWhatsAppNumber(customer.phone || customer.mobile || customer.whatsapp || '')
        if (!to) {
          console.warn(`WhatsApp notification skipped: customer ${customer.id} has no valid phone number.`)
          continue
        }
        await whatsappService.sendTextMessage(userId, to, buildMessage(item, shopName))
        if (!item.statement) continue
        const pdf = await generateStatementPDF(customer, khataEntries(customer, after), shopName)
        await whatsappService.sendDocument(userId, to, pdf, `Statement_${customer.name.replace(/[^a-zA-Z0-9]/g, '_')}_${new Date().toISOString().slice(0, 10)}.pdf`)
      } catch (error) {
        console.error(`WhatsApp customer notification failed for customer ${customer.id}:`, error.message)
      }
    }
  } catch (error) {
    console.error('WhatsApp customer notification failed:', error.message)
  }
}
