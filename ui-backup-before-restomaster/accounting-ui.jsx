import {useRef, useState} from 'react';
import {Action, CardHeading, Field, Modal, Table} from './admin';

export const accountTypes = ['asset', 'liability', 'equity', 'income', 'expense'];
export const title = value => String(value).replaceAll('_', ' ').replace(/^./, letter => letter.toUpperCase());
export const accountLabel = account => `${account.code} · ${account.name}`;
export const accountChoices = accounts => accounts.map(account => ({value: account.id, label: accountLabel(account)}));
export const bankAccounts = accounts => accounts.filter(account => account.banking && account.active);
export const required = (name, label, options = {}) => ({name, label, required: true, ...options});
export const optional = (name, label, options = {}) => ({name, label, ...options});
export const choose = (name, label, options, compulsory = true) => ({name, label, type: 'select', required: compulsory,
  options: [{value: '', label: compulsory ? 'Select an option' : 'None'}, ...options]});

export function minor(value, allowNegative = false) {
  const amount = String(value ?? '').trim();
  if (!amount) return 0;
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(amount);
  if (!match || (!allowNegative && match[1])) throw new Error('Enter an amount with no more than two decimal places.');
  const result = (Number(match[2]) * 100 + Number((match[3] || '').padEnd(2, '0'))) * (match[1] ? -1 : 1);
  if (!Number.isSafeInteger(result)) throw new Error('The amount is too large.');
  return result;
}

export const major = value => (Number(value || 0) / 100).toFixed(2);

export function AccountingForm({model, api, onClose, onSaved}) {
  const [values, setValues] = useState(model.values || {});
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const command = useRef(null);
  const update = (name, value) => setValues(current => ({...current, [name]: value}));

  async function submit(event) {
    event.preventDefault();
    if (pending) return;
    setError('');
    setPending(true);
    try {
      const body = model.payload(values);
      const digest = JSON.stringify(body);
      if (command.current?.digest !== digest) command.current = {digest, key: crypto.randomUUID()};
      const result = await api(`accounting/${model.path}`, {method: model.method || 'POST', body, headers: {'Idempotency-Key': command.current.key}});
      onSaved(model, result);
    } catch (failure) {
      setError(failure.message);
      setPending(false);
    }
  }

  return <Modal label={model.title} description={model.description} onClose={onClose} onSubmit={submit}
    submitLabel={model.submitLabel} pending={pending} error={error}>
    <div className="admin-form-grid">
      {model.fields.map(field => <Field key={field.name} field={field} value={values[field.name]} onChange={value => update(field.name, value)} />)}
    </div>
    {model.body?.(values, update)}
  </Modal>;
}

export function LedgerTable({title: label, description, action, columns, rows, pagination}) {
  return <section className="admin-card">
    <CardHeading title={label} action={action}>{description}</CardHeading>
    <Table label={label} columns={columns} rows={rows} />
    {pagination && <div className="accounting-pagination">
      <Action disabled={pagination.page === 1} onClick={() => pagination.change(pagination.page - 1)}>Previous</Action>
      <span aria-live="polite">Page {pagination.page}</span>
      <Action disabled={!pagination.more} onClick={() => pagination.change(pagination.page + 1)}>Next</Action>
    </div>}
  </section>;
}

export function LineInputs({lines, onChange, accounts, journal = false}) {
  const update = (index, key, value) => onChange(lines.map((line, position) => position === index ? {...line, [key]: value} : line));
  const description = index => `${journal ? 'Memo' : 'Description'} ${index + 1}`;
  function field(index, key, label, settings = {}) {
    return <Field field={{label: `${label} ${index + 1}`, type: 'number', min: 0, step: .01, ...settings}}
      value={lines[index][key]} onChange={value => update(index, key, value)} />;
  }
  const minimum = journal ? 2 : 1;
  return <div className="accounting-line-editor">
    <h3>{journal ? 'Journal lines' : 'Items and charges'}</h3>
    {lines.map((line, index) => <div className="accounting-form-line" key={line.key}>
      <Field field={choose('accountId', `Account ${index + 1}`, accountChoices(accounts))} value={line.accountId}
        onChange={value => update(index, 'accountId', value)} />
      <Field field={{label: description(index), required: !journal, maxLength: 250}} value={line.memo}
        onChange={value => update(index, 'memo', value)} />
      {journal ? <>{field(index, 'debit', 'Debit')}{field(index, 'credit', 'Credit')}</>
        : <>{field(index, 'amount', 'Amount', {required: true, min: .01})}{field(index, 'tax', 'Tax')}</>}
      {lines.length > minimum && <Action style="text" aria-label={`Remove line ${index + 1}`} onClick={() => onChange(lines.filter((_, position) => position !== index))}>Remove</Action>}
    </div>)}
    <Action disabled={lines.length >= 100} onClick={() => onChange([...lines, newLine()])}>Add line</Action>
  </div>;
}

export const newLine = (accountId = '') => ({key: crypto.randomUUID(), accountId, memo: ''});
