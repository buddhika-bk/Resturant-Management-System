import {useEffect, useMemo, useState} from 'react';
import {Action, CardHeading, Modal, Status, Table} from './admin';
import {exportCsv} from './data';
import {major, minor} from './accounting-ui';
import {Icon} from './icons';

const tabs = [['food', 'Food menu', 'kitchen'], ['beverages', 'Beverages', 'serve']];
const qty = value => Number(value || 0).toLocaleString(undefined, {maximumFractionDigits: 3});
const statusLabel = {
  available: ['active', 'Available'], low: ['pending', 'Low stock'], unavailable: ['closed', 'Unavailable'],
  out: ['closed', 'Out of stock'], no_recipe: ['', 'No recipe'],
};
const skuFor = (name, prefix) => `${prefix}-${String(name || 'ITEM').toUpperCase().replace(/[^A-Z0-9]+/g, '').slice(0, 8) || 'ITEM'}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;

/** Shows menu items whose ingredients are running low. */
function IngredientAlerts({alerts, onOrder}) {
  if (!alerts.length) return null;
  return <section className="admin-card menu-alert" role="alert">
    <div className="menu-alert-heading"><Icon name="warning" size={20}/><div>
      <h2>Ingredients are low for {alerts.length} menu {alerts.length === 1 ? 'item' : 'items'}</h2>
      <p>The ingredients needed to make these items are low in stock. Reorder them before the items sell out.</p></div>
      {onOrder && <Action style="primary" onClick={onOrder}>Order ingredients</Action>}</div>
    <ul className="menu-alert-list">{alerts.map(alert => <li key={alert.productId}>
      <strong>{alert.name}</strong><span className="admin-subtext">{alert.portions === 0 ? 'Cannot be made now' : `Can make ${alert.portions} more`}</span>
      <span className="menu-alert-ingredients">{alert.ingredients.map(item => <span key={item.ingredientId} className={`menu-chip ${item.level}`}>
        {item.name}: {qty(item.stock)} {item.unit} left{item.level === 'out' ? ' (out)' : ` (low at ${qty(item.lowStock)})`}</span>)}</span>
    </li>)}</ul>
  </section>;
}

/** Create or edit a food item, a bottled beverage, or a made-to-order drink. */
function MenuItemModal({item, mode, section, data, api, money, onClose, onSaved, recipesAllowed}) {
  const made = mode === 'made';
  const isNew = !item;
  const [values, setValues] = useState(() => ({
    name: item?.name || '', sku: item?.sku || '', category: item?.category || (section === 'food' ? 'Mains' : made ? 'Fresh juices' : 'Soft drinks'),
    price: item ? major(item.price) : '', cost: item?.cost != null ? major(item.cost) : '', unit: item?.unit || (made ? 'portion' : 'bottle'),
    lowStock: item?.lowStock ?? 6, stock: '', active: item?.active ?? true, kitchen: item?.kitchen ?? made,
    recipe: item?.recipe?.length ? item.recipe.map(line => ({key: crypto.randomUUID(), ingredientId: String(line.ingredientId), qty: String(line.qty)}))
      : made ? [{key: crypto.randomUUID(), ingredientId: '', qty: ''}] : [],
  }));
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const set = (name, value) => setValues(current => ({...current, [name]: value}));
  const ingredients = data.ingredients;
  const lineCost = line => {
    const ingredient = ingredients.find(entry => String(entry.id) === String(line.ingredientId));
    return ingredient && ingredient.cost != null ? Math.round(ingredient.cost * Number(line.qty || 0)) : 0;
  };
  const totalCost = made ? values.recipe.reduce((sum, line) => sum + lineCost(line), 0) : (() => { try { return minor(values.cost); } catch { return 0; } })();
  let price = 0;
  try { price = minor(values.price); } catch { price = 0; }
  const costPercent = price > 0 ? Math.round(totalCost * 1000 / price) / 10 : null;

  async function submit(event) {
    event.preventDefault();
    if (pending) return;
    setError('');
    try {
      const body = {name: values.name.trim(), category: values.category.trim() || 'Uncategorized', price: minor(values.price), active: Boolean(values.active),
        menuSection: section === 'food' ? 'food' : 'beverage', kitchen: Boolean(values.kitchen)};
      if (!body.name) throw new Error('Enter the item name.');
      if (isNew) {
        body.sku = values.sku.trim() || skuFor(values.name, section === 'food' ? 'FOOD' : 'BEV');
        body.type = made ? 'recipe' : 'product';
      }
      if (made) {
        const lines = values.recipe.filter(line => line.ingredientId);
        if (!lines.length) throw new Error('Add at least one ingredient and the amount used.');
        const ids = lines.map(line => line.ingredientId);
        if (new Set(ids).size !== ids.length) throw new Error('Each ingredient can be listed only once.');
        body.recipe = lines.map(line => {
          const amount = Number(line.qty);
          if (!(amount > 0)) throw new Error('Enter the amount used for each ingredient.');
          return {ingredientId: Number(line.ingredientId), qty: amount};
        });
        body.unit = 'portion';
      } else {
        body.unit = values.unit.trim() || 'pcs';
        body.cost = minor(values.cost);
        body.lowStock = Number(values.lowStock || 0);
        if (isNew && values.stock !== '') { body.stock = Number(values.stock); body.storeId = data.storeId; }
      }
      setPending(true);
      await api(isNew ? 'products' : `products/${item.id}`, {method: isNew ? 'POST' : 'PATCH', body});
      onSaved(isNew ? `${body.name} added to the ${section === 'food' ? 'food menu' : 'beverages menu'}.` : `${body.name} updated.`);
    } catch (failure) {
      setError(failure.message);
      setPending(false);
    }
  }

  const title = `${isNew ? 'Add' : 'Edit'} ${section === 'food' ? 'food item' : made ? 'made-to-order drink' : 'bottled beverage'}`;
  const description = made ? 'List each ingredient and the amount used for one portion. Every sale deducts these amounts from stock.'
    : 'Bottled or packed drinks are bought from suppliers. Receiving them under Suppliers adds the stock and updates the buy price.';
  return <Modal label={title} description={description} onClose={onClose} onSubmit={submit} submitLabel={isNew ? 'Add to menu' : 'Save changes'} pending={pending} error={error}>
    <div className="admin-form-grid">
      <label className="admin-field"><span>Name</span><input required maxLength={160} value={values.name} onChange={event => set('name', event.target.value)}/></label>
      <label className="admin-field"><span>Category</span><input required maxLength={100} value={values.category} onChange={event => set('category', event.target.value)}
        list="menu-categories"/></label>
      {isNew && <label className="admin-field"><span>Item code (SKU)</span><input maxLength={64} value={values.sku} placeholder="Created automatically" onChange={event => set('sku', event.target.value)}/></label>}
      <label className="admin-field"><span>Sell price</span><input type="number" min="0" step="0.01" required value={values.price} onChange={event => set('price', event.target.value)}/></label>
      {!made && <>
        <label className="admin-field"><span>Buy price (per {values.unit || 'unit'})</span><input type="number" min="0" step="0.01" required value={values.cost} onChange={event => set('cost', event.target.value)}/>
          <small>Updated automatically from goods received</small></label>
        <label className="admin-field"><span>Unit</span><input maxLength={16} required value={values.unit} onChange={event => set('unit', event.target.value)} placeholder="bottle, can, pcs"/></label>
        <label className="admin-field"><span>Low-stock alert at</span><input type="number" min="0" step="1" required value={values.lowStock} onChange={event => set('lowStock', event.target.value)}/></label>
        {isNew && <label className="admin-field"><span>Opening stock (optional)</span><input type="number" min="0" step="1" value={values.stock} onChange={event => set('stock', event.target.value)}/>
          <small>Or leave blank and receive it from a supplier</small></label>}
      </>}
      <label className="admin-field checkbox"><input type="checkbox" checked={values.kitchen} onChange={event => set('kitchen', event.target.checked)}/><span>Print on the KOT and show on the kitchen display</span></label>
      <label className="admin-field checkbox"><input type="checkbox" checked={values.active} onChange={event => set('active', event.target.checked)}/><span>Available for sale</span></label>
    </div>
    <datalist id="menu-categories">{[...new Set([...data.food, ...data.beverages].map(entry => entry.category))].map(category => <option key={category} value={category}/>)}</datalist>
    {made && (!recipesAllowed ? <div className="admin-notice error">Your plan does not include recipe-based stock. Upgrade to Growth or Enterprise to deduct ingredients.</div>
      : <div className="supplier-lines">
        <h3>Ingredients for one portion</h3>
        {!ingredients.length && <p className="admin-muted">No ingredients yet. Add raw materials under Products and tick “Ingredient”.</p>}
        {values.recipe.map((line, index) => {
          const ingredient = ingredients.find(entry => String(entry.id) === String(line.ingredientId));
          return <div className="supplier-line menu-recipe-line" key={line.key}>
            <label><span>Ingredient</span><select className="admin-input" required value={line.ingredientId}
              onChange={event => set('recipe', values.recipe.map((entry, position) => position === index ? {...entry, ingredientId: event.target.value} : entry))}>
              <option value="">Select an ingredient</option>
              {ingredients.map(entry => <option key={entry.id} value={entry.id}>{entry.name} ({entry.unit}){entry.level !== 'ok' ? ' · low stock' : ''}</option>)}</select></label>
            <label><span>Amount used{ingredient ? ` (${ingredient.unit})` : ''}</span><input className="admin-input" type="number" min="0.001" step="0.001" required value={line.qty}
              onChange={event => set('recipe', values.recipe.map((entry, position) => position === index ? {...entry, qty: event.target.value} : entry))}/></label>
            <span className="menu-recipe-meta">{ingredient ? <>{ingredient.cost != null && <>{money(ingredient.cost)} / {ingredient.unit}<br/></>}<span className={ingredient.level !== 'ok' ? 'coa-negative' : ''}>{qty(ingredient.stock)} {ingredient.unit} in stock</span></> : ''}</span>
            <span className="supplier-line-total">{money(lineCost(line))}</span>
            <button type="button" className="icon-button" aria-label={`Remove ingredient ${index + 1}`} disabled={values.recipe.length === 1}
              onClick={() => set('recipe', values.recipe.filter((_, position) => position !== index))}><Icon name="close" size={16}/></button>
          </div>;
        })}
        <div className="supplier-lines-footer"><Action onClick={() => set('recipe', [...values.recipe, {key: crypto.randomUUID(), ingredientId: '', qty: ''}])}><Icon name="plus" size={15}/> Add ingredient</Action></div>
      </div>)}
    {data.canSeeCost && <div className="menu-cost-summary">
      <div><span>{made ? 'Total ingredient cost' : 'Buy price'}</span><strong>{money(totalCost)}</strong></div>
      <div><span>Sell price</span><strong>{money(price)}</strong></div>
      <div><span>Profit per {made ? 'portion' : values.unit || 'unit'}</span><strong className={price - totalCost < 0 ? 'coa-negative' : ''}>{money(price - totalCost)}</strong></div>
      <div><span>Cost %</span><strong className={costPercent > 40 ? 'coa-negative' : ''}>{costPercent == null ? '—' : `${costPercent}%`}</strong></div>
    </div>}
  </Modal>;
}

export function MenuWorkspace({api, session, money, toast, go, hash, storeId}) {
  const [, requested] = (hash || '').split('/');
  const tab = tabs.find(([key]) => key === requested)?.[0] || 'food';
  const [data, setData] = useState(null);
  const [revision, setRevision] = useState(0);
  const [editing, setEditing] = useState(null);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const permissions = session.user.permissions || [];
  const can = permission => permissions.includes('*') || permissions.includes(permission);
  const write = can('catalogue.write');
  const recipesAllowed = session.business?.features?.recipes !== false;

  useEffect(() => {
    const controller = new AbortController();
    api(`menu${storeId ? `?storeId=${storeId}` : ''}`, {signal: controller.signal})
      .then(result => { if (!controller.signal.aborted) setData(result); })
      .catch(error => { if (!controller.signal.aborted) setData({error: error.message}); });
    return () => controller.abort();
  }, [api, storeId, revision]);

  useEffect(() => { setCategory(''); setQuery(''); }, [tab]);
  const items = data && !data.error ? (tab === 'food' ? data.food : data.beverages) : [];
  const categories = useMemo(() => [...new Set(items.map(item => item.category))].sort(), [items]);
  const rows = items.filter(item => (!category || item.category === category)
    && [item.name, item.sku, item.category].some(value => String(value || '').toLowerCase().includes(query.trim().toLowerCase())));
  const suppliersAllowed = session.business?.features?.suppliers !== false;
  const orderIngredients = suppliersAllowed && can('suppliers.read') ? () => go('suppliers/reorder') : null;

  return <div className="admin-page accounting-workspace">
    <header className="admin-heading"><div><h1>Menu</h1><p>{session.business.name} · food and beverages with recipe costs and live stock</p></div>
      {write && data && !data.error && <div className="admin-actions">{tab === 'food'
        ? <Action style="primary" onClick={() => setEditing({mode: recipesAllowed ? 'made' : 'stocked', section: 'food'})}>Add food item</Action>
        : <>{recipesAllowed && <Action onClick={() => setEditing({mode: 'made', section: 'beverage'})}>Add made-to-order drink</Action>}
          <Action style="primary" onClick={() => setEditing({mode: 'stocked', section: 'beverage'})}>Add bottled beverage</Action></>}</div>}</header>
    <nav className="accounting-tabs" aria-label="Menu sections">{tabs.map(([key, label, icon]) => <a key={key} className="accounting-tab" href={`#menu/${key}`} aria-current={tab === key ? 'page' : undefined}
      onClick={event => { event.preventDefault(); go(`menu/${key}`); }}><Icon name={icon} size={16}/>{label}{data?.[key]?.length != null && <span className="menu-tab-count">{data[key].length}</span>}</a>)}</nav>
    {data?.error ? <section className="admin-card admin-section-padding"><div className="admin-notice error" role="alert">{data.error}</div><Action onClick={() => setRevision(value => value + 1)}>Retry</Action></section>
      : !data ? <div className="admin-card admin-empty" role="status" data-page-loading>Loading the menu…</div>
      : <>
        <IngredientAlerts alerts={data.alerts.filter(alert => alert.section === (tab === 'food' ? 'food' : 'beverage'))} onOrder={orderIngredients}/>
        {tab === 'food' ? <FoodSummary items={data.food} money={money} canSeeCost={data.canSeeCost}/> : <BeverageSummary items={data.beverages} money={money} canSeeCost={data.canSeeCost}/>}
        <section className="admin-card">
          <CardHeading title={tab === 'food' ? 'Food menu' : 'Beverages'} action={<Action disabled={!items.length} onClick={() => exportMenu(tab, items)}>Export CSV</Action>}>
            {tab === 'food' ? 'Each sale deducts the listed ingredient amounts from stock. Cost is the total of the ingredients for one portion.'
              : 'Bottled drinks take their stock and buy price from goods received from suppliers. Made-to-order drinks use their recipe.'}</CardHeading>
          <div className="accounting-toolbar">
            <input className="admin-input" aria-label="Search the menu" placeholder="Search name, code or category" value={query} onChange={event => setQuery(event.target.value)}/>
            <select className="admin-input" aria-label="Category" value={category} onChange={event => setCategory(event.target.value)}>
              <option value="">All categories</option>{categories.map(entry => <option key={entry} value={entry}>{entry}</option>)}</select>
          </div>
          {tab === 'food' ? <FoodTable rows={rows} money={money} canSeeCost={data.canSeeCost} write={write} onEdit={item => setEditing({item, mode: item.kind, section: 'food'})}/>
            : <BeverageTable rows={rows} money={money} canSeeCost={data.canSeeCost} write={write} onEdit={item => setEditing({item, mode: item.kind, section: 'beverage'})}
              onRestock={suppliersAllowed && can('suppliers.write') ? () => go('suppliers/receipts') : null}/>}
        </section>
      </>}
    {editing && <MenuItemModal {...editing} data={data} api={api} money={money} recipesAllowed={recipesAllowed}
      onClose={() => setEditing(null)} onSaved={message => { setEditing(null); setRevision(value => value + 1); toast(message); }}/>}
  </div>;
}

