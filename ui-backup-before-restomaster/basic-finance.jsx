import {useEffect, useState} from 'react';
import {Action, CardHeading, Details} from './admin';
import {DateFilters} from './accounting-ledger';
import {dateKey} from './data';
import './accounting.css';

function CashActivity({days, from, to, money}) {
  const monthly = (Date.parse(to) - Date.parse(from)) / 86400000 > 42;
  const periods = new Map();
  for (const item of days) {
    const period = monthly ? item.date.slice(0, 7) : item.date;
    const previous = periods.get(period);
    periods.set(period, {received: (previous?.received || 0) + item.received, paid: (previous?.paid || 0) + item.paid});
  }
  const high = Math.max(1, ...Array.from(periods.values()).flatMap(row => [row.received, row.paid]));
  return <section className="admin-card">
    <CardHeading title="Cash activity">{monthly ? 'Monthly' : 'Daily'} cash, bank and card clearing movement. Excludes internal transfers and entries reversed within the selected period.</CardHeading>
    {periods.size === 0 ? <div className="admin-empty">No cash activity in this period.</div> : <div className="finance-cash-activity">
      <div className="finance-cash-row finance-cash-labels"><span>{monthly ? 'Month' : 'Date'}</span><span>Received</span><span>Paid</span></div>
      {Array.from(periods, ([period, row]) => <div className="finance-cash-row" key={period}>
        <time dateTime={period}>{period}</time>
        <span className="finance-cash-amount"><strong>{money(row.received)}</strong><span aria-hidden="true" style={{width: `${row.received / high * 100}%`}} /></span>
        <span className="finance-cash-amount expense"><strong>{money(row.paid)}</strong><span aria-hidden="true" style={{width: `${row.paid / high * 100}%`}} /></span>
      </div>)}
    </div>}
  </section>;
}

export function BasicFinance({session, api, money}) {
  const today = dateKey(new Date(), session.business.timezone);
  const [filters, setFilters] = useState({from: `${today.slice(0, 7)}-01`, to: today});
  const [state, setState] = useState({});
  const [retry, setRetry] = useState(0);
  const {from, to} = filters;

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({from, to});
    api(`finance/summary?${params}`, {signal: controller.signal}).then(data => {
      if (!controller.signal.aborted) setState({data});
    }).catch(error => {
      if (!controller.signal.aborted) setState({error: error.message});
    });
    return () => controller.abort();
  }, [api, from, to, retry]);

  const {data, error} = state;
  const cash = data?.cashFlow;
  const profit = data?.profitAndLoss;
  const format = value => money(value, data?.currency);
  const cashMetrics = cash ? [['Money received', cash.received], ['Money paid', cash.paid], ['Net cash flow', cash.net], ['Closing balance', cash.closing]] : [];
  const profitTotals = profit ? [['Income', profit.income], ['Cost of goods sold', profit.costOfGoodsSold], ['Gross profit', profit.grossProfit],
    ['Other expenses', profit.otherExpenses], ['Net profit or loss', profit.netIncome]] : [];

  return <div className="admin-page">
    <header className="admin-heading"><div><h1>Finance</h1><p>Cash flow and profit and loss for {session.business.name}.</p></div></header>
    <section className="admin-card"><CardHeading title="Report period" />
      <DateFilters filters={filters} today={today} apply={period => {
        if (period.from !== from || period.to !== to || error) {
          setState({});
          setFilters(period);
          if (error && period.from === from && period.to === to) setRetry(attempt => attempt + 1);
        }
      }} />
    </section>
    {error ? <section className="admin-card admin-section-padding"><p className="admin-notice error" role="alert">{error}</p>
      <Action onClick={() => { setState({}); setRetry(attempt => attempt + 1); }}>Retry</Action></section>
      : data ? <>
        <div className="admin-grid finance-metrics" aria-label="Cash flow totals">
          {cashMetrics.map(([label, amount]) => <article className="admin-metric" key={label}><p>{label}</p><strong>{format(amount)}</strong></article>)}
        </div>
        <CashActivity days={cash.days} from={data.from} to={data.to} money={format} />
        <section className="admin-card"><CardHeading title="Profit and loss">Accrual basis · {data.from} through {data.to}</CardHeading>
          <div className="admin-section-padding"><Details fields={profitTotals.map(([label, amount]) => [label, format(amount)])} /></div>
        </section>
      </> : <p className="admin-card admin-empty" role="status" data-page-loading>Loading finance summary…</p>}
  </div>;
}
