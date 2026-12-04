import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { BrandingSettings } from './branding-settings';
import { dateKey, dayBoundary, exportCsv, saleNet } from './data';
import './admin.css';
import './subscription-payments.css';
import { PackageComparison, PackageFeatureList } from './plan-packages';

const businessStatuses = ['pending', 'active', 'suspended', 'blocked', 'closed'];
const subscriptionStatuses = ['trial', 'active', 'past_due', 'expired', 'suspended', 'cancelled'];
const invoiceStatuses = ['open', 'paid', 'overdue', 'void'];
const roles = ['owner', 'admin', 'manager', 'cashier', 'kitchen', 'inventory', 'viewer', 'accountant'];
const roleNames = { owner: 'Business Owner', admin: 'Business Admin', manager: 'Store Manager', cashier: 'Cashier', inventory: 'Inventory Staff', viewer: 'Read-only Viewer', accountant: 'Accountant', kitchen: 'Kitchen Staff' };
export const platformRoleNames = { super_admin: 'Super Admin', platform_manager: 'Platform Manager', finance: 'Finance', support: 'Support' };
const payments = { cash: 'Cash', card: 'Card', bank: 'Bank transfer', bank_transfer: 'Bank transfer', credit: 'Credit' };
const limits = { maxStores: 'Stores', maxUsers: 'Team members', maxDevices: 'POS devices', maxProducts: 'Catalogue items', offlineDays: 'Offline days' };

const headings = {
  sales: ['Sales history', 'Review receipts, payments, and refunds for the selected store.'],
  customers: ['Customers', 'Manage contact details and view purchase history.'],
  team: ['Team', 'Manage roles and store access for your staff.'],
  stores: ['Stores', 'Manage your retail locations and their operating status.'],
  devices: ['Devices', 'Register and manage the Android terminals connected to your stores.'],
  settings: ['Business settings', 'Update business details, currency, tax, and receipt preferences.'],
  subscription: ['Subscription', 'Review your plan, invoices, and bank transfer payments.'],
  overview: ['Platform overview', 'Monitor businesses, subscriptions, and recent activity.'],
  businesses: ['Businesses', 'Onboard retailers and manage their access to the platform.'],
  plans: ['Subscription plans', 'Manage plan prices, usage limits, and offline access.'],
  billing: ['Finance', 'Track subscription balances, issue invoices, and verify bank transfers.'],
  'platform-staff': ['Platform staff', 'Manage manager and finance accounts for the platform console.'],
  profile: ['My profile', 'Update your name, sign-in email, and password.'],
  audit: ['Audit log', 'Review recorded actions and their reasons.'],
};

const title = (value = '') => String(value).replace(/[._-]/g, ' ').replace(/\b\w/g, letter => letter.toUpperCase());
const errorText = error => error?.message || 'The request could not be completed.';
const recordedValue = value => value === null || value === undefined || value === '' ? '—' : value;
const storeLookup = (stores, id) => stores.find(store => String(store.id) === String(id))?.name || (id ? `Store ${id}` : 'All assigned stores');
const minor = value => Math.round(Number(value || 0) * 100);
const major = value => (Number(value || 0) / 100).toFixed(2);
const pendingTrial = business => Boolean(business?.trialEndsAt && !business.trialPaidInvoiceId);
const operationalStatus = business => business.trialLocked && business.status === 'active' ? 'trial_locked' : business.status;

function formatDate(value, timezone, withTime = false) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const options = { dateStyle: 'medium', ...(withTime && { timeStyle: 'short' }) };
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return date.toLocaleDateString('en', { ...options, timeZone: 'UTC' });
  try { return date.toLocaleString('en', { ...options, timeZone: timezone }); }
  catch { return date.toLocaleString('en', options); }
}

function Status({ value, label }) {
  const status = String(value ?? 'unknown').toLowerCase();
  const tone = ['active', 'paid', 'completed', 'synced', 'accepted'].includes(status) ? 'good'
    : ['trial', 'free_trial', 'past_due', 'pending', 'overdue', 'partially_refunded', 'conflict'].includes(status) ? 'warn'
    : ['suspended', 'blocked', 'expired', 'trial_locked', 'trial_expired', 'revoked', 'rejected', 'closed'].includes(status) ? 'bad' : '';
  return <span className={`admin-tag ${tone}`}>{label || title(status)}</span>;
}

function PrimaryCell({ name, description }) {
  return <><strong>{recordedValue(name)}</strong>{description && <span className="admin-subtext">{description}</span>}</>;
}

function Action({ children, style = '', onClick, ...props }) {
  return <button type="button" className={`admin-button ${style}`} onClick={onClick} {...props}>{children}</button>;
}

function PageHeading({ section, action }) {
  return <header className="admin-heading"><div><h1>{headings[section][0]}</h1><p>{headings[section][1]}</p></div>{action}</header>;
}

function CardHeading({ title: label, children, action }) {
  return <header className="admin-card-header"><div><h2>{label}</h2>{children && <p>{children}</p>}</div>{action}</header>;
}

function Metric({ label, value, note }) {
  return <article className="admin-metric"><span>{label}</span><strong>{value}</strong>{note && <p className="admin-muted">{note}</p>}</article>;
}

function Table({ columns, rows, empty = 'No records to display.', label }) {
  return <div className="admin-table-wrap" role="region" aria-label={label} tabIndex={0}>
    <table className="admin-table"><thead><tr>{columns.map((column, index) => <th scope="col" key={index}>{column || <span className="admin-sr">Actions</span>}</th>)}</tr></thead>
      <tbody>{rows.length ? rows.map(([key, ...cells]) => <tr key={key}>{cells.map((cell, index) => <td key={index}>{cell}</td>)}</tr>)
        : <tr><td className="admin-empty" colSpan={columns.length}>{empty}</td></tr>}</tbody></table>
  </div>;
}

function Details({ fields }) {
  return <dl className="admin-detail-grid">{fields.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{recordedValue(value)}</dd></div>)}</dl>;
}