function exportMenu(tab, items) {
  if (tab === 'food') {
    exportCsv('food-menu.csv', ['Code', 'Item', 'Category', 'Ingredients', 'Food cost', 'Sell price', 'Profit', 'Cost %', 'Can make', 'Sold (30 days)', 'Status'],
      items.map(item => [item.sku, item.name, item.category, (item.recipe || []).map(line => `${line.qty} ${line.unit} ${line.name}`).join('; '),
        item.cost != null ? major(item.cost) : '', major(item.price), item.margin != null ? major(item.margin) : '', item.costPercent ?? '', item.portions ?? item.stock, item.sold30, item.status]));
  } else {
    exportCsv('beverages.csv', ['Code', 'Item', 'Category', 'Type', 'Buy price', 'Last purchase', 'Supplier', 'Sell price', 'Profit', 'Stock', 'Low-stock level', 'Sold (30 days)', 'Status'],
      items.map(item => [item.sku, item.name, item.category, item.kind === 'made' ? 'Made to order' : 'Bottled', item.cost != null ? major(item.cost) : '',
        item.lastPurchase ? `${major(item.lastPurchase.unitCost)} on ${item.lastPurchase.date}` : '', item.lastPurchase?.supplier || '', major(item.price),
        item.margin != null ? major(item.margin) : '', item.kind === 'made' ? item.portions : item.stock, item.lowStock ?? '', item.sold30, item.status]));
  }
}

