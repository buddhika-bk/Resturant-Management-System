import {useEffect, useRef, useState} from 'react';
import {Action, CardHeading, Field, Modal, Status, Table} from './admin';
import {dateKey, exportCsv} from './data';
import {major, minor} from './accounting-ui';
import {Icon} from './icons';

const tabs = [['employees', 'Employees', 'team'], ['payroll', 'Payroll', 'cash']];
const percent = bps => `${bps / 100}%`;

function FormModal({model, onClose, onSaved, api}) {
  const [values, setValues] = useState(model.values || {});
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const key = useRef(null);
  async function submit(event) {
    event.preventDefault();
    if (pending) return;
    setError('');
    setPending(true);
    try {
      const body = model.payload(values);
      const digest = JSON.stringify(body);
      if (key.current?.digest !== digest) key.current = {digest, value: crypto.randomUUID()};
      await api(model.path, {method: model.method || 'POST', body, headers: {'Idempotency-Key': key.current.value}});
      onSaved(model.success);
    } catch (failure) {
      setError(failure.message);
      setPending(false);
    }
  }
  return <Modal label={model.title} description={model.description} onClose={onClose} onSubmit={submit} submitLabel={model.submitLabel} pending={pending} error={error}>
    <div className="admin-form-grid">{model.fields.map(field => <Field key={field.name} field={field} value={values[field.name]} onChange={value => setValues(current => ({...current, [field.name]: value}))}/>)}</div>
    {model.body?.(values, (name, value) => setValues(current => ({...current, [name]: value})))}
  </Modal>;
}

function Employees({employees, stores, money, write, open}) {
  const [query, setQuery] = useState('');
  function edit(employee) {
    const isNew = !employee;
    open({
      title: isNew ? 'Add employee' : `Edit ${employee.name}`, path: isNew ? 'hr/employees' : `hr/employees/${employee.id}`, method: isNew ? 'POST' : 'PATCH',
      values: employee ? {...employee, basicSalary: major(employee.basicSalary), allowances: major(employee.allowances), storeId: employee.storeId ?? ''} : {active: true, allowances: '0.00', storeId: ''},
      fields: [
        {name: 'code', label: 'Employee number', required: true, maxLength: 20}, {name: 'name', label: 'Full name', required: true, maxLength: 120},
        {name: 'designation', label: 'Designation', maxLength: 80, help: 'For example Head chef, Cook, Steward, Cashier'},
        {name: 'department', label: 'Department', maxLength: 80, help: 'For example Kitchen, Service, Front office'},
        {name: 'nic', label: 'NIC number', maxLength: 20}, {name: 'epfNumber', label: 'EPF number', maxLength: 30},
        {name: 'phone', label: 'Phone', maxLength: 40}, {name: 'email', label: 'Email', type: 'email', maxLength: 254},
        {name: 'joinedOn', label: 'Joined on', type: 'date'},
        {name: 'storeId', label: 'Outlet', type: 'select', options: [{value: '', label: 'All outlets'}, ...stores.map(store => ({value: store.id, label: store.name}))]},
        {name: 'basicSalary', label: 'Monthly basic salary', type: 'number', min: 0, step: .01, required: true},
        {name: 'allowances', label: 'Fixed monthly allowances', type: 'number', min: 0, step: .01},
        {name: 'active', label: 'Active employee (included in payroll)', type: 'checkbox', wide: true},
      ],
      payload: data => ({
        code: data.code.trim(), name: data.name.trim(), designation: data.designation || '', department: data.department || '',
        nic: data.nic || '', epfNumber: data.epfNumber || '', phone: data.phone || '', email: data.email || null,
        joinedOn: data.joinedOn || null, storeId: data.storeId ? Number(data.storeId) : null,
        basicSalary: minor(data.basicSalary), allowances: minor(data.allowances), active: Boolean(data.active),
      }),
      submitLabel: 'Save employee', success: 'Employee saved.',
    });
  }
  const rows = employees.filter(employee => [employee.code, employee.name, employee.designation, employee.department].some(value => String(value || '').toLowerCase().includes(query.trim().toLowerCase())));
  const active = employees.filter(employee => employee.active);
  return <>
    <div className="admin-grid accounting-summary">
      <article className="admin-metric"><span>Active employees</span><strong>{active.length}</strong><p className="admin-muted">{employees.length - active.length} inactive</p></article>
      <article className="admin-metric"><span>Monthly fixed payroll</span><strong>{money(active.reduce((sum, employee) => sum + employee.basicSalary + employee.allowances, 0))}</strong><p className="admin-muted">Basic salary and allowances</p></article>
      <article className="admin-metric"><span>Departments</span><strong>{new Set(active.map(employee => employee.department).filter(Boolean)).size}</strong><p className="admin-muted">Across all outlets</p></article>
    </div>
    <section className="admin-card">
      <CardHeading title="Employees" action={write && <Action style="primary" onClick={() => edit()}>Add employee</Action>}>Staff records used for monthly payroll.</CardHeading>
      <div className="accounting-toolbar"><input className="admin-input" aria-label="Search employees" placeholder="Search name, number or department" value={query} onChange={event => setQuery(event.target.value)}/>
        <Action disabled={!employees.length} onClick={() => exportCsv('employees.csv', ['Number', 'Name', 'Designation', 'Department', 'NIC', 'EPF number', 'Basic', 'Allowances', 'Status'],
          employees.map(employee => [employee.code, employee.name, employee.designation, employee.department, employee.nic, employee.epfNumber, major(employee.basicSalary), major(employee.allowances), employee.active ? 'Active' : 'Inactive']))}>Export CSV</Action></div>
      <Table label="Employees" columns={['Number', 'Employee', 'Department', 'Outlet', 'Basic salary', 'Allowances', 'Status', '']} empty="Add your first employee to start payroll."
        rows={rows.map(employee => [employee.id, employee.code, <><strong>{employee.name}</strong>{employee.designation && <span className="admin-subtext">{employee.designation}</span>}</>,
          employee.department || '—', stores.find(store => store.id === employee.storeId)?.name || 'All outlets', money(employee.basicSalary), money(employee.allowances),
          <Status value={employee.active ? 'active' : 'inactive'}/>, write && <Action style="text" onClick={() => edit(employee)}>Edit</Action>])}/>
    </section>
  </>;
}

