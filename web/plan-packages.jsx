import React from 'react';
import {Icon} from './icons';
import './plan-packages.css';

/** RestoMaster packages. Each feature lists the lowest tier that includes it; higher tiers include everything below. */
export const TIER_ORDER = ['starter', 'growth', 'enterprise'];

export const PACKAGE_GROUPS = [
  ['Point of sale and service', [
    ['POS billing for dine in, takeaway and delivery', 'starter'],
    ['Customer bill and KOT printing (80 mm)', 'starter'],
    ['Kitchen display screen', 'starter'],
    ['Food menu and beverages menu', 'starter'],
    ['Products, stock levels and stock counts', 'starter'],
    ['Customers and customer credit', 'starter'],
    ['Sales dashboard and reports', 'starter'],
  ]],
  ['Kitchen and purchasing', [
    ['Recipes with automatic ingredient deduction', 'growth'],
    ['Food cost, profit and low-ingredient alerts', 'growth'],
    ['Suppliers, purchase orders and goods received', 'growth'],
    ['Supplier bills, payments and reorder list', 'growth'],
  ]],
  ['Finance and accounting', [
    ['Cash finance summary', 'starter'],
    ['Full accounting and chart of accounts', 'growth'],
    ['Invoices and quotations', 'growth'],
    ['Advanced tax and finance reports', 'enterprise'],
  ]],
  ['Staff and guests', [
    ['HR and payroll with EPF and ETF', 'enterprise'],
    ['Customer loyalty points', 'enterprise'],
  ]],
];

const LIMITS = [['maxStores', 'Outlets'], ['maxUsers', 'Staff logins'], ['maxDevices', 'Registers and devices'], ['maxProducts', 'Products'], ['offlineDays', 'Offline days']];

export const tierLabel = tier => ({starter: 'Starter', growth: 'Growth', enterprise: 'Enterprise'}[tier] || tier);

export function tierIncludes(tier, minimum) {
  return TIER_ORDER.indexOf(tier) >= TIER_ORDER.indexOf(minimum);
}

/** Features of one package: included ones with a tick, the rest locked with the package that unlocks them. */
export function PackageFeatureList({tier, showLocked = true}) {
  return <div className="package-features">{PACKAGE_GROUPS.map(([group, items]) => {
    const shown = items.filter(([label, minimum]) => showLocked || tierIncludes(tier, minimum))
      .filter(([label]) => !(label === 'Cash finance summary' && tier !== 'starter'));
    if (!shown.length) return null;
    return <div key={group} className="package-group"><p>{group}</p><ul>{shown.map(([label, minimum]) => {
      const included = tierIncludes(tier, minimum);
      return <li key={label} className={included ? 'included' : 'locked'}>
        <Icon name={included ? 'check' : 'lock'} size={14}/><span>{label}</span>
        {!included && <small>{tierLabel(minimum)}</small>}
      </li>;
    })}</ul></div>;
  })}</div>;
}

/** Side-by-side comparison of every package. */
export function PackageComparison({plans, money, annual = false, currentPlanId}) {
  const ordered = [...plans].filter(plan => plan.price > 0).sort((a, b) => TIER_ORDER.indexOf(a.tier) - TIER_ORDER.indexOf(b.tier));
  if (!ordered.length) return null;
  const mark = included => included
    ? <span className="package-yes" aria-label="Included"><Icon name="check" size={15}/></span>
    : <span className="package-no" aria-label="Not included">—</span>;
  return <div className="package-compare-wrap">
    <table className="package-compare">
      <caption className="sr-only">Package comparison</caption>
      <thead><tr><th scope="col">Features</th>{ordered.map(plan => <th key={plan.id} scope="col" className={Number(plan.id) === Number(currentPlanId) ? 'current' : undefined}>
        <strong>{plan.name}</strong>
        <span>{money(annual ? plan.annualPrice : plan.price, plan.currency)}<small> / {annual ? 'year' : 'month'}</small></span>
        {Number(plan.id) === Number(currentPlanId) && <em>Current plan</em>}
      </th>)}</tr></thead>
      <tbody>
        {PACKAGE_GROUPS.map(([group, items]) => <React.Fragment key={group}>
          <tr className="package-compare-group"><th scope="rowgroup" colSpan={ordered.length + 1}>{group}</th></tr>
          {items.map(([label, minimum]) => <tr key={label}><th scope="row">{label}</th>{ordered.map(plan => <td key={plan.id}>
            {mark(label === 'Cash finance summary' ? true : tierIncludes(plan.tier, minimum))}</td>)}</tr>)}
        </React.Fragment>)}
        <tr className="package-compare-group"><th scope="rowgroup" colSpan={ordered.length + 1}>Limits</th></tr>
        {LIMITS.map(([key, label]) => <tr key={key}><th scope="row">{label}</th>{ordered.map(plan => <td key={plan.id}>
          <strong>{Number((plan.limits || plan)[key] ?? 0).toLocaleString()}</strong></td>)}</tr>)}
      </tbody>
    </table>
  </div>;
}