function FoodSummary({items, money, canSeeCost}) {
  const active = items.filter(item => item.active);
  const priced = active.filter(item => item.costPercent != null);
  return <div className="admin-grid accounting-summary">
    <article className="admin-metric"><span>Food items</span><strong>{active.length}</strong><p className="admin-muted">{items.length - active.length} hidden from sale</p></article>
    <article className="admin-metric"><span>Available now</span><strong>{active.filter(item => item.status === 'available' || item.status === 'low').length}</strong><p className="admin-muted">Enough ingredients for at least one portion</p></article>
    <article className="admin-metric"><span>Low ingredients</span><strong className={active.some(item => item.status !== 'available') ? 'coa-negative' : ''}>{active.filter(item => ['low', 'unavailable'].includes(item.status)).length}</strong><p className="admin-muted">Items that will sell out soon</p></article>
    {canSeeCost && <article className="admin-metric"><span>Average food cost</span><strong>{priced.length ? `${Math.round(priced.reduce((sum, item) => sum + item.costPercent, 0) / priced.length)}%` : '—'}</strong>
      <p className="admin-muted">Ingredient cost as a share of the price · {money(active.reduce((sum, item) => sum + (item.margin || 0), 0) / Math.max(active.length, 1))} average profit</p></article>}
  </div>;
}

