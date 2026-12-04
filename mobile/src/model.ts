export type Id = number | string;
export type Method = 'cash' | 'card' | 'bank';
export type SyncState = 'pending' | 'synced' | 'conflict' | 'rejected';

export interface Branding {
  logo: string | null;
  theme: { mode: 'solid' | 'gradient'; primary: string; secondary?: string | null } | null;
  canCustomizeTheme: boolean;
}

export interface Business {
  id: Id;
  name: string;
  currency: string;
  timezone: string;
  taxBps: number;
  receiptFooter: string;
  paymentMethods: Method[];
  branding?: Branding;
}

export interface Login {
  token: string;
  user: { id: Id; name: string; email: string; role: string };
  business: Business;
  stores: { id: Id; name: string }[];
  device: { id: Id; uuid: string; storeId: Id; name: string };
}

export interface Product {
  id: Id;
  name: string;
  sku: string;
  barcode?: string;
  category: string;
  type: 'product' | 'service';
  price: number;
  taxBps: number;
  stock: number;
  active: boolean;
}

export interface Customer {
  id: Id;
  name: string;
}

export interface CartLine {
  product: Product;
  qty: number;
  discount: number;
}

export interface Tender {
  method: Method;
  amount: number;
  reference?: string;
}

export interface CashSession {
  id: Id;
  storeId: Id;
  openedAt: string;
  closedAt?: string;
  opening: number;
  expected: number;
  counted?: number;
  variance?: number;
  status: 'open' | 'closed';
  movements?: { amount: number; reason: string }[];
}

export interface Sale {
  uuid: string;
  storeId: Id;
  cashSessionId: Id;
  deviceUuid: string;
  customerId?: Id;
  soldAt: string;
  items: { productId: Id; name: string; qty: number; discount: number; price: number; taxBps: number }[];
  payments: Tender[];
}

export interface Receipt {
  uuid: string;
  business: string;
  store: string;
  cashier: string;
  customer?: string;
  currency: string;
  timezone: string;
  footer: string;
  soldAt: string;
  cashSessionId: Id;
  requiresServer?: boolean;
  lines: { name: string; quantity: number; total: number }[];
  subtotal: number;
  discount: number;
  tax: number;
  total: number;
  change: number;
  payments: Tender[];
}

export const labels: Record<Method, string> = { cash: 'Cash', card: 'Card', bank: 'Bank transfer' };

export function formatMoney(amount: number, currency: string) {
  return new Intl.NumberFormat('en', {
    style: 'currency', currency, currencyDisplay: 'code', minimumFractionDigits: 2, maximumFractionDigits: 2,
  }).format(amount / 100);
}

export function formatDate(value: string, timezone: string) {
  return new Intl.DateTimeFormat('en', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: timezone,
  }).format(new Date(value));
}

export function readAmount(value: string): number {
  const clean = value.trim();
  if (!/^\d{1,12}(\.\d{0,2})?$/.test(clean)) {
    throw new Error('Enter an amount with up to two decimal places.');
  }
  const [whole, fraction = ''] = clean.split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

export function quantityUnits(quantity: number) {
  return Math.round(quantity * 1000);
}

export function readQuantity(value: string) {
  const input = value.trim();
  if (!/^\d{1,5}(\.\d{0,3})?$/.test(input)) throw new Error('Enter a quantity with up to three decimal places.');
  const [whole, fraction = ''] = input.split('.');
  const units = Number(whole) * 1000 + Number(fraction.padEnd(3, '0'));
  if (units < 1 || units > 10000000) throw new Error('Enter a quantity from 0.001 to 10,000.');
  return units / 1000;
}

export function lineTotals(line: CartLine) {
  const units = quantityUnits(line.qty);
  const subtotal = line.product.price * Math.floor(units / 1000) + Math.floor((line.product.price * (units % 1000) + 500) / 1000);
  const taxable = subtotal - line.discount;
  if (!Number.isSafeInteger(taxable) || !Number.isSafeInteger(subtotal) || taxable < 0) {
    throw new Error('This quantity or discount is outside the register limit.');
  }
  const rate = line.product.taxBps;
  const tax = Math.floor(taxable / 10000) * rate + Math.floor(((taxable % 10000) * rate + 5000) / 10000);
  return { subtotal, discount: line.discount, tax, total: subtotal - line.discount + tax };
}

export function cartTotals(lines: CartLine[]) {
  const total = { subtotal: 0, discount: 0, tax: 0, total: 0 };
  for (const line of lines) {
    const amount = lineTotals(line);
    total.subtotal += amount.subtotal;
    total.discount += amount.discount;
    total.tax += amount.tax;
    total.total += amount.total;
  }
  if (!Number.isSafeInteger(total.total)) throw new Error('This sale exceeds the register total limit.');
  return total;
}

export function cashChange(payments: Tender[], total: number) {
  if (total === 0 && payments.length === 1 && payments[0].amount === 0) return 0;
  if (!payments.length) throw new Error('Enter payment amounts.');
  if (payments.some(payment => !Number.isSafeInteger(payment.amount) || payment.amount <= 0)) {
    throw new Error('Each payment must have a positive amount.');
  }
  const cash = payments.find(payment => payment.method === 'cash')?.amount ?? 0;
  const paid = payments.reduce((sum, payment) => sum + payment.amount, 0);
  if (paid < total) throw new Error('Payments do not cover the sale total.');
  if (paid - total > cash) throw new Error('Non-cash payments cannot exceed the sale total.');
  return paid - total;
}

export function errorText(error: unknown) {
  return error instanceof Error ? error.message : 'Something went wrong. Try again.';
}
