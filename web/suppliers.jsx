import {useEffect, useMemo, useRef, useState} from 'react';
import {Action, CardHeading, Details, Field, Modal, Status, Table} from './admin';
import {exportCsv} from './data';
import {major, minor} from './accounting-ui';
import {Icon} from './icons';

const tabs = [['directory', 'Suppliers', 'truck'], ['orders', 'Purchase orders', 'receipt'], ['receipts', 'Goods received', 'inventory'], ['reorder', 'Reorder', 'warning']];
const orderStatus = {
  draft: ['draft', 'Draft'], ordered: ['pending', 'Ordered'], partial: ['pending', 'Partly received'],
  received: ['completed', 'Received'], cancelled: ['closed', 'Cancelled'],
};
const qty = value => Number(value || 0).toLocaleString(undefined, {maximumFractionDigits: 3});
const escape = value => String(value ?? '').replace(/[&<>"']/g, character => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[character]));

/** Print a purchase order on A4 so it can be handed or sent to the supplier. */
function printOrder(order, supplier, business, money) {
  const rows = order.lines.map((line, index) => `<tr><td>${index + 1}</td><td>${escape(line.name)}</td><td class="n">${escape(qty(line.quantity))} ${escape(line.unit)}</td><td class="n">${escape(money(line.unitCost))}</td><td class="n">${escape(money(line.total))}</td></tr>`).join('');
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${escape(order.number)}</title><style>
    @page{size:A4;margin:16mm}body{font:13px/1.45 system-ui,sans-serif;color:#111}h1{font-size:22px;margin:0 0 4px;color:#144a4b}
    .top{display:flex;justify-content:space-between;gap:24px;border-bottom:2px solid #144a4b;padding-bottom:10px;margin-bottom:16px}
    table{width:100%;border-collapse:collapse;margin-top:14px}th,td{border-bottom:1px solid #cedbdb;padding:7px 6px;text-align:left}th{background:#f2f7f4}
    .n{text-align:right}.total td{font-weight:700;border-top:2px solid #144a4b}.sign{margin-top:60px;display:flex;justify-content:space-between}
    .sign span{border-top:1px solid #333;padding-top:4px;width:200px;text-align:center}</style></head><body>
    <div class="top"><div><h1>Purchase order</h1><strong>${escape(order.number)}</strong><br>Order date: ${escape(order.orderDate)}${order.expectedDate ? `<br>Deliver by: ${escape(order.expectedDate)}` : ''}</div>
    <div><strong>${escape(business.name)}</strong><br>Deliver to: ${escape(order.storeName)}</div></div>
    <div><strong>Supplier</strong><br>${escape(supplier?.name || order.supplierName)}${supplier?.contactPerson ? `<br>Attn: ${escape(supplier.contactPerson)}` : ''}${supplier?.phone ? `<br>${escape(supplier.phone)}` : ''}${supplier?.address ? `<br>${escape(supplier.address)}` : ''}</div>
    <table><thead><tr><th>#</th><th>Item</th><th class="n">Quantity</th><th class="n">Unit cost</th><th class="n">Amount</th></tr></thead><tbody>${rows}
    <tr class="total"><td colspan="4">Total</td><td class="n">${escape(money(order.total))}</td></tr></tbody></table>
    ${order.notes ? `<p><strong>Notes:</strong> ${escape(order.notes)}</p>` : ''}
    <div class="sign"><span>Prepared by</span><span>Authorised by</span></div></body></html>`;
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;width:0;height:0;border:0;right:0;bottom:0';
  document.body.append(frame);
  frame.contentDocument.open();
  frame.contentDocument.write(html);
  frame.contentDocument.close();
  setTimeout(() => { frame.contentWindow.focus(); frame.contentWindow.print(); setTimeout(() => frame.remove(), 1000); }, 150);
}

function FormModal({model, onClose, onSaved, api}) {
  const [values, setValues] = useState(model.values || {});
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const key = useRef(null);
  async function submit(event) {
    event.preventDefault();
    if (pending) return;
    setError('');
    let body;
    try { body = model.payload(values); } catch (failure) { setError(failure.message); return; }
    setPending(true);
    try {
      const digest = JSON.stringify(body);
      if (key.current?.digest !== digest) key.current = {digest, value: crypto.randomUUID()};
      const result = await api(model.path, {method: model.method || 'POST', body, headers: {'Idempotency-Key': key.current.value}});
      onSaved(model.success, result);
    } catch (failure) {
      setError(failure.message);
      setPending(false);
    }
  }
  const fields = typeof model.fields === 'function' ? model.fields(values) : model.fields;
  return <Modal label={model.title} description={model.description} onClose={onClose} onSubmit={submit} submitLabel={model.submitLabel} pending={pending} error={error}>
    <div className="admin-form-grid">{fields.map(field => <Field key={field.name} field={field} value={values[field.name]} onChange={value => setValues(current => ({...current, [field.name]: value}))}/>)}</div>
    {model.body?.(values, (name, value) => setValues(current => ({...current, [name]: value})))}
  </Modal>;
}

/** Editable item lines for purchase orders and direct purchases. */
function LineEditor({lines, onChange, products, supplierId, money}) {
  const supplierCost = product => product?.suppliers.find(link => String(link.supplierId) === String(supplierId))?.unitCost ?? product?.cost ?? 0;
  const linked = products.filter(product => product.suppliers.some(link => String(link.supplierId) === String(supplierId)));
  const others = products.filter(product => !linked.includes(product));
  const update = (index, patch) => onChange(lines.map((line, position) => position === index ? {...line, ...patch} : line));
  const total = lines.reduce((sum, line) => {
    try { return sum + Math.round(Number(line.quantity || 0) * minor(line.unitCost)); } catch { return sum; }
  }, 0);
  return <div className="supplier-lines">
    <h3>Items</h3>
    {lines.map((line, index) => {
      const product = products.find(item => String(item.id) === String(line.productId));
      let amount = 0;
      try { amount = Math.round(Number(line.quantity || 0) * minor(line.unitCost)); } catch { amount = 0; }
      return <div className="supplier-line" key={line.key}>
        <label><span>Item</span><select className="admin-input" required value={line.productId} onChange={event => {
          const next = products.find(item => String(item.id) === event.target.value);
          update(index, {productId: event.target.value, unitCost: next ? major(supplierCost(next)) : line.unitCost});
        }}>
          <option value="">Select an item</option>
          {linked.length > 0 && <optgroup label="Supplied by this supplier">{linked.map(item => <option key={item.id} value={item.id}>{item.name} ({item.unit})</option>)}</optgroup>}
          <optgroup label={linked.length ? 'Other items' : 'Items'}>{others.map(item => <option key={item.id} value={item.id}>{item.name} ({item.unit})</option>)}</optgroup>
        </select></label>
        <label><span>Quantity{product ? ` (${product.unit})` : ''}</span><input className="admin-input" type="number" min="0.001" step="0.001" required value={line.quantity}
          onChange={event => update(index, {quantity: event.target.value})}/></label>
        <label><span>Unit cost</span><input className="admin-input" type="number" min="0" step="0.01" required value={line.unitCost}
          onChange={event => update(index, {unitCost: event.target.value})}/></label>
        <span className="supplier-line-total">{money(amount)}</span>
        <button type="button" className="icon-button" aria-label={`Remove line ${index + 1}`} disabled={lines.length === 1}
          onClick={() => onChange(lines.filter((_, position) => position !== index))}><Icon name="close" size={16}/></button>
      </div>;
    })}
    <div className="supplier-lines-footer">
      <Action onClick={() => onChange([...lines, {key: crypto.randomUUID(), productId: '', quantity: '', unitCost: ''}])}><Icon name="plus" size={15}/> Add item</Action>
      <strong>Total {money(total)}</strong>
    </div>
  </div>;
}

const linePayload = lines => {
  const chosen = lines.filter(line => line.productId);
  if (!chosen.length) throw new Error('Add at least one item.');
  return chosen.map(line => {
    const quantity = Number(line.quantity);
    if (!(quantity > 0)) throw new Error('Enter a quantity greater than zero for each item.');
    return {productId: Number(line.productId), quantity, unitCost: minor(line.unitCost)};
  });
};

export function SuppliersWorkspace({api, session, money, toast, go, hash, storeId}) {
  const [, requested, detailId] = (hash || '').split('/');
  const tab = tabs.find(([key]) => key === requested)?.[0] || 'directory';
  const [state, setState] = useState(null);
  const [revision, setRevision] = useState(0);
  const [model, setModel] = useState(null);
  const [orderFilter, setOrderFilter] = useState('open');
  const [reorderStore, setReorderStore] = useState(storeId ? String(storeId) : '');
  const [expanded, setExpanded] = useState(null);
  const permissions = session.user.permissions || [];
  const write = permissions.includes('*') || permissions.includes('suppliers.write');
  const selected = tab === 'directory' && detailId ? Number(detailId) : null;

  useEffect(() => {
    const controller = new AbortController();
    const options = {signal: controller.signal};
    const reorderStoreId = reorderStore || storeId || '';
    Promise.all([
      api('purchasing/options', options), api('suppliers', options),
      selected ? api(`suppliers/${selected}`, options) : null,
      tab === 'orders' ? api(`purchase-orders${orderFilter === 'all' ? '' : `?status=${orderFilter}`}`, options) : null,
      tab === 'receipts' ? api('goods-receipts', options) : null,
      tab === 'reorder' ? api(`purchasing/reorder${reorderStoreId ? `?storeId=${reorderStoreId}` : ''}`, options) : null,
    ]).then(([options, suppliers, detail, orders, receipts, reorder]) => {
      if (!controller.signal.aborted) setState({key: `${tab}:${selected}`, options, suppliers, detail, orders, receipts, reorder});
    }).catch(error => { if (!controller.signal.aborted) setState({key: `${tab}:${selected}`, error: error.message}); });
    return () => controller.abort();
  }, [api, tab, selected, revision, orderFilter, reorderStore, storeId]);

  const data = state?.key === `${tab}:${selected}` ? state : null;
  const reload = () => setRevision(value => value + 1);
  const options = data?.options;
  const suppliers = data?.suppliers || [];
  const activeSuppliers = suppliers.filter(supplier => supplier.active);
  const supplierOptions = [{value: '', label: 'Select a supplier'}, ...activeSuppliers.map(supplier => ({value: supplier.id, label: `${supplier.name}${supplier.code ? ` · ${supplier.code}` : ''}`}))];
  const storeOptions = (options?.stores || []).map(store => ({value: store.id, label: store.name}));
  const defaultStore = String((options?.stores || []).find(store => store.id === storeId)?.id || options?.stores?.[0]?.id || '');
  const accountOptions = (options?.accounts || []).map(account => ({value: account.id, label: `${account.code} · ${account.name}`}));

  function editSupplier(supplier) {
    const isNew = !supplier;
    setModel({
      title: isNew ? 'Add supplier' : `Edit ${supplier.name}`, path: isNew ? 'suppliers' : `suppliers/${supplier.id}`, method: isNew ? 'POST' : 'PATCH',
      values: supplier ? {...supplier} : {active: true, paymentTerms: 30},
      fields: [
        {name: 'name', label: 'Supplier name', required: true, maxLength: 160}, {name: 'code', label: 'Supplier code', maxLength: 20, help: 'Leave blank to number automatically'},
        {name: 'contactPerson', label: 'Contact person', maxLength: 120}, {name: 'category', label: 'Category', maxLength: 80, help: 'For example Meat and fish, Vegetables, Beverages'},
        {name: 'phone', label: 'Phone', maxLength: 40}, {name: 'email', label: 'Email', type: 'email', maxLength: 254},
        {name: 'taxNumber', label: 'VAT / TIN number', maxLength: 40}, {name: 'paymentTerms', label: 'Payment terms (days)', type: 'number', min: 0, max: 365, required: true, help: '0 means cash on delivery'},
        {name: 'address', label: 'Address', type: 'textarea', maxLength: 500, wide: true}, {name: 'notes', label: 'Notes', type: 'textarea', maxLength: 1000, wide: true},
        {name: 'active', label: 'Active supplier', type: 'checkbox', wide: true},
      ],
      payload: values => ({
        name: String(values.name || '').trim(), code: String(values.code || '').trim() || null, contactPerson: values.contactPerson || null,
        category: values.category || null, phone: values.phone || null, email: values.email || null, taxNumber: values.taxNumber || null,
        paymentTerms: Number(values.paymentTerms || 0), address: values.address || null, notes: values.notes || null, active: Boolean(values.active),
      }),
      submitLabel: 'Save supplier', success: 'Supplier saved.',
    });
  }

  function editItems(detail) {
    setModel({
      title: `Items supplied by ${detail.name}`, path: `suppliers/${detail.id}/products`, method: 'PUT',
      description: 'List what this supplier provides and the agreed price. A preferred supplier is suggested on the reorder list.',
      values: {items: detail.products.map(item => ({key: crypto.randomUUID(), productId: String(item.productId), unitCost: major(item.unitCost), supplierSku: item.supplierSku || '', leadDays: item.leadDays ?? '', preferred: item.preferred}))},
      fields: [],
      body: (values, update) => {
        const set = (index, patch) => update('items', values.items.map((item, position) => position === index ? {...item, ...patch} : item));
        return <div className="supplier-lines">
          {values.items.map((item, index) => <div className="supplier-line supplier-item-line" key={item.key}>
            <label><span>Item</span><select className="admin-input" required value={item.productId} onChange={event => {
              const product = options.products.find(entry => String(entry.id) === event.target.value);
              set(index, {productId: event.target.value, unitCost: item.unitCost || (product ? major(product.cost) : '')});
            }}><option value="">Select an item</option>{options.products.map(product => <option key={product.id} value={product.id}>{product.name} ({product.unit})</option>)}</select></label>
            <label><span>Agreed unit cost</span><input className="admin-input" type="number" min="0" step="0.01" required value={item.unitCost} onChange={event => set(index, {unitCost: event.target.value})}/></label>
            <label><span>Supplier item code</span><input className="admin-input" maxLength={64} value={item.supplierSku} onChange={event => set(index, {supplierSku: event.target.value})}/></label>
            <label><span>Lead time (days)</span><input className="admin-input" type="number" min="0" max="365" value={item.leadDays} onChange={event => set(index, {leadDays: event.target.value})}/></label>
            <label className="supplier-check"><input type="checkbox" checked={item.preferred} onChange={event => set(index, {preferred: event.target.checked})}/> Preferred</label>
            <button type="button" className="icon-button" aria-label={`Remove item ${index + 1}`} onClick={() => update('items', values.items.filter((_, position) => position !== index))}><Icon name="close" size={16}/></button>
          </div>)}
          <div className="supplier-lines-footer"><Action onClick={() => update('items', [...values.items, {key: crypto.randomUUID(), productId: '', unitCost: '', supplierSku: '', leadDays: '', preferred: false}])}><Icon name="plus" size={15}/> Add item</Action></div>
        </div>;
      },
      payload: values => {
        const items = values.items.filter(item => item.productId);
        const ids = items.map(item => item.productId);
        if (new Set(ids).size !== ids.length) throw new Error('Each item can be listed only once.');
        return {items: items.map(item => ({productId: Number(item.productId), unitCost: minor(item.unitCost), supplierSku: item.supplierSku || null,
          leadDays: item.leadDays === '' ? null : Number(item.leadDays), preferred: Boolean(item.preferred)}))};
      },
      submitLabel: 'Save items', success: 'Supplied items saved.',
    });
  }

  function newOrder(prefill = {}) {
    setModel({
      title: 'New purchase order', path: 'purchase-orders',
      description: 'Order stock from a supplier. Stock and accounts change only when the goods are received.',
      values: {supplierId: prefill.supplierId ? String(prefill.supplierId) : '', storeId: prefill.storeId ? String(prefill.storeId) : defaultStore, orderDate: options.today,
        expectedDate: '', notes: '', send: true, lines: prefill.lines || [{key: crypto.randomUUID(), productId: '', quantity: '', unitCost: ''}]},
      fields: [
        {name: 'supplierId', label: 'Supplier', type: 'select', required: true, options: supplierOptions},
        {name: 'storeId', label: 'Deliver to outlet', type: 'select', required: true, options: storeOptions},
        {name: 'orderDate', label: 'Order date', type: 'date', required: true, max: options.today},
        {name: 'expectedDate', label: 'Expected delivery', type: 'date'},
        {name: 'notes', label: 'Notes for the supplier', type: 'textarea', maxLength: 1000, wide: true},
        {name: 'send', label: 'Mark as sent to the supplier now (leave unticked to save a draft)', type: 'checkbox', wide: true},
      ],
      body: (values, update) => <LineEditor lines={values.lines} onChange={lines => update('lines', lines)} products={options.products} supplierId={values.supplierId} money={money}/>,
      payload: values => ({supplierId: Number(values.supplierId), storeId: Number(values.storeId), orderDate: values.orderDate, expectedDate: values.expectedDate || null,
        notes: values.notes || null, send: Boolean(values.send), lines: linePayload(values.lines)}),
      submitLabel: 'Save purchase order', success: 'Purchase order saved.',
    });
  }

  function receiveOrder(order) {
    setModel({
      title: `Receive goods · ${order.number}`, path: `purchase-orders/${order.id}/receive`,
      description: `Adds the received stock to ${order.storeName}, updates item costs and creates a supplier bill in accounts payable.`,
      values: {date: options.today, supplierInvoice: '', note: '', lines: order.lines.map(line => ({id: line.id, quantity: String(Math.max(line.quantity - line.received, 0)), unitCost: major(line.unitCost)}))},
      fields: [{name: 'date', label: 'Received on', type: 'date', required: true, min: order.orderDate, max: options.today},
        {name: 'supplierInvoice', label: 'Supplier invoice / delivery note no.', maxLength: 80}, {name: 'note', label: 'Note', maxLength: 500, wide: true}],
      body: (values, update) => <div className="payroll-adjustments"><h3>Quantities received</h3>
        <Table label="Received quantities" columns={['Item', 'Ordered', 'Already received', 'Receive now', 'Unit cost']} rows={order.lines.map((line, index) => [line.id,
          <strong>{line.name}</strong>, `${qty(line.quantity)} ${line.unit}`, `${qty(line.received)} ${line.unit}`,
          <input className="admin-input" type="number" min="0" step="0.001" max={line.quantity - line.received} aria-label={`Quantity of ${line.name} received`} value={values.lines[index].quantity}
            onChange={event => update('lines', values.lines.map((entry, position) => position === index ? {...entry, quantity: event.target.value} : entry))}/>,
          <input className="admin-input" type="number" min="0" step="0.01" aria-label={`Unit cost of ${line.name}`} value={values.lines[index].unitCost}
            onChange={event => update('lines', values.lines.map((entry, position) => position === index ? {...entry, unitCost: event.target.value} : entry))}/>])}/></div>,
      payload: values => {
        const lines = values.lines.map(line => ({lineId: line.id, quantity: Number(line.quantity || 0), unitCost: minor(line.unitCost)})).filter(line => line.quantity > 0);
        if (!lines.length) throw new Error('Enter the quantity received for at least one item.');
        return {date: values.date, supplierInvoice: values.supplierInvoice || null, note: values.note || null, lines};
      },
      submitLabel: 'Receive goods', success: 'Goods received. Stock and supplier balance updated.',
    });
  }

  function directReceipt(supplierId = '') {
    setModel({
      title: 'Receive goods without an order', path: 'goods-receipts',
      description: 'For deliveries or market purchases with no purchase order. Adds stock and records the supplier bill.',
      values: {supplierId: supplierId ? String(supplierId) : '', storeId: defaultStore, date: options.today, supplierInvoice: '', note: '', paidFrom: '', lines: [{key: crypto.randomUUID(), productId: '', quantity: '', unitCost: ''}]},
      fields: [
        {name: 'supplierId', label: 'Supplier', type: 'select', required: true, options: supplierOptions},
        {name: 'storeId', label: 'Outlet', type: 'select', required: true, options: storeOptions},
        {name: 'date', label: 'Received on', type: 'date', required: true, max: options.today},
        {name: 'supplierInvoice', label: 'Supplier invoice no.', maxLength: 80},
        ...(options.canPay ? [{name: 'paidFrom', label: 'Payment', type: 'select', options: [{value: '', label: 'On credit (pay later)'}, ...accountOptions.map(option => ({...option, label: `Paid now from ${option.label}`}))]}] : []),
        {name: 'note', label: 'Note', maxLength: 500},
      ],
      body: (values, update) => <LineEditor lines={values.lines} onChange={lines => update('lines', lines)} products={options.products} supplierId={values.supplierId} money={money}/>,
      payload: values => ({supplierId: Number(values.supplierId), storeId: Number(values.storeId), date: values.date, supplierInvoice: values.supplierInvoice || null,
        note: values.note || null, paidFromAccountId: values.paidFrom ? Number(values.paidFrom) : null, lines: linePayload(values.lines)}),
      submitLabel: 'Receive goods', success: 'Goods received.',
    });
  }

  function paySupplier(detail) {
    setModel({
      title: `Pay ${detail.name}`, path: `suppliers/${detail.id}/payments`,
      description: `Outstanding ${money(detail.balance)}. The payment settles the oldest bills first.`,
      values: {date: options.today, amount: major(detail.balance), accountId: String(options.accounts.find(account => account.code === '1010')?.id || options.accounts[0]?.id || ''), reference: ''},
      fields: [{name: 'date', label: 'Payment date', type: 'date', required: true, max: options.today},
        {name: 'amount', label: 'Amount', type: 'number', min: 0.01, step: 0.01, required: true},
        {name: 'accountId', label: 'Paid from', type: 'select', required: true, options: [{value: '', label: 'Select an account'}, ...accountOptions]},
        {name: 'reference', label: 'Cheque / transfer reference', maxLength: 120}],
      payload: values => ({date: values.date, amount: minor(values.amount), accountId: Number(values.accountId), reference: values.reference || null}),
      submitLabel: 'Record payment', success: 'Supplier payment recorded.',
    });
  }

  function confirmAction(order, action) {
    const labels = {send: ['Mark as sent', `Mark ${order.number} as sent to ${order.supplierName}?`, 'Purchase order sent.'],
      cancel: [order.status === 'partial' ? 'Close order' : 'Cancel order', order.status === 'partial' ? 'Close this order? Items not yet received will no longer be expected.' : `Cancel ${order.number}?`, order.status === 'partial' ? 'Purchase order closed.' : 'Purchase order cancelled.']};
    const [submitLabel, description, success] = labels[action];
    setModel({title: `${submitLabel} · ${order.number}`, description, path: `purchase-orders/${order.id}/${action}`, values: {}, fields: [], payload: () => ({}), submitLabel, success});
  }

  const shared = {money, write, options, suppliers};
  return <div className="admin-page accounting-workspace">
    <header className="admin-heading"><div><h1>Suppliers</h1><p>{session.business.name} · purchasing, goods received and supplier payments</p></div>
      {write && options && <div className="admin-actions">
        <Action onClick={() => directReceipt()} disabled={!activeSuppliers.length}>Receive goods</Action>
        <Action style="primary" onClick={() => newOrder()} disabled={!activeSuppliers.length}>New purchase order</Action></div>}</header>
    <nav className="accounting-tabs" aria-label="Supplier sections">{tabs.map(([key, label, icon]) => <a key={key} className="accounting-tab" href={`#suppliers/${key}`} aria-current={tab === key ? 'page' : undefined}
      onClick={event => { event.preventDefault(); setExpanded(null); go(`suppliers/${key}`); }}><Icon name={icon} size={16}/>{label}</a>)}</nav>
    {data?.error ? <section className="admin-card admin-section-padding"><div className="admin-notice error" role="alert">{data.error}</div><Action onClick={reload}>Retry</Action></section>
      : !data ? <div className="admin-card admin-empty" role="status" data-page-loading>Loading suppliers…</div>
      : tab === 'orders' ? <Orders {...shared} orders={data.orders} filter={orderFilter} setFilter={setOrderFilter} expanded={expanded} setExpanded={setExpanded}
          onReceive={receiveOrder} onAction={confirmAction} onPrint={order => printOrder(order, suppliers.find(item => item.id === order.supplierId), session.business, money)}/>
      : tab === 'receipts' ? <Receipts {...shared} receipts={data.receipts} expanded={expanded} setExpanded={setExpanded}/>
      : tab === 'reorder' ? <Reorder {...shared} reorder={data.reorder} store={reorderStore || String(data.reorder.storeId)} setStore={setReorderStore} onOrder={newOrder}/>
      : selected ? <SupplierDetail {...shared} detail={data.detail} back={() => go('suppliers/directory')} onEdit={editSupplier} onItems={editItems}
          onOrder={detail => newOrder({supplierId: detail.id})} onReceive={detail => directReceipt(detail.id)} onPay={paySupplier} onReceiveOrder={receiveOrder}/>
      : <Directory {...shared} onEdit={editSupplier} onOpen={supplier => go(`suppliers/directory/${supplier.id}`)}/>}
    {model && <FormModal model={model} api={api} onClose={() => setModel(null)} onSaved={message => { setModel(null); reload(); toast(message); }}/>}
  </div>;
}

function Directory({suppliers, money, write, onEdit, onOpen}) {
  const [query, setQuery] = useState('');
  const [showInactive, setShowInactive] = useState(false);
  const rows = suppliers.filter(supplier => (showInactive || supplier.active)
    && [supplier.code, supplier.name, supplier.contactPerson, supplier.category, supplier.phone].some(value => String(value || '').toLowerCase().includes(query.trim().toLowerCase())));
  const active = suppliers.filter(supplier => supplier.active);
  const total = key => suppliers.reduce((sum, supplier) => sum + supplier[key], 0);
  return <>
    <div className="admin-grid accounting-summary">
      <article className="admin-metric"><span>Active suppliers</span><strong>{active.length}</strong><p className="admin-muted">{suppliers.length - active.length} inactive</p></article>
      <article className="admin-metric"><span>Amount payable</span><strong>{money(total('balance'))}</strong><p className="admin-muted">Open supplier bills</p></article>
      <article className="admin-metric"><span>Overdue</span><strong className={total('overdue') ? 'coa-negative' : ''}>{money(total('overdue'))}</strong><p className="admin-muted">Past the payment terms</p></article>
      <article className="admin-metric"><span>Purchases, last 30 days</span><strong>{money(total('purchases30'))}</strong><p className="admin-muted">{suppliers.reduce((sum, supplier) => sum + supplier.openOrders, 0)} open purchase orders</p></article>
    </div>
    <section className="admin-card">
      <CardHeading title="Supplier directory" action={write && <Action style="primary" onClick={() => onEdit()}>Add supplier</Action>}>Contacts, payment terms and what you owe each supplier.</CardHeading>
      <div className="accounting-toolbar"><input className="admin-input" aria-label="Search suppliers" placeholder="Search name, code, contact or category" value={query} onChange={event => setQuery(event.target.value)}/>
        <label className="supplier-check"><input type="checkbox" checked={showInactive} onChange={event => setShowInactive(event.target.checked)}/> Show inactive</label>
        <Action disabled={!suppliers.length} onClick={() => exportCsv('suppliers.csv', ['Code', 'Supplier', 'Contact', 'Category', 'Phone', 'Email', 'VAT/TIN', 'Terms (days)', 'Balance', 'Overdue', 'Status'],
          suppliers.map(supplier => [supplier.code, supplier.name, supplier.contactPerson, supplier.category, supplier.phone, supplier.email, supplier.taxNumber, supplier.paymentTerms, major(supplier.balance), major(supplier.overdue), supplier.active ? 'Active' : 'Inactive']))}>Export CSV</Action></div>
      <Table label="Suppliers" columns={['Code', 'Supplier', 'Phone', 'Terms', 'Items', 'Open orders', 'Balance', 'Status', '']} empty="Add your first supplier to start purchasing."
        rows={rows.map(supplier => [supplier.id, supplier.code || '—',
          <><button type="button" className="admin-link" onClick={() => onOpen(supplier)}>{supplier.name}</button><span className="admin-subtext">{[supplier.contactPerson, supplier.category].filter(Boolean).join(' · ')}</span></>,
          supplier.phone || '—', supplier.paymentTerms ? `${supplier.paymentTerms} days` : 'Cash', supplier.itemCount, supplier.openOrders,
          <><strong>{money(supplier.balance)}</strong>{supplier.overdue > 0 && <span className="admin-subtext coa-negative">{money(supplier.overdue)} overdue</span>}</>,
          <Status value={supplier.active ? 'active' : 'inactive'}/>,
          <div className="admin-actions"><Action style="text" onClick={() => onOpen(supplier)}>View</Action>{write && <Action style="text" onClick={() => onEdit(supplier)}>Edit</Action>}</div>])}/>
    </section>
  </>;
}

function SupplierDetail({detail, money, write, options, back, onEdit, onItems, onOrder, onReceive, onPay, onReceiveOrder}) {
  return <>
    <section className="admin-card">
      <CardHeading title={detail.name} action={<div className="admin-actions"><Action onClick={back}>All suppliers</Action>
        {write && <Action onClick={() => onEdit(detail)}>Edit</Action>}
        {write && detail.active && <Action onClick={() => onReceive(detail)}>Receive goods</Action>}
        {write && detail.active && <Action onClick={() => onOrder(detail)}>New purchase order</Action>}
        {options.canPay && detail.balance > 0 && <Action style="primary" onClick={() => onPay(detail)}>Pay supplier</Action>}</div>}>
        {detail.code}{detail.category ? ` · ${detail.category}` : ''}{detail.active ? '' : ' · Inactive'}</CardHeading>
      <div className="admin-grid accounting-summary supplier-detail-metrics">
        <article className="admin-metric"><span>Balance owed</span><strong>{money(detail.balance)}</strong><p className="admin-muted">{detail.bills.length} open {detail.bills.length === 1 ? 'bill' : 'bills'}</p></article>
        <article className="admin-metric"><span>Overdue</span><strong className={detail.overdue ? 'coa-negative' : ''}>{money(detail.overdue)}</strong><p className="admin-muted">Terms: {detail.paymentTerms ? `${detail.paymentTerms} days` : 'cash on delivery'}</p></article>
        <article className="admin-metric"><span>Open orders</span><strong>{detail.orders.filter(order => ['draft', 'ordered', 'partial'].includes(order.status)).length}</strong><p className="admin-muted">{detail.receipts.length} deliveries recorded</p></article>
      </div>
      <Details fields={[['Contact person', detail.contactPerson], ['Phone', detail.phone], ['Email', detail.email], ['VAT / TIN', detail.taxNumber], ['Address', detail.address], ['Notes', detail.notes]]}/>
    </section>
    <section className="admin-card spaced-card">
      <CardHeading title="Supplied items" action={write && <Action onClick={() => onItems(detail)}>Edit items</Action>}>Agreed prices compared with your current average cost.</CardHeading>
      <Table label="Supplied items" columns={['Item', 'Supplier code', 'Agreed cost', 'Your average cost', 'In stock', 'Lead time', '']} empty="No items linked yet. Link items to speed up purchase orders and the reorder list."
        rows={detail.products.map(item => [item.productId, <><strong>{item.name}</strong>{item.ingredient && <span className="admin-subtext">Ingredient</span>}</>, item.supplierSku || '—',
          `${money(item.unitCost)} / ${item.unit}`, `${money(item.currentCost)} / ${item.unit}`, `${qty(item.stock)} ${item.unit}`, item.leadDays != null ? `${item.leadDays} days` : '—',
          item.preferred ? <Status value="active" label="Preferred"/> : ''])}/>
    </section>
    <section className="admin-card spaced-card">
      <CardHeading title="Open bills">Created automatically from goods received. They also appear under Accounting payables.</CardHeading>
      <Table label="Open bills" columns={['Bill', 'Date', 'Due', 'Supplier invoice', 'Total', 'Paid', 'Balance', 'Status']} empty="Nothing is owed to this supplier."
        rows={detail.bills.map(bill => [bill.id, bill.number, bill.date, bill.dueDate, bill.reference || '—', money(bill.total), money(bill.paid), <strong>{money(bill.balance)}</strong>,
          <Status value={bill.overdue ? 'overdue' : 'pending'} label={bill.overdue ? 'Overdue' : 'Open'}/>])}/>
    </section>
    <section className="admin-card spaced-card">
      <CardHeading title="Purchase orders">Recent orders for this supplier.</CardHeading>
      <Table label="Supplier purchase orders" columns={['Order', 'Outlet', 'Order date', 'Total', 'Received', 'Status', '']} empty="No purchase orders yet."
        rows={detail.orders.map(order => [order.id, order.number, order.storeName, order.orderDate, money(order.total), `${order.receivedPercent}%`,
          <Status value={orderStatus[order.status][0]} label={orderStatus[order.status][1]}/>,
          write && ['ordered', 'partial'].includes(order.status) ? <Action style="text" onClick={() => onReceiveOrder(order)}>Receive</Action> : ''])}/>
    </section>
    <section className="admin-card spaced-card">
      <CardHeading title="Statement" action={<Action disabled={!detail.statement.length} onClick={() => exportCsv(`supplier-statement-${detail.code || detail.id}.csv`, ['Date', 'Type', 'Reference', 'Detail', 'Amount', 'Balance'],
        detail.statement.map(entry => [entry.date, entry.type, entry.reference, entry.detail, major(entry.amount), major(entry.balance)]))}>Export CSV</Action>}>Bills and payments with the running balance.</CardHeading>
      <Table label="Supplier statement" columns={['Date', 'Entry', 'Detail', 'Bill', 'Payment', 'Balance']} empty="No bills or payments yet."
        rows={detail.statement.map((entry, index) => [index, entry.date, entry.reference, entry.detail || '—', entry.amount > 0 ? money(entry.amount) : '', entry.amount < 0 ? money(-entry.amount) : '', <strong>{money(entry.balance)}</strong>])}/>
    </section>
  </>;
}

function Orders({orders, money, write, filter, setFilter, expanded, setExpanded, onReceive, onAction, onPrint}) {
  const open = orders.find(order => order.id === expanded);
  return <section className="admin-card">
    <CardHeading title="Purchase orders" action={<select className="admin-input" aria-label="Filter purchase orders" value={filter} onChange={event => setFilter(event.target.value)}>
      <option value="open">Open orders</option><option value="draft">Drafts</option><option value="ordered">Ordered</option><option value="partial">Partly received</option>
      <option value="received">Received</option><option value="cancelled">Cancelled</option><option value="all">All orders</option></select>}>
      Draft → Ordered → Received. Receiving adds stock and creates the supplier bill.</CardHeading>
    <Table label="Purchase orders" columns={['Order', 'Supplier', 'Outlet', 'Order date', 'Expected', 'Total', 'Received', 'Status', '']} empty="No purchase orders match this filter."
      rows={orders.map(order => [order.id, <button type="button" className="admin-link" aria-expanded={expanded === order.id} onClick={() => setExpanded(expanded === order.id ? null : order.id)}>{order.number}</button>,
        order.supplierName, order.storeName, order.orderDate, order.expectedDate || '—', money(order.total), `${order.receivedPercent}%`,
        <Status value={orderStatus[order.status][0]} label={orderStatus[order.status][1]}/>,
        <div className="admin-actions">
          {write && order.status === 'draft' && <Action style="text" onClick={() => onAction(order, 'send')}>Mark sent</Action>}
          {write && ['ordered', 'partial'].includes(order.status) && <Action style="text" onClick={() => onReceive(order)}>Receive</Action>}
          <Action style="text" onClick={() => onPrint(order)}>Print</Action>
          {write && ['draft', 'ordered', 'partial'].includes(order.status) && <Action style="text" onClick={() => onAction(order, 'cancel')}>{order.status === 'partial' ? 'Close' : 'Cancel'}</Action>}
        </div>])}/>
    {open && <div className="supplier-expanded"><h3>{open.number} · {open.supplierName}</h3>
      <Table label={`${open.number} items`} columns={['Item', 'Ordered', 'Received', 'Unit cost', 'Amount']}
        rows={open.lines.map(line => [line.id, line.name, `${qty(line.quantity)} ${line.unit}`, `${qty(line.received)} ${line.unit}`, money(line.unitCost), money(line.total)])}/>
      {open.notes && <p className="admin-muted">Notes: {open.notes}</p>}</div>}
  </section>;
}

function Receipts({receipts, money, expanded, setExpanded}) {
  const open = receipts.find(receipt => receipt.id === expanded);
  return <section className="admin-card">
    <CardHeading title="Goods received notes" action={<Action disabled={!receipts.length} onClick={() => exportCsv('goods-received.csv', ['GRN', 'Date', 'Supplier', 'Outlet', 'Purchase order', 'Supplier invoice', 'Total', 'Paid', 'Balance'],
      receipts.map(receipt => [receipt.number, receipt.date, receipt.supplierName, receipt.storeName, receipt.purchaseOrderNumber, receipt.supplierInvoice, major(receipt.total), major(receipt.paid), major(receipt.balance)]))}>Export CSV</Action>}>
      Every delivery added to stock. Each one posts Dr 1200 Inventory / Cr 2000 Accounts payable.</CardHeading>
    <Table label="Goods received" columns={['GRN', 'Date', 'Supplier', 'Outlet', 'Purchase order', 'Supplier invoice', 'Total', 'Payment', 'Received by']} empty="No goods have been received yet."
      rows={receipts.map(receipt => [receipt.id, <button type="button" className="admin-link" aria-expanded={expanded === receipt.id} onClick={() => setExpanded(expanded === receipt.id ? null : receipt.id)}>{receipt.number}</button>,
        receipt.date, receipt.supplierName, receipt.storeName, receipt.purchaseOrderNumber || 'Direct purchase', receipt.supplierInvoice || '—', money(receipt.total),
        <Status value={receipt.balance === 0 ? 'paid' : 'pending'} label={receipt.balance === 0 ? 'Paid' : `${money(receipt.balance)} due`}/>, receipt.receivedBy || '—'])}/>
    {open && <div className="supplier-expanded"><h3>{open.number} · {open.supplierName}</h3>
      <Table label={`${open.number} items`} columns={['Item', 'Quantity', 'Unit cost', 'Amount']}
        rows={open.lines.map((line, index) => [index, line.name, `${qty(line.quantity)} ${line.unit}`, money(line.unitCost), money(line.total)])}/>
      {open.note && <p className="admin-muted">Note: {open.note}</p>}</div>}
  </section>;
}

function Reorder({reorder, options, money, write, store, setStore, onOrder}) {
  const groups = useMemo(() => {
    const map = new Map();
    for (const item of reorder.items) {
      const key = item.supplierId || 0;
      if (!map.has(key)) map.set(key, {supplierId: item.supplierId, supplierName: item.supplierName, items: []});
      map.get(key).items.push(item);
    }
    return [...map.values()].sort((a, b) => (a.supplierId ? 0 : 1) - (b.supplierId ? 0 : 1));
  }, [reorder]);
  return <section className="admin-card">
    <CardHeading title="Reorder list" action={<select className="admin-input" aria-label="Outlet" value={store} onChange={event => setStore(event.target.value)}>
      {options.stores.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select>}>
      Items at or below their low-stock level, grouped by preferred supplier. Suggested quantities refill to three times the low-stock level.</CardHeading>
    {!reorder.items.length ? <p className="admin-empty">Everything is above its low-stock level at this outlet.</p> : groups.map(group => <div className="supplier-reorder-group" key={group.supplierId || 'none'}>
      <div className="supplier-reorder-heading"><h3>{group.supplierName || 'No supplier linked'}</h3>
        {group.supplierId && write ? <Action style="primary" onClick={() => onOrder({supplierId: group.supplierId, storeId: reorder.storeId,
          lines: group.items.filter(item => item.suggested > 0).map(item => ({key: crypto.randomUUID(), productId: String(item.productId), quantity: String(item.suggested), unitCost: major(item.unitCost)}))})}>Create purchase order</Action>
          : !group.supplierId && <span className="admin-muted">Link these items to a supplier under Suppliers → Supplied items.</span>}</div>
      <Table label={`Reorder from ${group.supplierName || 'unassigned'}`} columns={['Item', 'In stock', 'Low-stock level', 'On order', 'Suggested order', 'Unit cost']}
        rows={group.items.map(item => [item.productId, <><strong>{item.name}</strong>{item.ingredient && <span className="admin-subtext">Ingredient</span>}</>,
          <span className="coa-negative">{qty(item.stock)} {item.unit}</span>, `${qty(item.lowStock)} ${item.unit}`, item.onOrder ? `${qty(item.onOrder)} ${item.unit}` : '—',
          <strong>{qty(item.suggested)} {item.unit}</strong>, money(item.unitCost)])}/>
    </div>)}
  </section>;
}
