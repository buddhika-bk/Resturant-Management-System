import {useCallback,useEffect,useRef,useState} from 'react';
import {Dialog} from './dialog';
import {methodLabel, stockLevel} from './data';
import {ShopLogo} from './branding';
import {billHtml, kotHtml, orderTypeLabel, printTickets} from './print-tickets';
import './loyalty.css';

const inMinor = value => Math.round(Number(value) * 100);
const milli = value => Math.round(Number(value) * 1000);
const gross = (price,quantity) => Math.floor((price*milli(quantity)+500)/1000);
const sessionOpen = session => session.status === 'open' || session.status === 'active';
const drawerFor = (sessions, userId) => sessions.find(session=>sessionOpen(session) && session.userId===userId && session.deviceId==null);
const cashPath = storeId => `cash?storeId=${encodeURIComponent(storeId)}`;
const cataloguePath = storeId => `products?storeId=${encodeURIComponent(storeId)}`;
// Services and menu items without a recipe are unlimited; menu items with a recipe are limited by ingredient portions.
const unlimited = product => product.type==='service' || (product.type==='recipe' && product.stock==null);
const available = product => unlimited(product) ? Infinity : Number(product.stock || 0);
const tileNote = (product, level) => product.type==='service' ? 'Service' : product.type==='recipe'
  ? (product.stock==null ? 'Made to order' : product.stock > 0 ? `${product.stock} portions` : 'Ingredients out')
  : level==='In stock' ? `${product.stock} available` : level;

function RegisterLoyalty({loyalty, points, onChange, maximum, invalid, earned, money, pending}) {
  if (!loyalty) return null;
  const {balance, program} = loyalty;
  if (!program?.enabled) return (loyalty.error || Number(points) > 0) && <div className="cart-loyalty">
    <p role="status">Loyalty points are unavailable for this order.</p>
    {Number(points) > 0 && <button className="button secondary" type="button" onClick={()=>onChange('')}>Clear redemption</button>}
  </div>;
  return <div className="cart-loyalty">
    <p><strong>{Math.max(0, balance)} points available</strong> · 1 point = {money(program.redeemValue)}</p>
    {(maximum > 0 || points) && <label>Points to redeem<input type="number" className="admin-input" disabled={pending} value={points}
      min="0" max={maximum} step="1" onChange={event => onChange(event.target.value)} /></label>}
    {invalid ? <p role="alert">Enter up to {maximum} whole points for this order.</p> : earned > 0 && <p>This order earns {earned} {earned === 1 ? 'point' : 'points'}.</p>}
  </div>;
}

function useRegisterData(api,storeId,withProducts = true) {
  const [state,setState] = useState({products:[],cash:[],customers:[],loading:true,error:''});
  const [update,setUpdate] = useState(0);
  const load = useCallback(()=>setUpdate(value=>value+1),[]);
  useEffect(()=>{
    const controller = new AbortController();
    const options = {signal:controller.signal};
    Promise.all([api(cashPath(storeId),options),withProducts ? api(cataloguePath(storeId),options) : [],withProducts ? api('customers',options).catch(()=>[]) : []])
      .then(([cash,products,customers])=>{if(!controller.signal.aborted)setState({cash,products,customers,loading:false,error:''});})
      .catch(error=>{if(!controller.signal.aborted)setState(previous=>({...previous,loading:false,error:error.message}));});
    return()=>controller.abort();
  },[api,storeId,update,withProducts]);
  return {...state,load};
}