function Select({ label, value, options, onChange }) {
  return <select className="admin-input" aria-label={label} value={value} onChange={event => onChange(event.target.value)}>
    {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
  </select>;
}

function DateFilter({ label, value, min, max, onChange }) {
  return <label className="admin-date-filter"><span>{label}</span><input className="admin-input" type="date" value={value} min={min || '1900-01-01'} max={max || '9999-12-30'} onChange={event => onChange(event.target.value)} /></label>;
}

function ListCard({ label, columns, rows, total, search, setSearch, filters, action, empty }) {
  const filtered = rows.length !== total;
  return <section className="admin-card">
    {(setSearch || filters || action) && <div className="admin-toolbar"><div className="admin-filter">
      {setSearch && <input className="admin-input admin-search" type="search" value={search} onChange={event => setSearch(event.target.value)} aria-label={`Search ${label.toLowerCase()}`} placeholder={`Search ${label.toLowerCase()}…`} />}
      {filters}
    </div>{action}</div>}
    <Table columns={columns} rows={rows} label={label} empty={filtered ? 'No matches for the current filters.' : empty} />
    {Number.isFinite(total) && <div className="admin-count" role="status">{filtered ? `${rows.length} of ${total}` : total} {total === 1 ? 'record' : 'records'}</div>}
  </section>;
}

function Modal({ label, description, children, onClose, onSubmit, submitLabel, pending, error }) {
  const dialog = useRef(null);
  const heading = React.useId();
  useEffect(() => {
    const element = dialog.current;
    const trigger = document.activeElement;
    element.showModal();
    return () => {
      element.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
  }, []);
  return <dialog className="admin-page admin-modal" ref={dialog} aria-labelledby={heading} onCancel={event => { event.preventDefault(); if (!pending) onClose(); }}>
    <header className="admin-modal-header"><h2 id={heading}>{label}</h2>{description && <p className="admin-muted">{description}</p>}</header>
    <form onSubmit={onSubmit}>
      <div className="admin-modal-body">{children}{error && <div className="admin-notice error" role="alert">{error}</div>}</div>
      <footer className="admin-modal-actions"><Action onClick={onClose} disabled={pending}>{onSubmit ? 'Cancel' : 'Close'}</Action>
        {onSubmit && <Action type="submit" style="primary" disabled={pending}>{pending ? 'Saving…' : submitLabel || 'Save changes'}</Action>}
      </footer>
    </form>
  </dialog>;
}

function Field({ field, value, onChange }) {
  const { label, type = 'text', required = false, options = [], help, wide, min, max, step, minLength, maxLength, readOnly, autoComplete } = field;
  const fieldClass = `admin-field${wide ? ' wide' : ''}`;
  const labelId = React.useId();
  const helpId = help ? `${labelId}-help` : undefined;
  const accessibility = { 'aria-labelledby': labelId, 'aria-describedby': helpId };
  if (type === 'checkbox') return <label className={`${fieldClass} checkbox`}><input type="checkbox" checked={Boolean(value)} onChange={event => onChange(event.target.checked)} /><span>{label}</span></label>;
  return <label className={fieldClass}><span id={labelId}>{label}</span>
    {type === 'select' ? <select {...accessibility} value={value ?? ''} onChange={event => onChange(event.target.value)} required={required} disabled={readOnly}>
      {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select> : type === 'textarea' ? <textarea {...accessibility} value={value ?? ''} onChange={event => onChange(event.target.value)} required={required} maxLength={maxLength} readOnly={readOnly} />
      : <input {...accessibility} type={type} value={value ?? ''} onChange={event => onChange(event.target.value)} required={required} min={min} max={max} step={step} minLength={minLength} maxLength={maxLength} readOnly={readOnly} autoComplete={autoComplete || (type === 'password' ? 'new-password' : undefined)} />}
    {help && <small id={helpId}>{help}</small>}
  </label>;
}

const toOptions = values => values.map(value => ({ value, label: title(value) }));
const recordOptions = (records, label = 'Select an option') => [{ value: '', label }, ...records.map(record => ({ value: record.id, label: record.name }))];
const matches = (search, ...values) => !search.trim() || values.some(value => String(value ?? '').toLowerCase().includes(search.trim().toLowerCase()));
const tenantManager = role => ['owner', 'admin', 'manager'].includes(role);
const tenantAdmin = role => ['owner', 'admin'].includes(role);

function ExportButton({ action, count }) {
  return <Action onClick={action} disabled={!count}>Export CSV</Action>;
}

function Editor({ model, onClose, onSaved }) {
  const [values, setValues] = useState(model.values || {});
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const submit = async event => {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setError('');
    try {
      await model.submit(values);
      onSaved(model.success);
    } catch (failure) {
      setError(errorText(failure));
      setPending(false);
    }
  };
  return <Modal label={model.label} description={model.description} onClose={onClose} onSubmit={submit} submitLabel={model.submitLabel} pending={pending} error={error}>
    <div className="admin-form-grid">{model.fields.map(field => <Field key={field.name} field={field} value={values[field.name]} onChange={value => setValues(current => ({ ...current, [field.name]: value }))} />)}</div>
  </Modal>;
}

function useEditor({ api, toast, reload }) {
  const [model, setModel] = useState(null);
  function edit({ path, record, values, payload, method = record ? 'PATCH' : 'POST', ...options }) {
    setModel({
      ...options,
      values: values ?? record,
      submit: form => api(record ? `${path}/${record.id}` : path, { method, body: payload ? payload(form) : form }),
    });
  }
  const modal = model && <Editor model={model} onClose={() => setModel(null)} onSaved={message => { setModel(null); toast(message || 'Changes saved.'); reload(); }} />;
  return { edit, dialog: modal };
}

function SalesSection({ records, money, timezone, stores, api, toast, reload, role, storeId, business }) {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [selected, setSelected] = useState(null);
  const [refund, setRefund] = useState(false);
  const [from, setFrom] = useState('');
  const [through, setThrough] = useState('');
  const [range, setRange] = useState(null);
  const apiRef = useRef(api);
  apiRef.current = api;
  const rangeKey = `${from}/${through}`;
  const rangeActive = Boolean(from || through);
  const validRange = [from, through].every(date => !date || /^\d{4}-\d{2}-\d{2}$/.test(date)) && (!from || !through || from <= through);
  useEffect(() => {
    if (!rangeActive || !validRange) return;
    const controller = new AbortController();
    const query = new URLSearchParams();
    if (storeId) query.set('storeId', storeId);
    if (from) query.set('from', dayBoundary(from, timezone));
    if (through) {
      const next = new Date(Date.parse(`${through}T00:00:00Z`) + 86400000);
      query.set('to', dayBoundary(next.toISOString().slice(0, 10), timezone));
    }
    apiRef.current(`sales?${query}`, { signal: controller.signal })
      .then(data => { if (!controller.signal.aborted) setRange({ key: rangeKey, data }); })
      .catch(error => { if (!controller.signal.aborted) setRange({ key: rangeKey, error: errorText(error) }); });
    return () => controller.abort();
  }, [from, through, rangeActive, validRange, rangeKey, storeId, timezone, records]);
  const rangeLoading = rangeActive && validRange && range?.key !== rangeKey;
  const available = rangeActive ? (validRange && !rangeLoading ? range.data ?? [] : []) : records;
  const sales = available.filter(sale => (!status || sale.status === status)
    && matches(search, sale.number, sale.customerName, sale.cashierName, sale.payments?.map(payment => payments[payment.method] || payment.method).join(' ')));
  const total = sales.reduce((sum, sale) => sum + Number(sale.total || 0), 0);
  const net = sales.reduce((sum, sale) => sum + saleNet(sale), 0);
  const exportSales = () => exportCsv('sales-history.csv', ['Receipt', 'Sale date (UTC)', 'Store', 'Customer', 'Cashier', 'Subtotal', 'Discount', 'Tax', 'Total', 'Status'], sales.map(sale => [sale.number, sale.createdAt, storeLookup(stores, sale.storeId), sale.customerName, sale.cashierName, major(sale.subtotal), major(sale.discount), major(sale.tax), major(sale.total), sale.status]));
  return <>
    <PageHeading section="sales" action={<ExportButton action={exportSales} count={sales.length} />} />
    <div className="admin-grid"><Metric label="Receipts" value={sales.length} /><Metric label="Collected sales" value={money(total)} /><Metric label="Refunded" value={money(total - net)} /><Metric label="Sales after refunds" value={money(net)} /></div>
    {!validRange && <p className="admin-notice error" role="alert">Enter a valid date range with the end date on or after the start date.</p>}
    {rangeActive && validRange && range?.key === rangeKey && range.error && <p className="admin-notice error" role="alert">{range.error}</p>}
    <ListCard label="Sales" columns={['Receipt', 'Date', 'Customer', 'Payment', 'Total', 'Status', '']} search={search} setSearch={setSearch} total={available.length}
      filters={<><Select label="Sale status" value={status} options={[{ value: '', label: 'All statuses' }, ...toOptions(['completed', 'partially_refunded', 'refunded'])]} onChange={setStatus} /><DateFilter label="From" value={from} max={through || undefined} onChange={setFrom} /><DateFilter label="Through" value={through} min={from || undefined} onChange={setThrough} /></>}
      empty={rangeLoading ? 'Loading sales…' : 'No completed sales for this period.'} rows={sales.map(sale => [sale.id, <PrimaryCell name={sale.number} description={sale.cashierName} />, formatDate(sale.createdAt, timezone, true), sale.customerName || 'Walk-in customer', [...new Set((sale.payments || []).map(payment => payments[payment.method] || title(payment.method)))].join(' + ') || '—', money(sale.total), <Status value={sale.status} />, <Action style="text" onClick={() => { setSelected(sale); setRefund(false); }}>View receipt</Action>])} />
    {selected && (refund
      ? <RefundDialog sale={selected} money={money} api={api} onClose={() => setRefund(false)} onRefund={() => { setSelected(null); setRefund(false); toast('Refund recorded.'); reload(); }} />
      : <ReceiptDialog sale={selected} money={money} timezone={timezone} stores={stores} business={business} onClose={() => setSelected(null)} startRefund={tenantManager(role) && !['refunded', 'void'].includes(selected.status) ? () => setRefund(true) : undefined} />)}
  </>;
}

function ReceiptDialog({ sale, money, timezone, stores, business, startRefund, onClose }) {
  return <Modal label={`Receipt ${sale.number}`} description={formatDate(sale.createdAt, timezone, true)} onClose={onClose}>
    <div className="admin-stack">
      {business?.branding?.logo && <img className="admin-receipt-logo" src={business.branding.logo} alt={`${business.name} logo`} />}
      <Details fields={[["Store", storeLookup(stores, sale.storeId)], ['Cashier', sale.cashierName], ['Customer', sale.customerName || 'Walk-in customer'], ['Status', <Status value={sale.status} />]]} />
      <Table label="Sale items" columns={['Item', 'Quantity', 'Unit price', 'Total']} rows={(sale.items || []).map((line, index) => [line.id ?? `${line.productId}-${index}`, line.name, line.qty, money(line.price), money(line.total)])} />
      <Details fields={[["Subtotal", money(sale.subtotal)], ['Discount', money(sale.discount)], ['Tax', money(sale.tax)], ['Total', money(sale.total)], ['Change', money(sale.change)], ['Payments', (sale.payments || []).map(payment => `${payments[payment.method] || title(payment.method)} ${money(payment.amount)}${payment.reference ? ` (${payment.reference})` : ''}`).join(', ')]]} />
      {sale.refunds?.length > 0 && <section aria-label="Refund history"><h3 className="admin-subheading">Refund history</h3>
        <Table label="Recorded refunds" columns={['Date', 'Reason', 'Refunded', 'Cash returned']} rows={sale.refunds.map(refund => [refund.id, formatDate(refund.createdAt, timezone, true), refund.reason, money(refund.total), money(refund.cash)])} />
      </section>}
      {startRefund && <div className="admin-actions"><Action style="danger" onClick={startRefund}>Issue refund</Action></div>}
    </div>
  </Modal>;
}

function RefundDialog({ sale, money, api, onClose, onRefund }) {
  const [quantities, setQuantities] = useState({});
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const attempt = useRef(null);
  const refundableLines = (sale.items || []).map(line => ({ ...line, remaining: (Math.round(Number(line.qty) * 1000) - Math.round(Number(line.refundedQty || 0) * 1000)) / 1000 })).filter(line => line.remaining > 0);
  async function submit(event) {
    event.preventDefault();
    if (pending) return;
    const items = refundableLines.map(line => ({ productId: line.productId, qty: Number(quantities[line.productId] || 0) })).filter(line => line.qty > 0);
    if (!items.length) { setError('Enter a quantity for at least one item.'); return; }
    const body = { items, reason: reason.trim() };
    const payload = JSON.stringify(body);
    if (attempt.current?.payload !== payload) attempt.current = { payload, key: crypto.randomUUID() };
    setPending(true);
    setError('');
    try {
      await api(`sales/${sale.id}/refunds`, { method: 'POST', body, headers: { 'Idempotency-Key': attempt.current.key } });
      onRefund();
    } catch (failure) {
      setError(errorText(failure));
      setPending(false);
    }
  }
  return <Modal label={`Refund ${sale.number}`} description="Choose refundable quantities and record the reason for this return." onClose={onClose} onSubmit={submit} submitLabel="Record refund" pending={pending} error={error}>
    <div className="admin-stack"><Table label="Items eligible for refund" columns={['Item', 'Available', 'Unit price', 'Refund quantity']} rows={refundableLines.map(line => [line.productId, line.name, line.remaining, money(line.price), <input className="admin-input admin-quantity" aria-label={`Refund quantity for ${line.name}`} type="number" min="0" step="0.001" max={line.remaining} value={quantities[line.productId] || ''} onChange={event => setQuantities({ ...quantities, [line.productId]: event.target.value })} />])} empty="There are no remaining items to refund." />
      <Field field={{ label: 'Reason', type: 'textarea', required: true }} value={reason} onChange={setReason} /></div>
  </Modal>;
}

function CustomersSection({ records, api, role, money, timezone, storeId, toast, reload, can, business, businessWide }) {
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState(null);
  const { edit, dialog } = useEditor({ api, toast, reload });
  const canEdit = tenantManager(role) || ['cashier', 'accountant'].includes(role);
  const fields = [{ name: 'name', label: 'Full name', required: true }, { name: 'phone', label: 'Telephone', type: 'tel' }, { name: 'email', label: 'Email', type: 'email', wide: true }, { name: 'notes', label: 'Notes', type: 'textarea', wide: true }];
  const open = record => edit({ path: 'customers', label: record ? 'Edit customer' : 'Add customer', fields, record, success: record ? 'Customer updated.' : 'Customer added.', payload: values => ({ name: values.name.trim(), phone: values.phone?.trim() || '', email: values.email?.trim() || '', notes: values.notes?.trim() || '' }) });
  const customers = records.filter(customer => matches(search, customer.name, customer.email, customer.phone));
  return <>
    <PageHeading section="customers" action={canEdit && <Action style="primary" onClick={() => open()}>Add customer</Action>} />
    <ListCard label="Customers" search={search} setSearch={setSearch} total={records.length} columns={['Customer', 'Email', 'Telephone', '']}
      empty="Add a customer to keep a record of their purchases." rows={customers.map(customer => [customer.id, <PrimaryCell name={customer.name} />, recordedValue(customer.email), recordedValue(customer.phone), <div className="admin-actions admin-row-actions"><Action style="text" onClick={() => setSelected(customer)}>View customer</Action>{canEdit && <Action style="text" onClick={() => open(customer)}>Edit</Action>}</div>])} />
    {selected && <CustomerDialog customer={selected} api={api} storeId={storeId} money={money} timezone={timezone} toast={toast}
      creditRead={businessWide && business?.features?.customerCredit && can('accounting.read')}
      creditWrite={businessWide && business?.features?.customerCredit && can('accounting.write')}
      showInvoices={business?.features?.documents} onClose={() => setSelected(null)} />}{dialog}
  </>;
}

function CustomerDialog({ customer, api, storeId, money, timezone, toast, creditRead, creditWrite, showInvoices, onClose }) {
  const [history, setHistory] = useState(null);
  const [error, setError] = useState('');
  const [creditEditor, setCreditEditor] = useState(null);
  const [creditRevision, setCreditRevision] = useState(0);
  const creditPath = `accounting/customers/${customer.id}/credit`;
  const apiRef = useRef(api);
  useEffect(() => {
    let active = true;
    const query = new URLSearchParams({ customerId: customer.id });
    if (storeId) query.set('storeId', storeId);
    apiRef.current(`sales?${query}`).then(sales => {
      if (active) setHistory(sales);
    }).catch(failure => { if (active) setError(errorText(failure)); });
    return () => { active = false; };
  }, [customer.id, storeId]);
  function openCreditEditor(model, path, payload) {
    let attempt;
    setCreditEditor({ ...model, submit: values => {
      const body = payload(values);
      const digest = JSON.stringify(body);
      if (attempt?.digest !== digest) attempt = { digest, key: crypto.randomUUID() };
      return api(path, { method: 'POST', body, headers: { 'Idempotency-Key': attempt.key } });
    } });
  }
  function addCredit() {
    const today = dateKey(new Date(), timezone);
    openCreditEditor({
      label: 'Add credit balance',
      description: `Record an existing amount owed by ${customer.name}.`,
      values: { date: today },
      fields: [
        { name: 'amount', label: 'Amount owed', type: 'number', min: .01, max: 10000000000, step: .01, required: true },
        { name: 'date', label: 'Balance date', type: 'date', max: today, required: true },
        { name: 'reference', label: 'Reference', maxLength: 120, wide: true },
        { name: 'memo', label: 'Notes', type: 'textarea', maxLength: 500, wide: true },
      ],
      submitLabel: 'Add credit balance',
      success: 'Credit balance added.',
    }, creditPath, values => ({ amount: minor(values.amount), date: values.date, reference: values.reference?.trim() || null, memo: values.memo?.trim() || null }));
  }
  function receiveCredit(entry) {
    const today = dateKey(new Date(), timezone);
    openCreditEditor({
      label: 'Receive credit payment',
      description: `${customer.name} · ${entry.number}`,
      values: { date: today, amount: major(entry.balance), paymentMethod: 'cash' },
      fields: [
        { name: 'amount', label: 'Payment amount', type: 'number', min: .01, max: entry.balance / 100, step: .01, required: true },
        { name: 'date', label: 'Payment date', type: 'date', max: today, required: true },
        { name: 'paymentMethod', label: 'Payment method', type: 'select', options: ['cash', 'card', 'bank_transfer'].map(value => ({ value, label: payments[value] })), required: true },
        { name: 'reference', label: 'Payment reference', maxLength: 120 },
      ],
      submitLabel: 'Record payment',
      success: 'Credit payment recorded.',
    }, `${creditPath}/${entry.id}/payments`, values => ({ amount: minor(values.amount), date: values.date, paymentMethod: values.paymentMethod, reference: values.reference?.trim() || null }));
  }

  return <>
    <Modal label={customer.name} onClose={onClose}>
      <div className="admin-stack">
        <Details fields={[["Email", customer.email], ['Telephone', customer.phone], ['Notes', customer.notes]]} />
        {creditRead && <CustomerCredit api={api} path={creditPath} revision={creditRevision} money={money} timezone={timezone}
          onAdd={creditWrite ? addCredit : undefined} showInvoices={showInvoices} onReceive={creditWrite && !showInvoices ? receiveCredit : undefined} />}
        <section aria-label="Purchase history"><h3 className="admin-subheading">Purchase history</h3>
          {error ? <div className="admin-notice error" role="alert">{error}</div> : !history ? <p className="admin-muted" role="status">Loading purchases…</p> : <Table label="Purchases" columns={['Receipt', 'Date', 'Total', 'Status']} rows={history.map(sale => [sale.id, sale.number, formatDate(sale.createdAt, timezone), money(sale.total), <Status value={sale.status} />])} empty="No purchases for this customer in the selected store." />}
        </section>
      </div>
    </Modal>
    {creditRead && creditWrite && creditEditor && <Editor model={creditEditor} onClose={() => setCreditEditor(null)} onSaved={message => {
      setCreditEditor(null);
      setCreditRevision(current => current + 1);
      toast(message);
    }} />}
  </>;
}

function CustomerCredit({ api, path, revision, money, timezone, onAdd, showInvoices, onReceive }) {
  const [state, setState] = useState(null);
  const [retry, setRetry] = useState(0);
  const heading = React.useId();
  useEffect(() => {
    const controller = new AbortController();
    api(path, { signal: controller.signal })
      .then(credit => { if (!controller.signal.aborted) setState({ revision, retry, credit }); })
      .catch(failure => { if (!controller.signal.aborted) setState({ revision, retry, error: errorText(failure) }); });
    return () => controller.abort();
  }, [api, path, revision, retry]);

  const current = state?.revision === revision && state.retry === retry ? state : null;
  const credit = current?.credit;
  return <section className="admin-stack" aria-labelledby={heading}>
    <div className="admin-actions">
      <h3 className="admin-subheading" id={heading}>Credit balance</h3>
      {onAdd && <Action onClick={onAdd} disabled={!credit}>Add credit balance</Action>}
    </div>
    {current?.error ? <div className="admin-actions"><p className="admin-notice error" role="alert">{current.error}</p><Action onClick={() => setRetry(value => value + 1)}>Try again</Action></div>
      : !credit ? <p className="admin-muted" role="status">Loading credit balance…</p>
        : <>
          <Details fields={[["Amount owed", money(credit.balance, credit.currency)]]} />
          <Table label="Outstanding balances" columns={[showInvoices ? 'Invoice' : 'Reference', 'Due date', 'Outstanding', ...(onReceive ? [''] : [])]}
            empty="This customer has no outstanding balance."
            rows={credit.invoices.map(entry => [entry.id, showInvoices ? <a className="admin-button text" href={`#invoices/${entry.id}`}>{entry.number}</a> : entry.number,
              formatDate(entry.dueDate, timezone), money(entry.balance, credit.currency),
              ...(onReceive ? [<Action style="text" onClick={() => onReceive(entry)}>Receive payment</Action>] : [])])} />
        </>}
  </section>;
}

function TeamSection({ records, api, role, stores, toast, reload }) {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const { edit, dialog } = useEditor({ api, toast, reload });
  const canEdit = tenantAdmin(role);
  function open(record) {
    const availableRoles = roles.filter(value => value !== 'owner' || role === 'owner');
    edit({ path: 'users', record, values: record ? { ...record, active: Boolean(record.active) } : { role: 'cashier', active: true, storeId: stores[0]?.id ?? '' }, label: record ? 'Edit team member' : 'Add team member',
      fields: [
        { name: 'name', label: 'Full name', required: true }, { name: 'email', label: 'Email', type: 'email', required: true },
        { name: 'role', label: 'Role', type: 'select', required: true, options: availableRoles.map(value => ({ value, label: roleNames[value] })) },
        { name: 'storeId', label: 'Store', type: 'select', options: recordOptions(stores, 'All assigned stores') },
        { name: 'password', label: record ? 'New password' : 'Temporary password', type: 'password', required: !record, minLength: 10, help: record ? 'Leave blank to keep the current password.' : 'Use at least ten characters.' },
        { name: 'active', label: 'Allow sign-in', type: 'checkbox' },
      ], payload: values => ({ name: values.name.trim(), email: values.email.trim(), role: values.role, storeId: values.storeId ? Number(values.storeId) : null, active: Boolean(values.active), ...(values.password && { password: values.password }) }), success: record ? 'Team member updated.' : 'Team member added.' });
  }
  const users = records.filter(user => (!status || Boolean(user.active) === (status === 'active')) && matches(search, user.name, user.email, roleNames[user.role]));
  return <>
    <PageHeading section="team" action={canEdit && <Action style="primary" onClick={() => open()}>Add team member</Action>} />
    <ListCard label="Team members" columns={['Name', 'Role', 'Store access', 'Status', '']} search={search} setSearch={setSearch} total={records.length}
      filters={<Select label="Team member status" value={status} onChange={setStatus} options={[{ value: '', label: 'All statuses' }, ...toOptions(['active', 'inactive'])]} />}
      rows={users.map(user => [user.id, <PrimaryCell name={user.name} description={user.email} />, roleNames[user.role] || title(user.role), storeLookup(stores, user.storeId), <Status value={user.active ? 'active' : 'inactive'} />, canEdit && (user.role !== 'owner' || role === 'owner') && <Action style="text" onClick={() => open(user)}>Edit</Action>])} />
    {dialog}
  </>;
}

function StoresSection({ records, api, role, toast, reload }) {
  const [search, setSearch] = useState('');
  const { edit, dialog } = useEditor({ api, toast, reload });
  const canEdit = tenantAdmin(role);
  const open = record => edit({ path: 'stores', record, values: record ? { ...record, active: Boolean(record.active) } : { active: true }, label: record ? 'Edit store' : 'Add store',
    fields: [{ name: 'name', label: 'Store name', required: true, wide: true }, { name: 'address', label: 'Address', type: 'textarea', wide: true }, { name: 'active', label: 'Active store', type: 'checkbox' }],
    payload: values => ({ name: values.name.trim(), address: values.address?.trim() || '', active: Boolean(values.active) }), success: record ? 'Store updated.' : 'Store added.' });
  const stores = records.filter(store => matches(search, store.name, store.address));
  return <>
    <PageHeading section="stores" action={canEdit && <Action style="primary" onClick={() => open()}>Add store</Action>} />
    <ListCard label="Stores" columns={['Store', 'Address', 'Status', '']} rows={stores.map(store => [store.id, <PrimaryCell name={store.name} />, recordedValue(store.address), <Status value={store.active ? 'active' : 'inactive'} />, canEdit && <Action style="text" onClick={() => open(store)}>Edit</Action>])} total={records.length} search={search} setSearch={setSearch} />
    {dialog}
  </>;
}

function DevicesSection({ records, stores, api, role, toast, reload, timezone }) {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [selectedBatch, setSelectedBatch] = useState(null);
  const { edit, dialog } = useEditor({ api, toast, reload });
  const { devices: allDevices, batches } = records;
  const canEdit = tenantAdmin(role);
  const open = record => edit({ path: 'devices', record, label: record ? 'Edit device' : 'Register device',
    values: record || { storeId: stores[0]?.id || '' }, fields: [{ name: 'name', label: 'Device name', required: true }, { name: 'storeId', label: 'Store', type: 'select', required: true, readOnly: Boolean(record), options: recordOptions(stores, 'Select a store') }, { name: 'uuid', label: 'Device UUID', readOnly: Boolean(record), wide: true, help: record ? undefined : 'Use the UUID shown in the app, or leave blank to generate one.' }],
    payload: values => ({ name: values.name.trim(), ...(!record && { storeId: Number(values.storeId), ...(values.uuid?.trim() && { uuid: values.uuid.trim() }) }) }), success: record ? 'Device updated.' : 'Device registered.' });
  const revoke = record => edit({ path: 'devices', record, label: `Revoke ${record.name}`, description: 'New online activity from this device will be denied. Offline activity is limited by the current lease expiry.',
    fields: [{ name: 'reason', label: 'Reason', required: true, type: 'textarea', wide: true }], payload: values => ({ status: 'revoked', reason: values.reason.trim() }), submitLabel: 'Revoke device', success: 'Device revoked.' });
  const devices = allDevices.filter(device => (!status || status === device.status) && matches(search, device.name, device.uuid, storeLookup(stores, device.storeId)));
  const resultsOf = batch => Array.isArray(batch.results) ? batch.results : [];
  const needsReview = result => ['conflict', 'rejected', 'review'].includes(result.status);
  return <>
    <PageHeading section="devices" action={canEdit && <Action style="primary" onClick={() => open()}>Register device</Action>} />
    <div className="admin-grid"><Metric label="Registered" value={allDevices.length} /><Metric label="Active" value={allDevices.filter(device => device.status === 'active').length} /><Metric label="Revoked" value={allDevices.filter(device => device.status === 'revoked').length} /><Metric label="Sync records to review" value={batches.flatMap(resultsOf).filter(needsReview).length} /></div>
    <ListCard label="Devices" columns={['Device', 'Store', 'Last sync', 'Status', '']} total={allDevices.length} search={search} setSearch={setSearch}
      filters={<Select label="Device status" value={status} onChange={setStatus} options={[{ value: '', label: 'All statuses' }, ...toOptions(['active', 'revoked'])]} />}
      rows={devices.map(device => [device.id, <PrimaryCell name={device.name} description={device.uuid} />, storeLookup(stores, device.storeId), formatDate(device.lastSyncAt ?? device.lastSeenAt, timezone, true), <Status value={device.status} />, canEdit && device.status !== 'revoked' && <div className="admin-actions admin-row-actions"><Action style="text" onClick={() => open(device)}>Edit</Action><Action style="danger" onClick={() => revoke(device)}>Revoke</Action></div>])} />
    <section className="admin-card"><CardHeading title="Recent sync batches">Acknowledgements and records that need review</CardHeading>
      <Table label="Sync batches" columns={['Device', 'Received', 'Records', 'Review', '']} rows={batches.slice(0, 15).map(batch => [batch.batchUuid, allDevices.find(device => device.uuid === batch.deviceUuid)?.name ?? batch.deviceUuid, formatDate(batch.createdAt, timezone, true), resultsOf(batch).length, resultsOf(batch).filter(needsReview).length, <Action style="text" onClick={() => setSelectedBatch(batch)}>View batch</Action>])} empty="No sync batches have been received." />
    </section>
    {selectedBatch && <Modal label="Sync batch" description={selectedBatch.batchUuid} onClose={() => setSelectedBatch(null)}>
      <Table label="Batch results" columns={['Record', 'Status', 'Details']} rows={resultsOf(selectedBatch).map((result, index) => [result.uuid || index, result.uuid ?? '—', <Status value={result.status} />, result.message || result.sale?.number || '—'])} />
    </Modal>}
    {dialog}
  </>;
}

function SettingsSection({ records, api, role, toast, reload, refreshSession, business }) {
  const [values, setValues] = useState({ ...records, taxPercent: Number(records.taxBps || 0) / 100, paymentMethods: records.paymentMethods || ['cash'] });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const canEdit = tenantAdmin(role);
  const hasCash = values.paymentMethods.includes('cash');
  const formFields = [
    { name: 'name', label: 'Business name', required: true }, { name: 'email', label: 'Contact email', type: 'email', required: true },
    { name: 'phone', label: 'Telephone', type: 'tel' }, { name: 'timezone', label: 'Timezone', required: true, help: 'IANA name such as Asia/Colombo.' },
    { name: 'currency', label: 'Currency', required: true, help: 'Three-letter ISO code such as LKR.' },
    { name: 'taxPercent', label: 'Default tax rate (%)', required: true, type: 'number', min: 0, max: 100, step: 0.01 },
    { name: 'receiptFooter', label: 'Receipt footer', type: 'textarea', wide: true },
  ];
  const setValue = (name, value) => setValues(current => ({ ...current, [name]: value }));
  async function save(event) {
    event.preventDefault();
    if (pending || !canEdit) return;
    const currency = values.currency.trim().toUpperCase();
    const timezone = values.timezone.trim();
    if (!/^[A-Z]{3}$/.test(currency)) { setError('Enter a three-letter currency code.'); return; }
    try { new Intl.DateTimeFormat('en', { timeZone: timezone }); }
    catch { setError('Enter a valid IANA timezone, such as Asia/Colombo.'); return; }
    if (values.paymentMethods.length === 0) { setError('Enable at least one payment method.'); return; }
    setPending(true);
    setError('');
    try {
      const saved = await api('settings', { method: 'PATCH', body: { name: values.name.trim(), email: values.email.trim(), phone: values.phone?.trim() || '', currency, timezone, taxBps: minor(values.taxPercent), receiptFooter: values.receiptFooter?.trim() || '', paymentMethods: values.paymentMethods } });
      setValues({ ...saved, taxPercent: saved.taxBps / 100 });
      toast('Business settings saved.');
      reload();
      refreshSession?.().catch(failure => toast(errorText(failure), 'error'));
    } catch (failure) { setError(errorText(failure)); }
    finally { setPending(false); }
  }
  return <>
    <PageHeading section="settings" />
    {canEdit && <BrandingSettings api={api} businessName={records.name} themeAccess={business?.branding?.canCustomizeTheme} refreshSession={refreshSession} toast={toast} />}
    <form className="admin-stack" onSubmit={save}>
      <section className="admin-card"><CardHeading title="Business profile">Contact, regional, and receipt settings</CardHeading>
        <div className="admin-section-padding admin-form-grid">{formFields.map(field => <Field key={field.name} field={{ ...field, readOnly: !canEdit }} value={values[field.name]} onChange={value => setValue(field.name, value)} />)}</div>
      </section>
      <section className="admin-card"><CardHeading title="Accepted payments">Payment methods available at checkout</CardHeading>
        <div className="admin-section-padding admin-actions">{['cash', 'card', 'bank'].map(method => <label className="admin-field checkbox" key={method}>
          <input type="checkbox" checked={values.paymentMethods.includes(method)} disabled={!canEdit} onChange={event => setValue('paymentMethods', event.target.checked ? [...values.paymentMethods, method] : values.paymentMethods.filter(item => item !== method))} /><span>{payments[method]}</span>
        </label>)}</div>
        {hasCash && <p className="admin-card-footnote admin-muted">Cash payments are included in cash drawer reconciliation.</p>}
      </section>
      {error && <div className="admin-notice error" role="alert">{error}</div>}
      {canEdit && <div className="admin-actions"><Action type="submit" style="primary" disabled={pending}>{pending ? 'Saving…' : 'Save settings'}</Action></div>}
    </form>
  </>;
}

function LimitList({ plan, usage = {} }) {
  const quantities = { maxStores: usage.stores, maxUsers: usage.users, maxDevices: usage.devices, maxProducts: usage.products };
  return <ul>{Object.entries(limits).filter(([key]) => plan[key] !== null && plan[key] !== undefined).map(([key, label]) => <li key={key}>{label}<b>{quantities[key] === undefined ? plan[key] : `${quantities[key]} / ${plan[key]}`}</b></li>)}</ul>;
}

function TransferReportDialog({ invoice, api, money, timezone, onClose, onSaved }) {
  const previous = invoice.transferReport;
  const today = dateKey(new Date(), timezone);
  const [reference, setReference] = useState(previous?.reference || '');
  const [transferredAt, setTransferredAt] = useState(previous?.transferredAt || today);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  async function submit(event) {
    event.preventDefault();
    if (pending) return;
    const cleanReference = reference.trim();
    if (!cleanReference) {
      setError('Enter the reference from your bank transfer receipt.');
      return;
    }
    setPending(true);
    setError('');
    try {
      await api(`subscription/invoices/${invoice.id}/bank-transfer`, { method: 'POST', body: { reference: cleanReference, transferredAt } });
      onSaved(previous ? 'Bank transfer report updated.' : 'Bank transfer reported. It is awaiting verification.');
    } catch (failure) { setError(errorText(failure)); }
    finally { setPending(false); }
  }

  return <Modal label={`${previous ? 'Edit' : 'Report'} bank transfer for ${invoice.number}`} description={`${money(invoice.amount, invoice.currency)} · ${invoice.number}`} onClose={onClose} onSubmit={submit} submitLabel={previous ? 'Save report' : 'Submit report'} pending={pending} error={error}>
    <div className="admin-form-grid">
      <Field field={{ label: 'Bank transfer reference', required: true, maxLength: 120 }} value={reference} onChange={setReference} />
      <Field field={{ label: 'Transfer date', type: 'date', max: today, required: true }} value={transferredAt} onChange={setTransferredAt} />
    </div>
    <p className="admin-notice">Your RestoMaster administrator will verify the transfer before marking this invoice paid.</p>
  </Modal>;
}

function watchSubscriptionRoute(callback) {
  window.addEventListener('hashchange', callback);
  return () => window.removeEventListener('hashchange', callback);
}

function subscriptionHash() { return window.location.hash; }

export function useSubscriptionInvoiceRoute() {
  const hash = useSyncExternalStore(watchSubscriptionRoute, subscriptionHash);
  const match = /^#subscription\/(checkout|orders)\/([1-9][0-9]*)$/.exec(hash);
  return match ? { view: match[1], id: match[2] } : null;
}

const payableSubscriptionInvoice = invoice => ['open', 'overdue'].includes(invoice.status) && invoice.amount > 0;
const subscriptionInvoiceLink = (view, invoice) => `#subscription/${view}/${invoice.id}`;
const billingPeriodLabels = { monthly: 'Monthly', annual: 'Annual' };

function changesCurrentPaidPlan(planId, records) {
  return planId != null && Number(planId) !== Number(records.planId) && records.status === 'active' && Date.parse(records.renewsAt) > Date.now();
}

function useSubscriptionCheckout(reload) {
  const [newOrder, setNewOrder] = useState(null);
  function openCheckout(invoice) {
    setNewOrder(invoice);
    window.location.hash = subscriptionInvoiceLink('checkout', invoice);
    reload();
  }
  return { newOrder, openCheckout };
}

function SubscriptionPlanPicker({ records, api, money, onOrder }) {
  const [period, setPeriod] = useState(records.billingPeriod || 'monthly');
  const [pending, setPending] = useState(null);
  const [error, setError] = useState('');
  const plans = records.plans || [];
  if (!plans.length) return null;

  async function order(plan) {
    setPending(plan.id);
    setError('');
    try {
      const invoice = await api('subscription/orders', { method: 'POST', body: { planId: plan.id, billingPeriod: period } });
      onOrder(invoice);
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setPending(null);
    }
  }

  return <section className="admin-card subscription-plan-picker">
    <CardHeading title="Choose a plan">Pay by bank transfer. Your subscription updates when the payment is verified.</CardHeading>
    <div className="admin-section-padding admin-stack">
      <fieldset className="subscription-period" disabled={pending !== null}>
        <legend>Billing period</legend>
        {Object.entries(billingPeriodLabels).map(([value, label]) => <label key={value}>
          <input type="radio" name="subscription-billing-period" value={value} checked={period === value} onChange={() => setPeriod(value)} />
          {label}
        </label>)}
      </fieldset>
      {error && <div className="admin-notice error" role="alert">{error}</div>}
      <div className="subscription-plan-options">{plans.map(plan => {
        const annual = period === 'annual';
        const recommended = plan.tier === 'growth';
        return <article key={plan.id} className={`admin-plan subscription-plan-option${recommended ? ' recommended' : ''}`}>
          {recommended && <span className="plan-ribbon">Most popular</span>}
          <div className="admin-plan-title"><h3>{plan.name}</h3>{Number(plan.id) === Number(records.planId) && <span className="admin-muted">Current plan</span>}</div>
          <p className="plan-price"><strong>{money(annual ? plan.annualPrice : plan.price, plan.currency)}</strong> <span className="admin-muted">/ {annual ? 'year' : 'month'}</span></p>
          {annual ? plan.annualSaving > 0 && <p className="plan-saving">Save {money(plan.annualSaving, plan.currency)} a year</p>
            : <p className="subscription-saving">or {money(plan.annualPrice, plan.currency)} / year</p>}
          <PackageFeatureList tier={plan.tier}/>
          {changesCurrentPaidPlan(plan.id, records) && <p className="admin-muted subscription-plan-change">Your current plan ends when this plan starts after payment verification.</p>}
          <div><Action style="primary" disabled={pending !== null} onClick={() => order(plan)}>{pending === plan.id ? 'Opening checkout…' : `Choose ${plan.name}`}</Action></div>
        </article>;
      })}</div>
      <h3 className="package-compare-title">Compare packages</h3>
      <PackageComparison plans={plans} money={money} annual={period === 'annual'} currentPlanId={records.planId}/>
    </div>
  </section>;
}

function SubscriptionOrders({ invoices = [], money, timezone }) {
  return <section className="admin-card">
    <CardHeading title="Subscription orders">Review invoices, check payment status, and open checkout.</CardHeading>
    {invoices.length ? <ul className="subscription-invoices">
      {invoices.map(invoice => {
        const payable = payableSubscriptionInvoice(invoice);
        return <li key={invoice.id} className="subscription-invoice">
          <div><h3>{invoice.number}</h3>{invoice.planName && <span className="admin-subtext">{invoice.planName} · {billingPeriodLabels[invoice.billingPeriod]}</span>}<span className="admin-subtext">Due {formatDate(invoice.dueAt, timezone)}</span></div>
          <div className="subscription-invoice-amount"><strong>{money(invoice.amount, invoice.currency)}</strong><Status value={invoice.status} />
            {payable && invoice.transferReport && <Status value="pending" label="Awaiting verification" />}
            {invoice.paidAt && <span className="admin-subtext">Paid {formatDate(invoice.paidAt, timezone)}</span>}
          </div>
          <div className="subscription-invoice-actions">
            <a className="admin-button" href={subscriptionInvoiceLink('orders', invoice)} aria-label={`View order ${invoice.number}`}>View order</a>
            {payable && <a className="admin-button primary" href={subscriptionInvoiceLink('checkout', invoice)} aria-label={`Checkout for ${invoice.number}`}>Checkout</a>}
          </div>
        </li>;
      })}
    </ul> : <div className="admin-empty">No subscription orders yet.</div>}
  </section>;
}

function SubscriptionInvoicePage({ route, records, api, money, timezone, reload, newOrder }) {
  const heading = useRef(null);
  const [reportOpen, setReportOpen] = useState(false);
  const [notice, setNotice] = useState('');
  const { bankTransfer, invoices = [] } = records;
  const invoice = invoices.find(item => String(item.id) === route.id) || (String(newOrder?.id) === route.id ? newOrder : null);
  const payable = invoice && payableSubscriptionInvoice(invoice);
  const checkout = payable && route.view === 'checkout';
  const report = payable ? invoice.transferReport : null;

  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    window.scrollTo({ top: 0 });
  }, []);

  function saved(message) {
    setReportOpen(false);
    setNotice(message);
    reload();
  }

  return <>
    <header className="admin-heading subscription-order-heading"><div>
      <a className="admin-button text" href="#subscription">Back to subscription</a>
      <h1 ref={heading} tabIndex={-1}>{!invoice ? 'Order not found' : checkout ? 'Subscription checkout' : 'Order details'}</h1>
      {invoice && <p>{invoice.number}</p>}
    </div></header>
    {!invoice ? <div className="admin-card admin-empty">This order is unavailable in your business workspace.</div> : <div className="subscription-checkout-grid">
      <section className="admin-card">
        <CardHeading title="Order summary">RestoMaster subscription</CardHeading>
        <div className="admin-section-padding admin-stack">
          <div className="subscription-order-total"><div><span>{payable ? 'Amount due' : 'Order total'}</span><strong>{money(invoice.amount, invoice.currency)}</strong></div><Status value={invoice.status} /></div>
          <Details fields={[
            ['Invoice number', invoice.number], ['Due date', formatDate(invoice.dueAt, timezone)],
            ...(invoice.planName ? [['Plan', invoice.planName], ['Billing period', billingPeriodLabels[invoice.billingPeriod]]] : []),
            ...(invoice.discountAmount > 0 ? [['Before discount', money(invoice.baseAmount, invoice.currency)], ['Annual savings', money(invoice.discountAmount, invoice.currency)]] : []),
            ...(invoice.paidAt ? [['Paid on', formatDate(invoice.paidAt, timezone)]] : []),
            ...(invoice.subscriptionPaidThrough ? [['Renewal date', formatDate(invoice.subscriptionPaidThrough, timezone, true)]] : []),
            ...(invoice.status === 'paid' && invoice.reference ? [['Payment reference', invoice.reference]] : []),
          ]} />
          {payable && changesCurrentPaidPlan(invoice.planId, records) && <p className="admin-muted">Your current plan ends when this plan starts after payment verification.</p>}
        </div>
      </section>
      {(payable || invoice.status === 'paid') && <section className="admin-card subscription-transfer-details">
        <CardHeading title="Payment method" />
        <div className="admin-section-padding admin-stack">
          <h3 className="subscription-payment-method">{payable || invoice.paymentMethod === 'bank_transfer' ? 'Bank transfer' : 'Recorded payment'}</h3>
          {report && <div className="admin-notice subscription-transfer-pending">
            <Status value="pending" label="Awaiting verification" /><p>Transfer {report.reference} reported for {formatDate(report.transferredAt, timezone)}.</p>
          </div>}
          {notice && <p className="admin-notice success" role="status">{notice}</p>}
          {payable && (!checkout ? <div><a className="admin-button primary" href={subscriptionInvoiceLink('checkout', invoice)}>Go to checkout</a></div>
            : bankTransfer ? <>
              <Details fields={[
                ['Bank', bankTransfer.bankName], ['Account holder', bankTransfer.accountName], ['Account number', bankTransfer.accountNumber],
                ...(bankTransfer.branch ? [['Branch', bankTransfer.branch]] : []),
              ]} />
              {bankTransfer.instructions && <p className="subscription-transfer-instructions">{bankTransfer.instructions}</p>}
              {!report && <p className="admin-muted">Transfer the amount shown above using your invoice number as the recipient reference. Then report the transfer using the reference from your bank receipt.</p>}
              <div><Action style="primary" onClick={() => { setNotice(''); setReportOpen(true); }}>{report ? 'Edit bank transfer report' : 'Report bank transfer'}</Action></div>
            </> : <p className="admin-notice">Bank details are pending setup. Contact your RestoMaster administrator for help with your subscription.</p>)}
        </div>
      </section>}
    </div>}
    {reportOpen && payable && <TransferReportDialog invoice={invoice} api={api} money={money} timezone={timezone} onClose={() => setReportOpen(false)} onSaved={saved} />}
  </>;
}

export function PausedSubscriptionPayments({ api, money, timezone, route }) {
  const [records, setRecords] = useState(null);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const reload = () => { setError(''); setRevision(value => value + 1); };
  const { newOrder, openCheckout } = useSubscriptionCheckout(reload);
  useEffect(() => {
    const controller = new AbortController();
    api('subscription', { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) setRecords(result); })
      .catch(failure => { if (!controller.signal.aborted) setError(errorText(failure)); });
    return () => controller.abort();
  }, [api, revision]);
  return <div className="admin-page">
    {error && <div className="admin-notice error" role="alert">{error} <Action onClick={reload}>Try again</Action></div>}
    {records ? route
      ? <SubscriptionInvoicePage key={`${route.view}/${route.id}`} route={route} records={records} api={api} money={money} timezone={timezone} reload={reload} newOrder={newOrder} />
      : <><SubscriptionPlanPicker records={records} api={api} money={money} onOrder={openCheckout} /><SubscriptionOrders invoices={records.invoices} money={money} timezone={timezone} /></>
      : !error && <div className="admin-card admin-empty" role="status">Loading subscription invoices…</div>}
  </div>;
}

