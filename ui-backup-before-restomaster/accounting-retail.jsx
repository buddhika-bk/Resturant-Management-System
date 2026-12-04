import {useState} from 'react';
import {Action, Field, Table} from './admin';
import {choose, major, minor} from './accounting-ui';

export const paymentLabels = {cash: 'Cash', card: 'Card', bank_transfer: 'Bank transfer', credit: 'Credit'};
const paymentChoices = Object.entries(paymentLabels).map(([value, label]) => ({value, label}));

export function RetailPaymentFields({values, update, quote = false, receipt = false, depositChoices = []}) {
  const method = values.paymentMethod;
  const options = receipt ? paymentChoices.filter(choice => choice.value !== 'credit') : paymentChoices;
  const help = quote ? 'Shown on the quotation for the customer.'
    : method === 'credit' ? 'The amount stays due on the customer’s account.'
      : receipt ? undefined : 'The full payment is recorded when you save.';
  return <div className="admin-form-grid accounting-payment-fields">
    <Field field={{label: quote ? 'Preferred payment method' : 'Payment method', type: 'select', options, help, required: true}}
      value={method} onChange={value => update('paymentMethod', value)} />
    {receipt && method === 'bank_transfer' && depositChoices.length > 0 && <Field field={{label: 'Deposit to', type: 'select',
      options: [{value: '', label: 'Default bank account'}, ...depositChoices]}}
      value={values.bankAccountId} onChange={value => update('bankAccountId', value)} />}
    {!quote && method !== 'credit' && <Field field={{label: 'Payment reference', maxLength: 120}}
      value={values.paymentReference} onChange={value => update('paymentReference', value)} />}
  </div>;
}

export function retailPayment(values) {
  return {paymentMethod: values.paymentMethod, paymentReference: values.paymentMethod === 'credit' ? null : values.paymentReference?.trim() || null};
}

export const newProductLine = () => ({key: crypto.randomUUID(), productId: '', quantity: '1', unitPrice: '', discount: '', warranty: ''});

const inputMinor = value => minor(String(value ?? '').replace(/^\./, '0.'));
const lineGross = (price, quantity) => Math.floor((price * Math.round(quantity * 1000) + 500) / 1000);

export function retailLines(lines) {
  return lines.map((line, index) => {
    const unitPrice = inputMinor(line.unitPrice);
    const discount = inputMinor(line.discount);
    const quantity = Number(line.quantity);
    if (discount > lineGross(unitPrice, quantity)) throw new Error(`Discount for product ${index + 1} exceeds its line amount.`);
    return {productId: Number(line.productId), quantity, unitPrice, discount, warranty: line.warranty.trim() || null};
  });
}

function preview(line, product) {
  if (!product) return {gross: 0, discount: 0, tax: 0, total: 0};
  const gross = lineGross(Math.round(Number(line.unitPrice) * 100), Number(line.quantity));
  const discount = Math.min(gross, Math.round(Number(line.discount) * 100));
  const tax = Math.round((gross - discount) * product.taxBps / 10000);
  return {gross, discount, tax, total: gross - discount + tax};
}

export function RetailLineInputs({lines, onChange, products, money}) {
  const [search, setSearch] = useState('');
  const query = search.trim().toLowerCase();
  const productById = new Map(products.map(product => [String(product.id), product]));
  const filtered = products.filter(product => [product.name, product.sku].some(value => value?.toLowerCase().includes(query)));
  const amounts = lines.map(line => preview(line, productById.get(line.productId)));
  const totals = amounts.reduce((sum, item) => ({gross: sum.gross + item.gross, discount: sum.discount + item.discount,
    tax: sum.tax + item.tax, total: sum.total + item.total}), {gross: 0, discount: 0, tax: 0, total: 0});
  const update = (key, changes) => onChange(lines.map(line => line.key === key ? {...line, ...changes} : line));
  const productOptions = available => available.map(product => ({value: product.id, label: `${product.name} · ${product.sku}`}));

  return <section className="accounting-line-editor" aria-label="Items and charges">
    <div className="accounting-retail-heading">
      <h3>Items and charges</h3>
      <Field field={{label: 'Find products by name or SKU', type: 'search'}} value={search} onChange={setSearch} />
    </div>
    {lines.map((line, index) => {
      const product = productById.get(line.productId);
      const available = product && !filtered.includes(product) ? [product, ...filtered] : filtered;
      const number = index + 1;
      return <div className="accounting-form-line accounting-retail-line" key={line.key}>
        <Field field={{...choose('productId', `Product ${number}`, productOptions(available)), wide: true,
          help: available.length === 0 ? 'No products match your search.' : undefined}}
          value={line.productId} onChange={productId => update(line.key, {productId, unitPrice: productId ? major(productById.get(productId).price) : '', discount: ''})} />
        <Field field={{label: `Quantity ${number}`, type: 'number', min: .001, step: .001, max: 10000, required: true}}
          value={line.quantity} onChange={quantity => update(line.key, {quantity})} />
        <Field field={{label: `Unit price ${number}`, type: 'number', min: 0, max: 10000000, step: .01, required: true}}
          value={line.unitPrice} onChange={unitPrice => update(line.key, {unitPrice})} />
        <Field field={{label: `Discount ${number}`, type: 'number', min: 0, max: amounts[index].gross / 100, step: .01, help: 'Amount for this line'}}
          value={line.discount} onChange={discount => update(line.key, {discount})} />
        <Field field={{label: `Warranty ${number}`, maxLength: 160}}
          value={line.warranty} onChange={warranty => update(line.key, {warranty})} />
        {product && <p className="admin-muted accounting-retail-line-total">Tax {money(amounts[index].tax)} · Line total <strong>{money(amounts[index].total)}</strong></p>}
        {lines.length > 1 && <Action style="text" aria-label={`Remove line ${number}`} onClick={() => onChange(lines.filter(item => item.key !== line.key))}>Remove</Action>}
      </div>;
    })}
    <Action disabled={lines.length >= 100} onClick={() => onChange([...lines, newProductLine()])}>Add product</Action>
    <dl className="accounting-retail-totals">
      <div><dt>Subtotal</dt><dd>{money(totals.gross)}</dd></div>
      <div><dt>Discount</dt><dd>{money(totals.discount)}</dd></div>
      <div><dt>Tax</dt><dd>{money(totals.tax)}</dd></div>
      <div><dt>Total</dt><dd aria-live="polite">{money(totals.total)}</dd></div>
    </dl>
  </section>;
}

export function RetailLineTable({lines, format}) {
  const quantityFormat = new Intl.NumberFormat('en-LK', {maximumFractionDigits: 3});
  return <div className="accounting-retail-table"><Table label="Document lines"
    columns={['Product', 'Qty', 'Unit price', 'Discount', 'Warranty', 'Tax', 'Amount']}
    rows={lines.map(line => [line.id, <><strong>{line.productName || line.description}</strong>{line.sku && <span className="admin-subtext">{line.sku}</span>}
      {line.productName && line.description && line.description !== line.productName && <div className="admin-subtext">{line.description}</div>}</>,
      line.quantity == null ? '—' : quantityFormat.format(line.quantity), line.unitPrice == null ? '—' : format(line.unitPrice),
      line.discount == null ? '—' : format(line.discount), line.warranty || '—', format(line.taxAmount), format(line.amount + line.taxAmount)])} />
  </div>;
}
