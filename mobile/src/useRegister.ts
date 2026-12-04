import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { apiBase, ApiError, RegisterApi } from './api';
import type { SyncResult } from './api';
import { cartTotals, cashChange, errorText, lineTotals } from './model';
import type { CartLine, CashSession, Customer, Product, Receipt, Sale, Tender } from './model';
import {
  attachLease, authorizedTime, cashRequestKey, initialize, native, pendingCount, readCash, readOutbox, readProducts,
  readReceipts, recordSync, saveRegister, updateCash, updateProducts, writeSale,
} from './storage';
import type { Register, StoredReceipt } from './storage';

export function useRegister() {
  const active = useRef<Register | null>(null);
  const syncing = useRef(false);
  const committing = useRef(false);
  const cashChanging = useRef(false);
  const authChanging = useRef(false);
  const [register, setRegister] = useState<Register | null>(null);
  const [loading, setLoading] = useState(true);
  const [products, setProducts] = useState<Product[]>([]);
  const [cashSessions, setCashSessions] = useState<CashSession[]>([]);
  const [receipts, setReceipts] = useState<StoredReceipt[]>([]);
  const [pending, setPending] = useState(0);
  const [status, setStatus] = useState('Connecting');
  const [note, setNote] = useState('');
  const [reconnect, setReconnect] = useState(false);

  const cache = useCallback(async (current: Register) => {
    const [catalogue, cash, history, queued] = await Promise.all([
      readProducts(current), readCash(current), readReceipts(current), pendingCount(current),
    ]);
    if (active.current !== current) return;
    setProducts(catalogue);
    setCashSessions(cash);
    setReceipts(history);
    setPending(queued);
  }, []);

  const sync = useCallback(async (insideCashOperation = false) => {
    let current = active.current;
    if (!current || syncing.current || authChanging.current || (cashChanging.current && !insideCashOperation)) return false;
    syncing.current = true;
    const api = new RegisterApi(current.base, current.login.token);
    setStatus('Syncing');
    try {
      for (const entry of await readOutbox(current)) {
        let ack: SyncResult;
        const payload = JSON.parse(entry.payload) as Sale;
        try {
          if (entry.lease) {
            const result = await api.sync(entry.batchUuid, entry.lease, payload);
            const confirmed = result.results.find(item => item.uuid === entry.uuid);
            if (result.batchUuid !== entry.batchUuid || !confirmed) throw new Error('Waiting for a valid sale acknowledgement.');
            ack = confirmed;
          } else {
            const sale = await api.onlineSale(payload);
            ack = { uuid: entry.uuid, status: 'accepted', sale };
          }
        } catch (error) {
          if (!(error instanceof ApiError) || ![409, 422].includes(error.status)) throw error;
          ack = { uuid: entry.uuid, status: error.status === 409 ? 'conflict' : 'rejected', message: error.message };
        }
        await recordSync(ack, !entry.lease);
      }
      const { device } = current.login;
      const [catalogue, cash, business, customers, lease] = await Promise.all([
        api.products(device.storeId), api.cashSessions(device.storeId), api.settings(), api.customers(),
        api.lease(device.uuid).catch(error => {
          if (error instanceof ApiError && error.status === 403 && error.message.includes('does not include offline checkout')) return null;
          throw error;
        }),
      ]);
      if (active.current !== current) return false;
      const refreshed = { ...current, customers, login: { ...current.login, business } };
      const next = lease ? await attachLease(refreshed, lease) : { ...refreshed, onlineOnly: true, lease: undefined };
      await updateProducts(next, catalogue);
      if (!cashChanging.current || insideCashOperation) await updateCash(next, cash);
      await saveRegister(next);
      current = next;
      active.current = next;
      setRegister(next);
      await cache(current);
      setReconnect(false);
      setStatus('Online');
      setNote('');
      return true;
    } catch (error) {
      if (active.current !== current) return false;
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
        current = { ...current, lease: undefined, onlineOnly: false };
        await saveRegister(current);
        active.current = current;
        setRegister(current);
        setReconnect(error.status === 401);
        setStatus('Checkout locked');
        setNote(error.message);
      } else {
        const usable = await authorizedTime(current).then(() => true, () => false);
        setStatus(usable ? 'Offline' : 'Checkout locked');
        setNote(usable ? 'Sales will sync when the server is reachable.' : errorText(error));
      }
      await cache(current).catch(storageError => setNote(errorText(storageError)));
      return false;
    } finally {
      syncing.current = false;
    }
  }, [cache]);

  useEffect(() => {
    let mounted = true;
    initialize().then(async restored => {
      if (!mounted || !restored) return;
      active.current = restored;
      setRegister(restored);
      await cache(restored);
      const usable = await authorizedTime(restored).then(() => true, () => false);
      setStatus(usable ? 'Offline' : 'Checkout locked');
      void sync();
    }).catch(error => setNote(errorText(error))).finally(() => setLoading(false));
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') void sync();
    }, 30000);
    const activation = AppState.addEventListener('change', next => {
      if (next === 'active') void sync();
    });
    return () => {
      mounted = false;
      clearInterval(timer);
      activation.remove();
    };
  }, [cache, sync]);

  async function signIn(address: string, email: string, password: string, deviceUuid: string) {
    if (committing.current || authChanging.current || syncing.current) throw new Error('Wait for the register operation to finish.');
    authChanging.current = true;
    try {
      const base = apiBase(address);
      const login = await new RegisterApi(base).login(email.trim(), password, deviceUuid.trim());
      if (!login.device) throw new Error('Sign in with a registered device.');
      const previous = active.current;
      if (previous && (previous.base !== base || previous.login.user.id !== login.user.id ||
          previous.login.business.id !== login.business.id || previous.login.device.uuid !== login.device.uuid ||
          previous.login.device.storeId !== login.device.storeId)) {
        throw new Error('Sign in to the original register account to recover its locally saved transactions.');
      }
      const current = { base, login };
      await saveRegister(current);
      active.current = current;
      setRegister(current);
      setReconnect(false);
      await cache(current);
    } finally {
      authChanging.current = false;
    }
    await sync();
  }

  async function signOut() {
    const current = active.current;
    if (!current || committing.current || syncing.current || cashChanging.current || authChanging.current) {
      throw new Error('Wait for the register operation to finish.');
    }
    authChanging.current = true;
    try {
      if (await pendingCount(current)) throw new Error('Sync pending sales before signing out.');
      await new RegisterApi(current.base, current.login.token).logout();
      await saveRegister(null);
      active.current = null;
      setRegister(null);
      setProducts([]);
      setCashSessions([]);
      setReceipts([]);
      setNote('');
    } finally {
      authChanging.current = false;
    }
  }

  async function checkout(lines: CartLine[], payments: Tender[], customer?: Customer): Promise<StoredReceipt> {
    const current = active.current;
    if (!current || committing.current || cashChanging.current || authChanging.current) throw new Error('The register is busy. Try again.');
    const open = cashSessions.find(session => session.status === 'open');
    if (!open) throw new Error('Open a cash session before selling.');
    if (!lines.length) throw new Error('Add an item before checkout.');
    committing.current = true;
    try {
      if (current.onlineOnly && status !== 'Online') throw new Error('This subscription requires an online connection for checkout.');
      const trustedTime = current.onlineOnly ? new Date().toISOString() : await authorizedTime(current);
      const soldAt = new Date(Math.max(Date.parse(trustedTime), Date.parse(open.openedAt))).toISOString();
      if (current.lease && Date.parse(soldAt) >= Date.parse(current.lease.expiresAt)) {
        throw new Error('Offline authorization expired. Reconnect to continue selling.');
      }
      const uuid = await native.uuid();
      if (active.current !== current && !active.current?.lease && !active.current?.onlineOnly) throw new Error('Reconnect to authorize checkout.');
      const { business, device, user, stores } = current.login;
      const totals = cartTotals(lines);
      const change = cashChange(payments, totals.total);
      const sale: Sale = {
        uuid, soldAt, storeId: device.storeId, cashSessionId: open.id, deviceUuid: device.uuid, payments, customerId: customer?.id,
        items: lines.map(({ product, qty, discount }) => ({
          productId: product.id, name: product.name, qty, discount, price: product.price, taxBps: product.taxBps,
        })),
      };
      const receipt: Receipt = {
        uuid, soldAt, payments, change, ...totals, cashier: user.name, customer: customer?.name,
        cashSessionId: open.id, requiresServer: current.onlineOnly,
        business: business.name, store: stores.find(store => store.id === device.storeId)?.name ?? device.name,
        currency: business.currency, timezone: business.timezone, footer: business.receiptFooter,
        lines: lines.map(line => ({ name: line.product.name, quantity: line.qty, total: lineTotals(line).total })),
      };
      await writeSale(current, sale, receipt, lines);
      void cache(active.current ?? current).catch(error => setNote(errorText(error)));
      void sync();
      return { receipt, status: 'pending', detail: null, serverNumber: null };
    } finally {
      committing.current = false;
    }
  }

  async function cashAction(action: 'open' | 'move' | 'close', amount: number, reason: string) {
    const current = active.current;
    if (!current || committing.current || cashChanging.current || authChanging.current || syncing.current) throw new Error('The register is busy. Try again.');
    cashChanging.current = true;
    try {
      if (action === 'close' && await pendingCount(current)) {
        await sync(true);
        if (await pendingCount(current)) throw new Error('Sync completed sales before closing the drawer.');
      }
      const api = new RegisterApi(current.base, current.login.token);
      const { storeId } = current.login.device;
      const currentAfter = active.current ?? current;
      const cached = await readCash(currentAfter);
      const session = cached.find(item => item.status === 'open');
      const target = action === 'open' ? storeId : session?.id;
      if (target === undefined) throw new Error('There is no open cash session.');
      const key = await cashRequestKey(currentAfter, [action, target, amount, reason]);
      let result: CashSession;
      if (action === 'open') result = await api.openCash(target, amount, key.id);
      else if (action === 'move') result = await api.moveCash(target, amount, reason, key.id);
      else result = await api.closeCash(target, amount, reason, key.id);
      await updateCash(currentAfter, [result, ...cached.filter(item => item.id !== result.id)]);
      await key.clear();
      await cache(currentAfter);
    } finally {
      cashChanging.current = false;
    }
  }

  return {
    register, loading, products, cashSessions, receipts, pending, status, note, reconnect,
    signIn, signOut, sync, checkout, cashAction,
  };
}