function SubscriptionSection({ records, api, money, timezone, reload }) {
  const route = useSubscriptionInvoiceRoute();
  const { newOrder, openCheckout } = useSubscriptionCheckout(reload);
  const displayLimits = records.limits || {};
  const isTrial = records.status === 'trial' && Boolean(records.trialEndsAt);
  const showsTrial = isTrial || records.trialLocked;
  if (route) return <SubscriptionInvoicePage key={`${route.view}/${route.id}`} route={route} records={records} api={api} money={money} timezone={timezone} reload={reload} newOrder={newOrder} />;
  return <>
    <PageHeading section="subscription" />
    <div className="admin-split">
      <section className="admin-card admin-plan"><h2>{records.planName || 'Current plan'}</h2><div><Status value={records.trialLocked ? 'trial_expired' : records.status} label={isTrial ? '14-day free trial' : undefined} /></div>
        <Details fields={showsTrial ? [[records.trialLocked ? 'Trial ended' : 'Trial ends', formatDate(records.trialEndsAt, timezone, true)]] : [['Billing period', billingPeriodLabels[records.billingPeriod]], ['Renewal date', formatDate(records.renewsAt, timezone)], ['Grace period ends', formatDate(records.graceEndsAt, timezone)]]} />
      </section>
      <section className="admin-card admin-plan"><h2>{showsTrial ? 'Trial access' : 'Plan allowances'}</h2>
        {isTrial && <p className="admin-muted">Your business has full access to RestoMaster features during the trial.</p>}
        {records.trialLocked ? <p className="admin-muted">Contact your RestoMaster administrator to confirm payment and restore access.</p> : <LimitList plan={displayLimits} usage={records.usage} />}
      </section>
    </div>
    <SubscriptionPlanPicker records={records} api={api} money={money} onOrder={openCheckout} />
    <SubscriptionOrders invoices={records.invoices} money={money} timezone={timezone} />
  </>;
}

