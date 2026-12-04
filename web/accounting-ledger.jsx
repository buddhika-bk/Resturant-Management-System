import {useState} from 'react';
import {Action, CardHeading, Details, Modal, Status, Table} from './admin';
import {exportCsv} from './data';
import {accountChoices, accountLabel, accountTypes, bankAccounts, choose, LedgerTable, LineInputs, major, minor, newLine, optional, required, title} from './accounting-ui';

const dateField = (name, label, max) => required(name, label, {type: 'date', max});
const memoField = (name, label, maxLength = 500) => required(name, label, {type: 'textarea', wide: true, maxLength});

export function DateFilters({filters, apply, today, accountOptions}) {
  return <form className="accounting-toolbar" onSubmit={event => {
    event.preventDefault();
    apply(Object.fromEntries(new FormData(event.currentTarget)));
  }}>
    <label>From<input className="admin-input" name="from" type="date" defaultValue={filters.from} max={today} required /></label>
    <label>Through<input className="admin-input" name="to" type="date" defaultValue={filters.to} max={today} required /></label>
    {accountOptions && <label>Account<select className="admin-input" name="accountId" defaultValue={filters.accountId}>
      <option value="">All accounts</option>{accountOptions.map(account => <option value={account.id} key={account.id}>{accountLabel(account)}</option>)}
    </select></label>}
    <Action type="submit">Apply</Action>
  </form>;
}

const chartGroups = {
  asset: ['Current assets', 'Non-current assets'], liability: ['Current liabilities', 'Non-current liabilities'], equity: ['Equity'],
  income: ['Revenue', 'Other income'], expense: ['Cost of sales', 'Operating expenses', 'Other expenses'],
};
const sectionNames = {asset: 'Assets', liability: 'Liabilities', equity: 'Equity', income: 'Income', expense: 'Expenses'};
const groupChoices = Object.entries(chartGroups).flatMap(([type, groups]) => groups.map(group => ({value: group, label: `${sectionNames[type]} · ${group}`})));

