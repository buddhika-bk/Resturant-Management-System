import {useCallback, useEffect, useLayoutEffect, useRef, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {AdminSection} from './admin';
import {AccountingWorkspace} from './accounting';
import {BasicFinance} from './basic-finance';
import {LoyaltyWorkspace} from './loyalty';
import {Dashboard} from './dashboard';
import {Register, Cash} from './cashier.jsx';
import {KitchenBoard, KitchenStandalone} from './kitchen';
import {HrWorkspace} from './hr';
import {SuppliersWorkspace} from './suppliers';
import {MenuWorkspace} from './menu';
import {Catalogue} from './catalogue';
import {Icon} from './icons';
import {Dialog} from './dialog';
import {DemoPicker} from './demo';
import {TrialBanner, TrialPaused, TrialRegistration} from './trial';
import {AuthScaffold, PoweredFooter, ShopIdentity, WorkspaceBrand, themeStyles} from './branding';
import {AppearanceToggle} from './appearance';
import {WelcomeIntro} from './welcome-intro';
import {useWorkspaceEntrance} from './workspace-motion';
import {dayBoundary, dayKeys, money as formatMoney, request} from './data';
import '@fontsource-variable/instrument-sans';
import '@fontsource-variable/manrope';
import './styles.css';
import './branding.css';
import './appearance.css';
import './restomaster-theme.css';

const platformPath = '/platform';
const adminLoginPath = '/super-admin/login';
const path = location.pathname.replace(/\/$/, '');
const scope = path === adminLoginPath || path === platformPath || path.startsWith(`${platformPath}/`) ? 'platform' : 'tenant';
const registrationPage = /^\/register\/?$/.test(location.pathname);
const kitchenPage = scope === 'tenant' && /^\/kitchen-display\/?$/.test(location.pathname);
const tokenKey = `mintpos:${scope}:token`;
const navigation = {
  tenant:[['Workspace',[['overview','Overview','dashboard'],['pos','Point of sale','pos'],['kitchen','Kitchen display','kitchen'],['menu','Menu','serve'],['sales','Sales','sales'],['invoices','Invoices','receipt'],['quotations','Quotations','reports'],['products','Products','package'],['inventory','Inventory','inventory'],['suppliers','Suppliers','truck'],['customers','Customers','customers'],['loyalty','Loyalty','customers']]],['Finance',[['finance','Finance summary','bank'],['accounting','Accounting','bank'],['hr','HR & payroll','hr']]],['Management',[['reports','Reports','reports'],['cash','Cash sessions','cash'],['team','Team','team'],['stores','Stores','stores'],['devices','Devices','devices']]],['Account',[['subscription','Subscription','billing'],['settings','Settings','settings'],['audit','Audit log','audit']]]],
  platform:[['Platform',[['overview','Overview','dashboard'],['businesses','Businesses','stores'],['plans','Plans','plans'],['billing','Finance','billing'],['audit','Audit log','audit']]],['Administration',[['platform-staff','Platform staff','team'],['profile','Profile','settings']]]],
};
const rolePages = {cashier:['pos','kitchen','sales','cash','customers','loyalty'],inventory:['products','inventory','suppliers','menu'],viewer:['overview','reports','sales','kitchen','menu','inventory','suppliers','customers','audit','finance','accounting','hr','invoices','quotations','loyalty'],manager:['overview','pos','kitchen','menu','sales','products','inventory','suppliers','customers','loyalty','reports','cash','devices','audit'],accountant:['finance','accounting','hr','suppliers','customers','loyalty','sales','reports','invoices','quotations'],kitchen:['kitchen']};
const accountingPages = ['accounting','invoices','quotations'];
const platformPages = {
  platform_manager: ['overview','businesses','plans','profile'],
  finance: ['overview','businesses','plans','billing','profile'],
  support: ['overview','businesses','plans','billing','profile'],
};

async function salesWindow(api,storeId,zone,options) {
  const [firstDay] = dayKeys(60,zone);
  const from = dayBoundary(firstDay,zone);
  const limit = 250;
  const params = new URLSearchParams({storeId,from,limit});
  const sales = [];
  while (true) {
    const page = await api(`sales?${params}`,options);
    sales.push(...page);
    if (page.length < limit) return sales;
    const last = page.at(-1);
    params.set('before',last.createdAt);
    params.set('beforeId',last.id);
  }
}

function SignInArtwork() {
  const artwork = useRef(null);

  useEffect(() => {
    const layer = artwork.current;
    const motion = window.matchMedia('screen and (min-width: 581px) and (any-hover: hover) and (any-pointer: fine) and (prefers-reduced-motion: no-preference)');
    let frame = 0;
    let pointerX = 0;
    let pointerY = 0;

    function updateArtwork() {
      frame = 0;
      const x = Math.max(-1, Math.min(1, 2 * pointerX / window.innerWidth - 1));
      const y = Math.max(-1, Math.min(1, 2 * pointerY / window.innerHeight - 1));
      layer.style.transform = `translate3d(${x * 4}%, ${y * 4}%, 0) rotateX(${-y * 7}deg) rotateY(${x * 9}deg) scale(1.16)`;
    }

    function followPointer(event) {
      if (!motion.matches || event.pointerType === 'touch') return;
      pointerX = event.clientX;
      pointerY = event.clientY;
      if (!frame) frame = window.requestAnimationFrame(updateArtwork);
    }

    function resetArtwork() {
      window.cancelAnimationFrame(frame);
      frame = 0;
      layer.style.removeProperty('transform');
    }

    function leavePage(event) {
      if (!event.relatedTarget) resetArtwork();
    }

    window.addEventListener('pointermove', followPointer, {passive: true});
    window.addEventListener('pointerout', leavePage);
    window.addEventListener('blur', resetArtwork);
    motion.addEventListener('change', resetArtwork);
    return () => {
      resetArtwork();
      window.removeEventListener('pointermove', followPointer);
      window.removeEventListener('pointerout', leavePage);
      window.removeEventListener('blur', resetArtwork);
      motion.removeEventListener('change', resetArtwork);
    };
  }, []);

  return <aside className="login-art login-art-interactive" aria-hidden="true">
    <div className="login-art-layer" ref={artwork}/>
  </aside>;
}

function Login({onLogin,error,busy,onDemo}) {
  function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    onLogin(String(form.get('email')),String(form.get('password')));
  }
  return <main className="login-screen">
    <div className="login-panel"><WorkspaceBrand/><h1>{scope === 'platform' ? 'Platform sign in' : 'Sign in to your store'}</h1><p>{scope === 'platform' ? 'Manage the RestoMaster platform.' : 'Open your RestoMaster workspace.'}</p>
      <form className="stack-form" onSubmit={submit}><label>Email address<input name="email" type="email" autoComplete="username" required/></label><label>Password<input name="password" type="password" autoComplete="current-password" required/></label>{error && <p className="form-error" role="alert">{error}</p>}<button className="button primary" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'} <Icon name="right" size={16}/></button></form>
      {scope==='tenant' ? <div className="login-alternatives">
        <a className="button secondary" href="/register">Start a 14-day free trial <Icon name="right" size={16}/></a>
        <button type="button" className="button secondary" aria-haspopup="dialog" onClick={onDemo}><Icon name="stores" size={17}/> Try the demo</button>
      </div> : <a className="login-switch" href="/">Business sign in <Icon name="external" size={14}/></a>}
    </div><SignInArtwork/>
  </main>;
}