function Payroll({payroll, employees, accounts, money, write, open, today}) {
  const [selected, setSelected] = useState(null);
  const {rates, runs} = payroll;
  const run = runs.find(item => item.id === selected) || runs[0];
  const active = employees.filter(employee => employee.active);
  const banks = accounts.filter(account => account.banking && account.active);
  const nextPeriod = (() => {
    const latest = runs[0]?.period;
    if (!latest) return today.slice(0, 7);
    const [year, month] = latest.split('-').map(Number);
    return month === 12 ? `${year + 1}-01` : `${year}-${String(month + 1).padStart(2, '0')}`;
  })();
  function start() {
    open({
      title: 'Run payroll', path: 'hr/payroll',
      description: `EPF employee ${percent(rates.epfEmployeeBps)}, EPF employer ${percent(rates.epfEmployerBps)} and ETF ${percent(rates.etfBps)} are calculated on basic salary plus fixed allowances. Posting creates a journal in the chart of accounts.`,
      values: {period: nextPeriod, date: today, adjustments: Object.fromEntries(active.map(employee => [employee.id, {overtime: '', deductions: ''}]))},
      fields: [{name: 'period', label: 'Payroll month', type: 'month', required: true, max: today.slice(0, 7)}, {name: 'date', label: 'Posting date', type: 'date', required: true, max: today}],
      body: (values, update) => <div className="payroll-adjustments"><h3>Overtime and deductions</h3>
        <Table label="Payroll adjustments" columns={['Employee', 'Fixed pay', 'Overtime', 'Advances / deductions']} rows={active.map(employee => [employee.id,
          <><strong>{employee.name}</strong><span className="admin-subtext">{employee.code}</span></>, money(employee.basicSalary + employee.allowances),
          <input className="admin-input" type="number" min="0" step=".01" aria-label={`Overtime for ${employee.name}`} value={values.adjustments[employee.id]?.overtime || ''}
            onChange={event => update('adjustments', {...values.adjustments, [employee.id]: {...values.adjustments[employee.id], overtime: event.target.value}})}/>,
          <input className="admin-input" type="number" min="0" step=".01" aria-label={`Deductions for ${employee.name}`} value={values.adjustments[employee.id]?.deductions || ''}
            onChange={event => update('adjustments', {...values.adjustments, [employee.id]: {...values.adjustments[employee.id], deductions: event.target.value}})}/>])}/></div>,
      payload: values => ({period: values.period, date: values.date, adjustments: Object.entries(values.adjustments)
        .map(([employeeId, entry]) => ({employeeId: Number(employeeId), overtime: minor(entry.overtime), deductions: minor(entry.deductions)}))
        .filter(entry => entry.overtime || entry.deductions)}),
      submitLabel: 'Post payroll', success: 'Payroll posted to the chart of accounts.',
    });
  }
  function pay(item) {
    open({
      title: `Pay salaries for ${item.period}`, path: `hr/payroll/${item.id}/pay`, description: `Pays ${money(item.net)} net salaries: debits Salaries payable and credits the account you choose.`,
      values: {date: today, accountId: banks.find(account => account.code === '1010')?.id || banks[0]?.id || ''},
      fields: [{name: 'date', label: 'Payment date', type: 'date', required: true, min: item.date, max: today},
        {name: 'accountId', label: 'Paid from', type: 'select', required: true, options: [{value: '', label: 'Select an account'}, ...banks.map(account => ({value: account.id, label: `${account.code} · ${account.name}`}))]}],
      payload: values => ({date: values.date, accountId: Number(values.accountId)}), submitLabel: 'Record payment', success: 'Salary payment posted.',
    });
  }
  return <>
    <section className="admin-card">
      <CardHeading title="Payroll runs" action={write && <Action style="primary" disabled={!active.length} onClick={start}>Run payroll</Action>}>
        Each run debits 6100 Salaries and wages, 6110 EPF employer and 6120 ETF, and credits 2300 Salaries payable, 2310 EPF payable and 2320 ETF payable.</CardHeading>
      <Table label="Payroll runs" columns={['Month', 'Posted', 'Gross pay', 'EPF (8% + 12%)', 'ETF 3%', 'Net pay', 'Status', '']} empty={active.length ? 'No payroll has been posted yet.' : 'Add active employees before running payroll.'}
        rows={runs.map(item => [item.id, <button type="button" className="admin-link" onClick={() => setSelected(item.id)}>{item.period}</button>, item.date, money(item.gross),
          money(item.epfEmployee + item.epfEmployer), money(item.etf), <strong>{money(item.net)}</strong>, <Status value={item.status === 'paid' ? 'paid' : 'pending'} label={item.status === 'paid' ? 'Paid' : 'Unpaid'}/>,
          write && item.status !== 'paid' ? <Action style="text" onClick={() => pay(item)}>Pay salaries</Action> : ''])}/>
    </section>
    {run && <section className="admin-card spaced-card">
      <CardHeading title={`Payslip summary · ${run.period}`} action={<Action onClick={() => exportCsv(`payroll-${run.period}.csv`, ['Number', 'Employee', 'Basic', 'Allowances', 'Overtime', 'Gross', 'EPF 8%', 'Deductions', 'Net', 'EPF 12%', 'ETF 3%'],
        run.lines.map(line => [line.code, line.name, major(line.basic), major(line.allowances), major(line.overtime), major(line.gross), major(line.epfEmployee), major(line.deductions), major(line.net), major(line.epfEmployer), major(line.etf)]))}>Export CSV</Action>}>
        Journal #{run.journalId}{run.paymentJournalId ? ` · payment journal #${run.paymentJournalId}` : ''}</CardHeading>
      <Table label={`Payroll ${run.period}`} columns={['Employee', 'Basic', 'Allowances', 'Overtime', 'Gross', 'EPF 8%', 'Deductions', 'Net pay', 'Employer EPF 12%', 'ETF 3%']}
        rows={run.lines.map(line => [line.employeeId, <><strong>{line.name}</strong><span className="admin-subtext">{line.code}{line.designation ? ` · ${line.designation}` : ''}</span></>,
          money(line.basic), money(line.allowances), money(line.overtime), money(line.gross), money(line.epfEmployee), money(line.deductions), <strong>{money(line.net)}</strong>, money(line.epfEmployer), money(line.etf)])}/>
    </section>}
  </>;
}

