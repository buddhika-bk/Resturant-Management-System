import type { Business, CashSession, Customer, Id, Login, Product, Sale } from './model';

export interface LeaseResponse {
  token: string;
  publicKey: string;
  expiresAt: string;
  serverTime: string;
}

export interface SyncResult {
  uuid: string;
  status: 'accepted' | 'conflict' | 'rejected';
  sale?: SaleConfirmation;
  message?: string;
}

interface SaleConfirmation {
  number: string;
  createdAt: string;
  currency: string;
  subtotal: number;
  discount: number;
  tax: number;
  total: number;
  change: number;
  items: { name: string; qty: number; total: number }[];
  payments: Sale['payments'];
}

export class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export function apiBase(input: string) {
  const url = input.trim().replace(/\/+$/, '');
  if (!/^https?:\/\/[a-z0-9.\-:\[\]]+(\/api\/v1)?$/i.test(url)) {
    throw new Error('Enter the POS API address, including http:// or https://.');
  }
  if (!__DEV__ && !url.startsWith('https://')) {
    throw new Error('An HTTPS server address is required.');
  }
  return url.endsWith('/api/v1') ? url : `${url}/api/v1`;
}

export class RegisterApi {
  constructor(readonly base: string, private readonly token?: string) {}

  private async request<T>(path: string, body?: object, idempotencyId?: string): Promise<T> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (body) headers['Content-Type'] = 'application/json';
      if (this.token) headers.Authorization = `Bearer ${this.token}`;
      if (idempotencyId) headers['Idempotency-Key'] = idempotencyId;
      const response = await fetch(`${this.base}/tenant${path}`, {
        method: body ? 'POST' : 'GET', headers,
        body: body ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new ApiError(response.status, payload.message ?? payload.error?.message ?? `Server returned ${response.status}.`);
      }
      if (!payload || typeof payload !== 'object' || !('data' in payload)) {
        throw new Error('The server returned an unexpected response.');
      }
      return payload.data as T;
    } finally {
      clearTimeout(timeout);
    }
  }

  login(email: string, password: string, deviceUuid: string) {
    return this.request<Login>('/login', { email, password, deviceUuid });
  }

  products(storeId: Id) {
    return this.request<Product[]>(`/products?storeId=${encodeURIComponent(storeId)}`);
  }

  settings() {
    return this.request<Business>('/settings');
  }

  async customers() {
    const rows = await this.request<Customer[]>('/customers');
    return rows.map(({ id, name }) => ({ id, name }));
  }

  lease(deviceUuid: string) {
    return this.request<LeaseResponse>('/devices/lease', { deviceUuid });
  }

  sync(batchUuid: string, lease: string, payload: Sale) {
    return this.request<{ batchUuid: string; results: SyncResult[] }>('/sync/batches', {
      batchUuid, lease, deviceUuid: payload.deviceUuid,
      records: [{ uuid: payload.uuid, payload }],
    }, batchUuid);
  }

  onlineSale(payload: Sale) {
    return this.request<SaleConfirmation>('/sales', payload, payload.uuid);
  }

  cashSessions(storeId: Id) {
    return this.request<CashSession[]>(`/cash?storeId=${encodeURIComponent(storeId)}`);
  }

  openCash(storeId: Id, opening: number, key: string) {
    return this.request<CashSession>('/cash', { storeId, opening }, key);
  }

  moveCash(id: Id, amount: number, reason: string, key: string) {
    return this.request<CashSession>(`/cash/${id}/movements`, { amount, reason }, key);
  }

  closeCash(id: Id, counted: number, reason: string, key: string) {
    return this.request<CashSession>(`/cash/${id}/close`, { counted, reason }, key);
  }

  logout() {
    return this.request<unknown>('/logout', {});
  }
}
