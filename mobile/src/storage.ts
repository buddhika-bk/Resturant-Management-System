import { NativeModules } from 'react-native';
import type { LeaseResponse, SyncResult } from './api';
import type { CashSession, CartLine, Customer, Login, Method, Product, Receipt, Sale, SyncState } from './model';
import { quantityUnits } from './model';

type Value = string | number | null;
type Statement = { sql: string; args: Value[] };
type Clock = { boot: number; elapsed: number };
type LeaseClaims = {
  businessId: string | number; deviceUuid: string; storeId: string | number; userId: string | number;
  iss: string; aud: string; capabilities: string[]; paymentMethods: Method[]; iat: number; exp: number;
};
type SavedLease = LeaseResponse & { clock: Clock };

export interface Register {
  base: string;
  login: Login;
  customers?: Customer[];
  lease?: SavedLease;
  onlineOnly?: boolean;
}

export type StoredReceipt = {
  receipt: Receipt;
  status: SyncState;
  detail: string | null;
  serverNumber: string | null;
};

type OutboxEntry = { uuid: string; batchUuid: string; lease: string; payload: string };

export const native = NativeModules.MintRegister as {
  query<T>(sql: string, args: Value[]): Promise<T[]>;
  commit(statements: Statement[]): Promise<void>;
  secureRead(key: string): Promise<string | null>;
  secureWrite(key: string, value: string | null): Promise<void>;
  verifyLease(token: string, publicKey: string): Promise<string>;
  clock(): Promise<Clock>;
  uuid(): Promise<string>;
  scanBarcode(): Promise<string | null>;
  printReceipt(html: string, title: string): Promise<void>;
};

const sessionKey = 'mint-register-v1';
const stmt = (sql: string, ...args: Value[]): Statement => ({ sql, args });

function scope(register: Register) {
  const { business, device, user } = register.login;
  return JSON.stringify([register.base, business.id, device.uuid, device.storeId, user.id]);
}

export async function initialize() {
  await native.commit([
    stmt('CREATE TABLE IF NOT EXISTS catalogue (scope TEXT NOT NULL, id TEXT NOT NULL, payload TEXT NOT NULL, stock INTEGER NOT NULL, PRIMARY KEY(scope, id))'),
    stmt('CREATE TABLE IF NOT EXISTS cash_cache (scope TEXT PRIMARY KEY, payload TEXT NOT NULL)'),
    stmt('CREATE TABLE IF NOT EXISTS sales (uuid TEXT PRIMARY KEY, scope TEXT NOT NULL, sold_at TEXT NOT NULL, receipt TEXT NOT NULL)'),
    stmt('CREATE INDEX IF NOT EXISTS sales_scope_date ON sales(scope, sold_at)'),
    stmt('CREATE TABLE IF NOT EXISTS sale_items (sale_uuid TEXT NOT NULL REFERENCES sales(uuid), product_id TEXT NOT NULL, payload TEXT NOT NULL, PRIMARY KEY(sale_uuid, product_id))'),
    stmt('CREATE TABLE IF NOT EXISTS payments (sale_uuid TEXT NOT NULL REFERENCES sales(uuid), method TEXT NOT NULL, amount INTEGER NOT NULL, reference TEXT, PRIMARY KEY(sale_uuid, method))'),
    stmt('CREATE TABLE IF NOT EXISTS stock_movements (sale_uuid TEXT NOT NULL REFERENCES sales(uuid), product_id TEXT NOT NULL, delta INTEGER NOT NULL, PRIMARY KEY(sale_uuid, product_id))'),
    stmt(`CREATE TABLE IF NOT EXISTS outbox (
      uuid TEXT PRIMARY KEY REFERENCES sales(uuid), batch_uuid TEXT NOT NULL UNIQUE, lease TEXT NOT NULL,
      payload TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', detail TEXT, server_number TEXT,
      inventory_reflected INTEGER NOT NULL DEFAULT 0)`),
    stmt(`CREATE TRIGGER IF NOT EXISTS guard_local_stock BEFORE INSERT ON stock_movements BEGIN
      SELECT RAISE(ABORT, 'Insufficient local stock') WHERE NEW.delta + COALESCE((
        SELECT stock FROM catalogue WHERE id = NEW.product_id AND scope = (SELECT scope FROM sales WHERE uuid = NEW.sale_uuid)
      ), 0) + COALESCE((
        SELECT SUM(m.delta) FROM stock_movements m JOIN sales s ON s.uuid = m.sale_uuid JOIN outbox o ON o.uuid = s.uuid
        WHERE m.product_id = NEW.product_id AND s.scope = (SELECT scope FROM sales WHERE uuid = NEW.sale_uuid)
        AND o.inventory_reflected = 0
      ), 0) < 0;
    END`),
  ]);
  const session = await native.secureRead(sessionKey);
  return session ? JSON.parse(session) as Register : null;
}