function ProfileSection({ records, api, toast, reload, refreshSession }) {
  const { edit, dialog } = useEditor({ api, toast, reload: () => {
    reload();
    refreshSession?.().catch(error => toast(errorText(error), 'error'));
  } });
  const currentPassword = { name: 'currentPassword', label: 'Current password', type: 'password', autoComplete: 'current-password', wide: true };
  const editProfile = () => edit({ path: 'profile', method: 'PATCH', label: 'Edit profile', values: { name: records.name, email: records.email },
    fields: [{ name: 'name', label: 'Full name', required: true, maxLength: 120, autoComplete: 'name' },
      { name: 'email', label: 'Email address', type: 'email', required: true, maxLength: 254, autoComplete: 'email' },
      { ...currentPassword, help: 'Required when changing your sign-in email.' }],
    payload: values => {
      const name = values.name.trim();
      const email = values.email.trim().toLowerCase();
      const emailChanged = email !== records.email.toLowerCase();
      if (!name) throw new Error('Enter your full name.');
      if (emailChanged && !values.currentPassword) throw new Error('Enter your current password to change your email.');
      if (name === records.name && !emailChanged) throw new Error('Change your name or email before saving.');
      return { name, ...(emailChanged && { email, currentPassword: values.currentPassword }) };
    },
    submitLabel: 'Save profile', success: 'Profile updated.',
  });
  const changePassword = () => edit({ path: 'profile', method: 'PATCH', label: 'Change password',
    fields: [{ ...currentPassword, required: true },
      { name: 'password', label: 'New password', type: 'password', required: true, minLength: 10, maxLength: 72 },
      { name: 'confirmation', label: 'Confirm new password', type: 'password', required: true, minLength: 10, maxLength: 72 }],
    payload: ({ currentPassword, password, confirmation }) => {
      if (password !== confirmation) throw new Error('The new passwords do not match.');
      return { currentPassword, password };
    }, submitLabel: 'Save password', success: 'Password updated.',
  });
  return <>
    <PageHeading section="profile" />
    <section className="admin-card">
      <CardHeading title="Account details" action={<Action onClick={editProfile}>Edit profile</Action>} />
      <div className="admin-section-padding"><Details fields={[
        ['Full name', records.name], ['Email address', records.email], ['Role', platformRoleNames[records.role] || title(records.role)],
      ]} /></div>
    </section>
    <section className="admin-card">
      <CardHeading title="Password" action={<Action onClick={changePassword}>Change password</Action>}>
        Updating your password signs you out on other devices.
      </CardHeading>
    </section>
    {dialog}
  </>;
}

