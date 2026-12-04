import {useEffect, useId, useRef, useState} from 'react';
import {dateKey, dayKeys, exportCsv, methodLabel, saleNet, stockLevel} from './data';
import {ShopLogo} from './branding';

function changeText(now, previous) {
  if (!previous) return now ? 'New activity' : 'No change';
  const change = Math.round((now - previous) * 1000 / previous) / 10;
  return `${change > 0 ? '+' : ''}${change}%`;
}

function Metric({label, value, icon, detail, direction, Icon}) {
  return <article className="card metric">
    <div className="metric-top"><span className={`metric-icon ${icon}`}><Icon name={icon} size={19}/></span><span>{label}</span></div>
    <strong>{value}</strong>
    <div className="metric-detail">{direction !== undefined && <span className={direction ? 'change-up' : 'change-down'}><Icon name={direction ? 'arrow' : 'downright'} size={13}/>{detail}</span>}{direction === undefined ? detail : 'vs. previous period'}</div>
  </article>;
}

const compactAmount = new Intl.NumberFormat('en-LK',{notation:'compact',maximumFractionDigits:1});

function SalesChart({keys, sales, zone, money, currency}) {
  const gradientId = useId();
  const [active, setActive] = useState(null);
  const canvas = useRef(null);
  const [width,setWidth] = useState(655);
  useEffect(()=>{
    const observer = new ResizeObserver(([entry])=>setWidth(Math.max(248,Math.floor(entry.contentRect.width))));
    observer.observe(canvas.current);
    return ()=>observer.disconnect();
  },[]);
  const values = keys.map(day => sales.filter(sale => dateKey(sale.createdAt, zone) === day).reduce((total, sale) => total + saleNet(sale), 0));
  const max = Math.max(100, ...values);
  const scale = 10 ** Math.floor(Math.log10(max / 4));
  const step = [1,1.25,1.5,2,2.5,5,10].find(tick=>tick*scale>=max/4)*scale;
  const height = width < 430 ? 184 : 215, left = width < 430 ? 50 : 62, right = 15, top = 16, bottom = 28;
  const plotWidth = width - left - right, plotHeight = height - top - bottom;
  const points = values.map((value, i) => [left + plotWidth * i / (values.length - 1), top + plotHeight * (1 - value / (step * 4))]);
  const series = points.reduce((path, [x, y], i) => {
    if (!i) return `M${x},${y}`;
    const [previousX, previousY] = points[i - 1];
    const mid = (x + previousX) / 2;
    return `${path} C${mid},${previousY} ${mid},${y} ${x},${y}`;
  }, '');
  const index = active ?? values.indexOf(max);
  const highlight = points[index];
  return <section className="card chart-card">
    <div className="panel-heading"><div><h2>Sales performance</h2><p>Net sales by day · {currency}</p></div><span className="chart-legend"><i/> Net sales</span></div>
    <div className="chart-canvas" ref={canvas}>
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`Daily net sales from ${keys[0]} to ${keys.at(-1)}`}>
        <defs><linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="var(--shop-border, var(--chart-fill, #bce8e8))" stopOpacity=".78"/><stop offset="100%" stopColor="var(--shop-tint, var(--chart-fill-end, #f0f6f2))" stopOpacity=".32"/></linearGradient></defs>
        {[4,3,2,1,0].map(value => {const y = top + plotHeight * (1 - value / 4); return <g key={value}><line x1={left} x2={width-right} y1={y} y2={y} stroke="var(--chart-grid, #eaeceb)" strokeDasharray={value ? '4 4' : undefined}/><text x={left-12} y={y+4} textAnchor="end">{compactAmount.format(step*value/100)}</text></g>;})}
        <path d={`${series} L${width-right},${top+plotHeight} L${left},${top+plotHeight} Z`} fill={`url(#${gradientId})`}/>
        <path d={series} fill="none" stroke="var(--shop-ink, var(--chart-line, #258989))" strokeWidth="3"/>
        {highlight && <g><line x1={highlight[0]} x2={highlight[0]} y1={highlight[1]} y2={top+plotHeight} stroke="var(--shop-series-2, var(--chart-focus, #7cb7b7))" strokeDasharray="4 3"/><circle cx={highlight[0]} cy={highlight[1]} r="5" fill="var(--shop-ink, var(--chart-focus, #258989))" stroke="var(--chart-marker-ring, white)" strokeWidth="2"/></g>}
        {keys.map((day, i) => (width < 430 ? i % Math.ceil((keys.length-1)/3) === 0 || i === keys.length-1 : keys.length < 9 || i % Math.ceil(keys.length / 7) === 0 || i === keys.length-1) && <text key={day} x={points[i][0]} y={height-7} textAnchor={i === keys.length-1 ? 'end' : i === 0 ? 'start' : 'middle'}>{new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', {month:'short',day:'numeric',timeZone:'UTC'})}</text>)}
        {points.map(([x], i) => <rect key={i} x={x - plotWidth / (2 * keys.length)} y={top} width={plotWidth / keys.length + 4} height={plotHeight} fill="transparent" onPointerEnter={() => setActive(i)} onPointerLeave={() => setActive(null)}><title>{keys[i]} · {money(values[i])}</title></rect>)}
      </svg>
      {active != null && <span className="chart-tooltip">{keys[active]} · {money(values[active])}</span>}
    </div>
  </section>;
}

function PaymentChart({sales, money, Icon}) {
  const labels = [['cash','var(--shop-ink, var(--chart-tender-cash, #298484))'],['card','var(--shop-series-2, var(--chart-tender-card, #7ec4c4))'],['bank','var(--shop-border, var(--chart-tender-bank, #cce8e8))']];
  const amounts = labels.map(([method]) => sales.reduce((sum, sale) => sum + (sale.payments || []).filter(payment => payment.method === method).reduce((sub, payment) => sub + Number(payment.amount), 0) - (method === 'cash' ? Number(sale.change || 0) : 0), 0));
  const total = amounts.reduce((a,b) => a+b, 0);
  let rotation = 0;
  const segments = amounts.map((amount, i) => {
    const next = rotation + (total ? amount / total * 360 : 0);
    const segment = `${labels[i][1]} ${rotation}deg ${next}deg`;
    rotation = next;
    return segment;
  });
  return <section className="card payments-card">
    <div className="panel-heading"><div><h2>Payment methods</h2><p>Gross receipts by tender type</p></div><span className="mini-icon"><Icon name="card" size={18}/></span></div>
    <div className="payment-body">
      <div className="donut" role="img" aria-label={`Total collected ${money(total)}`} style={{background:total ? `conic-gradient(${segments.join(',')})` : 'var(--chart-empty, #ebeeec)'}}><div><span>Total collected</span><strong>{money(total, undefined, 0)}</strong></div></div>
      <div className="payment-legend">{labels.map(([method, color], i) => <div key={method}><span><i style={{background:color}}/>{methodLabel[method]}</span><strong>{total ? Math.round(amounts[i]*100/total) : 0}%</strong></div>)}</div>
    </div>
  </section>;
}

export function Dashboard({session, sales = [], products = [], money, go, storeName, Icon, loading, error, retry, reports = false}) {
  const [range, setRange] = useState(7);
  const hasShopLogo = Boolean(session.business.branding?.logo);
  const zone = session.business.timezone || 'Asia/Colombo';
  const dates = dayKeys(range * 2, zone);
  const keys = dates.slice(range);
  const prevKeys = dates.slice(0, range);
  const maySell = (session.user.permissions || []).some(permission=>permission==='*' || permission==='sales.write');
  const interval = days => sales.filter(sale => days.includes(dateKey(sale.createdAt, zone)));
  const current = interval(keys), previous = interval(prevKeys);
  const net = set => set.reduce((total, sale) => total + saleNet(sale), 0);
  const average = set => set.length ? Math.round(net(set) / set.length) : 0;
  const low = products.filter(product => product.active !== false && product.type !== 'service' && product.stock <= product.lowStock).sort((a,b) => a.stock - b.stock);
  const recent = [...sales].sort((a,b) => new Date(b.createdAt) - new Date(a.createdAt)).slice(0,5);
  const metrics = [
    {label:'Net sales',value:money(net(current)),icon:'cash',detail:changeText(net(current),net(previous)),direction:net(current)>=net(previous)},
    {label:'Transactions',value:current.length.toLocaleString(),icon:'receipt',detail:changeText(current.length,previous.length),direction:current.length>=previous.length},
    {label:'Average sale',value:money(average(current)),icon:'reports',detail:changeText(average(current),average(previous)),direction:average(current)>=average(previous)},
    {label:'Low-stock items',value:low.length,icon:'inventory',detail:low.length ? 'Items need attention' : 'Stock levels are healthy'},
  ];
  const nowLabel = new Date().toLocaleDateString('en-GB',{timeZone:zone,weekday:'long',day:'numeric',month:'long',year:'numeric'});
  const download = () => exportCsv(`mintpos-sales-${keys[0]}-${keys.at(-1)}.csv`, ['Order','Store','Business timezone','Date','Subtotal','Discount','Tax','Grand total','Net total','Currency'], current.map(sale => [sale.number,storeName,zone,sale.createdAt,sale.subtotal/100,sale.discount/100,sale.tax/100,sale.total/100,saleNet(sale)/100,session.business.currency]));
  const itemTotals = new Map();
  if (reports) current.forEach(sale => (sale.items || []).forEach(item => {
    const entry = itemTotals.get(item.productId) || {name:item.name,qty:0,total:0};
    entry.qty += Number(item.qty || 0); entry.total += Number(item.total || 0);
    itemTotals.set(item.productId,entry);
  }));
  return <div className="dashboard">
    <div className="page-intro"><div><h1>{reports ? 'Reports' : 'Overview'}</h1><p>{reports ? `Sales and payment activity for ${storeName}.` : nowLabel}</p></div><div className="intro-actions"><label className="select-control"><Icon name="calendar" size={17}/><select aria-label="Date range" value={range} onChange={e=>setRange(Number(e.target.value))}><option value={7}>Last 7 days</option><option value={14}>Last 14 days</option><option value={30}>Last 30 days</option></select><Icon name="chevron" size={14}/></label><button className="button secondary" onClick={download} disabled={loading || !!error}><Icon name="download" size={17}/> <span>Export</span></button></div></div>
    {!reports && <section className="welcome-banner"><div className="welcome-copy"><span className="welcome-location"><Icon name="stores" size={15}/> {storeName}</span><h2>Welcome back, {session.user.name.trim().split(' ')[0]}.</h2><p>Here’s what’s happening at your store.</p>{maySell&&<button className="button primary" onClick={()=>go('pos')}><Icon name="plus" size={17}/> New sale <Icon name="right" size={15}/></button>}</div><div className={`welcome-art${hasShopLogo?' has-shop-logo':''}`} aria-hidden="true">{hasShopLogo && <div className="welcome-logo-tile"><ShopLogo business={session.business} decorative/></div>}</div></section>}
    {error && <div className="notice danger" role="alert"><Icon name="warning" size={18}/>{error}<button className="button secondary" onClick={retry}>Retry</button></div>}
    {loading && <div className="notice" role="status" data-page-loading>Loading store activity…</div>}
    {!error && !loading && <><div className="metric-grid">{metrics.map(metric => <Metric key={metric.label} {...metric} Icon={Icon}/>)}</div>
    <div className="chart-grid"><SalesChart keys={keys} sales={current} zone={zone} money={money} currency={session.business.currency}/><PaymentChart sales={current} money={money} Icon={Icon}/></div>
    {reports ? <section className="card table-card"><div className="panel-heading"><div><h2>Product performance</h2><p>Items sold before refunds</p></div></div><div className="table-wrap"><table className="data-table"><thead><tr><th>Product</th><th>Quantity sold</th><th>Gross line revenue</th></tr></thead><tbody>{[...itemTotals.values()].sort((a,b)=>b.total-a.total).map(item=><tr key={item.name}><td>{item.name}</td><td>{item.qty}</td><td>{money(item.total)}</td></tr>)}</tbody></table>{itemTotals.size === 0 && <p className="empty">No sales in this date range.</p>}</div></section> : <div className="chart-grid lower-grid">
      <section className="card table-card"><div className="panel-heading"><div><h2>Recent transactions</h2><p>Latest activity at this store</p></div><button className="button quiet" onClick={()=>go('sales')}>View all <Icon name="right" size={15}/></button></div>
      <div className="table-wrap"><table className="data-table"><thead><tr><th>Order</th><th>Customer</th><th>Total</th><th>Status</th></tr></thead><tbody>{recent.map(sale=><tr key={sale.id}><td><button className="table-link" onClick={()=>go('sales')}>{sale.number}</button></td><td>{sale.customerName || 'Walk-in'}</td><td>{money(sale.total)}</td><td><span className={`badge ${sale.status === 'refunded' ? 'neutral' : 'good'}`}>{(sale.status || 'completed').replaceAll('_',' ')}</span></td></tr>)}</tbody></table>{!recent.length && <p className="empty">No transactions yet.</p>}</div></section>
      <section className="card stock-card"><div className="panel-heading"><div><h2>Stock alerts</h2><p>Products at or below threshold</p></div><button className="button quiet" onClick={()=>go('inventory')}>Inventory <Icon name="right" size={15}/></button></div><div className="alert-list">{low.slice(0,5).map(product=><div className="stock-alert" key={product.id}><span className="stock-alert-icon"><Icon name="package" size={18}/></span><div><strong>{product.name}</strong><small>{product.sku}</small></div><span className={`badge ${product.stock <= 0 ? 'danger' : 'warn'}`}>{product.stock <= 0 ? stockLevel(product) : `${product.stock} left`}</span></div>)}{!low.length && <p className="empty">No low-stock products.</p>}</div></section>
    </div>}</>}
  </div>;
}