export function saveRegister(register: Register | null) {
  return native.secureWrite(sessionKey, register ? JSON.stringify(register) : null);
}

export async function cashRequestKey(register: Register, request: unknown[]) {
  const storageKey = `cash-request:${scope(register)}`;
  const fingerprint = JSON.stringify(request);
  const raw = await native.secureRead(storageKey);
  const saved = raw ? JSON.parse(raw) as { fingerprint: string; id: string } : null;
  const id = saved?.fingerprint === fingerprint ? saved.id : await native.uuid();
  await native.secureWrite(storageKey, JSON.stringify({ fingerprint, id }));
  return { id, clear: () => native.secureWrite(storageKey, null) };
}

async function leaseClaims(register: Register, lease: LeaseResponse) {
  const claims = JSON.parse(await native.verifyLease(lease.token, lease.publicKey)) as LeaseClaims;
  const { business, device, user } = register.login;
  if (String(claims.businessId) !== String(business.id) || claims.deviceUuid !== device.uuid ||
      String(claims.storeId) !== String(device.storeId) || String(claims.userId) !== String(user.id) ||
      claims.iss !== 'mintpos' || claims.aud !== 'mintpos-offline-checkout' ||
      !claims.capabilities?.includes('sales.write') || !Array.isArray(claims.paymentMethods) || !Number.isSafeInteger(claims.iat) ||
      !Number.isSafeInteger(claims.exp) || claims.exp <= claims.iat) {
    throw new Error('The offline authorization does not match this register.');
  }
  return claims;
}

export async function attachLease(register: Register, response: LeaseResponse): Promise<Register> {
  const clock = await native.clock();
  const claims = await leaseClaims(register, response);
  const serverTime = Date.parse(response.serverTime);
  if (!Number.isFinite(serverTime) || serverTime < claims.iat * 1000 - 1000 || serverTime >= claims.exp * 1000) {
    throw new Error('The server supplied an invalid offline authorization time.');
  }
  if (register.lease && register.lease.publicKey !== response.publicKey) {
    throw new Error('The authorization key has changed. Sign in again to verify the server.');
  }
  return {
    ...register, onlineOnly: false,
    login: { ...register.login, business: { ...register.login.business, paymentMethods: claims.paymentMethods } },
    lease: { ...response, expiresAt: new Date(claims.exp * 1000).toISOString(), clock },
  };
}

export async function authorizedTime(register: Register) {
  const lease = register.lease;
  if (!lease) throw new Error('Connect to the server to authorize checkout.');
  const claims = await leaseClaims(register, lease);
  const clock = await native.clock();
  if (clock.boot < 0 || clock.boot !== lease.clock.boot || clock.elapsed < lease.clock.elapsed) {
    throw new Error('Reconnect this register after restarting Android.');
  }
  const time = Date.parse(lease.serverTime) + clock.elapsed - lease.clock.elapsed;
  if (time >= claims.exp * 1000 || time < claims.iat * 1000) {
    throw new Error('Offline authorization expired. Reconnect to continue selling.');
  }
  return new Date(time).toISOString();
}

export async function updateProducts(register: Register, products: Product[]) {
  const key = scope(register);
  await native.commit([
    stmt('DELETE FROM catalogue WHERE scope = ?', key),
    ...products.filter(product => product.active).map(product =>
      stmt('INSERT INTO catalogue(scope, id, payload, stock) VALUES (?, ?, ?, ?)', key, String(product.id), JSON.stringify(product), quantityUnits(product.stock ?? 0))),
    stmt("UPDATE outbox SET inventory_reflected = 1 WHERE status = 'synced' AND uuid IN (SELECT uuid FROM sales WHERE scope = ?)", key),
  ]);
}

export async function readProducts(register: Register) {
  const rows = await native.query<{ payload: string; stock: number }>(`
    SELECT c.payload, c.stock + COALESCE((
      SELECT SUM(m.delta) FROM stock_movements m JOIN sales s ON s.uuid = m.sale_uuid JOIN outbox o ON o.uuid = s.uuid
      WHERE m.product_id = c.id AND s.scope = c.scope AND o.inventory_reflected = 0
    ), 0) AS stock FROM catalogue c WHERE c.scope = ?`, [scope(register)]);
  return rows.map(row => ({ ...JSON.parse(row.payload) as Product, stock: row.stock / 1000 }));
}