const platformStaffRoles = ['platform_manager', 'finance'];

function PlatformStaffSection({ records, api, toast, reload }) {
  const [search, setSearch] = useState('');
  const [selectedRole, setSelectedRole] = useState('');
  const { edit, dialog } = useEditor({ api, toast, reload });
  const roleOptions = platformStaffRoles.map(value => ({ value, label: platformRoleNames[value] }));
  const open = record => edit({ path: 'staff', record, label: record ? `Edit ${record.name}` : 'Add platform user',
    values: record ? { ...record, active: Boolean(record.active) } : { active: true },
    fields: [{ name: 'name', label: 'Full name', required: true, maxLength: 120 },
      { name: 'email', label: 'Email address', type: 'email', required: true, maxLength: 254 },
      { name: 'role', label: 'Role', type: 'select', required: true, options: record ? roleOptions : [{ value: '', label: 'Select a role' }, ...roleOptions], wide: true,
        help: 'Managers manage businesses. Finance staff manage invoices and verify subscription payments.' },
      { name: 'password', label: record ? 'New password (optional)' : 'Initial password', type: 'password', required: !record, minLength: 10, maxLength: 72, wide: true },
      { name: 'active', label: 'Can sign in to the platform console', type: 'checkbox', wide: true }],
    payload: ({ name, email, role, password, active }) => ({ name: name.trim(), email: email.trim().toLowerCase(), role, active, ...(password && { password }) }),
    submitLabel: record ? 'Save changes' : 'Add user', success: record ? 'Platform user updated.' : 'Platform user added.',
  });
  const filtered = records.filter(user => (!selectedRole || selectedRole === user.role) && matches(search, user.name, user.email));
  return <>
    <PageHeading section="platform-staff" action={<Action style="primary" onClick={() => open()}>Add user</Action>} />
    <ListCard label="Platform users" columns={['User', 'Role', 'Status', '']} total={records.length} search={search} setSearch={setSearch} empty="No managers or finance users added yet."
      filters={<Select label="Platform role" value={selectedRole} onChange={setSelectedRole} options={[{ value: '', label: 'All roles' }, ...roleOptions]} />}
      rows={filtered.map(user => [user.id, <PrimaryCell name={user.name} description={user.email} />, platformRoleNames[user.role] || title(user.role),
        <Status value={user.active ? 'active' : 'inactive'} />, <Action style="text" onClick={() => open(user)}>Edit</Action>])} />
    {dialog}
  </>;
}