export function ChartAccounts({accounts, reports, write, open, money}) {
  const [query, setQuery] = useState('');
  const [type, setType] = useState('');
  const [collapsed, setCollapsed] = useState({});
  const balances = new Map(reports.trialBalance.rows.map(account => [account.id, Number(account.debit) - Number(account.credit)]));
  // Natural balance: debit-normal for assets and expenses, credit-normal for liabilities, equity and income.
  const natural = account => (balances.get(account.id) || 0) * (['asset', 'expense'].includes(account.type) ? 1 : -1);
  function edit(account) {
    const isNew = !account;
    open({title: isNew ? 'Add account' : `Edit ${account.name}`, path: isNew ? 'accounts' : `accounts/${account.id}`, method: isNew ? 'POST' : 'PATCH',
      description: 'Use the standard numbering: 1xxx assets, 2xxx liabilities, 3xxx equity, 4xxx income, 5xxx cost of sales, 6xxx operating expenses.',
      values: {...account, active: account?.active ?? true, category: account?.category || ''},
      fields: [required('code', 'Account code', {maxLength: 20}), required('name', 'Account name', {maxLength: 120}),
        ...(isNew ? [choose('type', 'Account type', accountTypes.map(value => ({value, label: title(value)})))] : []),
        choose('category', 'Chart group', groupChoices, false),
        optional('banking', 'Use for cash or bank transactions', {type: 'checkbox', wide: true}), optional('active', 'Active account', {type: 'checkbox', wide: true})],
      payload: data => ({code: data.code.trim(), name: data.name.trim(), ...(isNew && {type: data.type}), category: data.category || null, banking: Boolean(data.banking), active: Boolean(data.active)}),
      submitLabel: 'Save account', success: 'Account saved.'});
  }
  const term = query.trim().toLowerCase();
  const filtered = accounts.filter(account => (!type || account.type === type) && accountLabel(account).toLowerCase().includes(term));
  const sections = Object.entries(chartGroups).filter(([key]) => !type || key === type).map(([key, groups]) => {
    const groupRows = groups.map(group => {
      const rows = filtered.filter(account => account.type === key && (account.category || '') === group);
      return {group, rows, total: rows.reduce((sum, account) => sum + natural(account), 0)};
    });
    const uncategorised = filtered.filter(account => account.type === key && !groups.includes(account.category));
    if (uncategorised.length) groupRows.push({group: 'Other', rows: uncategorised, total: uncategorised.reduce((sum, account) => sum + natural(account), 0)});
    const visible = groupRows.filter(entry => entry.rows.length);
    return {key, visible, total: visible.reduce((sum, entry) => sum + entry.total, 0)};
  }).filter(section => section.visible.length);
  const exportRows = () => exportCsv('chart-of-accounts.csv', ['Section', 'Group', 'Code', 'Account', 'Balance', 'Status'],
    sections.flatMap(section => section.visible.flatMap(entry => entry.rows.map(account => [sectionNames[section.key], entry.group, account.code, account.name, major(natural(account)), account.active ? 'Active' : 'Inactive']))));
  return <section className="admin-card">
    <CardHeading title="Chart of accounts" action={<div className="admin-actions"><Action onClick={exportRows}>Export CSV</Action>{write && <Action style="primary" onClick={() => edit()}>Add account</Action>}</div>}>
      Standard chart of accounts · natural balances as of {reports.to}. POS sales, kitchen stock, stock write-offs, supplier bills and payroll all post here.</CardHeading>
    <div className="accounting-toolbar"><input className="admin-input" aria-label="Search accounts" placeholder="Search name or code" value={query} onChange={event => setQuery(event.target.value)} />
      <select className="admin-input" aria-label="Account type" value={type} onChange={event => setType(event.target.value)}><option value="">All sections</option>{accountTypes.map(item => <option key={item} value={item}>{sectionNames[item]}</option>)}</select></div>
    <div className="admin-table-wrap coa-wrap" role="region" aria-label="Chart of accounts" tabIndex={0}><table className="admin-table coa-table">
      <thead><tr><th scope="col">Code</th><th scope="col">Account</th><th scope="col">Balance</th><th scope="col">Status</th><th scope="col"><span className="admin-sr">Actions</span></th></tr></thead>
      {sections.map(section => <tbody key={section.key}>
        <tr className="coa-section"><th colSpan={2} scope="rowgroup">{sectionNames[section.key]}</th><td>{money(section.total)}</td><td colSpan={2}/></tr>
        {section.visible.map(entry => {
          const id = `${section.key}:${entry.group}`;
          return [<tr className="coa-group" key={id}><th colSpan={2} scope="row"><button type="button" className="coa-toggle" aria-expanded={!collapsed[id]} onClick={() => setCollapsed(current => ({...current, [id]: !current[id]}))}>
              <span aria-hidden="true">{collapsed[id] ? '▸' : '▾'}</span>{entry.group}<small>{entry.rows.length}</small></button></th><td>{money(entry.total)}</td><td colSpan={2}/></tr>,
            ...(collapsed[id] ? [] : entry.rows.map(account => <tr key={account.id} className="coa-account">
              <td>{account.code}</td><td><strong>{account.name}</strong>{account.banking && <span className="admin-subtext">Cash / bank account</span>}</td>
              <td className={natural(account) < 0 ? 'coa-negative' : ''}>{money(natural(account))}</td><td><Status value={account.active ? 'active' : 'inactive'} /></td>
              <td>{write && !account.system ? <Action style="text" onClick={() => edit(account)}>Edit</Action> : account.system ? <span className="admin-muted">Standard</span> : ''}</td></tr>))];
        })}
      </tbody>)}
    </table>{!sections.length && <p className="admin-empty">No matching accounts.</p>}</div>
    {!term && !type && <div className="coa-check"><span>Assets {money(sections.find(section => section.key === 'asset')?.total || 0)}</span>
      <span>Liabilities + equity + current earnings {money(['liability', 'equity'].reduce((sum, key) => sum + (sections.find(section => section.key === key)?.total || 0), 0)
        + (sections.find(section => section.key === 'income')?.total || 0) - (sections.find(section => section.key === 'expense')?.total || 0))}</span></div>}
  </section>;
}

