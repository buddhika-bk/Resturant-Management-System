import {useEffect, useState} from 'react';
import {Action, CardHeading} from './admin';
import {Icon} from './icons';
import {dateKey} from './data';
import {AccountingForm} from './accounting-ui';
import {ChartAccounts, LedgerPanel, ReportsPanel} from './accounting-ledger';
import {documentMenus, DocumentList, SuppliersPanel} from './accounting-trade';
import {BankPanel} from './accounting-bank';
import './accounting.css';

const pages = [
  ['overview', 'Overview', 'dashboard'],
  ['bills', 'Bills', 'receipt'], ['purchases', 'Purchase orders', 'package'], ['expenses', 'Expenses', 'cash'],
  ['suppliers', 'Suppliers', 'stores'], ['bank', 'Banking', 'bank'], ['accounts', 'Chart of accounts', 'chart'],
  ['journals', 'General ledger', 'audit'], ['reports', 'Reports', 'reports'],
];

function Overview({reports, aging, money, go}) {
  const {profitAndLoss, balanceSheet} = reports;
  const available = balanceSheet.rows.filter(account => account.banking).reduce((sum, account) => sum + account.amount, 0);
  const summaries = [
    ['Income', profitAndLoss.income, 'reports', 'Current month'], ['Expenses', profitAndLoss.expenses, 'cash', 'Current month'],
    ['Net income', profitAndLoss.netIncome, 'dashboard', 'Current month'], ['Cash, bank and clearing', available, 'bank', `As of ${reports.to}`],
    ['Receivables', aging.receivables.total, 'receipt', 'Customer balances due'], ['Payables', aging.payables.total, 'billing', 'Supplier balances due'],
  ];
  return <>
    <div className="admin-grid accounting-summary">
      {summaries.map(([label, value, glyph, detail]) => <article className="admin-metric" key={label}>
        <div className="accounting-metric-caption"><span className="mini-icon"><Icon name={glyph} size={18}/></span><span>{label}</span></div>
        <strong>{money(value)}</strong><p className="admin-muted">{detail}</p>
      </article>)}
    </div>
    <div className="admin-split accounting-quick-actions">
      <section className="admin-card accounting-feature"><CardHeading title="Supplier payments">Enter supplier bills, record payments, and track outstanding balances.</CardHeading>
        <div className="accounting-quick-links"><Action style="primary" onClick={() => go('accounting/bills')}>Supplier bills</Action><Action onClick={() => go('accounting/suppliers')}>Suppliers</Action></div></section>
      <section className="admin-card accounting-feature"><CardHeading title="Books and reports">Review journals, record opening balances and export statements.</CardHeading>
        <div className="accounting-quick-links"><Action style="primary" onClick={() => go('accounting/journals')}>General ledger</Action><Action onClick={() => go('accounting/reports')}>Financial reports</Action></div></section>
    </div>
  </>;
}

function query(values) {
  const params = new URLSearchParams(Object.entries(values).filter(([, value]) => value));
  return params.size ? `?${params}` : '';
}

async function load(api, area, options, from, to, accountId, page, bankId, advancedAccounting) {
  const request = path => api(`accounting/${path}`, options);
  const accounts = await request('accounts');
  switch (area) {
    case 'overview': case 'reports': {
      const [reports, aging, advanced] = await Promise.all([request(`reports${area === 'reports' ? query({from, to}) : ''}`),
        request(`aging${area === 'reports' ? query({asOf: to}) : ''}`),
        area === 'reports' && advancedAccounting ? request(`reports/advanced${query({from, to})}`) : null]);
      return {accounts, reports, aging, advanced};
    }
    case 'accounts': return {accounts, reports: await request('reports')};
    case 'journals': return {accounts, journals: await request(`journals${query({from, to, accountId, page})}`)};
    case 'suppliers': return {accounts, suppliers: await request('suppliers')};
    case 'bank': {
      const available = accounts.filter(account => account.banking);
      const selected = available.find(account => String(account.id) === bankId) || available.find(account => account.code === '1010') || available[0];
      if (!selected) return {accounts};
      const [register, reconciliation] = await Promise.all([request(`bank/register${query({accountId: selected.id, from, to, page})}`),
        request(`bank/reconciliations${query({accountId: selected.id, statementDate: to})}`)]);
      return {accounts, register, reconciliation, bankId: String(selected.id)};
    }
    default: {
      const [kind] = documentMenus[area];
      const customerDocument = ['invoice', 'estimate'].includes(kind);
      const [documents, customers, suppliers, products] = await Promise.all([request(`documents${query({kind, page})}`),
        customerDocument ? request('customers') : [], customerDocument ? [] : request('suppliers'), customerDocument ? request('products') : []]);
      return {accounts, documents, customers, suppliers, products};
    }
  }
}