function PlatformOverview({ records, money, timezone, go, can }) {
  const { businesses, invoices, audit } = records;
  const active = businesses.filter(business => operationalStatus(business) === 'active');
  const trials = businesses.filter(business => business.subscriptionStatus === 'trial' && !business.trialLocked);
  const statuses = businesses.some(business => operationalStatus(business) === 'trial_locked') ? [...businessStatuses, 'trial_locked'] : businessStatuses;
  const attention = invoices.filter(invoice => ['open', 'overdue'].includes(invoice.status));
  return <>
    <PageHeading section="overview" action={<Action style="primary" onClick={() => go('businesses')}>{can('businesses.write') ? 'Manage' : 'View'} businesses</Action>} />
    <div className="admin-grid">
      <Metric label="Businesses" value={businesses.length} note="Registered retailers" />
      <Metric label="Active businesses" value={active.length} note="Operational workspaces" />
      <Metric label="Trials" value={trials.length} note="Trial subscriptions" />
      {can('invoices.read') && <Metric label="Open invoices" value={attention.length} note={`${attention.filter(invoice => invoice.status === 'overdue').length} overdue`} />}
    </div>
    <div className={can('audit.read') ? 'admin-split' : 'admin-stack'}>
      <section className="admin-card"><CardHeading title="Business status">Workspaces by operational status</CardHeading>
        <div className="admin-section-padding admin-stack">{statuses.map(status => {
          const count = businesses.filter(item => operationalStatus(item) === status).length;
          return <div className="admin-progress" key={status}><div><Status value={status} /><b>{count}</b></div><progress aria-label={`${title(status)} businesses`} value={count} max={Math.max(businesses.length, 1)} /></div>;
        })}</div>
      </section>
      {can('audit.read') && <section className="admin-card"><CardHeading title="Recent activity" action={<Action style="text" onClick={() => go('audit')}>View audit log</Action>}>Latest platform events</CardHeading>
        {audit.length ? <ol className="admin-activity">{audit.slice(0, 5).map(event => <li key={event.id}><div><strong>{title(event.action)}</strong><span>{formatDate(event.createdAt, timezone, true)}</span></div><p>{[event.actor, event.target].map(readable).filter(Boolean).join(' · ')}</p></li>)}</ol>
          : <div className="admin-empty">Recorded activity appears here.</div>}
      </section>}
    </div>
    {can('invoices.read') && <section className="admin-card"><CardHeading title="Recent invoices" action={<Action style="text" onClick={() => go('billing')}>View finance</Action>} />
      <Table label="Recent invoices" columns={['Invoice', 'Business', 'Due date', 'Amount', 'Status', 'Paid date']} rows={invoiceRows(invoices.slice(0, 5), money, timezone, true)} />
    </section>}
  </>;
}

function PaidActivation({ business, plans, invoices, initialInvoice, api, money, timezone, go, onClose, onSaved }) {
  const paidInvoices = invoices.filter(invoice => Number(invoice.businessId) === Number(business.id) && !invoice.planId && invoice.status === 'paid' && invoice.paidAt && invoice.amount > 0);
  const paidPlans = plans.filter(plan => plan.active && plan.price > 0);
  const eligibleInvoices = paidInvoices.filter(invoice => paidPlans.some(plan => plan.currency === invoice.currency && plan.price <= invoice.amount));
  const [invoiceId, setInvoiceId] = useState(() => {
    if (initialInvoice) return eligibleInvoices.some(item => Number(item.id) === Number(initialInvoice.id)) ? String(initialInvoice.id) : '';
    return eligibleInvoices.length === 1 ? String(eligibleInvoices[0].id) : '';
  });
  const [planId, setPlanId] = useState('');
  const [paidThrough, setPaidThrough] = useState('');
  const [reason, setReason] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const invoice = eligibleInvoices.find(item => String(item.id) === invoiceId);
  const availablePlans = invoice ? paidPlans.filter(plan => plan.currency === invoice.currency && plan.price <= invoice.amount) : [];
  const businessTimezone = business.timezone || timezone;
  const blocked = business.status !== 'active';
  const canSubmit = !blocked && eligibleInvoices.length > 0;

  async function submit(event) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setError('');
    try {
      await api(`businesses/${business.id}/activate-paid`, {
        method: 'POST',
        body: { invoiceId: Number(invoiceId), planId: Number(planId), paidThrough, ...(reason.trim() && { reason: reason.trim() }) },
      });
      onSaved();
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setPending(false);
    }
  }

  function navigate(section) {
    onClose();
    go?.(section);
  }

  return <Modal label={`Activate paid access for ${business.name}`} description="Apply a recorded payment to a subscription plan." onClose={onClose} onSubmit={canSubmit ? submit : undefined} submitLabel="Activate paid access" pending={pending} error={error}>
    {blocked ? <p className="admin-notice">Restore the business status to Active under Businesses before applying a payment.</p>
      : !paidPlans.length ? <div className="admin-stack"><p className="admin-notice">Create an active paid plan before activating this business.</p><div><Action onClick={() => navigate('plans')}>Open plans</Action></div></div>
      : !eligibleInvoices.length ? <div className="admin-stack"><p className="admin-notice">{paidInvoices.length ? 'No recorded payment covers an active plan in the same currency.' : 'Create an invoice and record the bank transfer in Finance.'}</p>{!initialInvoice && <div><Action onClick={() => navigate('billing')}>Open finance</Action></div>}</div>
      : <div className="admin-form-grid">
        <Field field={{ label: 'Paid invoice', type: 'select', required: true, wide: true, options: [{ value: '', label: 'Select a paid invoice' }, ...eligibleInvoices.map(item => ({ value: item.id, label: `${item.number} · ${money(item.amount, item.currency)}` }))] }} value={invoiceId} onChange={value => { setInvoiceId(value); setPlanId(''); }} />
        <Field field={{ label: 'Paid plan', type: 'select', required: true, options: [{ value: '', label: invoice ? 'Select a paid plan' : 'Select an invoice first' }, ...availablePlans.map(plan => ({ value: plan.id, label: `${plan.name} · ${money(plan.price, plan.currency)}` }))] }} value={planId} onChange={setPlanId} />
        <Field field={{ label: 'Paid through', type: 'date', required: true, min: dateKey(new Date(), businessTimezone), max: '9999-12-30', help: `Access runs through the end of this date in ${businessTimezone}.` }} value={paidThrough} onChange={setPaidThrough} />
        <Field field={{ label: 'Activation note', type: 'textarea', wide: true }} value={reason} onChange={setReason} />
      </div>}
  </Modal>;
}

function TrialSubscription({ business, timezone }) {
  if (!pendingTrial(business)) return <Status value={business.subscriptionStatus} />;
  return <div className="admin-trial-status"><Status value={business.trialLocked ? 'trial_expired' : 'free_trial'} label={business.trialLocked ? 'Trial expired' : '14-day free trial'} />
    <span className="admin-subtext">{business.trialLocked ? 'Ended' : 'Ends'} {formatDate(business.trialEndsAt, business.timezone || timezone, true)}</span></div>;
}

function BusinessesSection({ records, api, toast, reload, money, timezone, go, can }) {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [plan, setPlan] = useState('');
  const [subscription, setSubscription] = useState('');
  const [registeredSince, setRegisteredSince] = useState('');
  const [activation, setActivation] = useState(null);
  const { edit, dialog } = useEditor({ api, toast, reload });
  const { businesses, plans, invoices } = records;
  const newBusiness = () => edit({ path: 'businesses', label: 'Onboard business', description: 'Create the retailer workspace, default store, and first owner account.',
    values: { currency: 'LKR', planId: plans.find(item => item.active)?.id ?? '' }, fields: [
      { name: 'name', label: 'Business name', required: true }, { name: 'ownerName', label: 'Owner name', required: true },
      { name: 'email', label: 'Owner email', type: 'email', required: true }, { name: 'phone', label: 'Telephone', type: 'tel' },
      { name: 'planId', label: 'Subscription plan', type: 'select', options: recordOptions(plans.filter(item => item.active), 'Select a plan'), required: true },
      { name: 'currency', label: 'Currency code', required: true, help: 'Three letters, such as LKR.' },
      { name: 'password', label: 'Initial owner password', type: 'password', required: true, minLength: 10, wide: true },
    ], payload: values => ({ ...values, name: values.name.trim(), ownerName: values.ownerName.trim(), email: values.email.trim(), currency: values.currency.trim().toUpperCase(), planId: Number(values.planId) }), submitLabel: 'Create workspace', success: 'Business workspace created.' });
  const manage = record => {
    const initialRenewal = record.renewsAt?.slice(0, 10) || '';
    const canManageSubscription = can('subscriptions.write') && !pendingTrial(record);
    edit({ path: 'businesses', record, label: `Manage ${record.name}`, description: [record.ownerName, record.email, record.phone].filter(Boolean).join(' · '),
      values: { ...record, renewsAt: initialRenewal }, fields: [
        { name: 'status', label: 'Business status', type: 'select', required: true, options: toOptions(businessStatuses) },
        ...(canManageSubscription ? [
          { name: 'subscriptionStatus', label: 'Subscription status', type: 'select', required: true, options: toOptions(subscriptionStatuses) },
          { name: 'renewsAt', label: 'Renewal date', type: 'date' },
        ] : []),
        { name: 'reason', label: 'Reason for changes', required: true, type: 'textarea', wide: true },
      ], payload: values => {
        const changes = {
          ...(values.status !== record.status && { status: values.status }),
          ...(canManageSubscription && values.subscriptionStatus !== record.subscriptionStatus && { subscriptionStatus: values.subscriptionStatus }),
          ...(canManageSubscription && values.renewsAt !== initialRenewal && { renewsAt: values.renewsAt || null }),
        };
        if (Object.keys(changes).length === 0) throw new Error(canManageSubscription ? 'Select a status or renewal change.' : 'Select a business status change.');
        return { ...changes, reason: values.reason.trim() };
      }, success: 'Business access updated.' });
  };
  const changePlan = business => {
    const availablePlans = plans.filter(item => item.active && Number(item.id) !== Number(business.planId));
    const planHelp = pendingTrial(business)
      ? 'The trial end date and existing invoices stay the same. Use Activate paid after payment.'
      : 'The new plan sets future usage limits. Existing invoices and the renewal date stay the same.';
    edit({
      path: `businesses/${business.id}/subscription-plan`, method: 'PATCH',
      label: `Change plan for ${business.name}`, description: `Current plan: ${recordedValue(business.planName)}`,
      fields: [
        { name: 'planId', label: 'New subscription plan', type: 'select', required: true, wide: true,
          options: [{ value: '', label: 'Select an active plan' }, ...availablePlans.map(item => ({ value: item.id, label: `${item.name} · ${money(item.price, item.currency)} / month` }))],
          help: availablePlans.length ? planHelp : 'Create or enable another plan under Subscription plans to change this assignment.' },
        { name: 'reason', label: 'Change note (optional)', type: 'textarea', wide: true, maxLength: 250 },
      ],
      payload: ({ planId, reason }) => ({ planId: Number(planId), ...(reason?.trim() && { reason: reason.trim() }) }),
      submitLabel: 'Save plan', success: 'Subscription plan changed.',
    });
  };
  const filtered = businesses.filter(business => (!status || status === operationalStatus(business)) && (!plan || plan === String(business.planId))
    && (!registeredSince || (business.createdAt && dateKey(business.createdAt, timezone) >= registeredSince))
    && (!subscription || subscription === business.subscriptionStatus) && matches(search, business.name, business.ownerName, business.email));
  return <>
    <PageHeading section="businesses" action={can('businesses.write') && <Action style="primary" onClick={newBusiness}>Onboard business</Action>} />
    <ListCard label="Businesses" columns={['Business', 'Owner', 'Plan', 'Business status', 'Subscription', 'Registered', '']} total={businesses.length} rows={filtered.map(business => [business.id, <PrimaryCell name={business.name} />, <PrimaryCell name={business.ownerName} description={business.email} />, recordedValue(business.planName), <Status value={operationalStatus(business)} />, <TrialSubscription business={business} timezone={timezone} />, formatDate(business.createdAt, timezone), <div className="admin-actions admin-row-actions">
      {can('businesses.write') && <Action style="text" onClick={() => manage(business)}>Manage</Action>}
      {can('subscriptions.write') && <Action style="text" onClick={() => changePlan(business)}>Change plan</Action>}
      {can('subscriptions.activate') && pendingTrial(business) && <Action style="text" onClick={() => setActivation(business)}>Activate paid</Action>}
    </div>])}
      search={search} setSearch={setSearch} filters={<><Select label="Business status" value={status} onChange={setStatus} options={[{ value: '', label: 'Business status' }, ...toOptions([...businessStatuses, 'trial_locked'])]} /><Select label="Subscription plan" value={plan} onChange={setPlan} options={recordOptions(plans, 'All plans')} /><Select label="Subscription status" value={subscription} onChange={setSubscription} options={[{ value: '', label: 'Subscription status' }, ...toOptions(subscriptionStatuses)]} /><DateFilter label="Registered since" value={registeredSince} onChange={setRegisteredSince} /></>} />
    {dialog}
    {activation && <PaidActivation business={activation} plans={plans} invoices={invoices} api={api} money={money} timezone={timezone} go={go} onClose={() => setActivation(null)} onSaved={() => { setActivation(null); toast('Paid access activated.'); reload(); }} />}
  </>;
}