export function LedgerPanel({journals, accounts, filters, apply, today, money, write, open, pagination, business}) {
  const [entry, setEntry] = useState(null);
  function post() {
    const eligible = accounts.filter(account => account.active && !['1100', '2000'].includes(account.code));
    open({title: 'Post journal entry', description: 'Enter the same total on the debit and credit sides.', path: 'journals',
      values: {date: today, lines: [newLine(), newLine()]}, fields: [dateField('date', 'Posting date', today), memoField('memo', 'Journal memo')],
      body: (values, update) => <LineInputs lines={values.lines} onChange={lines => update('lines', lines)} accounts={eligible} journal />,
      payload: values => {
        const lines = values.lines.map(line => ({accountId: Number(line.accountId), debit: minor(line.debit), credit: minor(line.credit), memo: line.memo || null}));
        if (!lines.some(line => line.debit) || lines.reduce((sum, line) => sum + line.debit - line.credit, 0)) throw new Error('Debits and credits must match.');
        return {date: values.date, memo: values.memo.trim(), lines};
      }, submitLabel: 'Post entry', success: 'Journal entry posted.'});
  }
  function reverse(journal) {
    setEntry(null);
    open({title: `Reverse journal #${journal.id}`, path: `journals/${journal.id}/reverse`, values: {date: today},
      fields: [dateField('date', 'Reversal date', today), memoField('reason', 'Reason', 250)], payload: values => values,
      submitLabel: 'Post reversal', success: 'Journal reversal posted.'});
  }
  function importSales() {
    open({title: 'Import POS history', description: 'Choose a period of up to 31 days. Sales and refunds that already have ledger entries are skipped.', path: 'import-pos',
      values: {from: today.slice(0, 7)+'-01', to: today}, fields: [dateField('from', 'From', today), dateField('to', 'Through', today)],
      payload: values => values, submitLabel: 'Post POS history', success: result => `${result.posted} new POS journal entries posted.`});
  }
  const actions = <div className="admin-actions">
    {write && <><Action onClick={importSales}>Import POS history</Action><Action style="primary" onClick={post}>New journal</Action></>}
    <Action disabled={!journals.length} onClick={() => exportCsv('general-ledger.csv', ['Date', 'Journal', 'Source', 'Memo', 'Account', 'Debit', 'Credit'],
      journals.flatMap(journal => journal.lines.map(line => [journal.date, journal.id, journal.source, line.memo || journal.memo, line.code, major(line.debit), major(line.credit)])))}>Export page</Action>
  </div>;
  return <>
    <section className="admin-card"><CardHeading title="Ledger filters" />
      <DateFilters filters={filters} apply={apply} today={today} accountOptions={accounts} /></section>
    <LedgerTable title="General ledger" action={actions} pagination={pagination} columns={['Date', 'Journal', 'Source', 'Memo', 'Debit and credit total', '']}
      rows={journals.map(journal => [journal.id, journal.date, `#${journal.id}`, title(journal.source), journal.memo,
        money(journal.lines.reduce((sum, line) => sum + line.debit, 0)), <Action style="text" onClick={() => setEntry(journal)}>View entry</Action>])} />
    {entry && <Modal label={`Journal #${entry.id}`} description={entry.memo} onClose={() => setEntry(null)}>
      <Details fields={[[ 'Date', entry.date], ['Source', title(entry.source)], ...(entry.reversalOf ? [['Reverses', `#${entry.reversalOf}`]] : [])]} />
      <Table label="Journal lines" columns={['Account', 'Memo', 'Debit', 'Credit']} rows={entry.lines.map(line => [line.id, `${line.code} · ${line.name}`, line.memo || '—', money(line.debit), money(line.credit)])} />
      {write && (['manual', 'bank_transfer'].includes(entry.source) || entry.source === 'sales_tax_payment' && business.features?.advancedAccounting)
        && !journals.some(journal => journal.reversalOf === entry.id) && <Action onClick={() => reverse(entry)}>Reverse entry</Action>}
    </Modal>}
  </>;
}