function Tender({items,totals,methods,money,error,busy,onClose,onSubmit,Icon,pending}) {
  const [split,setSplit] = useState(false);
  const [method,setMethod] = useState(methods[0]);
  const [amount,setAmount] = useState((totals.total/100).toFixed(2));
  const [amounts,setAmounts] = useState({});
  const [references,setReferences] = useState({});
  const payment = (key,value) => ({method:key,amount:inMinor(value), ...(references[key]?.trim() && {reference:references[key].trim()})});
  const payments = split ? methods.filter(key=>inMinor(amounts[key] || 0)>0).map(key=>payment(key,amounts[key])) : [payment(method,amount)];
  const paid = payments.reduce((sum,entry)=>sum+entry.amount,0);
  const cash = payments.find(entry=>entry.method==='cash')?.amount || 0;
  const sufficient = payments.length > 0 && paid >= totals.total && paid - cash <= totals.total && payments.every(entry=>entry.amount>=0);
  return <Dialog title={pending ? 'Pending checkout' : 'Take payment'} onClose={onClose}>
    <form className="stack-form" onSubmit={event=>{event.preventDefault();onSubmit(payments);}}>
      {pending ? <p className="notice">A previous payment is awaiting confirmation. Retry it to check the existing sale.</p> : <><div className="tender-summary"><span>{items.length} line{items.length===1?'':'s'} · Amount due</span><strong>{money(totals.total)}</strong></div>
      <div className="payment-options" aria-label="Payment method">{methods.map(key=><button className={`button secondary ${!split && key===method?'chosen':''}`} aria-pressed={!split && key===method} type="button" key={key} onClick={()=>{setMethod(key);setSplit(false);setAmount((totals.total/100).toFixed(2));}}><Icon name={key} size={17}/>{methodLabel[key]}</button>)}{methods.length > 1 && <button className={`button secondary ${split?'chosen':''}`} aria-pressed={split} type="button" onClick={()=>setSplit(true)}>Split payment</button>}</div>
      {split ? methods.map(key=><div className="two-fields" key={key}><label>{methodLabel[key]} amount<input type="number" min="0" step="0.01" placeholder="0.00" value={amounts[key] || ''} onChange={event=>setAmounts({...amounts,[key]:event.target.value})}/></label>{key!=='cash'&&<label>Reference<input maxLength="128" value={references[key]||''} onChange={event=>setReferences({...references,[key]:event.target.value})}/></label>}</div>) : <div className="two-fields"><label>{method==='cash'?'Cash received':'Payment amount'}<input type="number" min="0" required step="0.01" value={amount} onChange={event=>setAmount(event.target.value)} autoFocus/></label>{method!=='cash'&&<label>Reference<input maxLength="128" value={references[method]||''} onChange={event=>setReferences({...references,[method]:event.target.value})}/></label>}</div>}
      <div className="tender-balance"><span>{paid < totals.total ? 'Remaining' : 'Change'}</span><strong>{money(Math.abs(paid-totals.total))}</strong></div></>}
      {error && <p className="form-error" role="alert">{error}</p>}
      <button className="button primary" disabled={busy || (!pending && !sufficient)}><Icon name="check" size={18}/>{busy ? 'Confirming payment…' : pending?'Retry confirmation':'Complete sale'}</button>
    </form>
  </Dialog>;
}

function Receipt({sale,session,store,money,onClose,Icon}) {
  const business=session.business;
  const printed=useRef(false);
  const bill=()=>billHtml({sale,business,store,money});
  const kot=()=>sale.kitchenOrder ? kotHtml({order:sale.kitchenOrder,business,store}) : null;
  const printBoth=()=>printTickets([bill(),kot()].filter(Boolean),`${sale.number} bill and KOT`);
  useEffect(()=>{
    // Completing a sale prints the customer bill and, for kitchen items, the KOT in one job.
    if (printed.current || session.business.autoPrint===false) return;
    printed.current=true;
    printBoth();
  },[]); // eslint-disable-line react-hooks/exhaustive-deps
  return <Dialog title="Sale complete" onClose={onClose} className="receipt-dialog">
    <div className="receipt-sheet">
      {business.branding?.logo ? <ShopLogo business={business} className="shop-receipt-logo" decorative/> : <span className="receipt-mark"><Icon name="check" size={25}/></span>}
      <h3>{business.name}</h3><p>{store.name} · {sale.number}</p><small>{new Date(sale.createdAt).toLocaleString('en-LK',{timeZone:business.timezone})}</small>
      <p className="receipt-order">{orderTypeLabel[sale.orderType] || 'Takeaway'}{sale.tableLabel ? ` · Table ${sale.tableLabel}` : ''}{sale.kitchenOrder ? ` · ${sale.kitchenOrder.number} sent to kitchen` : ''}</p>
      <div className="receipt-lines">{(sale.items || []).map((item,index)=><div key={`${item.productId}:${index}`}><span>{item.qty} × {item.name}</span><strong>{money(item.total)}</strong></div>)}</div>
      {sale.loyaltyDiscount > 0 && <div className="receipt-row"><span>Loyalty discount</span><span>{money(sale.loyaltyDiscount)}</span></div>}
      <div className="receipt-total"><span>Total</span><strong>{money(sale.total)}</strong></div>
      {(sale.payments || []).map((entry,index)=><div className="receipt-row" key={index}><span>{methodLabel[entry.method] || entry.method}</span><span>{money(entry.amount)}</span></div>)}
      {!!sale.change && <div className="receipt-row"><span>Change</span><span>{money(sale.change)}</span></div>}
      {sale.loyaltyEarned > 0 && <div className="receipt-row"><span>Points earned</span><span>{sale.loyaltyEarned}</span></div>}
      {sale.loyaltyRedeemed > 0 && <div className="receipt-row"><span>Points redeemed</span><span>{sale.loyaltyRedeemed}</span></div>}
      {business.receiptFooter && <p>{business.receiptFooter}</p>}
    </div>
    <div className="dialog-actions receipt-print-actions">
      <button className="button secondary" onClick={printBoth}><Icon name="print" size={17}/> {sale.kitchenOrder ? 'Print bill & KOT' : 'Print bill'}</button>
      {sale.kitchenOrder && <><button className="button secondary" onClick={()=>printTickets([bill()],`${sale.number} bill`)}>Bill only</button>
        <button className="button secondary" onClick={()=>printTickets([kotHtml({order:sale.kitchenOrder,business,store,reprint:true})],`${sale.kitchenOrder.number}`)}><Icon name="kitchen" size={17}/> KOT only</button></>}
      <button className="button primary" onClick={onClose}>New order</button>
    </div>
  </Dialog>;
}

