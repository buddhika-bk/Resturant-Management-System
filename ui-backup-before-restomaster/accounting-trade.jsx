import {useEffect, useState} from 'react';
import {Action, Details, Modal, Status, Table} from './admin';
import {newProductLine, paymentLabels, RetailLineInputs, RetailLineTable, RetailPaymentFields, retailLines, retailPayment} from './accounting-retail';
import {accountChoices, bankAccounts, choose, LedgerTable, LineInputs, major, minor, newLine, optional, required, title} from './accounting-ui';

export const documentMenus = {
  invoices: ['invoice', 'Customer invoices', 'New invoice'],
  bills: ['bill', 'Supplier bills', 'Enter bill'],
  expenses: ['expense', 'Expenses', 'Record expense'],
  quotations: ['estimate', 'Quotations', 'New quotation'],
  purchases: ['purchase_order', 'Purchase orders', 'New purchase order'],
};
const contactChoices = contacts => contacts.map(contact => ({value: contact.id, label: contact.name}));
const postingDate = (label, max) => required('date', label, {type: 'date', max});
const reasonField = required('reason', 'Reason', {type: 'textarea', wide: true, maxLength: 250});

function DocumentPdfAction({detail, business}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  async function download() {
    setPending(true);
    setError('');
    try {
      const {downloadAccountingPdf} = await import('./accounting-pdf');
      await downloadAccountingPdf(detail, business);
    } catch {
      setError('Could not download the PDF. Please try again.');
    } finally {
      setPending(false);
    }
  }
  return <>
    <Action onClick={download} disabled={pending} aria-busy={pending}>{pending ? 'Preparing PDF…' : 'Download PDF'}</Action>
    {error && <p className="admin-notice error accounting-pdf-error" role="alert">{error}</p>}
  </>;
}

export function SuppliersPanel({suppliers, write, open}) {
  function edit(supplier) {
    open({title: supplier ? `Edit ${supplier.name}` : 'Add supplier', path: supplier ? `suppliers/${supplier.id}` : 'suppliers', method: supplier ? 'PATCH' : 'POST',
      values: {...supplier, active: supplier?.active ?? true}, fields: [required('name', 'Supplier name', {maxLength: 160}),
        optional('email', 'Email', {type: 'email', maxLength: 254}), optional('phone', 'Phone', {maxLength: 40}),
        optional('address', 'Address', {type: 'textarea', wide: true, maxLength: 500}), optional('active', 'Active supplier', {type: 'checkbox', wide: true})],
      payload: input => ({name: input.name.trim(), email: input.email || null, phone: input.phone || null, address: input.address || null, active: input.active}),
      submitLabel: 'Save supplier', success: 'Supplier saved.'});
  }
  return <LedgerTable title="Suppliers" action={write && <Action style="primary" onClick={() => edit()}>Add supplier</Action>}
    columns={['Supplier', 'Email', 'Phone', 'Status', '']}
    rows={suppliers.map(supplier => [supplier.id, supplier.name, supplier.email || '—', supplier.phone || '—', <Status value={supplier.active ? 'active' : 'inactive'} />,
      write && <Action style="text" onClick={() => edit(supplier)}>Edit</Action>])} />;
}