const financialReports = [
  ['profitAndLoss', 'Profit and loss'], ['balanceSheet', 'Balance sheet'], ['trialBalance', 'Trial balance'],
  ['receivables', 'Receivables aging'], ['payables', 'Payables aging'],
];

const advancedReports = [['cashFlow', 'Cash flow'], ['salesTax', 'Sales tax liability']];
const cashSources = {pos_sale: 'POS sales', pos_refund: 'POS refunds', customer_receipt: 'Customer receipts',
  expense: 'Direct expenses', supplier_payment: 'Supplier payments', sales_tax_payment: 'Sales tax payments', manual: 'Journal entries'};

export function ReportsPanel({reports, aging, advanced, filters, apply, today, money, accounts, write, open}) {
  const [selectedKind, setKind] = useState('profitAndLoss');
  const choices = advanced ? [...financialReports, ...advancedReports] : financialReports;
  const [kind, label] = choices.find(([key]) => key === selectedKind) || choices[0];
  return <>
    <section className="admin-card"><CardHeading title="Report period" />
      <DateFilters filters={filters} apply={apply} today={today} />
      <div className="accounting-toolbar"><label>Report<select className="admin-input" aria-label="Financial report" value={kind} onChange={event => setKind(event.target.value)}>
        {choices.map(([key, name]) => <option value={key} key={key}>{name}</option>)}
      </select></label></div>
    </section>
    {kind === 'cashFlow' ? <CashFlowReport data={advanced.cashFlow} period={reports} money={money} />
      : kind === 'salesTax' ? <SalesTaxReport data={advanced.salesTax} period={reports} money={money} accounts={accounts} today={today} write={write} open={open} />
      : <StandardReport kind={kind} label={label} reports={reports} aging={aging} money={money} />}
  </>;
}

function StandardReport({kind, label, reports, aging, money}) {
  const data = reports[kind] || aging[kind];
  const trial = kind === 'trialBalance';
  const isAging = Boolean(aging[kind]);
  const isBalanceSheet = kind === 'balanceSheet';
  const rows = data.rows.filter(row => isAging || row.amount || row.debit || row.credit);
  const totals = trial ? [['Total debit', data.debit], ['Total credit', data.credit]]
    : isAging ? [['Current', data.current], ['1–30 days', data.days1to30], ['31–60 days', data.days31to60], ['61–90 days', data.days61to90], ['Over 90 days', data.over90], ['Total outstanding', data.total]]
    : isBalanceSheet ? [['Assets', data.assets], ['Liabilities', data.liabilities], ['Equity entries', data.equity], ['Cumulative net earnings', data.netIncome], ['Liabilities and equity', data.liabilitiesAndEquity]]
    : [['Income', data.income], ['Expenses', data.expenses], ['Net income', data.netIncome]];
  const columns = isAging ? ['Number', 'Contact', 'Due', 'Age', 'Outstanding'] : trial ? ['Code', 'Account', 'Debit', 'Credit'] : ['Code', 'Account', 'Type', 'Amount'];
  const bucket = {current: 'Current', days1to30: '1–30 days', days31to60: '31–60 days', days61to90: '61–90 days', over90: 'Over 90 days'};
  const values = (row, format) => isAging ? [row.number, row.contactName, row.dueDate, bucket[row.bucket], format(row.balance)] : trial ? [row.code, row.name, format(row.debit), format(row.credit)] : [row.code, row.name, title(row.type), format(row.amount)];
  return <section className="admin-card"><CardHeading title={label} action={<Action onClick={() => exportCsv(`${kind}.csv`, columns,
      [...rows.map(row => values(row, major)), [], ...totals.map(([name, amount]) => [name, major(amount)])])}>Export CSV</Action>}>
      {kind === 'profitAndLoss' ? `${reports.from} through ${reports.to}` : `As of ${reports.to}`}
    </CardHeading>
      <div className="admin-section-padding"><Details fields={totals.map(([name, amount]) => [name, money(amount)])} /></div>
      <Table label={label} columns={columns} rows={rows.map(row => [row.id, ...values(row, money)])} />
    </section>;
}