function PlansSection({ records, api, toast, reload, money, can }) {
  const { edit, dialog } = useEditor({ api, toast, reload });
  const open = record => edit({ path: 'plans', record, label: record ? 'Edit subscription plan' : 'Create subscription plan',
    values: { annualDiscountPercent: 15, annualPrice: '', ...(record ? { ...record, ...record.limits, price: major(record.price), annualPrice: record.fixedAnnualPrice ? major(record.annualPrice) : '', active: Boolean(record.active) }
      : { tier: 'starter', currency: 'LKR', price: '0.00', offlineDays: 3, maxStores: 1, maxUsers: 5, maxDevices: 2, maxProducts: 500, active: true }) },
    fields: [{ name: 'name', label: 'Plan name', required: true }, { name: 'currency', label: 'Currency code', required: true }, { name: 'price', label: 'Monthly price', type: 'number', step: 0.01, min: 0, required: true },
      { name: 'tier', label: 'Feature tier', type: 'select', options: toOptions(['starter', 'growth', 'enterprise']), required: true },
      { name: 'annualPrice', label: 'Annual price (blank uses the discount)', type: 'number', step: 0.01, min: 0 },
      { name: 'annualDiscountPercent', label: 'Annual discount (%)', type: 'number', min: 0, max: 99, step: 1, required: true },
      ...Object.entries(limits).map(([name, label]) => ({ name, label, type: 'number', min: ['maxStores', 'maxUsers'].includes(name) ? 1 : 0, max: name === 'offlineDays' ? 30 : undefined, step: 1, required: true })), { name: 'active', label: 'Available for assignment', type: 'checkbox', wide: true },
      ...(record ? [{ name: 'reason', label: 'Reason for changes', required: true, type: 'textarea', wide: true }] : [])],
    payload: values => ({ name: values.name.trim(), tier: values.tier, currency: values.currency.trim().toUpperCase(), price: minor(values.price), active: Boolean(values.active),
      annualDiscountPercent: Number(values.annualDiscountPercent), annualPrice: String(values.annualPrice ?? '').trim() === '' ? null : minor(values.annualPrice), ...(values.reason?.trim() && { reason: values.reason.trim() }),
      ...Object.fromEntries(Object.keys(limits).map(key => [key, Number(values[key])])) }), success: record ? 'Plan updated.' : 'Plan created.' });
  return <>
    <PageHeading section="plans" action={can('plans.write') && <Action style="primary" onClick={() => open()}>Create plan</Action>} />
    {records.length ? <div className="admin-grid admin-plans">{records.map(plan => <article key={plan.id} className="admin-card admin-plan">
      <div className="admin-plan-title"><h2>{plan.name}</h2><Status value={plan.active ? 'active' : 'inactive'} /></div>
      {plan.price > 0 && <p className="admin-muted">{title(plan.tier)} features</p>}
      <p><strong>{money(plan.price, plan.currency)}</strong> <span className="admin-muted">/ month</span></p>
      {plan.price > 0 && <p>{money(plan.annualPrice, plan.currency)} <span className="admin-muted">/ year{plan.annualSaving > 0 && ` · Save ${money(plan.annualSaving, plan.currency)}`}</span></p>}
      <LimitList plan={plan.limits || plan} />
      {plan.price > 0 && <PackageFeatureList tier={plan.tier} showLocked={false}/>}{can('plans.write') && <div className="admin-actions"><Action onClick={() => open(plan)}>Edit plan</Action></div>}
    </article>)}</div> : <div className="admin-card admin-empty">Create your first subscription plan.</div>}
    {records.some(plan => plan.price > 0) && <section className="admin-card admin-section-padding admin-stack"><h2>Package features</h2>
      <PackageComparison plans={records} money={money}/></section>}
    {dialog}
  </>;
}

function invoiceRows(invoices, money, timezone, showBusiness = false, action, transferDetails) {
  return invoices.map(invoice => [invoice.id, <PrimaryCell name={invoice.number} description={invoice.planName
    ? [invoice.planName, billingPeriodLabels[invoice.billingPeriod], invoice.reference].filter(Boolean).join(' · ') : invoice.reference} />,
    ...(showBusiness ? [invoice.businessName || `Business ${invoice.businessId}`] : []), formatDate(invoice.dueAt, timezone), money(invoice.amount, invoice.currency),
    <Status value={invoice.status} />, formatDate(invoice.paidAt, timezone), ...(transferDetails ? [transferDetails(invoice)] : []), ...(action ? [action(invoice)] : [])]);
}

const invoiceUnpaid = invoice => ['open', 'overdue'].includes(invoice.status);
const transferAwaitingVerification = invoice => invoiceUnpaid(invoice) && Boolean(invoice.transferReport);

function FinanceSummary({ invoices, money }) {
  const totals = new Map();
  for (const { currency, status, amount } of invoices) {
    if (status === 'void') continue;
    const values = totals.get(currency) || { paid: 0, open: 0, overdue: 0 };
    values[status] += amount;
    totals.set(currency, values);
  }
  const waiting = invoices.filter(transferAwaitingVerification).length;
  return <section className="admin-card">
    <CardHeading title="Subscription balances">{waiting ? `${waiting} ${waiting === 1 ? 'transfer' : 'transfers'} awaiting verification` : 'Invoice totals by currency'}</CardHeading>
    {totals.size ? <div className="admin-finance-balances">{[...totals].sort(([a], [b]) => a.localeCompare(b)).map(([currency, values]) => <div className="admin-finance-currency" key={currency}>
      <h3>{currency}</h3>
      <dl className="admin-finance-totals">
        <div><dt>Collected</dt><dd>{money(values.paid, currency)}</dd></div>
        <div><dt>Open balance</dt><dd>{money(values.open, currency)}</dd></div>
        <div><dt>Overdue balance</dt><dd>{money(values.overdue, currency)}</dd></div>
      </dl>
    </div>)}</div> : <p className="admin-empty">Balances appear when you create an invoice.</p>}
  </section>;
}

function InvoiceTransfer({ invoice, timezone }) {
  if (transferAwaitingVerification(invoice)) {
    return <div className="admin-finance-transfer">
      <Status value="pending" label="Awaiting verification" />
      <span className="admin-subtext">{invoice.transferReport.reference} · {formatDate(invoice.transferReport.transferredAt, timezone)}</span>
    </div>;
  }
  return invoice.paymentMethod === 'bank_transfer' && invoice.status === 'paid' ? 'Bank transfer' : '—';
}

function SubscriptionFinanceReport({ invoices, money, timezone }) {
  const today = dateKey(new Date(), timezone);
  const [month, setMonth] = useState(today.slice(0, 7));
  const columns = ['Currency', 'Collected in period', 'Current due', '1–30 days past due', '31–60 days past due', '61–90 days past due', 'Over 90 days past due'];
  const cutoff = Date.parse(`${today}T00:00:00Z`);
  const byCurrency = new Map();
  for (const invoice of invoices) {
    if (invoice.status === 'void') continue;
    const row = byCurrency.get(invoice.currency) || [0, 0, 0, 0, 0, 0];
    if (invoice.status === 'paid' && invoice.paidAt && dateKey(invoice.paidAt, timezone).startsWith(`${month}-`)) {
      row[0] += invoice.amount;
    }
    if (invoiceUnpaid(invoice)) {
      const due = dateKey(invoice.dueAt, timezone);
      const age = (cutoff - Date.parse(`${due}T00:00:00Z`)) / 86400000;
      row[age <= 0 ? 1 : age <= 30 ? 2 : age <= 60 ? 3 : age <= 90 ? 4 : 5] += invoice.amount;
    }
    byCurrency.set(invoice.currency, row);
  }
  const values = [...byCurrency].sort(([a], [b]) => a.localeCompare(b));
  const save = () => exportCsv(`subscription-finance-${month}.csv`, columns, values.map(([currency, amounts]) => [currency, ...amounts.map(major)]));
  return <section className="admin-card">
    <CardHeading title="Subscription collections and aging" action={<ExportButton action={save} count={values.length} />}>
      Recorded collections for the selected month and unpaid balances as of {today}.
    </CardHeading>
    <div className="accounting-toolbar"><label>Collection month<input className="admin-input" type="month" value={month} max={today.slice(0, 7)}
      onChange={event => { if (event.target.value) setMonth(event.target.value); }} /></label></div>
    <Table label="Subscription collections and aging" columns={columns}
      rows={values.map(([currency, amounts]) => [currency, currency, ...amounts.map(amount => money(amount, currency))])} />
  </section>;
}