export function Register({api,store,storeId,session,money,toast,onSale,go,Icon}) {
  const {products,cash,customers,loading,error,load} = useRegisterData(api,storeId);
  const [query,setQuery] = useState('');
  const [category,setCategory] = useState('All items');
  const [cart,setCart] = useState([]);
  const [customer,setCustomer] = useState('');
  const [loyalty,setLoyalty] = useState(null);
  const [loyaltyRefresh,refreshLoyalty] = useState(0);
  const [points,setPoints] = useState('');
  const [orderType,setOrderType] = useState('dine_in');
  const [tableLabel,setTableLabel] = useState('');
  const [kitchenNote,setKitchenNote] = useState('');
  const [tender,setTender] = useState(false);
  const [receipt,setReceipt] = useState(null);
  const [busy,setBusy] = useState(false);
  const [paymentError,setPaymentError] = useState('');
  const pendingKey = `mintpos:checkout:${session.business.id}:${session.user.id}:${storeId}`;
  const [pending,setPending] = useState(()=>JSON.parse(sessionStorage.getItem(pendingKey)||'null'));
  const loyaltyEnabled = session.business.features?.loyalty;
  useEffect(()=>{
    if (!customer || !loyaltyEnabled) return;
    const controller = new AbortController();
    api(`loyalty/customers/${customer}`, {signal:controller.signal})
      .then(account=>{if (!controller.signal.aborted) setLoyalty({customer, ...account});})
      .catch(error=>{if (!controller.signal.aborted) setLoyalty({customer, error:error.message});});
    return ()=>controller.abort();
  },[api,customer,loyaltyEnabled,loyaltyRefresh]);
  const currentSession = drawerFor(cash,session.user.id);
  const entries = products.filter(product=>product.active!==false && product.active!==0 && !product.ingredient);
  const categories = ['All items', ...new Set(entries.map(item=>item.category || 'Uncategorized'))];
  const matches = entries.filter(item=>(category==='All items' || (item.category||'Uncategorized')===category) && [item.name,item.sku,item.barcode].some(value=>String(value||'').toLowerCase().includes(query.trim().toLowerCase())));
  const productLines = cart.map(entry=>{
    const product=entries.find(candidate=>candidate.id===entry.productId);
    if (!product) return null;
    const subtotal=gross(product.price,entry.qty);
    return {...entry,product,subtotal};
  }).filter(Boolean);
  const account = loyaltyEnabled && customer && loyalty?.customer===customer ? loyalty : null;
  const loyaltyProgram = account?.program?.enabled ? account.program : null;
  const netBeforeLoyalty = productLines.reduce((sum,item)=>sum+item.subtotal-item.discount,0);
  const maxPoints = loyaltyProgram ? Math.max(0, Math.min(account.balance, 1000000, Math.floor(netBeforeLoyalty / loyaltyProgram.redeemValue))) : 0;
  const requestedPoints = Number(points);
  const invalidPoints = !Number.isInteger(requestedPoints) || requestedPoints < 0 || requestedPoints > maxPoints;
  const redeemPoints = invalidPoints ? 0 : requestedPoints;
  const loyaltyDiscount = loyaltyProgram ? redeemPoints * loyaltyProgram.redeemValue : 0;
  const earnedPoints = loyaltyProgram ? Math.max(0, Math.floor((netBeforeLoyalty - loyaltyDiscount) / loyaltyProgram.earnStep)) : 0;
  let remainingDiscount = loyaltyDiscount;
  const items = productLines.map(item=>{
    const base=item.subtotal-item.discount;
    const loyaltyShare=Math.min(remainingDiscount,Math.max(0,base));
    remainingDiscount-=loyaltyShare;
    const net=base-loyaltyShare;
    const tax=Math.round(net*(item.product.taxBps ?? session.business.taxBps ?? 0)/10000);
    return {...item,tax,total:net+tax};
  });
  const totals=items.reduce((sum,item)=>({subtotal:sum.subtotal+item.subtotal,tax:sum.tax+item.tax,discount:sum.discount+item.discount,total:sum.total+item.total}),{subtotal:0,tax:0,discount:0,total:0});
  const methods=(session.business.paymentMethods || ['cash','card','bank']).filter(key=>Object.hasOwn(methodLabel,key));
  const searchRef=useRef(null);
  function add(product) {
    if (pending) return;
    const previous = cart.find(item=>item.productId===product.id);
    const limit = unlimited(product) ? Infinity : milli(product.stock)/1000;
    const next = Math.min((milli(previous?.qty || 0)+1000)/1000,limit);
    if (next <= (previous?.qty || 0)) {toast('No more units available at this store.','error');return;}
    setCart(previous ? cart.map(item=>item===previous?{...item,qty:next}:item) : [...cart,{productId:product.id,qty:next,discount:0}]);
  }
  function changeQty(item,next) {
    next = Math.max(0,milli(next)/1000);
    if (next > available(item.product)) return;
    setCart(entries=>next===0 ? entries.filter(entry=>entry.productId!==item.productId) : entries.map(entry=>entry.productId===item.productId ? {...entry,qty:next,discount:Math.min(entry.discount,gross(item.product.price,next))} : entry));
  }
  async function submit(payments) {
    if (busy) return;
    if (!pending && invalidPoints) {setPaymentError('Review the available loyalty points before completing payment.');return;}
    setBusy(true);setPaymentError('');
    const body = pending || {uuid:crypto.randomUUID(),storeId,...(customer&&{customerId:customers.find(entry=>String(entry.id)===customer)?.id}),
      ...(redeemPoints > 0 && {loyaltyPoints:redeemPoints}),items:items.map(({productId,qty,discount})=>({productId,qty,discount})),payments,
      orderType,...(orderType==='dine_in' && tableLabel.trim() && {tableLabel:tableLabel.trim()}),...(kitchenNote.trim() && {kitchenNote:kitchenNote.trim()})};
    sessionStorage.setItem(pendingKey,JSON.stringify(body));
    try {
      const sale = await api('sales',{method:'POST',body,headers:{'Idempotency-Key':body.uuid}});
      sessionStorage.removeItem(pendingKey);setPending(null);setCart([]);setCustomer('');setLoyalty(null);setPoints('');setTableLabel('');setKitchenNote('');setTender(false);setReceipt(sale);load();onSale();
    } catch(error) {
      if (!error.status || error.status === 408 || error.status >= 500) setPending(body);
      else {sessionStorage.removeItem(pendingKey);setPending(null);if (redeemPoints > 0) refreshLoyalty(value=>value+1);}
      setPaymentError(error.message);
    } finally {setBusy(false);}
  }
  return <><div className="page-intro"><div><h1>Point of sale</h1><p>{store.name}</p></div><button className="button secondary" onClick={()=>go('cash')}><Icon name="cash" size={18}/> Cash sessions</button></div>
    {error && <div className="notice danger" role="alert">{error}<button className="button secondary" onClick={load}>Retry</button></div>}
    {!loading && !error && !currentSession && <div className="notice warning"><Icon name="warning" size={18}/> Open a cash session to take payment.<button className="button secondary" onClick={()=>go('cash')}>Open cash session</button></div>}
    {pending && <div className="notice warning">Confirm the previous sale before starting another order.<button className="button secondary" onClick={()=>setTender(true)}>Review pending checkout</button></div>}
    <div className="register-grid"><section className="register-catalogue"><form className="search-field" onSubmit={event=>{event.preventDefault();const exact=matches.find(item=>[item.sku,item.barcode].some(value=>String(value||'').toLowerCase()===query.trim().toLowerCase())) || (matches.length===1?matches[0]:null);if(query.trim()&&exact){add(exact);setQuery('');}}}><Icon name="search" size={19}/><input ref={searchRef} aria-label="Search products" placeholder="Search by name, SKU, or barcode" value={query} onChange={event=>setQuery(event.target.value)}/><button className="icon-button" type="button" aria-label="Focus barcode input" onClick={()=>searchRef.current.focus()}><Icon name="barcode" size={22}/></button></form>
      <div className="category-list" aria-label="Categories">{categories.map(name=><button key={name} aria-pressed={name===category} className={`button ${name===category?'chosen':'secondary'}`} onClick={()=>setCategory(name)}>{name}</button>)}</div>
      {loading ? <p className="empty" data-page-loading>Loading catalogue…</p> : <div className="product-grid">{matches.map(product=><button className="card product-tile" key={product.id} onClick={()=>add(product)} disabled={!!pending || available(product)<=0}><span className={`product-art tint-${categories.indexOf(product.category || 'Uncategorized') % 4}`}><Icon name={product.type==='service'?'settings':product.type==='recipe'?'kitchen':'package'} size={33}/><span className="tile-add"><Icon name="plus" size={16}/></span></span><span className="product-tile-info"><small>{product.category || product.sku}</small><strong>{product.name}</strong><span>{money(product.price)} <em>{tileNote(product,stockLevel(product))}</em></span></span></button>)}</div>}
      {!loading && !matches.length && <p className="empty card">No matching products.</p>}
    </section><aside className="card cart"><div className="panel-heading"><div><h2>Current order</h2><p>{items.reduce((sum,item)=>sum+item.qty,0)} items</p></div><button className="button quiet" onClick={()=>setCart([])} disabled={!items.length || !!pending}>Clear</button></div>
    <label className="cart-customer"><Icon name="customers" size={17}/><select aria-label="Attach customer" value={customer} onChange={event=>{setCustomer(event.target.value);setLoyalty(null);setPoints('');}} disabled={!!pending}><option value="">Walk-in customer</option>{customers.map(entry=><option key={entry.id} value={entry.id}>{entry.name}</option>)}</select></label>
    <div className="order-meta" role="group" aria-label="Order details">
      <div className="order-type" aria-label="Order type">{Object.entries(orderTypeLabel).map(([key,label])=><button type="button" key={key} className={`button ${orderType===key?'chosen':'secondary'}`} aria-pressed={orderType===key} disabled={!!pending} onClick={()=>setOrderType(key)}>{label}</button>)}</div>
      <div className="order-fields">{orderType==='dine_in' && <label>Table<input className="admin-input" maxLength="40" placeholder="e.g. T4" value={tableLabel} disabled={!!pending} onChange={event=>setTableLabel(event.target.value)}/></label>}
        <label className="order-note">Kitchen note<input className="admin-input" maxLength="250" placeholder="e.g. less spicy, no onion" value={kitchenNote} disabled={!!pending} onChange={event=>setKitchenNote(event.target.value)}/></label></div>
    </div>
    <RegisterLoyalty loyalty={account} points={points} onChange={setPoints} maximum={maxPoints} invalid={invalidPoints} earned={earnedPoints} money={money} pending={!!pending}/>
    <div className="cart-lines">{items.map(item=><div className="cart-line" key={item.productId}><div><strong>{item.product.name}</strong><small>{money(item.product.price)} each</small></div><strong>{money(item.total)}</strong><div className="stepper"><button aria-label={`Decrease ${item.product.name} quantity`} onClick={()=>changeQty(item,item.qty-1)} disabled={!!pending}><Icon name="minus" size={14}/></button><input key={`${item.productId}:${item.qty}`} aria-label={`Quantity for ${item.product.name}`} type="number" step="0.001" min="0" defaultValue={item.qty} disabled={!!pending} onBlur={event=>{const entered=event.target.value;const maximum=unlimited(item.product)?1000000:item.product.stock;const next=entered!==''?Math.min(Number(entered),maximum):item.qty;event.target.value=next;changeQty(item,next);}}/><button aria-label={`Increase ${item.product.name} quantity`} onClick={()=>add(item.product)} disabled={!!pending || item.qty>=available(item.product)}><Icon name="plus" size={14}/></button></div><label className="discount-input">Discount<input key={`${item.productId}:${item.qty}`} aria-label={`Discount for ${item.product.name}`} type="number" min="0" max={item.subtotal/100} step="0.01" defaultValue={item.discount ? item.discount/100 : ''} placeholder="0.00" disabled={!!pending} onBlur={event=>{const discount=Math.max(0,Math.min(item.subtotal,inMinor(event.target.value)));event.target.value = discount ? (discount/100).toFixed(2) : '';setCart(entries=>entries.map(entry=>entry.productId===item.productId?{...entry,discount}:entry));}}/></label></div>)}{!items.length&&<div className="cart-empty"><span><Icon name="pos" size={26}/></span><strong>Your cart is empty</strong><small>Select a product to start an order.</small></div>}</div>
    <div className="cart-totals"><div><span>Subtotal</span><strong>{money(totals.subtotal)}</strong></div><div><span>Discount</span><strong>{money(totals.discount)}</strong></div>{loyaltyDiscount > 0 && <div><span>Loyalty discount</span><strong>{money(loyaltyDiscount)}</strong></div>}<div><span>Tax</span><strong>{money(totals.tax)}</strong></div><div className="cart-grand"><span>Total</span><strong>{money(totals.total)}</strong></div><button className="button primary" disabled={!pending && (!items.length || !currentSession || !methods.length || !!error || invalidPoints)} onClick={()=>{setPaymentError('');setTender(true);}}><Icon name="card" size={19}/> {pending ? 'Confirm previous sale' : 'Take payment'} <Icon name="right" size={16}/></button></div>
    </aside></div>
    {tender && <Tender items={items} totals={totals} methods={methods} money={money} error={paymentError} busy={busy} pending={pending} onSubmit={submit} onClose={()=>{if(!busy)setTender(false);}} Icon={Icon}/>}
    {receipt && <Receipt sale={receipt} session={session} store={store} money={money} Icon={Icon} onClose={()=>setReceipt(null)}/>}
  </>;
}