export function DocumentList({area, documents, accounts, customers, suppliers, products, write, open, api, revision, money, today, business, pagination, documentId, onViewDocument, onCloseDocument}) {
  const [kind, label, createLabel] = documentMenus[area];
  const [localSelection, setLocalSelection] = useState(null);
  const [lookup, setLookup] = useState(null);
  const selected = documentId === undefined ? localSelection : documentId;
  const quote = kind === 'estimate';
  const receivable = kind === 'invoice' || quote;
  const dueLabel = quote ? 'Valid until' : 'Due date';
  const paymentLabel = quote ? 'Preferred payment method' : 'Payment method';
  const detail = lookup?.id === selected && lookup.kind === kind ? lookup.detail : null;
  const failure = lookup?.id === selected && lookup.kind === kind ? lookup.failure : null;
  const expense = kind === 'expense';
  const suppliersAvailable = suppliers.filter(supplier => supplier.active);
  const banks = bankAccounts(accounts);

  useEffect(() => {
    if (!selected) return;
    const controller = new AbortController();
    api(`accounting/documents/${selected}`, {signal: controller.signal}).then(result => {
      if (controller.signal.aborted) return;
      setLookup(result.kind === kind ? {id: selected, kind, detail: result} : {id: selected, kind, failure: 'Document not found.'});
    }).catch(error => { if (!controller.signal.aborted) setLookup({id: selected, kind, failure: error.message}); });
    return () => controller.abort();
  }, [selected, revision, api, kind]);

  function editNew() {
    const accountsForLines = accounts.filter(account => account.active && ['asset', 'expense'].includes(account.type) && !account.banking && account.code !== '1100');
    const startingLine = receivable ? newProductLine() : newLine(accountsForLines.find(account => account.code === '6000')?.id);
    open({title: createLabel, path: 'documents', values: {date: today, lines: [startingLine], paymentMethod: 'credit'},
      fields: [postingDate(quote ? 'Quotation date' : receivable ? 'Invoice date' : 'Document date', today), ...(!expense ? [optional('dueDate', dueLabel, {type: 'date'})] : []),
        receivable ? choose('customerId', 'Customer', contactChoices(customers)) : choose('supplierId', 'Supplier', contactChoices(suppliersAvailable), !expense),
        ...(expense ? [choose('bankAccountId', 'Paid from', accountChoices(banks))] : []),
        optional('reference', 'Reference', {maxLength: 120}), optional('memo', 'Notes', {type: 'textarea', wide: true, maxLength: 500})],
      body: (values, update) => receivable ? <>
        <RetailLineInputs lines={values.lines} onChange={lines => update('lines', lines)} products={products} money={money} />
        <RetailPaymentFields values={values} update={update} quote={quote} />
      </> : <LineInputs lines={values.lines} onChange={lines => update('lines', lines)} accounts={accountsForLines} />,
      payload: values => ({kind, date: values.date, dueDate: values.dueDate || null, customerId: Number(values.customerId) || null,
        supplierId: Number(values.supplierId) || null, bankAccountId: Number(values.bankAccountId) || null,
        reference: values.reference || null, memo: values.memo || null, ...(receivable && retailPayment(values)),
        lines: receivable ? retailLines(values.lines) : values.lines.map(line => ({
          accountId: Number(line.accountId), description: line.memo.trim(), amount: minor(line.amount), taxAmount: minor(line.tax),
        }))}), submitLabel: quote ? 'Save quotation' : receivable ? 'Save invoice' : 'Save document', success: result => `${result.number} created.`});
  }

  function pay(document) {
    const receipt = document.kind === 'invoice';
    const label = receipt ? 'Receive payment' : 'Pay bill';
    const depositChoices = accountChoices(banks.filter(account => !['1000', '1020'].includes(account.code)));
    open({title: `${label} · ${document.number}`, path: `documents/${document.id}/payments`,
      values: {date: today, amount: major(document.balance), paymentMethod: 'bank_transfer'}, fields: [postingDate('Payment date', today),
        required('amount', 'Payment amount', {type: 'number', min: .01, step: .01, max: document.balance / 100}),
        ...(!receipt ? [choose('bankAccountId', 'Paid from', accountChoices(banks)), optional('reference', 'Payment reference', {maxLength: 120})] : [])],
      body: receipt ? (values, update) => <RetailPaymentFields values={values} update={update} receipt depositChoices={depositChoices} /> : undefined,
      payload: values => ({date: values.date, amount: minor(values.amount), ...(receipt
        ? {paymentMethod: values.paymentMethod, reference: values.paymentReference?.trim() || null,
          ...(values.paymentMethod === 'bank_transfer' && values.bankAccountId && {bankAccountId: Number(values.bankAccountId)})}
        : {bankAccountId: Number(values.bankAccountId), reference: values.reference || null})}),
      submitLabel: 'Record payment', success: 'Payment recorded.'});
  }

  function amend(document, transaction, payment) {
    const settings = {
      void: ['Void document', 'void', 'Document voided.'],
      reverse: ['Reverse payment', `payments/${payment?.id}/reverse`, 'Payment reversed.'],
      convert: [document.kind === 'estimate' ? 'Convert to invoice' : 'Convert to bill', 'convert', 'Document converted.'],
    }[transaction];
    const retailConversion = transaction === 'convert' && quote;
    open({title: `${settings[0]} · ${document.number}`, path: `documents/${document.id}/${settings[1]}`,
      values: {date: today, ...(retailConversion && {paymentMethod: 'credit'})},
      fields: [postingDate('Effective date', today), transaction === 'convert' ? optional('dueDate', 'Due date', {type: 'date'}) : reasonField],
      body: retailConversion ? (values, update) => <RetailPaymentFields values={values} update={update} /> : undefined,
      payload: values => retailConversion ? {...values, ...retailPayment(values)} : values, submitLabel: settings[0], success: settings[2]});
  }

  function show(id) {
    setLookup(null);
    if (onViewDocument) onViewDocument(id);
    else setLocalSelection(id);
  }
  function close() {
    if (onCloseDocument) onCloseDocument();
    else setLocalSelection(null);
  }
  const format = amount => money(amount, detail?.currency);
  const canCreate = receivable ? customers.length > 0 && products.length > 0 : expense || suppliersAvailable.length > 0;
  const createHint = receivable ? (!customers.length ? 'Add a customer in Customers before creating a document.' : 'Add an active item in Products to start.')
    : 'Add an active supplier under Suppliers.';
  const totalDiscount = detail?.lines.reduce((sum, line) => sum + (line.discount || 0), 0) ?? 0;
  return <>
    <LedgerTable title={label} action={write && <Action style="primary" onClick={editNew} disabled={!canCreate}>{createLabel}</Action>}
      description={!canCreate && write ? createHint : undefined}
      pagination={pagination} columns={['Number', receivable ? 'Customer' : 'Supplier', 'Date', dueLabel, 'Total', ...(!quote ? ['Outstanding'] : []),
        ...(receivable ? [paymentLabel] : []), 'Status', '']}
      rows={documents.map(document => [document.id, document.number, document.contactName || '—', document.date, document.dueDate || '—',
        money(document.total, document.currency), ...(!quote ? [money(document.balance, document.currency)] : []),
        ...(receivable ? [paymentLabels[document.paymentMethod] || '—'] : []), <Status value={document.status} />,
        <Action style="text" onClick={() => show(document.id)}>View</Action>])} />
    {selected && <Modal label={detail?.number || 'Document details'} description={detail && `${quote ? 'Quotation' : title(detail.kind)} · ${business.name}`} onClose={close}>
      {failure && <p className="admin-notice error" role="alert">{failure}</p>}
      {!detail && !failure && <p role="status" className="admin-muted">Loading document…</p>}
      {detail && <>
        <div className="accounting-print-document admin-stack">
          <h3>{business.name} · {quote ? `Quotation ${detail.number}` : detail.number}</h3>
          <Details fields={[[receivable ? 'Customer' : 'Supplier', detail.contactName], ['Date', detail.date], [dueLabel, detail.dueDate],
            ...(detail.paymentMethod ? [[paymentLabel, paymentLabels[detail.paymentMethod]]] : []),
            ['Reference', detail.reference], ['Status', title(detail.status)], ['Notes', detail.memo]]} />
          {detail.lines.some(line => line.productId || line.productName) ? <RetailLineTable lines={detail.lines} format={format} />
            : <Table label="Document lines" columns={['Description', 'Amount', 'Tax']} rows={detail.lines.map(line => [line.id, line.description, format(line.amount), format(line.taxAmount)])} />}
          <Details fields={[[ 'Subtotal', format(detail.subtotal + totalDiscount)], ...(totalDiscount ? [['Discount', format(totalDiscount)]] : []),
            ['Tax', format(detail.tax)], ['Total', format(detail.total)], ...(!quote ? [['Outstanding', format(detail.balance)]] : [])]} />
        </div>
        {!quote && detail.payments.length > 0 && <Table label="Payments" columns={['Date', 'Amount', ...(receivable ? ['Payment method'] : []), 'Reference', 'Status', '']}
          rows={detail.payments.map(payment => [payment.id, payment.date, format(payment.amount), ...(receivable ? [paymentLabels[payment.paymentMethod] || '—'] : []),
            payment.reference || '—', payment.reversedDate ? `Reversed ${payment.reversedDate}` : 'Recorded',
            write && !payment.reversedDate && <Action style="text" onClick={() => amend(detail, 'reverse', payment)}>Reverse</Action>])} />}
        <div className="admin-actions accounting-document-actions">
          {receivable && <DocumentPdfAction key={detail.id} detail={detail} business={business} />}
          <Action onClick={() => window.print()}>{quote ? 'Print quotation' : 'Print document'}</Action>
          {!quote && write && detail.balance > 0 && <Action style="primary" onClick={() => pay(detail)}>{detail.kind === 'invoice' ? 'Receive payment' : 'Pay bill'}</Action>}
          {write && ['estimate', 'purchase_order'].includes(detail.kind) && detail.status === 'open' && <Action style="primary" onClick={() => amend(detail, 'convert')}>{detail.kind === 'estimate' ? 'Convert to invoice' : 'Convert to bill'}</Action>}
          {quote && detail.convertedToId && <a className="admin-button primary" href={`#invoices/${detail.convertedToId}`}>View invoice</a>}
          {write && !['void', 'converted'].includes(detail.status) && !detail.payments.some(payment => !payment.reversedDate) && <Action style="danger" onClick={() => amend(detail, 'void')}>Void document</Action>}
        </div>
      </>}
    </Modal>}
  </>;
}