function BeverageSummary({items, money, canSeeCost}) {
  const bottled = items.filter(item => item.kind === 'stocked');
  return <div className="admin-grid accounting-summary">
    <article className="admin-metric"><span>Beverages</span><strong>{items.length}</strong><p className="admin-muted">{bottled.length} bottled · {items.length - bottled.length} made to order</p></article>
    {canSeeCost && <article className="admin-metric"><span>Stock value</span><strong>{money(bottled.reduce((sum, item) => sum + (item.stockValue || 0), 0))}</strong><p className="admin-muted">Bottled stock at buy price</p></article>}
    <article className="admin-metric"><span>Low or out of stock</span><strong className={items.some(item => ['low', 'out', 'unavailable'].includes(item.status)) ? 'coa-negative' : ''}>{items.filter(item => ['low', 'out', 'unavailable'].includes(item.status)).length}</strong><p className="admin-muted">Reorder from suppliers</p></article>
    <article className="admin-metric"><span>Sold, last 30 days</span><strong>{qty(items.reduce((sum, item) => sum + item.sold30, 0))}</strong><p className="admin-muted">Bottles, cans and drinks</p></article>
  </div>;
}

function Ingredients({recipe}) {
  if (!recipe?.length) return <span className="admin-muted">No ingredients</span>;
  return <span className="menu-ingredients">{recipe.map(line => <span key={line.ingredientId} className={`menu-chip ${line.level}`} title={`${qty(line.stock)} ${line.unit} in stock`}>
    {qty(line.qty)} {line.unit} {line.name}</span>)}</span>;
}

