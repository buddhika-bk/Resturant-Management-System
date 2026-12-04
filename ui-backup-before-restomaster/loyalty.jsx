import {useEffect, useRef, useState} from 'react';
import {Action, CardHeading, Details, Field, Modal, Status, Table} from './admin';
import './loyalty.css';

function ProgramEditor({program, currency, api, onSaved, onClose}) {
  const [form, setForm] = useState({enabled: program.enabled, earnStep: program.earnStep / 100, redeemValue: program.redeemValue / 100});
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const attempt = useRef(null);
  const update = (key, value) => setForm(current => ({...current, [key]: value}));

  async function submit(event) {
    event.preventDefault();
    if (pending) return;
    const body = {enabled: form.enabled, earnStep: Math.round(form.earnStep * 100), redeemValue: Math.round(form.redeemValue * 100)};
    const identity = JSON.stringify(body);
    if (attempt.current?.identity !== identity) attempt.current = {identity, key: crypto.randomUUID()};
    setPending(true);
    setError('');
    try {
      const result = await api('loyalty', {method: 'PUT', body, headers: {'Idempotency-Key': attempt.current.key}});
      onSaved(result);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setPending(false);
    }
  }

  return <Modal label="Loyalty settings" onSubmit={submit} onClose={onClose} pending={pending} error={error} submitLabel="Save loyalty settings">
    <div className="admin-form-grid">
      <Field field={{label: 'Enable loyalty', type: 'checkbox', wide: true}} value={form.enabled} onChange={value => update('enabled', value)} />
      <Field field={{label: `Spend to earn 1 point (${currency})`, type: 'number', min: .01, max: 1000000000, step: .01, required: true}}
        value={form.earnStep} onChange={value => update('earnStep', value)} />
      <Field field={{label: `Discount per point (${currency})`, type: 'number', min: .01, max: Math.min(Number(form.earnStep), 10000000), step: .01, required: true}}
        value={form.redeemValue} onChange={value => update('redeemValue', value)} />
    </div>
  </Modal>;
}

export function LoyaltyWorkspace({api, session, money, toast}) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState('');
  const [search, setSearch] = useState('');
  const [activity, setActivity] = useState(null);
  const [editing, setEditing] = useState(false);
  const [revision, setRevision] = useState(0);
  const canEdit = !session.user.storeId && !session.device && (session.user.permissions || []).some(permission => ['*', 'settings.write'].includes(permission));

  useEffect(() => {
    const controller = new AbortController();
    const options = {signal: controller.signal};
    Promise.all([api('loyalty', options), api('customers', options)]).then(([program, customers]) => {
      if (!controller.signal.aborted) setData({program, customers});
    }).catch(failure => { if (!controller.signal.aborted) setError(failure.message); });
    return () => controller.abort();
  }, [api, revision]);

  useEffect(() => {
    if (!selected) return;
    const controller = new AbortController();
    api(`loyalty/customers/${selected}?history=1`, {signal: controller.signal}).then(result => {
      if (!controller.signal.aborted) setActivity({customer: selected, result});
    }).catch(failure => { if (!controller.signal.aborted) setActivity({customer: selected, error: failure.message}); });
    return () => controller.abort();
  }, [api, selected, revision]);

  const program = data?.program;
  const result = activity?.customer === selected ? activity.result : null;
  const activityError = activity?.customer === selected ? activity.error : null;
  const customers = (data?.customers || []).filter(customer => String(customer.id) === selected ||
    [customer.name, customer.email, customer.phone].some(value => value?.toLowerCase().includes(search.trim().toLowerCase())));
  const formatter = new Intl.DateTimeFormat('en-LK', {dateStyle: 'medium', timeStyle: 'short', timeZone: session.business.timezone});

  return <div className="admin-page">
    <header className="admin-heading"><div><h1>Customer loyalty</h1><p>Reward customers for purchases at the point of sale.</p></div>
      {canEdit && program && <Action onClick={() => setEditing(true)}>Loyalty settings</Action>}
    </header>
    {error && <div className="admin-notice error" role="alert">{error} <Action onClick={() => {setError('');setRevision(value => value + 1);}}>Retry</Action></div>}
    {!program && !error && <p className="admin-muted" role="status" data-page-loading>Loading loyalty program…</p>}
    {program && <>
      <section className="admin-card">
        <CardHeading title="Points program" action={<Status value={program.enabled ? 'active' : 'inactive'} />}>
          Customers earn points on the amount after discounts and before tax. Redeem points at checkout for a discount.
        </CardHeading>
        <div className="admin-card-footnote"><Details fields={[
          ['Spend to earn 1 point', money(program.earnStep)], ['Discount per point', money(program.redeemValue)],
        ]} /></div>
      </section>
      <section className="admin-card admin-section-padding admin-stack" aria-label="Customer points activity">
        <h2 className="admin-subheading">Customer points</h2>
        <div className="admin-form-grid">
          <Field field={{label: 'Find customer', type: 'search'}} value={search} onChange={setSearch} />
          <Field field={{label: 'Customer', type: 'select', options: [{value: '', label: 'Select customer'}, ...customers.map(customer => ({value: customer.id, label: customer.name}))]}}
            value={selected} onChange={id => {setSelected(id);setActivity(null);}} />
        </div>
        {selected && !result && !activityError && <p className="admin-muted" role="status">Loading points balance…</p>}
        {activityError && <div className="admin-notice error" role="alert">{activityError} <Action onClick={() => setRevision(value => value + 1)}>Retry</Action></div>}
        {result && <><Details fields={[
          ['Points balance', result.balance], ['Available discount', money(Math.max(0, result.balance) * program.redeemValue)],
        ]} />
          <Table label="Points history" columns={['Date', 'Receipt', 'Activity', 'Points change']}
            empty="This customer has no points activity yet." rows={result.history.map(entry => [entry.id, formatter.format(new Date(entry.createdAt)), entry.saleNumber,
              entry.type === 'refund' ? 'Refund' : 'Sale', entry.points > 0 ? `+${entry.points}` : String(entry.points)])} />
        </>}
      </section>
    </>}
    {editing && program && <ProgramEditor program={program} currency={session.business.currency} api={api} onClose={() => setEditing(false)}
      onSaved={updated => {setData(current => ({...current, program: updated}));setEditing(false);toast('Loyalty settings saved.');}} />}
  </div>;
}