export function Cash({api,store,storeId,money,Icon,toast,go,session}) {
  const {cash,error,loading,load} = useRegisterData(api,storeId,false);
  const current = drawerFor(cash,session.user.id);
  const otherDrawers = cash.filter(item=>sessionOpen(item) && item.id!==current?.id);
  const [mode,setMode] = useState('');
  const [target,setTarget] = useState(null);
  const [saving,setSaving] = useState(false);
  const [failure,setFailure] = useState('');
  const requestKey=useRef(null);
  function open(next,drawer = current) {setFailure('');setTarget(drawer);setMode(next);}
  async function save(event) {
    event.preventDefault();
    if(saving)return;
    const form=new FormData(event.currentTarget);
    const amount=inMinor(form.get('amount'));
    const reason=String(form.get('reason') || '').trim();
    const action={open:['cash',{storeId,opening:amount}],in:[`cash/${target?.id}/movements`,{amount,reason}],out:[`cash/${target?.id}/movements`,{amount:-amount,reason}],close:[`cash/${target?.id}/close`,{counted:amount,reason}]}[mode];
    const identity=JSON.stringify(action);
    if (requestKey.current?.identity!==identity) requestKey.current={identity,key:crypto.randomUUID()};
    setSaving(true);setFailure('');
    try {await api(action[0],{method:'POST',body:action[1],headers:{'Idempotency-Key':requestKey.current.key}});requestKey.current=null;setMode('');load();toast(mode==='open'?'Cash session opened':mode==='close'?'Cash session closed':'Cash movement recorded');}
    catch(error){setFailure(error.message);} finally {setSaving(false);}
  }
  const title={open:'Open cash session',in:'Cash in',out:'Cash out',close:'Close cash session'}[mode];
  return <><div className="page-intro"><div><h1>Cash sessions</h1><p>Manage the cash drawer at {store.name}.</p></div><button className="button secondary" onClick={()=>go('pos')}><Icon name="pos" size={17}/> Point of sale</button></div>
    {error && <div className="notice danger" role="alert">{error}<button className="button secondary" onClick={load}>Retry</button></div>}
    <section className="card cash-overview"><div className="panel-heading"><div><h2>Current cash drawer</h2><p>{current ? `Opened ${new Date(current.openedAt).toLocaleString()}` : 'Open a session to start recording sales.'}</p></div><span className={`badge ${current?'good':'neutral'}`}>{current?'Open':'Closed'}</span></div>
    <div className="cash-summary"><div><span>Opening float</span><strong>{current ? money(current.opening) : '—'}</strong></div><div><span>Expected cash</span><strong>{current ? money(current.expected) : '—'}</strong></div><div className="cash-actions">{loading ? <span role="status">Loading drawer…</span> : current ? <><button className="button secondary" onClick={()=>open('in')}>Cash in</button><button className="button secondary" onClick={()=>open('out')}>Cash out</button><button className="button primary" onClick={()=>open('close')}>Close session</button></> : <button className="button primary" disabled={!!error} onClick={()=>open('open')}><Icon name="plus" size={16}/> Open session</button>}</div></div></section>
    {!!current?.movements?.length && <section className="card table-card spaced"><div className="panel-heading"><h2>Cash movements</h2></div><div className="table-wrap"><table className="data-table"><thead><tr><th>When</th><th>Reason</th><th>Amount</th></tr></thead><tbody>{current.movements.map((item,index)=><tr key={item.id||index}><td>{item.createdAt ? new Date(item.createdAt).toLocaleString() : '—'}</td><td>{item.reason || item.type}</td><td>{money(item.amount)}</td></tr>)}</tbody></table></div></section>}
    {otherDrawers.length>0&&<section className="card table-card spaced"><div className="panel-heading"><h2>Other open drawers</h2></div><div className="table-wrap"><table className="data-table"><thead><tr><th>Session</th><th>Opened</th><th>Expected</th><th>Actions</th></tr></thead><tbody>{otherDrawers.map(item=><tr key={item.id}><td>#{item.id}</td><td>{new Date(item.openedAt).toLocaleString()}</td><td>{money(item.expected)}</td><td><button className="button quiet" onClick={()=>open('close',item)}>Reconcile</button></td></tr>)}</tbody></table></div></section>}
    <section className="card table-card spaced"><div className="panel-heading"><h2>Session history</h2></div><div className="table-wrap"><table className="data-table"><thead><tr><th>Opened</th><th>Closed</th><th>Opening float</th><th>Expected</th><th>Counted</th><th>Variance</th></tr></thead><tbody>{cash.filter(item=>!sessionOpen(item)).map(item=><tr key={item.id}><td>{new Date(item.openedAt).toLocaleString()}</td><td>{item.closedAt?new Date(item.closedAt).toLocaleString():'—'}</td><td>{money(item.opening)}</td><td>{money(item.expected)}</td><td>{item.counted==null?'—':money(item.counted)}</td><td>{item.variance==null?'—':money(item.variance)}</td></tr>)}</tbody></table>{!cash.some(item=>!sessionOpen(item))&&<p className="empty">{loading?'Loading sessions…':'No closed cash sessions yet.'}</p>}</div></section>
    {mode && <Dialog title={title} onClose={()=>{if(!saving)setMode('');}}><form className="stack-form" onSubmit={save}><label>{mode==='open'?'Opening float':mode==='close'?'Counted cash':'Amount'}<input name="amount" type="number" required min={['in','out'].includes(mode)?'.01':'0'} step=".01" autoFocus defaultValue={mode==='close'&&target?(target.expected/100).toFixed(2):''}/></label>{mode!=='open'&&<label>{mode==='close'?'Variance reason, if applicable':'Reason'}<textarea required={mode!=='close'} name="reason" rows="3" maxLength="250"/></label>}{failure&&<p className="form-error" role="alert">{failure}</p>}<button className="button primary" disabled={saving}>{saving?'Saving…':title}</button></form></Dialog>}
  </>;
}