export function HrWorkspace({api, session, money, toast, go, hash}) {
  const [, requested] = (hash || '').split('/');
  const tab = tabs.find(([key]) => key === requested)?.[0] || 'employees';
  const [state, setState] = useState(null);
  const [revision, setRevision] = useState(0);
  const [model, setModel] = useState(null);
  const permissions = session.user.permissions || [];
  const write = permissions.includes('*') || permissions.includes('hr.write');
  const canReadAccounts = permissions.includes('*') || permissions.includes('accounting.read');
  const today = dateKey(new Date(), session.business.timezone || 'Asia/Colombo');
  useEffect(() => {
    const controller = new AbortController();
    const options = {signal: controller.signal};
    Promise.all([api('hr/employees', options), tab === 'payroll' ? api('hr/payroll', options) : null,
      tab === 'payroll' && canReadAccounts ? api('accounting/accounts', options).catch(() => []) : [], api('stores', options).catch(() => session.stores || [])])
      .then(([employees, payroll, accounts, stores]) => { if (!controller.signal.aborted) setState({tab, employees, payroll, accounts, stores}); })
      .catch(error => { if (!controller.signal.aborted) setState({tab, error: error.message}); });
    return () => controller.abort();
  }, [api, tab, revision, canReadAccounts, session.stores]);
  const data = state?.tab === tab ? state : null;
  const shared = {...data, money, write, open: setModel, today};
  return <div className="admin-page accounting-workspace">
    <header className="admin-heading"><div><h1>HR & payroll</h1><p>{session.business.name} · posts to the chart of accounts</p></div></header>
    <nav className="accounting-tabs" aria-label="HR sections">{tabs.map(([key, label, icon]) => <a key={key} className="accounting-tab" href={`#hr/${key}`} aria-current={tab === key ? 'page' : undefined}
      onClick={event => { event.preventDefault(); go(`hr/${key}`); }}><Icon name={icon} size={16}/>{label}</a>)}</nav>
    {data?.error ? <section className="admin-card admin-section-padding"><div className="admin-notice error" role="alert">{data.error}</div><Action onClick={() => setRevision(value => value + 1)}>Retry</Action></section>
      : !data ? <div className="admin-card admin-empty" role="status" data-page-loading>Loading HR records…</div>
      : tab === 'payroll' ? <Payroll {...shared}/> : <Employees {...shared}/>}
    {model && <FormModal model={model} api={api} onClose={() => setModel(null)} onSaved={message => { setModel(null); setRevision(value => value + 1); toast(message); }}/>}
  </div>;
}
