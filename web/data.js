export const methodLabel = {cash:'Cash', card:'Card', bank:'Bank transfer'};

export function money(value, currency = 'LKR', maximumFractionDigits = 2) {
  return new Intl.NumberFormat('en-LK', {style:'currency', currency, maximumFractionDigits, minimumFractionDigits:maximumFractionDigits}).format(Number(value || 0) / 100);
}

export async function request(scope, path, {method = 'GET', body, headers, token, signal} = {}) {
  const response = await fetch(`/api/v1/${scope}/${path.replace(/^\//, '')}`, {
    method, signal, headers: {'Accept':'application/json', ...(body !== undefined && {'Content-Type':'application/json'}), ...(token && {'Authorization':`Bearer ${token}`}), ...headers},
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload || !Object.hasOwn(payload, 'data')) {
    const error = new Error(payload?.message || (response.ok ? 'The API returned an unexpected response.' : `The request failed (${response.status}).`));
    error.status = response.status;
    error.code = payload?.code;
    throw error;
  }
  return payload.data;
}

export function dateKey(value, timeZone) {
  return new Intl.DateTimeFormat('en-CA', {timeZone, year:'numeric', month:'2-digit', day:'2-digit'}).format(new Date(value));
}

export function dayKeys(length, timeZone, end = new Date()) {
  const anchor = Date.parse(`${dateKey(end, timeZone)}T00:00:00Z`);
  return Array.from({length}, (_, offset) => new Date(anchor - (length - 1 - offset) * 86400000).toISOString().slice(0, 10));
}

export function dayBoundary(day, timeZone) {
  const instant = Date.parse(`${day}T00:00:00Z`);
  let before = instant - 86400000;
  let after = instant + 86400000;
  while (after - before > 1000) {
    const guess = Math.floor((before + after) / 2000) * 1000;
    if (dateKey(guess, timeZone) < day) before = guess;
    else after = guess;
  }
  return new Date(after).toISOString();
}

export function stockLevel(product) {
  if (product.type === 'service') return 'Service';
  if (product.type === 'recipe') return product.stock == null ? 'Made to order' : product.stock <= 0 ? 'Out of stock' : 'In stock';
  if (product.stock <= 0) return 'Out of stock';
  if (product.stock <= product.lowStock) return 'Low stock';
  return 'In stock';
}

export function saleNet(sale) {
  if (sale.refundedTotal != null) return Math.max(0, sale.total - sale.refundedTotal);
  return sale.status === 'refunded' ? 0 : sale.total;
}

export function exportCsv(filename, headers, rows) {
  const quote = value => {
    let cell = String(value ?? '');
    if (typeof value !== 'number' && /^(?:\s*[=+\-@]|[\t\r\n])/.test(cell)) cell = `'${cell}`;
    return `"${cell.replaceAll('"', '""')}"`;
  };
  const content = [headers, ...rows].map(row => row.map(quote).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([content], {type:'text/csv;charset=utf-8'}));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
