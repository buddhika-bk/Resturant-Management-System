import {useState} from 'react';
import {PausedSubscriptionPayments,useSubscriptionInvoiceRoute} from './admin';
import {money} from './data';
import {Icon} from './icons';
import './trial.css';

const oneDay = 86400000;

function finishDate(business) {
  return new Date(business.trialEndsAt).toLocaleString('en-GB', {
    timeZone: business.timezone || 'Asia/Colombo', dateStyle:'long', timeStyle:'short',
  });
}

export function TrialRegistration({brand,onRegister,busy,error}) {
  const [formError,setFormError]=useState('');
  function submit(event) {
    event.preventDefault();
    const values=Object.fromEntries(new FormData(event.currentTarget));
    if (values.password!==values.password_confirmation) {
      setFormError('The passwords must match.');
      return;
    }
    setFormError('');
    onRegister({
      ...values, name:values.name.trim(), ownerName:values.ownerName.trim(), email:values.email.trim(),
      phone:values.phone.trim(), currency:values.currency.trim().toUpperCase(),
      timezone:Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Colombo',
    });
  }
  return <main className="login-screen">
    <div className="login-panel registration-panel">
      {brand}
      <h1>Start your 14-day trial</h1>
      <p>Create a business workspace and use all RestoMaster features free for 14 days.</p>
      <form className="stack-form" onSubmit={submit}>
        <label>Business name<input name="name" autoComplete="organization" maxLength={160} required/></label>
        <div className="two-fields">
          <label>Owner name<input name="ownerName" autoComplete="name" maxLength={120} required/></label>
          <label>Business phone (optional)<input name="phone" type="tel" autoComplete="tel" maxLength={40}/></label>
        </div>
        <div className="registration-contact">
          <label>Owner email<input name="email" type="email" autoComplete="email" maxLength={254} required/></label>
          <label>Currency<input name="currency" minLength={3} maxLength={3} pattern="[A-Za-z]{3}" defaultValue="LKR" required/></label>
        </div>
        <div className="two-fields">
          <label>Password<input name="password" type="password" autoComplete="new-password" minLength={10} maxLength={72} required/></label>
          <label>Confirm password<input name="password_confirmation" type="password" autoComplete="new-password" minLength={10} maxLength={72} required/></label>
        </div>
        <p className="registration-note">Use at least 10 characters. A platform administrator can activate a paid plan when your trial ends.</p>
        {(formError || error) && <p className="form-error" role="alert">{formError || error}</p>}
        <button type="submit" className="button primary" disabled={busy}>{busy?'Creating workspace…':'Create trial workspace'} <Icon name="right" size={16}/></button>
      </form>
      <a className="login-switch" href="/">Back to RestoMaster</a>
    </div>
    <aside className="login-art" aria-hidden="true"/>
  </main>;
}

export function TrialBanner({business,go}) {
  if (!business?.trialEndsAt || business.subscriptionStatus!=='trial') return null;
  const days = Math.max(1,Math.ceil((Date.parse(business.trialEndsAt)-Date.now())/oneDay));
  return <div className="trial-banner">
    <span className="mini-icon"><Icon name="calendar" size={18}/></span>
    <div><strong>Free trial · {days} {days===1?'day':'days'} remaining</strong><span>Ends {finishDate(business)}</span></div>
    {go && <button type="button" className="button quiet" onClick={()=>go('subscription')}>View subscription <Icon name="right" size={14}/></button>}
  </div>;
}

export function TrialPaused({brand,business,refresh,onSignOut,subscriptionApi}) {
  const [checking,setChecking]=useState(false);
  const [notice,setNotice]=useState('');
  const invoiceRoute=useSubscriptionInvoiceRoute();
  const route=subscriptionApi ? invoiceRoute : null;
  const payments=subscriptionApi && <PausedSubscriptionPayments key="payments" api={subscriptionApi} money={money} timezone={business.timezone || 'Asia/Colombo'} route={route}/>;
  async function checkAccess() {
    setChecking(true);setNotice('');
    try {
      const latest=await refresh();
      if (latest?.business?.trialLocked) setNotice('Your workspace is still awaiting activation.');
    } catch(error) {
      setNotice(error.message);
    } finally {setChecking(false);}
  }
  const summary=<section key="summary" className="card trial-paused-card">
        {route ? <h2>Your trial has ended</h2> : <>
          {brand}
          <span className="trial-lock-icon"><Icon name="lock" size={24}/></span>
          <h1>Your trial has ended</h1>
        </>}
        <p>{business.name}’s free trial ended on {finishDate(business)}. Your saved records are ready when access resumes.</p>
        <p>{subscriptionApi ? 'Choose a plan or open an existing order, then pay by bank transfer. Check access below after your payment is verified.' : 'Contact your business owner about your subscription. Once your paid plan is active, check access below.'}</p>
        {notice && <p className="notice" role="status">{notice}</p>}
        <div className="trial-paused-actions"><button className="button primary" onClick={checkAccess} disabled={checking}>{checking?'Checking…':'Check access'}</button><button className="button secondary" onClick={onSignOut}>Sign out</button></div>
      </section>;
  return <main className="trial-paused">
    <div className={`trial-paused-content${subscriptionApi ? ' has-subscription' : ''}`}>
      {route ? [payments,summary] : [summary,payments]}
    </div>
  </main>;
}
