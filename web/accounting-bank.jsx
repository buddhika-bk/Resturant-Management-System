import {Action, CardHeading, Details, Table} from './admin';
import {exportCsv} from './data';
import {accountChoices, accountLabel, bankAccounts, choose, LedgerTable, major, minor, optional, required, title} from './accounting-ui';
import {DateFilters} from './accounting-ledger';

export function BankPanel({accounts, register, reconciliation, bankId, chooseBank, write, open, money, today, filters, apply, pagination}) {
  const banks = bankAccounts(accounts);

  function transfer() {
    const options = accountChoices(banks);
    open({title: 'Record bank transfer', description: 'Record a transfer that has already occurred between your accounts.', path: 'bank/transfers',
      values: {date: today, fromAccountId: bankId}, fields: [choose('fromAccountId', 'From account', options), choose('toAccountId', 'To account', options),
        required('date', 'Transfer date', {type: 'date', max: today}), required('amount', 'Transfer amount', {type: 'number', min: .01, step: .01}),
        optional('reference', 'Reference', {maxLength: 120, wide: true})],
      payload: values => ({fromAccountId: Number(values.fromAccountId), toAccountId: Number(values.toAccountId), date: values.date,
        amount: minor(values.amount), reference: values.reference || null}), submitLabel: 'Record transfer', success: 'Transfer posted.'});
  }

  function reconcile() {
    const {statementDate, beginningBalance, unreconciledEntries} = reconciliation;
    open({title: 'Reconcile account', description: `Statement ending ${statementDate}. Mark entries that cleared on your statement.`, path: 'bank/reconciliations',
      values: {lineIds: []}, fields: [required('endingBalance', 'Statement ending balance', {type: 'number', step: .01})],
      body: (values, update) => {
        const selected = new Set(values.lineIds);
        const cleared = beginningBalance + unreconciledEntries.filter(entry => selected.has(entry.id)).reduce((sum, entry) => sum + entry.debit - entry.credit, 0);
        return <div className="admin-stack accounting-reconcile">
          <Details fields={[[ 'Beginning balance', money(beginningBalance)], ['Cleared balance', money(cleared)]]} />
          <Table label="Unreconciled transactions" columns={['Cleared', 'Date', 'Description', 'Inflow', 'Outflow']} rows={unreconciledEntries.map(entry => [entry.id,
            <input type="checkbox" aria-label={`Clear ${entry.description} · journal ${entry.journalId}`} checked={selected.has(entry.id)} onChange={event => {
              if (event.target.checked) selected.add(entry.id);
              else selected.delete(entry.id);
              update('lineIds', [...selected]);
            }} />, entry.date, entry.description, money(entry.debit), money(entry.credit)])} />
        </div>;
      }, payload: values => ({accountId: Number(bankId), statementDate, endingBalance: minor(values.endingBalance, true), lineIds: values.lineIds}),
      submitLabel: 'Complete reconciliation', success: 'Statement reconciled.'});
  }

  if (!register || !reconciliation) return <section className="admin-card"><CardHeading title="Banking" /><p className="admin-empty">Choose a banking account.</p></section>;
  const actions = <div className="admin-actions">
    {write && <><Action onClick={transfer} disabled={banks.length < 2}>Record transfer</Action>
      <Action style="primary" onClick={reconcile} disabled={reconciliation.history.some(item => item.statementDate >= reconciliation.statementDate)}>Reconcile statement</Action></>}
    <Action disabled={!register.entries.length} onClick={() => exportCsv('bank-register.csv', ['Date', 'Journal', 'Description', 'Inflow', 'Outflow', 'Cleared'],
      register.entries.map(entry => [entry.date, entry.journalId, entry.description, major(entry.debit), major(entry.credit), entry.reconciled ? 'Yes' : 'No']))}>Export page</Action>
  </div>;
  return <>
    <section className="admin-card"><CardHeading title="Banking period" action={actions} />
      <div className="accounting-toolbar"><label>Cash or bank account<select className="admin-input" value={bankId} onChange={event => chooseBank(event.target.value)}>
        {accounts.filter(account => account.banking).map(account => <option value={account.id} key={account.id}>{accountLabel(account)}</option>)}
      </select></label></div>
      <DateFilters filters={filters} apply={apply} today={today} />
      <div className="admin-section-padding"><Details fields={[[ 'Opening balance', money(register.opening)], ['Closing book balance', money(register.closing)]]} /></div>
    </section>
    <LedgerTable title="Bank register" pagination={pagination} columns={['Date', 'Description', 'Source', 'Inflow', 'Outflow', 'Statement status']}
      rows={register.entries.map(entry => [entry.id, entry.date, entry.description, title(entry.source), money(entry.debit), money(entry.credit), entry.reconciled ? 'Reconciled' : 'Unreconciled'])} />
    <LedgerTable title="Reconciliation history" columns={['Statement date', 'Beginning balance', 'Ending balance', 'Cleared entries']}
      rows={reconciliation.history.map(entry => [entry.id, entry.statementDate, money(entry.beginningBalance), money(entry.endingBalance), entry.entryCount])} />
  </>;
}
