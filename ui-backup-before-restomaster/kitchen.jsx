import {useCallback, useEffect, useRef, useState} from 'react';
import {Icon} from './icons';
import {request} from './data';
import {kotHtml, orderTypeLabel, printTickets} from './print-tickets';
import {AppearanceToggle} from './appearance';
import './kitchen.css';

const columns = [
  ['new', 'New orders', 'preparing', 'Start cooking'],
  ['preparing', 'Preparing', 'ready', 'Mark ready'],
  ['ready', 'Ready to serve', 'served', 'Served'],
];
const POLL_MS = 5000;

function minutesSince(value, now) {
  return Math.max(0, Math.floor((now - Date.parse(value)) / 60000));
}

function chime() {
  try {
    const context = new (window.AudioContext || window.webkitAudioContext)();
    [0, .18].forEach(offset => {
      const tone = context.createOscillator();
      const gain = context.createGain();
      tone.frequency.value = 880;
      gain.gain.setValueAtTime(.18, context.currentTime + offset);
      gain.gain.exponentialRampToValueAtTime(.001, context.currentTime + offset + .16);
      tone.connect(gain).connect(context.destination);
      tone.start(context.currentTime + offset);
      tone.stop(context.currentTime + offset + .17);
    });
    setTimeout(() => context.close(), 800);
  } catch { /* Audio is optional. */ }
}

function Ticket({order, now, next, nextLabel, busy, onMove, onBack, onReprint}) {
  const waited = minutesSince(order.createdAt, now);
  const urgency = order.status === 'ready' ? '' : waited >= 20 ? 'late' : waited >= 10 ? 'slow' : '';
  return <article className={`kds-ticket ${urgency}`} aria-label={`${order.number}, ${orderTypeLabel[order.orderType] || order.orderType}`}>
    <header>
      <div><strong>{order.number}</strong><small>{order.saleNumber}</small></div>
      <span className="kds-timer"><Icon name="clock" size={15}/>{waited} min</span>
    </header>
    <p className="kds-type"><span className={`kds-chip ${order.orderType}`}>{orderTypeLabel[order.orderType] || order.orderType}</span>
      {order.tableLabel && <span className="kds-table">Table {order.tableLabel}</span>}</p>
    <ul>{order.items.map((item, index) => <li key={`${item.productId}:${index}`}><b>{item.qty}×</b><span>{item.name}</span></li>)}</ul>
    {order.note && <p className="kds-note"><Icon name="warning" size={15}/>{order.note}</p>}
    <footer>
      <small>{order.cashier}</small>
      <div className="kds-actions">
        {onBack && <button type="button" className="button secondary" disabled={busy} onClick={onBack} aria-label={`Move ${order.number} back`}>Undo</button>}
        <button type="button" className="icon-button" aria-label={`Reprint ${order.number}`} onClick={onReprint}><Icon name="print" size={17}/></button>
        {next && <button type="button" className="button primary" disabled={busy} onClick={() => onMove(next)}>{nextLabel}</button>}
      </div>
    </footer>
  </article>;
}

