const color = {
  ink: '#122c2d', forest: '#155959', mint: '#edf2ef', mintLine: '#93c7c7',
  muted: '#4e6a6a', rule: '#dfe5e2', stripe: '#f6f8f7', white: '#FFFFFF',
};

const margin = 38;
const number = new Intl.NumberFormat('en-LK', {minimumFractionDigits: 2, maximumFractionDigits: 2});
const quantity = new Intl.NumberFormat('en-LK', {maximumFractionDigits: 3});
const calendar = new Intl.DateTimeFormat('en-GB', {day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC'});
const paymentLabels = {cash: 'Cash', card: 'Card', bank: 'Bank transfer', bank_transfer: 'Bank transfer', credit: 'Credit'};
const statuses = {open: 'Open', partial: 'Partially paid', overdue: 'Overdue', paid: 'Paid', converted: 'Converted', void: 'Void'};

function displayDate(value) {
  return value ? calendar.format(new Date(`${value.slice(0, 10)}T00:00:00Z`)) : '';
}

const amount = value => number.format(value / 100);
const cashCell = value => ({text: value == null ? '-' : amount(value), alignment: 'right'});
const small = text => ({text, style: 'small'});
const wrapLongTokens = value => value.replace(/[!-~]{21,}/g, token => token.match(/.{1,20}/g).join('\u200B'));
const rule = (width, lineColor = color.rule, lineWidth = 0.6) => ({
  canvas: [{type: 'line', x1: 0, y1: 0, x2: width, y2: 0, lineWidth, lineColor}],
});

const grid = {
  hLineWidth: index => index === 0 ? 0 : .5,
  vLineWidth: () => 0,
  hLineColor: () => color.rule,
  paddingLeft: () => 7,
  paddingRight: () => 7,
  paddingTop: () => 8,
  paddingBottom: () => 8,
  fillColor: row => row === 0 ? color.forest : row % 2 === 0 ? color.stripe : null,
};

function shopBlock(business, shopAddress, shopLogo, printText) {
  const address = [shopAddress, business.phone, business.email].filter(Boolean);
  return {
    stack: [
      ...(shopLogo ? [{image: 'shopLogo', fit: [128, 46], margin: [0, 0, 0, 10]}] : []),
      {text: printText(wrapLongTokens(business.name)), style: 'shopName', margin: [0, 0, 0, 5]},
      ...address.map(text => ({...small(printText(wrapLongTokens(text))), margin: [0, 1, 0, 0]})),
    ],
  };
}

function documentHeader(document, business, shopLogo, label, printText) {
  const status = statuses[document.status];
  return {
    unbreakable: true,
    columns: [
      {...shopBlock(business, document.shopAddress, shopLogo, printText), width: '*'},
      {width: 176, alignment: 'right', stack: [
        {text: label, style: 'title'},
        {text: document.number, style: 'number', margin: [0, 5, 0, 5]},
        ...(status ? [{text: status, style: document.status === 'void' ? 'voidStatus' : 'status'}] : []),
      ]},
    ],
    columnGap: 20,
    margin: [0, 0, 0, 22],
  };
}

function documentDetails(document, quote, printText) {
  const customer = document.customerContact || {};
  const metadata = [
    ['Issued', displayDate(document.date)],
    [quote ? 'Valid until' : 'Due date', displayDate(document.dueDate)],
    ['Currency', document.currency],
    [quote ? 'Preferred payment' : 'Payment method', paymentLabels[document.paymentMethod]],
    ['Reference', document.reference],
  ].filter(([, value]) => value);

  return {
    margin: [0, 0, 0, 22],
    unbreakable: true,
    layout: {hLineWidth: () => 0, vLineWidth: () => 0, paddingLeft: () => 12, paddingRight: () => 12,
      paddingTop: () => 11, paddingBottom: () => 11, fillColor: () => color.mint},
    table: {widths: ['*', 192], body: [[
      {stack: [
        {text: quote ? 'Prepared for' : 'Bill to', style: 'caption', margin: [0, 0, 0, 6]},
        {text: printText(wrapLongTokens(document.contactName || 'Customer')), bold: true, fontSize: 12},
        ...[customer.phone, customer.email].filter(Boolean).map(text => ({...small(printText(wrapLongTokens(text))), margin: [0, 3, 0, 0]})),
      ]},
      {stack: metadata.map(([label, value]) => ({
        columns: [{...small(label), width: 91}, {text: printText(wrapLongTokens(value)), width: '*', bold: true, alignment: 'right', fontSize: 8.5}],
        columnGap: 5,
        margin: [0, 0, 0, 4],
      }))},
    ]]},
  };
}

function productBlock(line, printText) {
  return {stack: [
    {text: printText(wrapLongTokens(line.productName || line.description)), bold: true},
    ...(line.sku ? [{...small(printText(`SKU ${wrapLongTokens(line.sku)}`)), margin: [0, 2, 0, 0]}] : []),
    ...(line.productName && line.description && line.description !== line.productName ? [
      {...small(printText(wrapLongTokens(line.description))), margin: [0, 2, 0, 0]},
    ] : []),
    ...(line.warranty ? [{...small(printText(`Warranty ${wrapLongTokens(line.warranty)}`)), margin: [0, 2, 0, 0]}] : []),
  ]};
}

function tableHeading(labels, numericFrom) {
  return labels.map((text, index) => ({text, style: 'tableLabel', alignment: index >= numericFrom ? 'right' : 'left'}));
}

function itemsTable(lines, printText) {
  const products = lines.some(line => line.productId || line.productName || line.unitPrice != null);
  const header = products ? ['Product / description', 'Qty', 'Unit price', 'Discount', 'Tax', 'Amount'] : ['Description', 'Tax', 'Amount'];
  const body = lines.map(line => {
    const total = {...cashCell(line.amount + line.taxAmount), bold: true};
    if (!products) return [productBlock(line, printText), cashCell(line.taxAmount), total];
    return [productBlock(line, printText), {text: line.quantity == null ? '-' : quantity.format(line.quantity), alignment: 'right'},
      cashCell(line.unitPrice), cashCell(line.discount || null), cashCell(line.taxAmount), total];
  });
  return {
    fontSize: 8.8,
    layout: grid,
    table: {headerRows: 1, keepWithHeaderRows: 1, dontBreakRows: true,
      widths: products ? ['*', 31, 60, 63, 62, 74] : ['*', 87, 94], body: [tableHeading(header, 1), ...body]},
  };
}

function documentTotals(document, quote, printText) {
  const discount = document.lines.reduce((sum, line) => sum + (line.discount || 0), 0);
  const currency = value => `${document.currency} ${amount(value)}`;
  const summary = [
    ['Subtotal', currency(document.subtotal + discount)],
    ...(discount ? [['Discount', `-${currency(discount)}`]] : []),
    ['Tax', currency(document.tax)],
    ['Total amount', currency(document.total), 'total'],
    ...(!quote && document.status !== 'void' ? [
      ['Payments received', currency(document.paid)],
      ['Balance due', currency(document.balance), 'balance'],
    ] : []),
  ];

  const notes = [];
  if (document.memo) notes.push({text: 'Notes', style: 'caption', margin: [0, 0, 0, 5]}, {text: printText(wrapLongTokens(document.memo)), lineHeight: 1.25});
  if (document.voidDate) notes.push({text: `Voided ${displayDate(document.voidDate)}`, style: 'voidStatus', margin: [0, 9, 0, 0]});

  return {
    unbreakable: true,
    margin: [0, 18, 0, 0],
    columns: [
      {width: '*', stack: notes},
      {width: 224, layout: {
        hLineWidth: index => index === 0 ? 0 : .5,
        hLineColor: () => color.rule, vLineWidth: () => 0,
        paddingLeft: () => 8, paddingRight: () => 8, paddingTop: () => 6, paddingBottom: () => 6,
        fillColor: index => ({total: color.mint, balance: color.forest})[summary[index]?.[2]] || null,
      }, table: {widths: [86, '*'], body: summary.map(([label, value, emphasis]) => {
        const style = emphasis ? {bold: true, color: emphasis === 'balance' ? color.white : color.forest} : {};
        return [{text: label, ...style}, {text: value, alignment: 'right', ...style}];
      })}},
    ],
    columnGap: 20,
  };
}

function paymentsTable(payments, printText) {
  return {
    margin: [0, 22, 0, 0], stack: [
      {text: 'Payment history', style: 'caption', headlineLevel: 1, margin: [0, 0, 0, 7]},
      {layout: grid, fontSize: 8.8, table: {headerRows: 1, keepWithHeaderRows: 1, dontBreakRows: true,
        widths: [68, 78, '*', 91, 74], body: [tableHeading(['Date', 'Method', 'Reference', 'Status', 'Amount'], 4),
          ...payments.map(payment => [displayDate(payment.date), paymentLabels[payment.paymentMethod] || '-', {text: printText(wrapLongTokens(payment.reference || '-'))},
            payment.reversedDate ? `Reversed ${displayDate(payment.reversedDate)}` : 'Recorded', cashCell(payment.amount)]),
        ]}},
    ],
  };
}

export function accountingPdfLayout({document, business, shopLogo, mintLogo, mintLogoUrl, printText = value => value}) {
  const quote = document.kind === 'estimate';
  const label = quote ? 'Quotation' : 'Invoice';
  return {
    pageSize: 'A4',
    pageMargins: [margin, 54, margin, 59],
    defaultStyle: {font: 'Roboto', color: color.ink, fontSize: 9.5},
    info: {title: `${label} ${document.number}`, author: business.name, subject: label, creator: 'RestoMaster'},
    styles: {
      title: {color: color.forest, fontSize: 34, bold: true},
      shopName: {fontSize: 22, bold: true, color: color.ink},
      number: {fontSize: 11, bold: true, color: color.ink},
      status: {fontSize: 9, bold: true, color: color.forest},
      voidStatus: {fontSize: 9, bold: true, color: '#9F2929'},
      caption: {fontSize: 10, bold: true, color: color.forest},
      small: {fontSize: 8.5, color: color.muted},
      tableLabel: {fontSize: 8.5, bold: true, color: color.white},
    },
    images: {...(shopLogo && {shopLogo}), ...(mintLogo && {mintLogo})},
    header: (page, _pages, size) => ({margin: [margin, 20, margin, 0], stack: [
      ...(page > 1 ? [{fontSize: 9, color: color.muted, margin: [0, 0, 0, 6], columns: [
        {text: printText(wrapLongTokens(business.name)), width: '*', maxHeight: 12}, {text: `${label} ${document.number}`, width: 175, alignment: 'right'},
      ]}] : []),
      rule(size.width - 2 * margin, color.mintLine, 2),
    ]}),
    footer: (page, pages, size) => ({margin: [margin, 8, margin, 0], stack: [
      rule(size.width - 2 * margin),
      {margin: [0, 7, 0, 0], fontSize: 8.3, color: color.muted, columns: [
        {width: 'auto', text: ['Copyright © ', {text: '2026', bold: true}], margin: [0, 4, 4, 0]},
        mintLogo ? {image: 'mintLogo', fit: [50, 15], width: 50, link: mintLogoUrl}
          : {width: 'auto', text: 'RestoMaster', bold: true, color: color.forest, link: mintLogoUrl, margin: [0, 4, 0, 0]},
        {width: '*', text: [', All rights reserved. Powered by ',
          {text: 'webpoint.lk', bold: true, color: color.forest, decoration: 'underline', link: 'https://webpoint.lk/'}], margin: [0, 4, 0, 0]},
        {width: 72, text: `Page ${page} of ${pages}`, alignment: 'right', margin: [0, 4, 0, 0]},
      ]},
    ]}),
    pageBreakBefore: (current, following) => current.headlineLevel === 1 && following.length === 0,
    content: [
      documentHeader(document, business, shopLogo, label, printText),
      documentDetails(document, quote, printText),
      itemsTable(document.lines, printText),
      documentTotals(document, quote, printText),
      ...(!quote && document.payments?.length ? [paymentsTable(document.payments, printText)] : []),
    ],
  };
}