function BillingSection({ records, api, toast, reload, money, timezone, go, can }) {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [activation, setActivation] = useState(null);
  const { edit, dialog } = useEditor({ api, toast, reload });
  const { invoices, businesses, plans, bankTransfer } = records;
  const editBank = () => edit({
    path: 'bank-transfer', method: 'PUT', label: 'Bank transfer details', values: bankTransfer || {},
    description: 'These details appear on the Subscription page for shop owners and admins.',
    fields: [
      { name: 'bankName', label: 'Bank name', required: true, maxLength: 120 },
      { name: 'accountName', label: 'Account holder', required: true, maxLength: 160 },
      { name: 'accountNumber', label: 'Account number', required: true, maxLength: 80 },
      { name: 'branch', label: 'Branch (optional)', maxLength: 120 },
      { name: 'instructions', label: 'Transfer instructions (optional)', type: 'textarea', wide: true, maxLength: 500 },
    ],
    payload: values => ({ bankName: values.bankName.trim(), accountName: values.accountName.trim(), accountNumber: values.accountNumber.trim(), branch: values.branch?.trim() || null, instructions: values.instructions?.trim() || null }),
    submitLabel: 'Save bank details', success: 'Bank transfer details saved.',
  });
  const create = () => edit({ path: 'invoices', label: 'Create invoice', values: { currency: 'LKR', businessId: businesses[0]?.id || '' },
    fields: [{ name: 'businessId', label: 'Business', type: 'select', options: recordOptions(businesses, 'Select a business'), required: true, wide: true }, { name: 'amount', label: 'Amount', type: 'number', min: 0.01, step: 0.01, required: true },
      { name: 'currency', label: 'Currency code', required: true }, { name: 'dueAt', label: 'Due date', type: 'date', required: true }, { name: 'reference', label: 'Invoice reference' }],
    payload: values => ({ businessId: Number(values.businessId), amount: minor(values.amount), currency: values.currency.toUpperCase().trim(), dueAt: values.dueAt, reference: values.reference?.trim() || '' }), submitLabel: 'Create invoice', success: 'Invoice created.' });
  const markPaid = record => {
    const business = businesses.find(item => Number(item.id) === Number(record.businessId));
    const today = dateKey(new Date(), business?.timezone || timezone);
    edit({ path: 'invoices', record, label: `Record bank transfer for ${record.number}`,
      description: [record.businessName || 'Subscription invoice', record.planName, billingPeriodLabels[record.billingPeriod], money(record.amount, record.currency)].filter(Boolean).join(' · '),
      values: { paidAt: record.transferReport?.transferredAt || today, reference: record.transferReport?.reference || '' },
      fields: [
        { name: 'reference', label: 'Bank transfer reference', required: true, maxLength: 120, help: 'Confirm the transfer in your bank account before recording it.' },
        { name: 'paidAt', label: 'Payment date', type: 'date', required: true, max: today },
        { name: 'reason', label: 'Note (optional)', type: 'textarea', wide: true, maxLength: 250 },
      ],
      payload: values => ({ status: 'paid', paymentMethod: 'bank_transfer', reference: values.reference.trim(), paidAt: values.paidAt, reason: values.reason?.trim() || 'Bank transfer verified' }),
      submitLabel: 'Record bank transfer', success: record.planId ? 'Bank transfer recorded and subscription renewed.' : 'Bank transfer recorded. Invoice marked paid.',
    });
  };
  const filtered = invoices.filter(invoice => (!status || (status === 'awaiting_transfer_verification' ? transferAwaitingVerification(invoice) : invoice.status === status))
    && matches(search, invoice.number, invoice.businessName, invoice.reference, invoice.transferReport?.reference));
  const exportInvoices = () => exportCsv('subscription-invoices.csv', ['Invoice', 'Business', 'Plan', 'Billing period', 'Currency', 'Amount', 'Status', 'Due date', 'Paid date', 'Reference', 'Payment method'], filtered.map(invoice => [invoice.number, invoice.businessName, invoice.planName, billingPeriodLabels[invoice.billingPeriod], invoice.currency, major(invoice.amount), invoice.status, invoice.dueAt, invoice.paidAt, invoice.reference, payments[invoice.paymentMethod] || '']));
  return <>
    <PageHeading section="billing" action={<div className="admin-actions"><ExportButton action={exportInvoices} count={filtered.length} />{can('invoices.write') && <Action style="primary" onClick={create} disabled={!businesses.length}>Create invoice</Action>}</div>} />
    <FinanceSummary invoices={invoices} money={money} />
    <SubscriptionFinanceReport invoices={invoices} money={money} timezone={timezone} />
    {can('billing_settings.write') && <section className="admin-card">
      <CardHeading title="Subscription bank account" action={<Action onClick={editBank}>{bankTransfer ? 'Edit bank details' : 'Set up bank transfer'}</Action>}>
        Bank transfer is the subscription payment method.
      </CardHeading>
      {bankTransfer && <div className="admin-card-footnote"><Details fields={[
        ['Bank', bankTransfer.bankName], ['Account holder', bankTransfer.accountName], ['Account number', bankTransfer.accountNumber],
        ...(bankTransfer.branch ? [['Branch', bankTransfer.branch]] : []),
        ...(bankTransfer.instructions ? [['Transfer instructions', bankTransfer.instructions]] : []),
      ]} /></div>}
    </section>}
    <ListCard label="Invoices" columns={['Invoice', 'Business', 'Due date', 'Amount', 'Status', 'Paid date', 'Bank transfer', '']} total={invoices.length} search={search} setSearch={setSearch}
      filters={<Select label="Invoice status" value={status} onChange={setStatus} options={[{ value: '', label: 'All statuses' }, ...toOptions(invoiceStatuses), { value: 'awaiting_transfer_verification', label: 'Awaiting verification' }]} />}
      rows={invoiceRows(filtered, money, timezone, true, invoice => {
        if (can('invoices.write') && invoiceUnpaid(invoice)) return <Action style="text" onClick={() => markPaid(invoice)}>Record bank transfer</Action>;
        const business = businesses.find(item => Number(item.id) === Number(invoice.businessId));
        if (can('subscriptions.activate') && !invoice.planId && invoice.status === 'paid' && invoice.paidAt && invoice.amount > 0 && pendingTrial(business)) {
          return <Action style="text" onClick={() => setActivation({ business, invoice })}>Activate paid</Action>;
        }
        return null;
      }, invoice => <InvoiceTransfer invoice={invoice} timezone={timezone} />)} />
    {dialog}
    {activation && <PaidActivation business={activation.business} initialInvoice={activation.invoice} plans={plans} invoices={invoices} api={api} money={money} timezone={timezone} go={go} onClose={() => setActivation(null)} onSaved={() => { setActivation(null); toast('Paid access activated.'); reload(); }} />}
  </>;
}

function readable(value) {
  if (value && typeof value === 'object') return value.name || value.email || value.id || JSON.stringify(value);
  return value || '';
}

function AuditSection({ records, timezone }) {
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState(null);
  const filtered = records.filter(event => matches(search, event.action, readable(event.actor), readable(event.target), event.reason));
  const exportEvents = () => exportCsv('audit-log.csv', ['Timestamp (UTC)', 'Action', 'Actor', 'Target', 'Reason'], filtered.map(event => [event.createdAt, event.action, readable(event.actor), readable(event.target), event.reason]));
  return <>
    <PageHeading section="audit" action={<ExportButton action={exportEvents} count={filtered.length} />} />
    <ListCard label="Audit events" columns={['Event', 'Actor', 'Target', 'Time', 'Reason', '']} total={records.length} search={search} setSearch={setSearch}
      rows={filtered.map(event => [event.id, <PrimaryCell name={title(event.action)} />, recordedValue(readable(event.actor)), recordedValue(readable(event.target)), formatDate(event.createdAt, timezone, true), recordedValue(event.reason), <Action style="text" onClick={() => setSelected(event)}>Details</Action>])} />
    {selected && <Modal label={title(selected.action)} onClose={() => setSelected(null)} description={formatDate(selected.createdAt, timezone, true)}>
      <div className="admin-stack"><Details fields={[["Actor", readable(selected.actor)], ['Target', readable(selected.target)], ['Event ID', selected.id], ['Reason', selected.reason], ...(selected.requestId ? [['Request ID', selected.requestId]] : [])]} />
        {selected.oldValue != null && <AuditValue label="Previous value" value={selected.oldValue} />}
        {selected.newValue != null && <AuditValue label="New value" value={selected.newValue} />}
      </div>
    </Modal>}
  </>;
}

function AuditValue({ label, value }) {
  return <section aria-label={label}><h3 className="admin-subheading">{label}</h3><pre className="admin-audit-value">{typeof value === 'string' ? value : JSON.stringify(value, null, 2)}</pre></section>;
}

const sections = {
  sales: SalesSection, customers: CustomersSection, team: TeamSection, stores: StoresSection, devices: DevicesSection,
  settings: SettingsSection, subscription: SubscriptionSection, overview: PlatformOverview, businesses: BusinessesSection,
  plans: PlansSection, billing: BillingSection, audit: AuditSection,
  'platform-staff': PlatformStaffSection, profile: ProfileSection,
};

function getData(api, section, storeId, can) {
  switch (section) {
    case 'overview': return Promise.all([api('businesses'), can('invoices.read') ? api('invoices') : [], can('audit.read') ? api('audit') : []])
      .then(([businesses, invoices, audit]) => ({ businesses, invoices, audit }));
    case 'businesses': return Promise.all([api('businesses'), api('plans'), can('subscriptions.activate') ? api('invoices') : []])
      .then(([businesses, plans, invoices]) => ({ businesses, plans, invoices }));
    case 'billing': return Promise.all([api('businesses'), api('plans'), api('invoices'), can('billing_settings.write') ? api('bank-transfer') : null])
      .then(([businesses, plans, invoices, bankTransfer]) => ({ businesses, plans, invoices, bankTransfer }));
    case 'platform-staff': return api('staff');
    case 'profile': return api('me').then(identity => identity.user);
    case 'devices': return Promise.all([api('devices'), api('sync/batches')]).then(([devices, batches]) => ({ devices, batches }));
    case 'sales': return api(`sales${storeId ? `?storeId=${encodeURIComponent(storeId)}` : ''}`);
    case 'team': return api('users');
    default: return api(section);
  }
}

export function AdminSection({ scope, section, api, session, storeId, money, toast, go, refreshSession }) {
  const [state, setState] = useState(null);
  const [revision, setRevision] = useState(0);
  const currentApi = useRef(api);
  currentApi.current = api;
  const key = `${scope}/${section}/${storeId ?? ''}`;
  const Component = sections[section];
  const role = session.user?.role;
  const permissions = session.user?.permissions;
  const can = useCallback(permission => permissions?.includes('*') || permissions?.includes(permission), [permissions]);
  const reload = () => setRevision(value => value + 1);
  useEffect(() => {
    if (!Component) return;
    let active = true;
    getData(currentApi.current, section, storeId, can).then(data => { if (active) setState({ key, data }); })
      .catch(error => { if (active) setState({ key, error: errorText(error) }); });
    return () => { active = false; };
  }, [Component, key, section, storeId, can, revision]);
  if (!Component) return null;
  const timezone = session.business?.timezone || 'Asia/Colombo';
  const businessWide = scope === 'tenant' && !session.user?.storeId && !session.device;
  return <div className="admin-page">
    {state?.key !== key ? <><PageHeading section={section} /><div className="admin-card admin-empty" role="status" data-page-loading>Loading…</div></>
      : state.error ? <><PageHeading section={section} /><div className="admin-notice error" role="alert">{state.error}</div><div><Action onClick={reload}>Try again</Action></div></>
        : <Component key={key} records={state.data} api={api} role={role} can={can} timezone={timezone} stores={session.stores || []} storeId={storeId} business={session.business} businessWide={businessWide}
            reload={section === 'stores' ? () => { reload(); refreshSession?.().catch(error => toast(errorText(error), 'error')); } : reload} refreshSession={refreshSession} money={money} toast={toast} go={go} />}
  </div>;
}

export { Action, CardHeading, Details, Field, Modal, Status, Table };