function CashFlowReport({data, period, money}) {
  const totals = [['Opening balance', data.opening], ['Received', data.received], ['Paid', data.paid],
    ['Net movement', data.net], ['Closing balance', data.closing]];
  const columns = ['Source', 'Received', 'Paid', 'Net movement'];
  const values = (row, format) => [cashSources[row.source] || title(row.source), format(row.received), format(row.paid), format(row.net)];
  return <>
    <section className="admin-card">
      <CardHeading title="Cash flow" action={<Action onClick={() => exportCsv('cash-flow.csv', columns,
        [...data.rows.map(row => values(row, major)), [], ...totals.map(([name, amount]) => [name, major(amount)])])}>Export CSV</Action>}>
        {period.from} through {period.to} · Cash, bank and card clearing
      </CardHeading>
      <div className="admin-section-padding"><Details fields={totals.map(([label, amount]) => [label, money(amount)])} /></div>
      <Table label="Cash flow by source" columns={columns} rows={data.rows.map(row => [row.source, ...values(row, money)])} />
    </section>
    <LedgerTable title="Daily movements" description="Excludes internal transfers and entries reversed within the selected period." columns={['Date', 'Received', 'Paid', 'Net movement']}
      rows={data.days.map(day => [day.date, day.date, money(day.received), money(day.paid), money(day.net)])} />
  </>;
}

function SalesTaxReport({data, period, money, accounts, today, write, open}) {
  const available = bankAccounts(accounts).filter(account => account.code !== '1020');
  const totals = [['Opening liability', data.opening], ['Tax on sales', data.taxOnSales], ['Refunds and voids', data.refundsAndVoids],
    ['Tax payments', data.payments], ['Other adjustments', data.adjustments], ['Closing liability', data.closing]];
  function pay() {
    open({title: 'Record sales tax payment', description: 'Enter a sales tax payment already made from a cash or bank account.', path: 'tax/payments',
      values: {date: today}, fields: [dateField('date', 'Payment date', today), choose('bankAccountId', 'Paid from', accountChoices(available)),
        required('amount', 'Payment amount', {type: 'number', min: .01, max: 10000000000, step: .01}), optional('reference', 'Payment reference', {maxLength: 120})],
      payload: values => ({date: values.date, bankAccountId: Number(values.bankAccountId), amount: minor(values.amount), reference: values.reference?.trim() || null}),
      submitLabel: 'Record payment', success: 'Sales tax payment recorded.'});
  }
  const actions = <div className="admin-actions">
    {write && available.length > 0 && <Action style="primary" onClick={pay}>Record tax payment</Action>}
    <Action onClick={() => exportCsv('sales-tax-liability.csv', ['Tax activity', 'Amount'], totals.map(([label, amount]) => [label, major(amount)]))}>Export CSV</Action>
  </div>;
  return <LedgerTable title="Sales tax liability" description={`${period.from} through ${period.to} · Based on posted sales tax entries.`} action={actions}
    columns={['Tax activity', 'Amount']} rows={totals.map(([label, amount]) => [label, label, money(amount)])} />;
}
