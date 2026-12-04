import {methodLabel} from './data';

// Customer bill and kitchen order ticket (KOT) layouts for 80 mm receipt printers.
// Both documents print from one hidden frame, separated by a page break so the printer cuts between them.

const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
export const orderTypeLabel = {dine_in:'Dine-in', takeaway:'Takeaway', delivery:'Delivery'};

function when(value, timezone) {
  try { return new Date(value).toLocaleString('en-LK', {timeZone: timezone, dateStyle: 'medium', timeStyle: 'short'}); }
  catch { return new Date(value).toLocaleString(); }
}

function row(left, right, className = '') {
  return `<div class="row ${className}"><span>${left}</span><span>${right}</span></div>`;
}

export function billHtml({sale, business, store, money}) {
  const items = (sale.items || []).map(item => `<div class="item"><div class="row"><span>${escape(item.name)}</span><span>${escape(money(item.total))}</span></div>
    <small>${escape(item.qty)} × ${escape(money(item.price))}${item.discount ? ` · less ${escape(money(item.discount))}` : ''}</small></div>`).join('');
  const payments = (sale.payments || []).map(entry => row(escape(methodLabel[entry.method] || entry.method), escape(money(entry.amount)))).join('');
  const order = [orderTypeLabel[sale.orderType] || '', sale.tableLabel ? `Table ${escape(sale.tableLabel)}` : ''].filter(Boolean).join(' · ');
  return `<section class="ticket">
    <h1>${escape(business.name)}</h1>
    <p class="center">${escape(store?.name || '')}</p>
    <p class="center strong">CUSTOMER BILL</p>
    <div class="rule"></div>
    ${row('Bill', escape(sale.number))}
    ${row('Date', escape(when(sale.createdAt, business.timezone)))}
    ${order ? row('Order', order) : ''}
    ${sale.cashierName ? row('Cashier', escape(sale.cashierName)) : ''}
    ${sale.customerName ? row('Customer', escape(sale.customerName)) : ''}
    <div class="rule"></div>
    ${items}
    <div class="rule"></div>
    ${row('Subtotal', escape(money(sale.subtotal)))}
    ${sale.discount ? row('Discount', `-${escape(money(sale.discount))}`) : ''}
    ${sale.tax ? row('Tax', escape(money(sale.tax))) : ''}
    ${row('TOTAL', escape(money(sale.total)), 'total')}
    <div class="rule"></div>
    ${payments}
    ${sale.change ? row('Change', escape(money(sale.change))) : ''}
    ${sale.loyaltyEarned ? row('Points earned', escape(sale.loyaltyEarned)) : ''}
    ${sale.kitchenOrder ? `<p class="center small">Kitchen ticket ${escape(sale.kitchenOrder.number)}</p>` : ''}
    ${business.receiptFooter ? `<p class="center small">${escape(business.receiptFooter)}</p>` : '<p class="center small">Thank you. Please come again.</p>'}
  </section>`;
}

export function kotHtml({order, business, store, reprint = false}) {
  const items = (order.items || []).map(item => `<div class="kot-item"><strong>${escape(item.qty)}</strong><span>${escape(item.name)}</span></div>`).join('');
  return `<section class="ticket kot">
    <h1>KITCHEN ORDER</h1>
    <p class="center strong big">${escape(order.number)}${reprint ? ' (REPRINT)' : ''}</p>
    <div class="rule"></div>
    ${row('Type', escape(orderTypeLabel[order.orderType] || order.orderType))}
    ${order.tableLabel ? row('Table', `<strong class="big">${escape(order.tableLabel)}</strong>`) : ''}
    ${row('Bill', escape(order.saleNumber || ''))}
    ${row('Time', escape(when(order.createdAt, business.timezone)))}
    ${row('Cashier', escape(order.cashier || ''))}
    ${store?.name ? row('Outlet', escape(store.name)) : ''}
    <div class="rule"></div>
    ${items}
    ${order.note ? `<div class="rule"></div><p class="note"><strong>NOTE:</strong> ${escape(order.note)}</p>` : ''}
    <div class="rule"></div>
    <p class="center small">${(order.items || []).reduce((sum, item) => sum + Number(item.qty), 0)} item(s)</p>
  </section>`;
}

const styles = `
  @page { size: 80mm auto; margin: 3mm; }
  * { box-sizing: border-box; }
  body { margin: 0; font: 12px/1.35 'Courier New', ui-monospace, monospace; color: #000; width: 74mm; }
  .ticket { padding: 2mm 0 4mm; }
  .ticket + .ticket { break-before: page; page-break-before: always; }
  h1 { margin: 0 0 2px; font-size: 16px; text-align: center; text-transform: uppercase; }
  p { margin: 2px 0; }
  .center { text-align: center; } .strong { font-weight: 700; } .small { font-size: 10.5px; margin-top: 6px; }
  .big { font-size: 18px; }
  .rule { border-top: 1px dashed #000; margin: 6px 0; }
  .row { display: flex; justify-content: space-between; gap: 8px; }
  .row span:last-child { text-align: right; }
  .item { margin: 3px 0; } .item small { font-size: 10.5px; }
  .total { font-weight: 800; font-size: 15px; margin: 3px 0; }
  .kot-item { display: grid; grid-template-columns: 9mm 1fr; gap: 4px; font-size: 15px; font-weight: 700; margin: 5px 0; }
  .note { font-size: 13px; }
`;

export function printTickets(sections, title = 'Print') {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
  document.body.append(frame);
  const doc = frame.contentDocument;
  doc.open();
  doc.write(`<!doctype html><html><head><meta charset="utf-8"><title>${escape(title)}</title><style>${styles}</style></head><body>${sections.join('')}</body></html>`);
  doc.close();
  const cleanup = () => setTimeout(() => frame.remove(), 1000);
  frame.contentWindow.addEventListener('afterprint', cleanup, {once: true});
  setTimeout(() => {
    frame.contentWindow.focus();
    frame.contentWindow.print();
    setTimeout(cleanup, 60000);
  }, 150);
}
