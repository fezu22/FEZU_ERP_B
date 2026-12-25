import { getSnapshot } from '../store/snapshotStore.js'
import { whatsappService } from './whatsappService.js'
import { receivedPayments, whatsappJob } from '../domain/whatsappEvents.js'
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

function buildTransactions(sales, payments, adjustments = [], returns = []) {
  const transactions = []
  for (const sale of sales) {
    const total = Number(sale.total || 0)
    const paid = Number(sale.paid || sale.amountPaid || 0)
    const unpaid = total - paid
    if (unpaid <= 0) continue
    transactions.push({ date: sale.date || sale.createdAt, type: 'Sale (credit)', typeUr: '\u0641\u0631\u0648\u062e\u062a (\u0627\u062f\u06be\u0627\u0631)', number: sale.number || '', debit: unpaid, credit: 0 })
  }
  for (const payment of payments) {
    const method = payment.method || 'cash'
    const methodUr = method === 'bank' ? '\u0628\u06cc\u0646\u06a9' : '\u0646\u0642\u062f'
    transactions.push({ date: payment.date || payment.createdAt, type: `Payment (${method})`, typeUr: `\u0627\u062f\u0627\u0626\u06cc\u06af\u06cc (${methodUr})`, number: '', debit: 0, credit: Number(payment.amount || 0) })
  }
  for (const entry of adjustments) {
    const added = entry.direction === 'debit'
    const amount = Number(entry.amount || 0)
    transactions.push({ date: entry.date || entry.createdAt, type: added ? 'Balance added' : 'Balance reduced', typeUr: added ? '\u0628\u0642\u0627\u06cc\u0627 \u0645\u06cc\u06ba \u0627\u0636\u0627\u0641\u06c1' : '\u0628\u0642\u0627\u06cc\u0627 \u0645\u06cc\u06ba \u06a9\u0645\u06cc', number: '', debit: added ? amount : 0, credit: added ? 0 : amount })
  }
  for (const entry of returns) {
    if (entry.refundType !== 'khata') continue
    transactions.push({ date: entry.date || entry.createdAt, type: 'Return', typeUr: 'واپسی', number: entry.saleNumber || '', debit: 0, credit: Number(entry.amount || 0) })
  }
  transactions.sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')))
  return transactions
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

function buildSaleAddedMessage(record, customer, shopName) {
  const shop = shopName || 'Fazal Clothes'
  const balance = Number(customer.balance || 0)
  const total = Number(record.total || 0)
  const paid = Number(record.paid || record.amountPaid || 0)
  const unpaid = total - paid
  const L = []
  L.push(`*${shop}*`)
  L.push(`_${todayPK()}_`)
  L.push('')
  L.push(`*${customer.name}* \u06a9\u06d2 \u06a9\u06be\u0627\u062a\u06d2 \u0645\u06cc\u06ba \u0631\u0642\u0645 \u0634\u0627\u0645\u0644 \u06c1\u0648\u0626\u06cc`)
  L.push(`Amount added to your account`)
  L.push('')
  L.push(`\u0628\u0644:  *${formatCurrency(total)}*`)
  if (paid > 0) L.push(`\u0627\u062f\u0627:  ${formatCurrency(paid)}`)
  if (unpaid > 0) L.push(`\u0628\u0627\u0642\u06cc:  ${formatCurrency(unpaid)}`)
  if (record.number) L.push(`\u0628\u0644 \u0646\u0645\u0628\u0631:  #${record.number}`)
  if (record.date) L.push(`بل کی تاریخ:  ${record.date}`)
  L.push('')
  if (balance > 0) {
    L.push(`\u06a9\u0644 \u0628\u0627\u0642\u06cc \u0631\u0642\u0645:  *${formatCurrency(balance)}*`)
    L.push(`Total Balance:  *${formatCurrency(balance)}*`)
  } else if (balance === 0) {
    L.push(`\u062d\u0633\u0627\u0628 \u0628\u0631\u0627\u0628\u0631 \u06c1\u06d2 / Balance Clear`)
  }
  L.push('')
  L.push(`\ud83d\udcc4 \u0627\u0633\u0679\u06cc\u0679\u0645\u0646\u0679 \u0645\u0646\u0633\u0644\u06a9 \u06c1\u06d2`)
  L.push('')
  L.push(`_${shop}_`)
  return L.join('\n')
}

function buildPaymentReceivedMessage(record, customer, shopName) {
  const shop = shopName || 'Fazal Clothes'
  const balance = Number(customer.balance || 0)
  const amt = Number(record.amount || 0)
  const method = record.method || 'cash'
  const L = []
  L.push(`*${shop}*`)
  L.push(`_${todayPK()}_`)
  L.push('')
  L.push(`*${customer.name}* \u0633\u06d2 \u0631\u0642\u0645 \u0648\u0635\u0648\u0644 \u06c1\u0648\u0626\u06cc`)
  L.push(`Payment received`)
  L.push('')
  L.push(`\u0631\u0642\u0645:  *${formatCurrency(amt)}*`)
  L.push(`\u0630\u0631\u06cc\u0639\u06c1:  ${method === 'bank' ? 'Bank' : 'Cash'}`)
  L.push('')
  if (balance > 0) {
    L.push(`\u0628\u0627\u0642\u06cc \u0631\u0642\u0645:  *${formatCurrency(balance)}*`)
    L.push(`Remaining:  *${formatCurrency(balance)}*`)
  } else if (balance < 0) {
    L.push(`\u067e\u06cc\u0634\u06af\u06cc:  *${formatCurrency(Math.abs(balance))}*`)
    L.push(`Advance:  *${formatCurrency(Math.abs(balance))}*`)
  } else {
    L.push(`\u2705 \u062d\u0633\u0627\u0628 \u0628\u0631\u0627\u0628\u0631 \u06c1\u06d2`)
    L.push(`\u2705 Balance Clear`)
  }
  L.push('')
  L.push(`\ud83d\udcc4 \u0627\u0633\u0679\u06cc\u0679\u0645\u0646\u0679 \u0645\u0646\u0633\u0644\u06a9 \u06c1\u06d2`)
  L.push('')
  L.push(`_${shop}_`)
  return L.join('\n')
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

async function sendPaymentReceived(userId, payment, database, shopName) {
  const customer = database.customers.find((entry) => entry.id === payment.customerId)
  if (!customer) return
  const normalized = normalizeWhatsAppNumber(customer.phone || customer.mobile || customer.whatsapp || '')
  if (!normalized) {
    console.warn(`WhatsApp payment notification skipped: customer ${customer.id} has no valid phone number.`)
    return
  }
  await whatsappService.sendTextMessage(userId, normalized, buildPaymentReceivedMessage(payment, customer, shopName))
  const transactions = buildTransactions(
    (database.sales || []).filter((entry) => entry.customerId === customer.id),
    (database.payments || []).filter((entry) => entry.customerId === customer.id && entry.type === 'customer-payment'),
    (database.accountAdjustments || []).filter((entry) => entry.customerId === customer.id),
    (database.returns || []).filter((entry) => entry.customerId === customer.id)
  )
  const pdfBuffer = await generateStatementPDF(customer, transactions, shopName)
  const fileName = `Statement_${customer.name.replace(/[^a-zA-Z0-9]/g, '_')}_${new Date().toISOString().slice(0, 10)}.pdf`
  await whatsappService.sendDocument(userId, normalized, pdfBuffer, fileName)
}

export async function sendCustomerWhatsAppNotification(command, record, actor) {
  if (!actor?._id) return
  try {
    // Staff bills go out through the shop's linked phone, whoever linked it.
    const userId = await whatsappService.senderFor(String(actor._id))
    if (!userId) return

    const database = whatsappJob(command, record, await getSnapshot())
    if (!database) return
    const settings = database.settings || {}
    const shopName = settings.shopName || 'Fazal Clothes'

    // 1. Customer created — welcome message, no PDF
    if (command === 'create-customer') {
      const phone = record.phone || record.mobile || record.whatsapp || ''
      const normalized = normalizeWhatsAppNumber(phone)
      if (!normalized) return
      const message = buildCustomerCreatedMessage(record, shopName)
      await whatsappService.sendTextMessage(userId, normalized, message)
      return
    }

    // 2. Sale added to khata (unpaid amount)
    if (command === 'create-sale' && record.customerId) {
      const unpaid = Number(record.total || 0) - Number(record.paid || record.amountPaid || 0)
      if (unpaid <= 0) return
      const customer = database.customers.find((c) => c.id === record.customerId)
      if (!customer) return
      const phone = customer.phone || customer.mobile || customer.whatsapp || ''
      const normalized = normalizeWhatsAppNumber(phone)
      if (!normalized) return
      if (record.customerCreated) await whatsappService.sendTextMessage(userId, normalized, buildCustomerCreatedMessage({ ...customer, balance: 0, openingBalance: 0 }, shopName))
      const message = buildSaleAddedMessage(record, customer, shopName)
      await whatsappService.sendTextMessage(userId, normalized, message)
      const transactions = buildTransactions(
        (database.sales || []).filter((s) => s.customerId === record.customerId),
        (database.payments || []).filter((p) => p.customerId === record.customerId && p.type === 'customer-payment'),
        (database.accountAdjustments || []).filter((entry) => entry.customerId === record.customerId),
        (database.returns || []).filter((entry) => entry.customerId === record.customerId)
      )
      const pdfBuffer = await generateStatementPDF(customer, transactions, shopName)
      const fileName = `Statement_${customer.name.replace(/[^a-zA-Z0-9]/g, '_')}_${String(new Date().toISOString()).slice(0, 10)}.pdf`
      await whatsappService.sendDocument(userId, normalized, pdfBuffer, fileName)
      return
    }

    // 3. Payment received
    for (const payment of receivedPayments(command, record, database)) {
      try {
        await sendPaymentReceived(userId, payment, database, shopName)
      } catch (error) {
        console.error(`WhatsApp payment notification failed for customer ${payment.customerId}:`, error.message)
      }
    }
  } catch (error) {
    console.error('WhatsApp customer notification failed:', error.message)
  }
}