function FoodTable({rows, money, canSeeCost, write, onEdit}) {
  return <Table label="Food menu" columns={['Item', 'Ingredients and amount used (per portion)', ...(canSeeCost ? ['Food cost'] : []), 'Sell price', ...(canSeeCost ? ['Profit'] : []), 'Can make', 'Sold (30 days)', 'Status', '']}
    empty="No food items yet. Add one with its ingredients."
    rows={rows.map(item => [item.id, <><strong>{item.name}</strong><span className="admin-subtext">{item.category} · {item.sku}</span></>,
      item.kind === 'made' ? <Ingredients recipe={item.recipe}/> : <span className="admin-muted">Ready-made · {qty(item.stock)} {item.unit} in stock</span>,
      ...(canSeeCost ? [<strong>{money(item.cost)}</strong>] : []), money(item.price),
      ...(canSeeCost ? [<>{money(item.margin)}{item.costPercent != null && <span className={`admin-subtext ${item.costPercent > 40 ? 'coa-negative' : ''}`}>Cost {item.costPercent}%</span>}</>] : []),
      item.kind === 'made' ? (item.portions == null ? '—' : `${item.portions} portions`) : `${qty(item.stock)} ${item.unit}`, qty(item.sold30),
      <Status value={statusLabel[item.status]?.[0]} label={item.active ? statusLabel[item.status]?.[1] : 'Hidden'}/>,
      write && <Action style="text" onClick={() => onEdit(item)}>Edit</Action>])}/>;
}