export function KitchenBoard({api, storeId, store, session, toast, standalone = false, write = true}) {
  const [orders, setOrders] = useState([]);
  const [served, setServed] = useState([]);
  const [showServed, setShowServed] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(0);
  const [now, setNow] = useState(Date.now());
  const [sound, setSound] = useState(() => localStorage.getItem('kds:sound') !== 'off');
  const known = useRef(null);
  const board = useRef(null);
  const business = session.business;

  const load = useCallback(async signal => {
    try {
      const query = `storeId=${encodeURIComponent(storeId)}`;
      const [active, history] = await Promise.all([
        api(`kitchen/orders?${query}`, {signal}),
        showServed ? api(`kitchen/orders?${query}&status=served&limit=30`, {signal}) : null,
      ]);
      if (signal?.aborted) return;
      const ids = new Set(active.orders.map(order => order.id));
      if (known.current && sound && active.orders.some(order => !known.current.has(order.id))) chime();
      known.current = ids;
      setOrders(active.orders);
      if (history) setServed(history.orders);
      setError('');
    } catch (failure) {
      if (!signal?.aborted) setError(failure.message);
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [api, storeId, showServed, sound]);

  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal);
    const poll = setInterval(() => load(controller.signal), POLL_MS);
    const clock = setInterval(() => setNow(Date.now()), 15000);
    return () => { controller.abort(); clearInterval(poll); clearInterval(clock); };
  }, [load]);

  async function move(order, status) {
    setBusy(order.id);
    try {
      const updated = await api(`kitchen/orders/${order.id}`, {method: 'PATCH', body: {status}});
      setOrders(current => status === 'served' ? current.filter(item => item.id !== order.id) : current.map(item => item.id === order.id ? updated : item));
      if (status === 'served') setServed(current => [updated, ...current].slice(0, 30));
    } catch (failure) {
      if (toast) toast(failure.message, 'error'); else setError(failure.message);
    } finally { setBusy(0); }
  }

  function reprint(order) {
    printTickets([kotHtml({order, business, store, reprint: true})], order.number);
  }

  function toggleSound() {
    setSound(value => { localStorage.setItem('kds:sound', value ? 'off' : 'on'); return !value; });
  }

  function fullScreen() {
    if (document.fullscreenElement) document.exitFullscreen();
    else board.current?.requestFullscreen?.();
  }

  const previous = {preparing: 'new', ready: 'preparing'};
  return <section className={`kds ${standalone ? 'kds-standalone' : ''}`} ref={board}>
    <div className="kds-toolbar">
      <div><h1>Kitchen display</h1><p>{store?.name} · {orders.length} open {orders.length === 1 ? 'ticket' : 'tickets'} · refreshes every 5 seconds</p></div>
      <div className="kds-tools">
        <button type="button" className={`button ${showServed ? 'chosen' : 'secondary'}`} aria-pressed={showServed} onClick={() => setShowServed(value => !value)}><Icon name="serve" size={17}/> Recently served</button>
        <button type="button" className="button secondary" aria-pressed={sound} onClick={toggleSound}><Icon name="bell" size={17}/> Sound {sound ? 'on' : 'off'}</button>
        {!standalone && <a className="button secondary" href="/kitchen-display" target="kitchen-display" rel="opener"><Icon name="external" size={17}/> Open on kitchen screen</a>}
        <button type="button" className="button secondary" onClick={fullScreen}><Icon name="fullscreen" size={17}/> Full screen</button>
      </div>
    </div>
    {error && <div className="notice danger" role="alert">{error}<button className="button secondary" onClick={() => load()}>Retry</button></div>}
    {loading ? <p className="empty card" role="status">Loading kitchen orders…</p> : <div className="kds-columns">
      {columns.map(([status, title, next, nextLabel]) => {
        const list = orders.filter(order => order.status === status);
        return <div className={`kds-column kds-${status}`} key={status}>
          <h2>{title}<span>{list.length}</span></h2>
          <div className="kds-list">{list.map(order => <Ticket key={order.id} order={order} now={now} busy={busy === order.id}
            next={write ? next : null} nextLabel={nextLabel} onMove={status => move(order, status)}
            onBack={write && previous[status] ? () => move(order, previous[status]) : null} onReprint={() => reprint(order)}/>)}
            {!list.length && <p className="kds-empty">No tickets</p>}</div>
        </div>;
      })}
    </div>}
    {showServed && <section className="card table-card spaced"><div className="panel-heading"><h2>Recently served</h2></div><div className="table-wrap"><table className="data-table">
      <thead><tr><th>Ticket</th><th>Order</th><th>Items</th><th>Ordered</th><th>Served</th><th><span className="sr-only">Actions</span></th></tr></thead>
      <tbody>{served.map(order => <tr key={order.id}><td><strong>{order.number}</strong><br/><small>{order.saleNumber}</small></td>
        <td>{orderTypeLabel[order.orderType]}{order.tableLabel ? ` · Table ${order.tableLabel}` : ''}</td>
        <td>{order.items.map(item => `${item.qty}× ${item.name}`).join(', ')}</td>
        <td>{new Date(order.createdAt).toLocaleTimeString()}</td><td>{order.servedAt ? `${new Date(order.servedAt).toLocaleTimeString()} (${minutesSince(order.createdAt, Date.parse(order.servedAt))} min)` : '—'}</td>
        <td>{write && <button className="button quiet" onClick={() => move(order, 'ready')}>Recall</button>}</td></tr>)}</tbody>
    </table>{!served.length && <p className="empty">No served tickets yet.</p>}</div></section>}
  </section>;
}

/** Full-screen kitchen display for a separate monitor at /kitchen-display. */
export function KitchenStandalone({session, token, logOut}) {
  const [selection, setSelection] = useState(() => localStorage.getItem('kds:store') || '');
  const stores = session.stores || [];
  const store = stores.find(item => String(item.id) === selection) || stores[0];
  const permissions = session.user.permissions || [];
  const canRead = permissions.includes('*') || permissions.includes('kitchen.read');
  const write = permissions.includes('*') || permissions.includes('kitchen.write');
  const api = useCallback(async (path, options) => {
    try { return await request('tenant', path, {...options, token}); }
    catch (error) { if (error.status === 401) logOut(false, token); throw error; }
  }, [token, logOut]);
  useEffect(() => { document.title = `Kitchen display | ${session.business.name}`; }, [session.business.name]);
  return <div className="kds-shell">
    <header className="kds-header">
      <strong className="kds-brand"><Icon name="kitchen" size={22}/>{session.business.name}</strong>
      <div className="kds-tools">
        {stores.length > 1 && <label className="select-control"><Icon name="stores" size={16}/><select aria-label="Outlet" value={store?.id || ''} onChange={event => { setSelection(event.target.value); localStorage.setItem('kds:store', event.target.value); }}>
          {stores.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
        <AppearanceToggle/>
        <span className="kds-user">{session.user.name}</span>
        <button type="button" className="button secondary" onClick={() => logOut(true)}><Icon name="logout" size={16}/> Sign out</button>
      </div>
    </header>
    <main className="kds-main">
      {!canRead ? <div className="card empty"><h1>Kitchen access required</h1><p>Sign in with a kitchen, manager or owner account to view kitchen orders.</p></div>
        : !store ? <div className="card empty"><h1>No outlet assigned</h1><p>Assign this account to a store first.</p></div>
        : <KitchenBoard key={store.id} api={api} storeId={store.id} store={store} session={session} standalone write={write}/>}
    </main>
  </div>;
}