function Workspace({session, token, logOut, refreshSession, onDemo, welcoming}) {
  const role = session.user.role;
  const visible = scope === 'tenant' ? rolePages[role] : role === 'super_admin' ? null : (platformPages[role] || ['profile']);
  const features = session.business?.features;
  const hasPermission = permission => session.user.permissions?.includes('*') || session.user.permissions?.includes(permission);
  const canUseAccounting = !session.user.storeId && !session.device && hasPermission('accounting.read');
  const canUseDocuments = canUseAccounting && features?.documents;
  const financePages = {
    finance: canUseAccounting && features?.finance && !features.accounting,
    accounting: canUseAccounting && features?.accounting,
    invoices: canUseDocuments, quotations: canUseDocuments,
    loyalty: features?.loyalty && hasPermission('customers.read'),
    kitchen: features?.kitchen !== false && hasPermission('kitchen.read'),
    hr: features?.hr && hasPermission('hr.read') && !session.user.storeId && !session.device,
    suppliers: features?.suppliers !== false && hasPermission('suppliers.read') && !session.device,
  };
  const groups = navigation[scope].map(([title, items])=>[title,items.filter(([key])=>(!visible || visible.includes(key)) && (!(key in financePages) || financePages[key]))]).filter(([,items])=>items.length);
  const pages = groups.flatMap(([,items])=>items);
  const [hash,setHash] = useState(()=>location.hash.slice(1));
  const workspaceHash = scope === 'tenant' && canUseDocuments
    ? hash.replace(/^accounting\/(invoices|estimates)(?=\/|$)/, (_, previous) => previous === 'estimates' ? 'quotations' : 'invoices') : hash;
  const route = /^(subscription|accounting|invoices|quotations|hr|suppliers|menu)\//.test(workspaceHash) ? workspaceHash.split('/')[0] : workspaceHash;
  const section = pages.find(([key])=>key===route)?.[0] || pages[0][0];
  const pageRef = useRef(null);
  const wasWelcoming = useRef(welcoming);
  const entranceRoute = section === 'accounting' || section === 'hr' || section === 'suppliers' || section === 'menu' || (section === 'subscription' && /^subscription\/(checkout|orders)\/[1-9]\d*$/.test(hash)) ? hash : section;
  const [selection,setSelection] = useState('');
  const [sidebar,setSidebar] = useState(false);
  const [panel,setPanel] = useState('');
  const [search,setSearch] = useState('');
  const [notice,setNotice] = useState(null);
  const [refresh,setRefresh] = useState(0);
  const [activity,setActivity] = useState({sales:[],products:[],loading:true,error:''});
  const store = session.stores?.find(item=>String(item.id)===selection && item.active !== false) || session.stores?.find(item=>item.active !== false);
  const storeId = store?.id;
  const business = session.business;
  const brandStyle = themeStyles(business?.branding?.theme);
  const zone = business?.timezone || 'Asia/Colombo';
  const money = useCallback((value,currency,precision)=>formatMoney(value,currency || business?.currency || 'LKR',precision),[business?.currency]);
  const api = useCallback(async (path, options)=>{
    try { return await request(scope,path,{...options,token}); }
    catch(error) {
      if (error.status === 401) logOut(false,token);
      if (error.code === 'trial_expired') refreshSession().catch(()=>{});
      throw error;
    }
  },[token,logOut,refreshSession]);
  const reload = useCallback(()=>setRefresh(value=>value+1),[]);
  const toast = useCallback((text,type='success')=>setNotice({text,type,id:Date.now()}),[]);
  const go = useCallback(key=>{location.hash=key;setHash(key);setSidebar(false);setPanel('');window.scrollTo({top:0});},[]);
  useEffect(()=>{
    const handler=()=>{setHash(location.hash.slice(1));setSidebar(false);};
    window.addEventListener('hashchange',handler);
    return()=>window.removeEventListener('hashchange',handler);
  },[]);
  useEffect(()=>{
    if (workspaceHash === hash) return;
    history.replaceState(history.state, '', `#${workspaceHash}`);
    setHash(workspaceHash);
  },[hash,workspaceHash]);
  useEffect(()=>{
    if (welcoming) return;
    const handler = event => { if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {event.preventDefault();setPanel('search');} };
    window.addEventListener('keydown',handler); return ()=>window.removeEventListener('keydown',handler);
  },[welcoming]);
  useEffect(()=>{
    if (!notice) return;
    const timer=setTimeout(()=>setNotice(null),4600); return()=>clearTimeout(timer);
  },[notice]);
  useEffect(()=>{
    if (scope !== 'tenant' || !storeId || !['overview','reports'].includes(section)) return;
    const controller = new AbortController();
    const options = {signal:controller.signal};
    setActivity({sales:[],products:[],loading:true,error:''});
    Promise.all([salesWindow(api,storeId,zone,options),api(`products?storeId=${encodeURIComponent(storeId)}`,options)])
      .then(([sales,products])=>{if (!controller.signal.aborted) setActivity({sales,products,loading:false,error:''});})
      .catch(error=>{if (!controller.signal.aborted) setActivity({sales:[],products:[],loading:false,error:error.message});});
    return()=>controller.abort();
  },[api,section,storeId,refresh,zone]);
  const pageName = pages.find(([key])=>key===section)?.[1] || 'Overview';
  const [stockProducts,setStockProducts] = useState([]);
  useEffect(()=>{
    if (scope !== 'tenant' || !storeId || session?.device || !hasPermission('catalogue.read')) { setStockProducts([]); return; }
    const controller = new AbortController();
    const load = ()=>api(`products?storeId=${encodeURIComponent(storeId)}`,{signal:controller.signal}).then(rows=>{if (!controller.signal.aborted) setStockProducts(rows);}).catch(()=>{});
    load();
    const timer = setInterval(load,60000);
    return()=>{controller.abort(); clearInterval(timer);};
  },[api,scope,storeId,section,refresh]);
  const alertProducts = activity.products.length ? activity.products : stockProducts;
  const currentAlerts = alertProducts.filter(product=>product.active !== false && product.type === 'product' && product.stock <= product.lowStock);
  const lowIngredientIds = new Set(currentAlerts.filter(product=>product.ingredient).map(product=>product.id));
  const menuAlerts = alertProducts.filter(product=>product.active !== false && product.type === 'recipe' && product.recipe?.some(line=>lowIngredientIds.has(line.ingredientId)))
    .map(product=>({...product, lowLines: product.recipe.filter(line=>lowIngredientIds.has(line.ingredientId))}));
  const shared = {scope,section,api,session,storeId,money,toast,go,Icon,refreshSession};
  const initials = session.user.name.trim().split(/\s+/).slice(0,2).map(word=>word[0]).join('').toUpperCase();
  const needsStore = ['overview','reports','pos','kitchen','cash','products','inventory','sales'].includes(section);
  const shopWorkspace = scope === 'tenant' && !!business?.name;
  const workspaceDescription = onDemo ? 'Demo workspace' : 'Business workspace';
  const homeLabel = shopWorkspace ? `${business.name} home` : 'RestoMaster home';
  useLayoutEffect(()=>{
    if (wasWelcoming.current && !welcoming) pageRef.current?.focus({preventScroll:true});
    wasWelcoming.current=welcoming;
  },[welcoming]);
  useWorkspaceEntrance(pageRef, entranceRoute, welcoming);
  return <div className="workspace" style={brandStyle} data-shop-theme={brandStyle ? business.branding.theme.mode : undefined} inert={welcoming}>
    <a className="skip-link" href="#workspace-content" onClick={event=>{event.preventDefault();pageRef.current?.focus();}}>Skip to content</a>
    {sidebar && <button className="sidebar-overlay" aria-label="Close navigation" onClick={()=>setSidebar(false)}/>}
    <div className="workspace-navigation"><aside className={`sidebar ${sidebar?'open':''}`}>
      <a href={scope==='platform'?'/platform':'/'} className={`sidebar-brand${shopWorkspace ? ' sidebar-shop-brand' : ''}`} aria-label={homeLabel}>
        {shopWorkspace ? <ShopIdentity business={business} description={workspaceDescription}/> : <WorkspaceBrand business={business}/>}
      </a>
      {!shopWorkspace && <div className="workspace-picker"><span className="workspace-icon"><Icon name={scope==='platform'?'lock':'stores'} size={19}/></span><span><strong>{business?.name || 'RestoMaster Platform'}</strong><small>{scope === 'platform' ? 'Provider console' : workspaceDescription}</small></span></div>}
      {onDemo && <button type="button" className="button demo-launch" aria-haspopup="dialog" onClick={onDemo}><Icon name="stores" size={17}/> Demo restaurants <Icon name="right" size={14}/></button>}
      <nav aria-label="Main navigation" className="sidebar-nav">{groups.map(([title, items])=><div className="nav-group" key={title}><p>{title}</p>{items.map(([key,label,icon])=><a key={key} href={`#${key}`} aria-current={section===key?'page':undefined} onClick={event=>{event.preventDefault();go(key);}}><Icon name={icon} size={18}/><span>{label}</span></a>)}</div>)}</nav>
      <div className="sidebar-footer"><button className="profile" onClick={()=>setPanel('account')}><span className="avatar">{initials}</span><span className="profile-info"><strong>{session.user.name}</strong><small>{role.replaceAll('_',' ')}</small></span><Icon name="more" size={17}/></button></div>
    </aside></div>
    <div className="workspace-main">
      <header className={`topbar${shopWorkspace ? ' shop-topbar' : ''}`}><div className="crumb"><button className="icon-button mobile-menu" aria-label="Open navigation" onClick={()=>setSidebar(true)}><Icon name="menu" size={22}/></button>
        {shopWorkspace && <a href="/" className="mobile-shop-brand" aria-label={homeLabel}><ShopIdentity business={business} description={pageName}/></a>}
        <span className="crumb-root">{scope==='platform'?'Platform':'Workspace'}</span><Icon name="right" size={13}/><strong>{pageName}</strong></div><div className="topbar-actions">
        <button className="quick-search" aria-label="Search workspace" onClick={()=>{setSearch('');setPanel('search');}}><Icon name="search" size={17}/><span>Search workspace</span><kbd>Ctrl K</kbd></button>
        <AppearanceToggle/>
        {store && <label className="select-control header-store"><Icon name="stores" size={17}/><select aria-label="Select store" value={storeId} onChange={event=>setSelection(event.target.value)}>{session.stores.filter(item=>item.active!==false).map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select><Icon name="chevron" size={13}/></label>}
        {scope==='tenant' && <button className="icon-button notification" aria-label="Stock notifications" onClick={()=>setPanel('notifications')}><Icon name="bell" size={20}/>{(currentAlerts.length > 0 || menuAlerts.length > 0) && <i/>}</button>}
      </div></header>
      <main id="workspace-content" className="page-content" ref={pageRef} tabIndex={-1} aria-label={pageName}>
        <TrialBanner business={business} go={pages.some(([page])=>page==='subscription') ? go : null}/>
        {scope==='tenant' && needsStore && !store ? <div className="card empty"><h1>No store assigned</h1><p>Assign a store before opening this workspace.</p>{pages.some(([key])=>key==='stores')&&<button className="button primary" onClick={()=>go('stores')}>Manage stores</button>}</div> :
          scope==='tenant' && ['overview','reports'].includes(section) ? <Dashboard {...shared} {...activity} storeName={store?.name} retry={reload} reports={section==='reports'}/> :
          scope==='tenant' && section==='finance' ? <BasicFinance {...shared}/> :
          scope==='tenant' && section==='loyalty' ? <LoyaltyWorkspace {...shared}/> :
          scope==='tenant' && accountingPages.includes(section) ? <AccountingWorkspace key={section} {...shared} hash={workspaceHash}/> :
          scope==='tenant' && section==='pos' ? <Register key={storeId} {...shared} store={store} onSale={reload}/> :
          scope==='tenant' && section==='kitchen' ? <KitchenBoard key={storeId} {...shared} store={store} write={hasPermission('kitchen.write')}/> :
          scope==='tenant' && section==='hr' ? <HrWorkspace {...shared} hash={workspaceHash}/> :
          scope==='tenant' && section==='suppliers' ? <SuppliersWorkspace {...shared} hash={workspaceHash}/> :
          scope==='tenant' && section==='menu' ? <MenuWorkspace {...shared} hash={workspaceHash}/> :
          scope==='tenant' && section==='cash' ? <Cash key={storeId} {...shared} store={store}/> :
          scope==='tenant' && ['products','inventory'].includes(section) ? <Catalogue key={`${section}:${storeId}`} {...shared} store={store}/> :
          <AdminSection key={`${scope}:${section}:${storeId || ''}`} {...shared}/>}
      </main>
    </div>
    <PoweredFooter/>
    {panel === 'search' && <Dialog title="Search workspace" onClose={()=>setPanel('')}><input autoFocus className="dialog-search" placeholder="Find a page…" aria-label="Find a page" value={search} onChange={e=>setSearch(e.target.value)}/><div className="search-results">{pages.filter(([,label])=>label.toLowerCase().includes(search.trim().toLowerCase())).map(([key,label,icon])=><button key={key} onClick={()=>go(key)}><Icon name={icon} size={18}/>{label}<Icon name="right" size={16}/></button>)}{!pages.some(([,label])=>label.toLowerCase().includes(search.trim().toLowerCase())) && <p className="empty">No matching pages.</p>}</div></Dialog>}
    {panel === 'notifications' && <Dialog title="Stock notifications" onClose={()=>setPanel('')}><div className="alert-list">{menuAlerts.length > 0 && <div className="menu-bell-alert" role="alert"><strong><Icon name="warning" size={16}/> Ingredients are low for {menuAlerts.length} menu {menuAlerts.length === 1 ? 'item' : 'items'}</strong>
      {menuAlerts.slice(0,8).map(product=><div key={product.id} className="stock-alert"><span className="stock-alert-icon"><Icon name="kitchen" size={18}/></span><div><strong>{product.name}</strong><small>Low: {product.lowLines.map(line=>`${line.name} (${line.stock} ${line.unit})`).join(', ')}</small></div><span className="badge warn">{product.stock == null ? '—' : `${product.stock} left`}</span></div>)}
      {pages.some(([key])=>key==='menu') && <button className="button secondary" onClick={()=>go('menu/food')}>Open menu</button>}</div>}{currentAlerts.map(product=><div key={product.id} className="stock-alert"><span className="stock-alert-icon"><Icon name="package" size={18}/></span><div><strong>{product.name}</strong><small>{product.sku}</small></div><span className="badge warn">{product.stock} left</span></div>)}{!currentAlerts.length && !menuAlerts.length && <p className="empty">No stock alerts for this store.</p>}</div>{pages.some(([key])=>key==='inventory')&&<button className="button secondary" onClick={()=>go('inventory')}>Open inventory</button>}</Dialog>}
    {panel === 'account' && <Dialog title="Your account" onClose={()=>setPanel('')}><div className="account-menu"><p><strong>{session.user.name}</strong><br/>{session.user.email}</p>{scope==='platform' && <><button type="button" className="button secondary" onClick={()=>go('profile')}><Icon name="edit" size={16}/> Edit profile</button><a className="button secondary" href="/"><Icon name="external" size={16}/> Business workspace</a></>}{onDemo && <a className="button secondary" href="/register"><Icon name="plus" size={16}/> Create a trial business</a>}<button className="button secondary" onClick={()=>logOut(true)}><Icon name="logout" size={16}/> Sign out</button></div></Dialog>}
    {notice && <div className={`toast ${notice.type}`} role="status"><Icon name={notice.type==='error'?'warning':'check'} size={20}/>{notice.text}<button className="icon-button" aria-label="Dismiss message" onClick={()=>setNotice(null)}><Icon name="close" size={16}/></button></div>}
  </div>;
}

function App() {
  const [session,setSession] = useState(null);
  const [token,setToken] = useState(sessionStorage.getItem(tokenKey));
  const currentToken = useRef(token);
  const [busy,setBusy] = useState(true);
  const [error,setError] = useState('');
  const [registerMode,setRegisterMode] = useState(registrationPage);
  const [templates,setTemplates] = useState(null);
  const [showDemo,setShowDemo] = useState(false);
  const [demoPending,setDemoPending] = useState('');
  const [demoError,setDemoError] = useState('');
  const [welcoming,setWelcoming] = useState(false);
  const runOnce = useRef(false);
  const finishWelcome = useCallback(()=>setWelcoming(false),[]);
  const acceptSession = useCallback(({token:next,...identity})=>{
    sessionStorage.setItem(tokenKey,next);
    currentToken.current=next;
    setToken(next);setSession(identity);
    setWelcoming(!identity.business?.trialLocked && !document.hidden && !matchMedia('(prefers-reduced-motion: reduce)').matches);
  },[]);
  const logIn = useCallback(async (email,password)=>{
    setBusy(true);setError('');
    try {
      acceptSession(await request(scope,'login',{method:'POST',body:{email,password}}));
    } catch(error) {setError(error.message);} finally {setBusy(false);}
  },[acceptSession]);
  const logOut = useCallback((remote = true,fromToken)=>{
    const active=currentToken.current;
    if (fromToken && active!==fromToken) return;
    if (remote && active) request(scope,'logout',{method:'POST',token:active}).catch(()=>{});
    currentToken.current=null;
    sessionStorage.removeItem(tokenKey);setToken(null);setSession(null);setError('');setWelcoming(false);
  },[]);
  const refreshSession = useCallback(async()=>{
    if (!token) return;
    try {
      const identity=await request(scope,'me',{token});
      if (currentToken.current===token) setSession(identity);
      return identity;
    } catch(error) {
      if (error.status===401) logOut(false,token);
      throw error;
    }
  },[token,logOut]);
  const subscriptionApi = useCallback(async (path,options)=>{
    try { return await request('tenant',path,{...options,token}); }
    catch(error) {
      if (error.status===401) logOut(false,token);
      throw error;
    }
  },[token,logOut]);
  const canRequestTemplates = scope==='tenant' && !registerMode && (!session || !!session.demoTemplate);
  useEffect(()=>{
    if (!canRequestTemplates || !showDemo) return;
    const controller = new AbortController();
    request('tenant','demo/templates',{signal:controller.signal}).then(result=>{
      if (!controller.signal.aborted) setTemplates(result);
    }).catch(error=>{if (!controller.signal.aborted) setDemoError(error.status === 404 ? 'Demo restaurants are unavailable on this server.' : 'Could not load demo restaurants. Close this window and try again.');});
    return ()=>controller.abort();
  },[canRequestTemplates,showDemo]);
  async function chooseDemo(template) {
    if (!canRequestTemplates || demoPending) return;
    setDemoPending(template);setDemoError('');
    try {
      const next=await request('tenant','demo/login',{method:'POST',body:{template}});
      const previous=currentToken.current;
      history.replaceState(null,'',`${location.pathname}${location.search}#overview`);
      window.scrollTo({top:0});
      acceptSession(next);
      setError('');setShowDemo(false);
      if (previous && previous!==next.token) request('tenant','logout',{method:'POST',token:previous}).catch(()=>{});
    } catch(error) {setDemoError(error.message);}
    finally {setDemoPending('');}
  }
  async function registerBusiness(body) {
    setBusy(true);setError('');
    try {
      const created=await request('tenant','register',{method:'POST',body});
      logOut(true);
      history.replaceState(null,'','/#overview');
      setRegisterMode(false);
      try {
        acceptSession(await request('tenant','login',{method:'POST',body:{email:created.email,password:body.password}}));
      } catch {
        setError('Your trial workspace is ready. Sign in with the email and password you registered.');
      }
    } catch(error) {
      setError(error.message);
    } finally {setBusy(false);}
  }
  useEffect(()=>{
    if (runOnce.current) return;
    runOnce.current = true;
    if (registrationPage) setBusy(false);
    else if (token) refreshSession().catch(error=>{logOut(false,token);setError(error.message);}).finally(()=>setBusy(false));
    else setBusy(false);
  },[token,refreshSession,logOut]);
  useEffect(()=>{
    if (scope !== 'platform' || busy) return;
    const currentPath = session ? platformPath : adminLoginPath;
    if (location.pathname !== currentPath) history.replaceState(history.state,'',`${currentPath}${location.search}${location.hash}`);
  },[session,busy]);
  const trialEnd=session?.business?.subscriptionStatus==='trial' ? session.business.trialEndsAt : null;
  const customLogo=session?.business?.branding?.logo;
  const customName=session?.business?.name;
  useEffect(()=>{
    document.title=scope==='platform' ? 'RestoMaster | Platform administration' : customLogo ? `${customName} | Workspace` : registerMode ? 'Start a free trial | RestoMaster' : 'RestoMaster | Restaurant workspace';
    if (!customLogo) return;
    const favicon=document.createElement('link');
    favicon.rel='icon';favicon.href=customLogo;
    document.head.append(favicon);
    return ()=>favicon.remove();
  },[customLogo,customName,registerMode]);
  useEffect(()=>{
    if (!trialEnd) return;
    const update=()=>refreshSession().catch(()=>{});
    const expiryTimer=setTimeout(update,Math.max(1000,Date.parse(trialEnd)-Date.now()+1000));
    window.addEventListener('focus',update);
    return()=>{clearTimeout(expiryTimer);window.removeEventListener('focus',update);};
  },[trialEnd,refreshSession]);
  if (registerMode) return <AuthScaffold><TrialRegistration brand={<WorkspaceBrand/>} onRegister={registerBusiness} error={error} busy={busy}/></AuthScaffold>;
  if (session?.business?.trialLocked) return <AuthScaffold><TrialPaused brand={<WorkspaceBrand business={session.business}/>} business={session.business} refresh={refreshSession} onSignOut={()=>logOut(true)} subscriptionApi={['owner','admin'].includes(session.user.role) ? subscriptionApi : undefined}/></AuthScaffold>;
  const onDemo = canRequestTemplates && !busy ? ()=>{setTemplates(null);setDemoError('');setShowDemo(true);} : null;
  return <>
    {session && kitchenPage ? <KitchenStandalone session={session} token={token} logOut={logOut}/> : session ? <Workspace key={`${session.business?.id || scope}:${session.user.id}`} session={session} token={token} logOut={logOut} refreshSession={refreshSession} onDemo={onDemo} welcoming={welcoming}/> : busy && !error ? <main className="splash"><WorkspaceBrand/><p role="status">Opening workspace…</p></main> : <AuthScaffold><Login onLogin={logIn} busy={busy} error={error} onDemo={onDemo}/></AuthScaffold>}
    {session && welcoming && !kitchenPage && <WelcomeIntro session={session} onDone={finishWelcome}/>}
    {onDemo && showDemo && <DemoPicker templates={templates} current={session?.demoTemplate} pending={demoPending} error={demoError} onChoose={chooseDemo} onClose={()=>setShowDemo(false)}/>}
  </>;
}

createRoot(document.getElementById('root')).render(<App/>);