export function updateCash(register: Register, sessions: CashSession[]) {
  return native.commit([stmt('INSERT OR REPLACE INTO cash_cache(scope, payload) VALUES (?, ?)', scope(register), JSON.stringify(sessions))]);
}

export async function readCash(register: Register) {
  const rows = await native.query<{ payload: string }>('SELECT payload FROM cash_cache WHERE scope = ?', [scope(register)]);
  return rows[0] ? JSON.parse(rows[0].payload) as CashSession[] : [];
}

export async function writeSale(register: Register, sale: Sale, receipt: Receipt, lines: CartLine[]) {
  if (!register.lease && !register.onlineOnly) throw new Error('An offline authorization is required.');
  const batch = await native.uuid();
  await native.commit([
    stmt('INSERT INTO sales(uuid, scope, sold_at, receipt) VALUES (?, ?, ?, ?)', sale.uuid, scope(register), sale.soldAt, JSON.stringify(receipt)),
    stmt('INSERT INTO outbox(uuid, batch_uuid, lease, payload) VALUES (?, ?, ?, ?)', sale.uuid, batch, register.lease?.token ?? '', JSON.stringify(sale)),
    ...sale.items.map(item => stmt('INSERT INTO sale_items VALUES (?, ?, ?)', sale.uuid, String(item.productId), JSON.stringify(item))),
    ...sale.payments.map(payment => stmt('INSERT INTO payments VALUES (?, ?, ?, ?)', sale.uuid, payment.method, payment.amount, payment.reference ?? null)),
    ...lines.filter(line => line.product.type === 'product').map(line =>
      stmt('INSERT INTO stock_movements VALUES (?, ?, ?)', sale.uuid, String(line.product.id), -quantityUnits(line.qty))),
  ]);
}

export function readOutbox(register: Register) {
  return native.query<OutboxEntry>(`SELECT o.uuid, o.batch_uuid AS batchUuid, o.lease, o.payload
    FROM outbox o JOIN sales s ON s.uuid = o.uuid WHERE s.scope = ? AND o.status = 'pending'
    ORDER BY s.sold_at, o.uuid LIMIT 30`, [scope(register)]);
}

export async function recordSync(result: SyncResult, onlinePayment: boolean) {
  const statements = [stmt('UPDATE outbox SET status = ?, detail = ?, server_number = ? WHERE uuid = ? AND status = ?',
    result.status === 'accepted' ? 'synced' : result.status, result.message ?? null, result.sale?.number ?? null,
    result.uuid, 'pending')];
  if (onlinePayment && result.status === 'accepted' && result.sale) {
    const rows = await native.query<{ receipt: string }>('SELECT receipt FROM sales WHERE uuid = ?', [result.uuid]);
    const receipt = JSON.parse(rows[0].receipt) as Receipt;
    const sale = result.sale;
    const confirmed: Receipt = {
      ...receipt, soldAt: sale.createdAt, currency: sale.currency,
      subtotal: sale.subtotal, discount: sale.discount, tax: sale.tax, total: sale.total, change: sale.change,
      lines: sale.items.map(line => ({ name: line.name, quantity: line.qty, total: line.total })), payments: sale.payments,
    };
    statements.push(stmt('UPDATE sales SET receipt = ?, sold_at = ? WHERE uuid = ?', JSON.stringify(confirmed), confirmed.soldAt, result.uuid));
  }
  await native.commit(statements);
}

export async function readReceipts(register: Register): Promise<StoredReceipt[]> {
  const rows = await native.query<{ receipt: string; status: SyncState; detail: string | null; serverNumber: string | null }>(`
    SELECT s.receipt, o.status, o.detail, o.server_number AS serverNumber FROM sales s JOIN outbox o ON o.uuid = s.uuid
    WHERE s.scope = ? ORDER BY s.sold_at DESC, s.uuid DESC LIMIT 200`, [scope(register)]);
  return rows.map(row => ({ ...row, receipt: JSON.parse(row.receipt) as Receipt }));
}

export async function pendingCount(register: Register) {
  const rows = await native.query<{ count: number }>(`SELECT COUNT(*) AS count FROM outbox o
    JOIN sales s ON s.uuid = o.uuid WHERE s.scope = ? AND o.status = 'pending'`, [scope(register)]);
  return rows[0]?.count ?? 0;
}