export function AccountingWorkspace({section, hash, api, session, money, toast, go}) {
  const [, requested] = hash.split('/');
  const customerPage = section === 'invoices' || section === 'quotations';
  const [area, label] = customerPage ? [section, section === 'invoices' ? 'Invoices' : 'Quotations']
    : (pages.find(([key]) => key === requested) || pages[0]);
  const documentId = /^[1-9]\d*$/.test(requested) ? requested : null;
  const today = dateKey(new Date(), session.business.timezone || 'Asia/Colombo');
  const [filters, setFilters] = useState({from: `${today.slice(0, 7)}-01`, to: today, accountId: ''});
  const [navigation, setNavigation] = useState({area, page: 1});
  const [bankId, setBankId] = useState('');
  const [state, setState] = useState(null);
  const [revision, setRevision] = useState(0);
  const [model, setModel] = useState(null);
  const {from, to, accountId} = filters;
  const page = navigation.area === area ? navigation.page : 1;
  const write = session.user.permissions.some(permission => permission === '*' || permission === 'accounting.write');
  const advancedAccounting = Boolean(session.business.features?.advancedAccounting);

  useEffect(() => {
    const controller = new AbortController();
    load(api, area, {signal: controller.signal}, from, to, accountId, page, bankId, advancedAccounting)
      .then(data => { if (!controller.signal.aborted) setState({area, data}); })
      .catch(error => { if (!controller.signal.aborted) setState({area, error: error.message}); });
    return () => controller.abort();
  }, [api, area, from, to, accountId, page, bankId, revision, advancedAccounting]);

  function changePage(nextPage) { setNavigation({area, page: nextPage}); }
  function apply(nextFilters) { setFilters(nextFilters); changePage(1); }
  function saved(operation, result) {
    setModel(null);
    setRevision(value => value + 1);
    toast(typeof operation.success === 'function' ? operation.success(result) : operation.success);
  }
  const data = state?.area === area ? state.data : null;
  const error = state?.area === area ? state.error : null;
  const pagination = {page, change: changePage, more: (data?.documents || data?.journals || data?.register?.entries)?.length === 100};
  const shared = {...data, api, write, open: setModel, money, today, filters, apply, pagination};
  const panels = {
    overview: Overview, accounts: ChartAccounts, journals: LedgerPanel, reports: ReportsPanel, suppliers: SuppliersPanel,
    bank: BankPanel,
  };
  const Panel = panels[area] || DocumentList;
  return <div className="admin-page accounting-workspace">
    <header className="admin-heading"><div><h1>{customerPage ? label : 'Accounting'}</h1><p>{session.business.name} · {session.business.currency}</p></div></header>
    {!customerPage && <nav className="accounting-tabs" aria-label="Accounting sections">
      {pages.map(([key, name, icon]) => <a className="accounting-tab" key={key} href={`#accounting/${key}`} aria-current={area === key ? 'page' : undefined}
        onClick={event => { event.preventDefault(); setModel(null); setNavigation({area: key, page: 1}); go(`accounting/${key}`); }}><Icon name={icon} size={16}/>{name}</a>)}
    </nav>}
    {data ? <Panel key={area} {...shared} area={area} business={session.business} go={go} revision={revision}
      documentId={customerPage ? documentId : undefined} onViewDocument={customerPage ? id => go(`${section}/${id}`) : undefined}
      onCloseDocument={customerPage ? () => go(section) : undefined}
      chooseBank={id => { setBankId(id); changePage(1); }} />
      : error ? <section className="admin-card admin-section-padding"><div className="admin-notice error" role="alert">{error}</div><Action onClick={() => { setState(null); setRevision(value => value + 1); }}>Retry</Action></section>
      : <div className="admin-card admin-empty" role="status" data-page-loading>Loading {label.toLowerCase()}…</div>}
    {model && <AccountingForm key={model.title} model={model} api={api} onClose={() => setModel(null)} onSaved={saved} />}
  </div>;
}