function BeverageTable({rows, money, canSeeCost, write, onEdit, onRestock}) {
  return <Table label="Beverages" columns={['Beverage', ...(canSeeCost ? ['Buy price', 'Last purchase'] : []), 'Sell price', ...(canSeeCost ? ['Profit'] : []), 'Stock', 'Low-stock level', 'Sold (30 days)', 'Status', '']}
    empty="No beverages yet. Add bottled drinks or made-to-order drinks."
    rows={rows.map(item => [item.id, <><strong>{item.name}</strong><span className="admin-subtext">{item.category} · {item.kind === 'made' ? 'Made to order' : 'Bottled / packed'}</span>
      {item.kind === 'made' && <Ingredients recipe={item.recipe}/>}</>,
      ...(canSeeCost ? [<strong>{money(item.cost)}</strong>, item.lastPurchase ? <>{money(item.lastPurchase.unitCost)}<span className="admin-subtext">{item.lastPurchase.supplier} · {item.lastPurchase.date}</span></> : <span className="admin-muted">{item.kind === 'made' ? 'Recipe cost' : 'Not received yet'}</span>] : []),
      money(item.price), ...(canSeeCost ? [<>{money(item.margin)}{item.costPercent != null && <span className="admin-subtext">Cost {item.costPercent}%</span>}</>] : []),
      item.kind === 'made' ? (item.portions == null ? '—' : `Can make ${item.portions}`) : <strong className={item.status !== 'available' ? 'coa-negative' : ''}>{qty(item.stock)} {item.unit}</strong>,
      item.kind === 'made' ? '—' : `${qty(item.lowStock)} ${item.unit}`, qty(item.sold30),
      <Status value={statusLabel[item.status]?.[0]} label={item.active ? statusLabel[item.status]?.[1] : 'Hidden'}/>,
      <div className="admin-actions">{write && <Action style="text" onClick={() => onEdit(item)}>Edit</Action>}
        {onRestock && item.kind === 'stocked' && item.status !== 'available' && <Action style="text" onClick={onRestock}>Restock</Action>}</div>])}/>;
}
