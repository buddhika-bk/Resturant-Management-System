import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator, Animated, BackHandler, Easing, FlatList, Image, Linking, Pressable, ScrollView, StatusBar, StyleSheet, Text,
  TextInput, useColorScheme, View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { businessLogo, businessPalette, businessTheme, mintPalette } from './src/branding';
import { cartTotals, cashChange, errorText, formatDate, formatMoney, labels, lineTotals, quantityUnits, readAmount, readQuantity } from './src/model';
import type { CartLine, Customer, Method, Product, Tender } from './src/model';
import { useReducedMotion, useRegisterEntrance } from './src/motion';
import { native } from './src/storage';
import type { StoredReceipt } from './src/storage';
import { useRegister } from './src/useRegister';

type Screen = 'Register' | 'Drawer' | 'History';
type CashAction = 'open' | 'in' | 'out' | 'close';
type AppearanceMode = 'light' | 'dark';
const emptyTenders: Record<Method, string> = { cash: '', card: '', bank: '' };
const appearanceKey = 'register-appearance';

export default function App() {
  return <SafeAreaProvider><RegisterApp /></SafeAreaProvider>;
}

function RegisterApp() {
  const state = useRegister();
  const systemAppearance = useColorScheme();
  const [preference, setPreference] = useState<AppearanceMode | null>(null);
  const mode = preference ?? (systemAppearance === 'dark' ? 'dark' : 'light');
  const primary = businessTheme(state.register?.login.business.branding)?.primary ?? null;
  useEffect(() => {
    let active = true;
    void native.secureRead(appearanceKey).then(saved => {
      if (active && (saved === 'dark' || saved === 'light')) setPreference(current => current ?? saved);
    }).catch(() => {});
    return () => { active = false; };
  }, []);
  const appearance = useMemo(() => {
    if (!primary && mode === 'light') return defaultAppearance;
    const palette = businessPalette(primary, mode === 'dark');
    return { palette, styles: registerStyles(palette, mode === 'dark') };
  }, [primary, mode]);
  function toggleAppearance() {
    const next = mode === 'dark' ? 'light' : 'dark';
    setPreference(next);
    void native.secureWrite(appearanceKey, next).catch(() => {});
  }

  return <RegisterAppearance.Provider value={appearance}><RegisterScreen state={state} mode={mode} toggleAppearance={toggleAppearance} /></RegisterAppearance.Provider>;
}

function RegisterScreen({ state, mode, toggleAppearance }: { state: ReturnType<typeof useRegister>; mode: AppearanceMode; toggleAppearance: () => void }) {
  const { styles, palette } = useContext(RegisterAppearance);
  const dark = mode === 'dark';
  const nextMode = dark ? 'Light mode' : 'Dark mode';
  const statusBarStyle = dark ? 'light-content' : 'dark-content';
  const [screen, setScreen] = useState<Screen>('Register');
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('All');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [checking, setChecking] = useState(false);
  const [tenders, setTenders] = useState(emptyTenders);
  const [references, setReferences] = useState(emptyTenders);
  const [receipt, setReceipt] = useState<StoredReceipt | null>(null);
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const [warning, setWarning] = useState('');
  const [reauth, setReauth] = useState(false);
  const [showWelcome, setShowWelcome] = useState(false);
  const [cashMode, setCashMode] = useState<CashAction | null>(null);
  const [cashAmount, setCashAmount] = useState('');
  const [cashReason, setCashReason] = useState('');
  const [discount, setDiscount] = useState<{ id: string; input: string } | null>(null);
  const [quantity, setQuantity] = useState<{ id: string; input: string } | null>(null);
  const [customerQuery, setCustomerQuery] = useState('');
  const [customer, setCustomer] = useState<Customer | undefined>();
  const [address, setAddress] = useState(__DEV__ ? 'http://10.0.2.2:8000' : '');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [device, setDevice] = useState('');
  const { register } = state;
  const reducedMotion = useReducedMotion();
  const welcomeActive = !!register && showWelcome && !reducedMotion;
  const dismissWelcome = useCallback(() => setShowWelcome(false), []);
  const entrance = useRegisterEntrance(screen, welcomeActive, !!register && !reauth, reducedMotion);
  const branding = register?.login.business.branding;
  const logoData = branding?.logo;
  const logo = useMemo(() => businessLogo(logoData), [logoData]);
  const theme = businessTheme(branding);

  useEffect(() => {
    if (!register) return;
    setAddress(register.base);
    setEmail(register.login.user.email);
    setDevice(register.login.device.uuid);
  }, [register]);

  useEffect(() => {
    if (reducedMotion) dismissWelcome();
  }, [dismissWelcome, reducedMotion]);

  useEffect(() => {
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      if (welcomeActive) dismissWelcome();
      else if (reauth) setReauth(false);
      else if (receipt) setReceipt(null);
      else if (checking) setChecking(false);
      else if (screen !== 'Register') setScreen('Register');
      else return running.current;
      setWarning('');
      return true;
    });
    return () => back.remove();
  }, [checking, dismissWelcome, reauth, receipt, screen, welcomeActive]);

  const products = useMemo(() => {
    const value = search.trim().toLowerCase();
    return state.products.filter(item => (category === 'All' || item.category === category) &&
      (!value || [item.name, item.sku, item.barcode].some(field => field?.toLowerCase().includes(value))));
  }, [category, search, state.products]);
  const categories = useMemo(() => [...new Set(['All', ...state.products.map(product => product.category).filter(Boolean)])], [state.products]);
  const totals = cartTotals(cart);
  const currency = register?.login.business.currency ?? 'LKR';
  const money = (amount: number) => formatMoney(amount, currency);
  const openCash = state.cashSessions.find(item => item.status === 'open');
  const methods = register?.login.business.paymentMethods ?? [];
  const currentReceipt = receipt && (state.receipts.find(item => item.receipt.uuid === receipt.receipt.uuid) ?? receipt);

  async function run(task: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    setWarning('');
    setBusy(true);
    try {
      await task();
    } catch (error) {
      setWarning(errorText(error));
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  function navigate(next: Screen) {
    setScreen(next);
    setChecking(false);
    setReceipt(null);
    setDiscount(null);
    setQuantity(null);
    setWarning('');
  }

  function setLineQuantity(item: Product, qty: number) {
    const current = cart.find(line => line.product.id === item.id);
    if (!current && cart.length >= 100) {
      setWarning('This sale already has 100 different items.');
      return;
    }
    const fresh = state.products.find(product => product.id === item.id) ?? item;
    if (qty > 10000 || (qty > (current?.qty ?? 0) && fresh.type === 'product' && qty > fresh.stock)) {
      return false;
    }
    setWarning('');
    if (qty <= 0) setCart(lines => lines.filter(line => line.product.id !== item.id));
    else if (current) setCart(lines => lines.map(line => line.product.id === item.id ?
      { ...line, qty, discount: Math.min(line.discount, lineTotals({ ...line, qty, discount: 0 }).subtotal) } : line));
    else setCart(lines => [...lines, { product: item, qty, discount: 0 }]);
    return true;
  }

  function add(item: Product, delta: number) {
    const current = cart.find(line => line.product.id === item.id);
    const available = state.products.find(product => product.id === item.id)?.stock ?? item.stock;
    const qty = quantityUnits((current?.qty ?? 0) + delta) / 1000;
    const target = !current && item.type === 'product' ? Math.min(available, qty) : qty;
    if (setLineQuantity(item, target) === false) setWarning('This quantity exceeds the available stock or sale limit.');
  }

  function scan(code: string) {
    const value = code.trim().toLowerCase();
    const match = value && state.products.find(product => product.barcode?.toLowerCase() === value || product.sku.toLowerCase() === value);
    if (match) {
      add(match, 1);
      setSearch('');
      setCategory('All');
    }
    return !!match;
  }

  function showCheckout() {
    setWarning('');
    setTenders({ ...emptyTenders, ...(methods.length ? { [methods[0]]: (totals.total / 100).toFixed(2) } : {}) });
    setReferences(emptyTenders);
    setChecking(true);
  }

  function payments(): Tender[] {
    const entered = methods.filter(method => tenders[method]?.trim()).map(method => ({
      method, amount: readAmount(tenders[method]), reference: references[method]?.trim() || undefined,
    }));
    if (entered.some(payment => (payment.reference?.length ?? 0) > 120)) throw new Error('Payment references can contain up to 120 characters.');
    const positive = entered.filter(payment => payment.amount > 0);
    return totals.total === 0 && !positive.length ? entered.slice(0, 1) : positive;
  }

  let change: number | null = null;
  let paymentNote = '';
  if (checking && cart.length) {
    try { change = cashChange(payments(), totals.total); } catch (error) { paymentNote = errorText(error); }
  }

  const warningPanel = warning ? <Text accessibilityRole="alert" style={styles.error}>{warning}</Text> : null;

  if (state.loading) return <SafeAreaView style={styles.center}><StatusBar barStyle={statusBarStyle} /><ActivityIndicator color={palette.primary} size="large" /></SafeAreaView>;

  if (!register || reauth) {
    return <SafeAreaView style={[styles.safe, dark && styles.authGlow]}>
      <StatusBar barStyle={statusBarStyle} />
      <ScrollView contentContainerStyle={styles.auth} keyboardShouldPersistTaps="handled">
        <View style={styles.appearanceControl}><Button label={nextMode} secondary onPress={toggleAppearance} /></View>
        {register ? <View style={styles.wordmark}>
          {logo ? <Image source={{ uri: logo }} style={styles.shopLogo} resizeMode="contain" /> : null}
          <Text style={[styles.wordmarkText, styles.flex]}>{register.login.business.name}</Text>
        </View> : <View style={styles.wordmark}><Text style={styles.mark}>M</Text><Text style={styles.wordmarkText}>MintPOS</Text></View>}
        <Text style={styles.title}>Open your register</Text>
        <Text style={styles.description}>Use the device ID assigned in your business workspace.</Text>
        <View style={styles.card}>
          <Field label="API server" value={address} onChange={setAddress} editable={!register} keyboard="url" placeholder="https://pos.example.com" />
          <Field label="Register device ID" value={device} onChange={setDevice} editable={!register} placeholder="Device ID" />
          <Field label="Email address" value={email} onChange={setEmail} editable={!register} keyboard="email-address" placeholder="cashier@example.com" />
          <Field label="Password" value={password} onChange={setPassword} secret placeholder="Password" />
          {warningPanel}
          {!warning && state.note ? <Text style={styles.error}>{state.note}</Text> : null}
          <Button label={busy ? 'Signing in…' : 'Sign in'} disabled={busy || !password || !address || !email || !device} onPress={() => void run(async () => {
            if (!register && !reducedMotion) setShowWelcome(true);
            try {
              await state.signIn(address, email, password, device);
            } catch (error) {
              dismissWelcome();
              throw error;
            }
            setPassword('');
            setReauth(false);
          })} />
          {register && <Button label="Back to register" secondary onPress={() => setReauth(false)} />}
        </View>
        {__DEV__ && !register ? <Button label="Fill demo credentials" secondary onPress={() => {
          setEmail('cashier@mintpos.test'); setPassword('MintDemo2026!'); setDevice('mint-register-01');
        }} /> : null}
      </ScrollView>
      {register && <BrandFooter />}
    </SafeAreaView>;
  }

  const { business, user, stores } = register.login;
  if (welcomeActive) return <RegisterWelcome name={user.name} business={business.name} logo={logo} dark={dark} onDone={dismissWelcome} />;
  const store = stores.find(item => item.id === register.login.device.storeId)?.name ?? register.login.device.name;
  const locked = state.status === 'Checkout locked' || (!!register.onlineOnly && state.status !== 'Online');
  const cashOnDevice = (openCash?.expected ?? 0) + state.receipts.filter(entry => entry.status === 'pending' &&
    !!openCash && entry.receipt.cashSessionId === openCash.id && !entry.receipt.requiresServer).reduce((sum, entry) => (
    sum + (entry.receipt.payments.find(payment => payment.method === 'cash')?.amount ?? 0) - entry.receipt.change
  ), 0);

  return <SafeAreaView style={styles.safe}>
    <StatusBar barStyle={statusBarStyle} />
    <View style={styles.content}>
      {theme && <View style={[styles.brandAccent, theme.secondary ? {
        experimental_backgroundImage: `linear-gradient(120deg, ${theme.primary}, ${theme.secondary})`,
      } : undefined]} />}
      <View style={[styles.header, dark && styles.headerGlow]}>
        <View style={[styles.flex, styles.shopIdentity]}>
          {logo ? <Image source={{ uri: logo }} style={styles.shopLogo} resizeMode="contain" /> : null}
          <View style={styles.flex}><Text style={styles.eyebrow}>{store}</Text><Text style={styles.heading}>{business.name}</Text></View>
        </View>
        <View style={styles.headerActions}>
          <Pressable accessibilityRole="button" accessibilityLabel={`Sync now. Status ${state.status}`} onPress={() => { void state.sync(); }}
            style={[styles.chip, locked && styles.chipError]}><Text style={[styles.chipText, locked && styles.chipErrorText]}>{state.status}</Text></Pressable>
          <Button label={nextMode} secondary onPress={toggleAppearance} />
        </View>
      </View>
      {state.note && !warning ? <Text accessibilityLiveRegion="polite" style={locked ? styles.error : styles.note}>{state.note}</Text> : null}
      {state.reconnect ? <Button label="Sign in again" secondary onPress={() => setReauth(true)} /> : null}
      {warningPanel}

      {currentReceipt ? <ScrollView contentContainerStyle={styles.stack}>
        <Text style={styles.heading}>{currentReceipt.receipt.requiresServer && currentReceipt.status !== 'synced' ? 'Sale status' : 'Receipt'}</Text>
        <ReceiptCard item={currentReceipt} logo={logo} />
        <Button label="Print receipt" secondary disabled={busy || (currentReceipt.receipt.requiresServer && currentReceipt.status !== 'synced')}
          onPress={() => void run(() => print(currentReceipt, logo))} />
        <Button label={screen === 'History' ? 'Back to history' : 'New sale'} onPress={() => { setReceipt(null); setWarning(''); }} />
      </ScrollView> : null}

      {!currentReceipt && screen === 'Register' && !checking ? <>
        <Animated.View style={[styles.registerControls, entrance.heading]}>
          {!openCash && <Button label="Open a cash session to sell" secondary onPress={() => { navigate('Drawer'); setCashMode('open'); }} />}
          <Field label="Find items" value={search} onChange={setSearch} onSubmit={() => { scan(search); }} placeholder="Search products or scan a barcode" />
          <Button label="Scan barcode" secondary disabled={busy} onPress={() => void run(async () => {
            const code = await native.scanBarcode();
            if (code && !scan(code)) setWarning('This barcode is not in the current store catalogue.');
          })} />
          <View><ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tags} keyboardShouldPersistTaps="handled">
            {categories.map(tag => <Pressable key={tag} accessibilityRole="button" accessibilityState={{ selected: category === tag }}
              onPress={() => setCategory(tag)} style={[styles.tag, category === tag && styles.tagActive]}>
              <Text style={[styles.chipText, category === tag && styles.tagActiveText]}>{tag}</Text>
            </Pressable>)}
          </ScrollView></View>
        </Animated.View>
        <Animated.View style={[styles.flex, entrance.body]}>
          <FlatList data={products} keyExtractor={item => String(item.id)} style={styles.list} contentContainerStyle={styles.stack}
            keyboardShouldPersistTaps="handled" ListEmptyComponent={<Text style={styles.description}>{search ? 'No matching items.' : 'No active items in this store catalogue.'}</Text>}
            renderItem={({ item }) => <Pressable accessibilityRole="button" accessibilityLabel={`Add ${item.name}`}
              accessibilityState={{ disabled: item.type === 'product' && item.stock <= 0 }} disabled={item.type === 'product' && item.stock <= 0}
              style={({ pressed }) => [styles.card, styles.row, pressed && styles.selection]} onPress={() => add(item, 1)}>
              <View style={styles.flex}><Text style={styles.itemName}>{item.name}</Text><Text style={styles.muted}>{item.sku} · {item.type === 'service' ? 'Service' : `${Math.max(0, item.stock)} available`}</Text></View>
              <Text style={styles.amount}>{money(item.price)}</Text><Text style={styles.plus}>+</Text>
            </Pressable>} />
        </Animated.View>
        <Button label={`Review cart · ${cart.length} lines · ${money(totals.total)}`}
          disabled={!cart.length} onPress={showCheckout} />
      </> : null}

      {!currentReceipt && screen === 'Register' && checking ? <ScrollView contentContainerStyle={styles.stack} keyboardShouldPersistTaps="handled">
        <View style={styles.row}><Text style={[styles.heading, styles.flex]}>Checkout</Text><Button label="Catalogue" secondary onPress={() => setChecking(false)} /></View>
        {cart.map(line => <View key={String(line.product.id)} style={styles.card}>
          <View style={styles.row}><Text style={[styles.itemName, styles.flex]}>{line.product.name}</Text><Text style={styles.amount}>{money(lineTotals(line).total)}</Text></View>
          <View style={styles.row}>
            <Button label="−" accessibilityLabel={`Remove one ${line.product.name}`} secondary onPress={() => add(line.product, -1)} />
            <Button label={String(line.qty)} accessibilityLabel={`Edit quantity of ${line.product.name}`} secondary
              onPress={() => setQuantity({ id: String(line.product.id), input: String(line.qty) })} />
            <Button label="+" accessibilityLabel={`Add one ${line.product.name}`} secondary onPress={() => add(line.product, 1)} />
            <View style={styles.flex} />
            <Button label={line.discount ? money(line.discount) : 'Discount'} secondary onPress={() => setDiscount({ id: String(line.product.id), input: (line.discount / 100).toFixed(2) })} />
          </View>
          {quantity?.id === String(line.product.id) ? <>
            <Field label="Quantity" value={quantity.input} onChange={input => setQuantity({ ...quantity, input })} keyboard="decimal-pad" />
            <Button label="Apply quantity" secondary onPress={() => { void run(async () => {
              const next = readQuantity(quantity.input);
              if (!setLineQuantity(line.product, next)) throw new Error('This quantity exceeds the available stock or sale limit.');
              setQuantity(null);
            }); }} />
          </> : null}
          {discount?.id === String(line.product.id) ? <>
            <Field label="Line discount" value={discount.input} onChange={input => setDiscount({ ...discount, input })} keyboard="decimal-pad" />
            <Button label="Apply discount" secondary onPress={() => { void run(async () => {
              const amount = readAmount(discount.input);
              if (amount > lineTotals(line).subtotal) throw new Error('The discount exceeds the line subtotal.');
              setCart(lines => lines.map(item => item.product.id === line.product.id ? { ...item, discount: amount } : item));
              setDiscount(null);
            }); }} />
          </> : null}
        </View>)}
        <View style={styles.card}>
          <AmountRow name="Subtotal" amount={money(totals.subtotal)} />
          <AmountRow name="Discount" amount={money(totals.discount)} />
          <AmountRow name="Tax" amount={money(totals.tax)} />
          <AmountRow name="Total" amount={money(totals.total)} strong />
        </View>
        {!!register.customers?.length && <View style={styles.card}>
          {customer ? <View style={styles.row}>
            <Text style={[styles.itemName, styles.flex]}>{customer.name}</Text>
            <Button label="Remove customer" secondary onPress={() => setCustomer(undefined)} />
          </View> : <>
            <Field label="Customer (optional)" value={customerQuery} onChange={setCustomerQuery} placeholder="Search by name" />
            {customerQuery.trim() && register.customers.filter(item => item.name.toLowerCase().includes(customerQuery.trim().toLowerCase()))
              .slice(0, 5).map(item => <Button key={String(item.id)} label={item.name} secondary onPress={() => {
                setCustomer(item); setCustomerQuery('');
              }} />)}
          </>}
        </View>}
        <View style={styles.card}>
          <Text style={styles.itemName}>Payments</Text>
          <Text style={styles.description}>Enter amounts for each payment method used.</Text>
          {methods.map(method => <View key={method} style={styles.stack}>
            <Field label={labels[method]} value={tenders[method]} keyboard="decimal-pad" placeholder="0.00"
              onChange={value => setTenders(old => ({ ...old, [method]: value }))} />
            {method !== 'cash' && Number(tenders[method]) > 0 ? <Field label={`${labels[method]} reference`} value={references[method]}
              onChange={value => setReferences(old => ({ ...old, [method]: value }))} placeholder="Optional reference" /> : null}
          </View>)}
          {change !== null ? <AmountRow name="Cash change" amount={money(change)} strong /> : <Text style={styles.muted}>{paymentNote}</Text>}
        </View>
        {!openCash && <Text style={styles.error}>Open a cash session before taking payments.</Text>}
        <Button label={busy ? 'Saving…' : 'Complete sale'} disabled={busy || locked || !openCash || !cart.length || change === null}
          onPress={() => void run(async () => {
            setReceipt(await state.checkout(cart, payments(), customer));
            setCart([]); setChecking(false); setDiscount(null); setQuantity(null); setCustomer(undefined); setCustomerQuery('');
          })} />
      </ScrollView> : null}

      {!currentReceipt && screen === 'Drawer' ? <ScrollView contentContainerStyle={styles.stack} keyboardShouldPersistTaps="handled">
        <Animated.View style={entrance.heading}><Text style={styles.heading}>Cash drawer</Text></Animated.View>
        <Animated.View style={[styles.card, entrance.body]}>
          <Text style={styles.itemName}>{openCash ? 'Session open' : 'Drawer closed'}</Text>
          <Text style={styles.description}>{user.name} · {register.login.device.name}</Text>
          {openCash && <>
            <AmountRow name="Opening float" amount={money(openCash.opening)} />
            <AmountRow name="Expected cash on this device" amount={money(cashOnDevice)} strong />
          </>}
          <View style={styles.row}>
            {!openCash ? <Button label="Open drawer" onPress={() => setCashMode('open')} /> : <>
              <Button label="Cash in" secondary onPress={() => setCashMode('in')} />
              <Button label="Cash out" secondary onPress={() => setCashMode('out')} />
              <Button label="Close drawer" onPress={() => setCashMode('close')} />
            </>}
          </View>
        </Animated.View>
        {cashMode && <View style={styles.card}>
          <Text style={styles.itemName}>{{ open: 'Opening float', in: 'Cash in', out: 'Cash out', close: 'Close drawer' }[cashMode]}</Text>
          <Field label={cashMode === 'close' ? 'Cash counted' : 'Amount'} value={cashAmount} onChange={setCashAmount} keyboard="decimal-pad" placeholder="0.00" />
          {cashMode !== 'open' && <Field label="Reason" value={cashReason} onChange={setCashReason} placeholder="Record the reason" />}
          {cashMode === 'close' && state.pending > 0 && <Text style={styles.note}>Pending sales must sync before closing.</Text>}
          <View style={styles.row}>
            <Button label="Cancel" secondary onPress={() => { setCashMode(null); setCashAmount(''); setCashReason(''); }} />
            <Button label={busy ? 'Saving…' : 'Save'} disabled={busy || !cashAmount.trim()} onPress={() => void run(async () => {
              const amount = readAmount(cashAmount);
              if ((cashMode === 'in' || cashMode === 'out') && (!amount || !cashReason.trim())) throw new Error('Enter a movement amount and reason.');
              if (cashMode === 'close' && amount !== cashOnDevice && !cashReason.trim()) throw new Error('Record the reason for the cash difference.');
              await state.cashAction(cashMode === 'in' || cashMode === 'out' ? 'move' : cashMode, cashMode === 'out' ? -amount : amount, cashReason.trim());
              setCashMode(null); setCashAmount(''); setCashReason('');
            })} />
          </View>
        </View>}
        {state.cashSessions.filter(item => item.status === 'closed').map(session => <View key={String(session.id)} style={styles.card}>
          <Text style={styles.itemName}>Closed session</Text><Text style={styles.muted}>{formatDate(session.openedAt, business.timezone)}</Text>
          <AmountRow name="Expected" amount={money(session.expected)} />
          <AmountRow name="Counted" amount={money(session.counted ?? 0)} />
          <AmountRow name="Variance" amount={money(session.variance ?? 0)} strong />
        </View>)}
      </ScrollView> : null}

      {!currentReceipt && screen === 'History' ? <>
        <Animated.View style={[styles.row, entrance.heading]}><Text style={[styles.heading, styles.flex]}>Sales history</Text><Text style={styles.muted}>{state.pending} pending</Text></Animated.View>
        <Animated.View style={[styles.flex, entrance.body]}>
          <FlatList data={state.receipts} style={styles.list} keyExtractor={item => item.receipt.uuid} contentContainerStyle={styles.stack}
            ListEmptyComponent={<Text style={styles.description}>Completed sales appear here.</Text>} renderItem={({ item }) =>
            <Pressable style={[styles.card, styles.row]} accessibilityRole="button" onPress={() => setReceipt(item)}>
              <View style={styles.flex}><Text style={styles.itemName}>{receiptNumber(item)}</Text>
                <Text style={styles.muted}>{formatDate(item.receipt.soldAt, item.receipt.timezone)} · {saleStatus(item)}</Text></View>
              <Text style={styles.amount}>{formatMoney(item.receipt.total, item.receipt.currency)}</Text>
            </Pressable>} />
        </Animated.View>
        {register.lease && <Text style={styles.muted}>Offline checkout authorized until {formatDate(register.lease.expiresAt, business.timezone)}</Text>}
        <Button label="Sign out" secondary disabled={busy} onPress={() => void run(async () => {
          await state.signOut(); setCart([]); setCustomer(undefined); setCustomerQuery(''); navigate('Register');
        })} />
      </> : null}

      {!currentReceipt && !checking && <View style={styles.nav} accessibilityRole="tablist">
        {(['Register', 'Drawer', 'History'] as Screen[]).map(tab => <Pressable key={tab} accessibilityRole="tab"
          accessibilityState={{ selected: screen === tab }} onPress={() => navigate(tab)} style={[styles.navTab, screen === tab && styles.tagActive]}>
          <Text style={[styles.chipText, screen === tab && styles.tagActiveText]}>{tab}</Text>
        </Pressable>)}
      </View>}
    </View>
    <BrandFooter />
  </SafeAreaView>;
}

function RegisterWelcome({ name, business, logo, dark, onDone }: {
  name: string; business: string; logo: string | null; dark: boolean; onDone: () => void;
}) {
  const { styles } = useContext(RegisterAppearance);
  const firstName = name.trim().split(/\s+/)[0];
  const [progress] = useState(() => new Animated.Value(0));

  useEffect(() => {
    const timeline = Animated.timing(progress, {
      toValue: 1, duration: 820, easing: Easing.linear, useNativeDriver: true, isInteraction: false,
    });
    const timeout = setTimeout(onDone, 1000);
    timeline.start(({ finished }) => {
      if (!finished) return;
      clearTimeout(timeout);
      onDone();
    });
    return () => {
      clearTimeout(timeout);
      timeline.stop();
    };
  }, [onDone, progress]);

  return <SafeAreaView style={[styles.safe, dark && styles.authGlow]}>
    <StatusBar barStyle={dark ? 'light-content' : 'dark-content'} />
    <View style={styles.welcomeCenter}>
      <Animated.View style={[styles.welcomeMark, {
        opacity: progress.interpolate({ inputRange: [0, 0.25, 0.82, 1], outputRange: [0.25, 1, 1, 0.3] }),
        transform: [{ scale: progress.interpolate({ inputRange: [0, 0.31, 0.55, 1], outputRange: [0.82, 1.07, 1, 0.98] }) }],
      }]} accessible={false}>
        {logo ? <Image source={{ uri: logo }} style={styles.shopLogo} resizeMode="contain" /> : <Text style={styles.welcomeInitial}>M</Text>}
      </Animated.View>
      <Animated.View style={[styles.welcomeCopy, {
        opacity: progress.interpolate({ inputRange: [0, 0.18, 0.47, 0.82, 1], outputRange: [0, 0, 1, 1, 0.4] }),
        transform: [{ translateY: progress.interpolate({ inputRange: [0, 0.18, 0.47, 1], outputRange: [10, 10, 0, 0] }) }],
      }]}>
        <Text style={[styles.title, styles.welcomeText]} accessibilityRole="header" accessibilityLiveRegion="polite">{firstName ? `Welcome, ${firstName}` : 'Welcome'}</Text>
        <Text style={[styles.description, styles.welcomeText]}>{business}</Text>
      </Animated.View>
      <Button label="Skip welcome" secondary onPress={onDone} />
    </View>
    <BrandFooter />
  </SafeAreaView>;
}

function Button({ label, onPress, secondary, disabled, accessibilityLabel }: {
  label: string; onPress: () => void; secondary?: boolean; disabled?: boolean; accessibilityLabel?: string;
}) {
  const { styles } = useContext(RegisterAppearance);
  return <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel} accessibilityState={{ disabled }} disabled={disabled}
    onPress={onPress} style={({ pressed }) => [styles.button, secondary && styles.secondary, pressed && styles.pressed, disabled && styles.disabled]}>
    <Text style={[styles.buttonText, secondary && styles.secondaryText, disabled && styles.disabledText]}>{label}</Text>
  </Pressable>;
}

function Field({ label, value, onChange, placeholder, secret, keyboard, editable, onSubmit }: {
  label: string; value: string; onChange: (value: string) => void; placeholder?: string; secret?: boolean;
  keyboard?: 'default' | 'decimal-pad' | 'email-address' | 'url'; editable?: boolean; onSubmit?: () => void;
}) {
  const { styles, palette } = useContext(RegisterAppearance);
  return <View style={styles.field}>
    <Text style={styles.label}>{label}</Text>
    <TextInput value={value} onChangeText={onChange} onSubmitEditing={onSubmit} style={styles.input} accessibilityLabel={label}
      placeholder={placeholder} placeholderTextColor={palette.muted} secureTextEntry={secret} keyboardType={keyboard}
      autoCapitalize="none" autoCorrect={false} editable={editable} returnKeyType={onSubmit ? 'search' : 'done'} />
  </View>;
}

function AmountRow({ name, amount, strong }: { name: string; amount: string; strong?: boolean }) {
  const { styles } = useContext(RegisterAppearance);
  return <View style={styles.row}><Text style={[styles.flex, strong ? styles.itemName : styles.muted]}>{name}</Text>
    <Text style={strong ? styles.itemName : styles.amount}>{amount}</Text></View>;
}

function BrandFooter() {
  const { styles } = useContext(RegisterAppearance);
  return <View style={styles.brandFooter}>
    <View accessible accessibilityLabel="Copyright © 2026 MintPOS, All rights reserved." style={styles.footerCopyright}>
      <Text style={styles.brandFooterText}>Copyright © <Text style={styles.footerYear}>2026</Text></Text>
      <View style={styles.footerWordmark}>
        <Image source={require('./assets/mintpos-logo.png')} resizeMode="contain" style={styles.mintposFooterLogo} />
        <Text style={styles.brandFooterText}>,</Text>
      </View>
      <Text style={styles.brandFooterText}>All rights reserved.</Text>
    </View>
    <Pressable accessibilityRole="link" accessibilityLabel="Powered by webpoint.lk"
      onPress={() => { void Linking.openURL('https://webpoint.lk/').catch(() => {}); }} style={styles.footerCredit}>
      <Text style={styles.brandFooterText}>Powered by <Text style={styles.webpointLink}>webpoint.lk</Text></Text>
    </Pressable>
  </View>;
}

const syncLabel = { pending: 'Saved on device', synced: 'Synced', conflict: 'Needs review', rejected: 'Rejected by server' };

function receiptNumber(item: StoredReceipt) {
  return item.serverNumber ?? `R-${item.receipt.uuid.slice(0, 8).toUpperCase()}`;
}

function saleStatus(item: StoredReceipt) {
  return item.status === 'pending' && item.receipt.requiresServer ? 'Waiting for server confirmation' : syncLabel[item.status];
}

function ReceiptCard({ item, logo }: { item: StoredReceipt; logo: string | null }) {
  const { styles } = useContext(RegisterAppearance);
  const { receipt } = item;
  const money = (amount: number) => formatMoney(amount, receipt.currency);
  return <View style={styles.card}>
    {logo ? <Image source={{ uri: logo }} style={styles.receiptLogo} resizeMode="contain" /> : null}
    <Text style={styles.itemName}>{receipt.business}</Text>
    <Text style={styles.muted}>{receipt.store} · {receipt.cashier}</Text>
    {receipt.customer && <Text style={styles.muted}>{receipt.customer}</Text>}
    <Text style={styles.muted}>{receiptNumber(item)} · {formatDate(receipt.soldAt, receipt.timezone)}</Text>
    <Text style={styles.chipText}>{saleStatus(item)}</Text>
    {item.detail ? <Text style={styles.error}>{item.detail}</Text> : null}
    <View style={styles.rule} />
    {receipt.lines.map((line, index) => <AmountRow key={`${index}-${line.name}`} name={`${line.quantity} × ${line.name}`} amount={money(line.total)} />)}
    <View style={styles.rule} />
    <AmountRow name="Subtotal" amount={money(receipt.subtotal)} />
    {receipt.discount > 0 && <AmountRow name="Discount" amount={money(receipt.discount)} />}
    <AmountRow name="Tax" amount={money(receipt.tax)} />
    <AmountRow name="Total" amount={money(receipt.total)} strong />
    {receipt.payments.map(payment => <AmountRow key={payment.method} name={labels[payment.method]} amount={money(payment.amount)} />)}
    {receipt.change > 0 && <AmountRow name="Change" amount={money(receipt.change)} />}
    {receipt.footer && <Text style={styles.muted}>{receipt.footer}</Text>}
  </View>;
}

function print(item: StoredReceipt, logo: string | null) {
  const receipt = item.receipt;
  const escape = (value: string) => value.replace(/[&<>"']/g, char => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char] ?? char
  ));
  const money = (amount: number) => escape(formatMoney(amount, receipt.currency));
  const rows = receipt.lines.map(line => `<tr><td>${line.quantity} × ${escape(line.name)}</td><td>${money(line.total)}</td></tr>`).join('');
  const paid = receipt.payments.map(payment => `<p>${labels[payment.method]} ${money(payment.amount)}</p>`).join('');
  return native.printReceipt(`<!DOCTYPE html><html><head><meta charset="UTF-8"><style>
    body{font:16px sans-serif;color:#102d25;padding:24px}img{display:block;max-width:144px;max-height:64px;object-fit:contain}table{width:100%;border-collapse:collapse}td{padding:8px 0;border-bottom:1px solid #ddd}td:last-child{text-align:right}
    </style></head><body>${logo ? `<img src="${escape(logo)}" alt="">` : ''}<h1>${escape(receipt.business)}</h1><p>${escape(receipt.store)} · ${escape(receipt.cashier)}</p>
    ${receipt.customer ? `<p>${escape(receipt.customer)}</p>` : ''}
    <p>${escape(receiptNumber(item))} · ${escape(formatDate(receipt.soldAt, receipt.timezone))}</p><table>${rows}</table>
    <p>Subtotal ${money(receipt.subtotal)} · Discount ${money(receipt.discount)} · Tax ${money(receipt.tax)}</p>
    <h2>Total ${money(receipt.total)}</h2>${paid}${receipt.change ? `<p>Change ${money(receipt.change)}</p>` : ''}
    <p>${escape(receipt.footer ?? '')}</p></body></html>`, receiptNumber(item));
}

const registerStyles = (palette: typeof mintPalette, dark = false) => StyleSheet.create({
  safe: { flex: 1, backgroundColor: palette.bg },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: palette.bg },
  content: { flex: 1, width: '100%', maxWidth: 850, alignSelf: 'center', padding: 16, gap: 12 },
  auth: { width: '100%', maxWidth: 480, alignSelf: 'center', padding: 24, paddingTop: 54, gap: 16 },
  authGlow: { experimental_backgroundImage: `radial-gradient(ellipse farthest-corner at 14% 13%, ${palette.glow} 0%, ${palette.bg} 66%)` },
  welcomeCenter: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16, padding: 20 },
  welcomeMark: { width: 88, height: 88, alignItems: 'center', justifyContent: 'center', backgroundColor: palette.tint, borderColor: palette.border, borderWidth: 1, borderRadius: 28 },
  welcomeInitial: { color: palette.accentInk, fontSize: 39, fontWeight: '900' },
  welcomeCopy: { alignItems: 'center', gap: 4 },
  welcomeText: { textAlign: 'center' },
  wordmark: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  mark: { backgroundColor: palette.tint, color: palette.accentInk, fontWeight: '900', paddingHorizontal: 12, paddingVertical: 5, borderRadius: 12, fontSize: 24 },
  wordmarkText: { color: palette.ink, fontSize: 22, fontWeight: '800' },
  title: { color: palette.ink, fontSize: 35, fontWeight: '800', letterSpacing: -1.1 },
  heading: { color: palette.ink, fontSize: 25, fontWeight: '800', letterSpacing: -0.55 },
  itemName: { color: palette.ink, fontSize: 17, fontWeight: '700' },
  amount: { color: palette.ink, fontSize: 15, fontWeight: '700' },
  description: { color: palette.muted, lineHeight: 22, fontSize: 15 },
  muted: { color: palette.muted, fontSize: 13, lineHeight: 19 },
  label: { color: palette.ink, fontSize: 14, fontWeight: '700' },
  eyebrow: { color: palette.muted, fontSize: 14, fontWeight: '700' },
  header: { flexDirection: 'row', alignItems: 'center', gap: 10, justifyContent: 'space-between' },
  headerGlow: {
    backgroundColor: palette.surface, borderColor: palette.border, borderWidth: 1, borderRadius: 17,
    padding: 10, experimental_backgroundImage: `radial-gradient(ellipse farthest-corner at 0% 0%, ${palette.glow} 0%, ${palette.surface} 76%)`,
  },
  headerActions: { alignItems: 'flex-end', gap: 4 },
  appearanceControl: { alignSelf: 'flex-end' },
  shopIdentity: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  shopLogo: { width: 76, height: 44, borderRadius: 8, backgroundColor: '#fff' },
  receiptLogo: { width: 110, height: 52, backgroundColor: dark ? '#fff' : undefined },
  brandAccent: { height: 7, borderRadius: 5, backgroundColor: palette.primary },
  brandFooter: { width: '100%', flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', alignItems: 'center', columnGap: 6, minHeight: 44, paddingHorizontal: 16, paddingVertical: 6, borderTopWidth: 1, borderTopColor: palette.border, backgroundColor: '#fff' },
  footerCopyright: { flexShrink: 1, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', flexWrap: 'wrap', columnGap: 3 },
  footerWordmark: { flexDirection: 'row', alignItems: 'center' },
  mintposFooterLogo: { width: 71, height: 21 },
  footerCredit: { alignItems: 'center', justifyContent: 'center', minHeight: 44, flexShrink: 1 },
  brandFooterText: { color: '#4C6C61', fontSize: 11 },
  footerYear: { fontWeight: '700' },
  webpointLink: { color: '#144E94', textDecorationLine: 'underline', fontWeight: '700' },
  chip: { minHeight: 44, borderRadius: 23, backgroundColor: palette.tint, paddingHorizontal: 13, justifyContent: 'center' },
  chipError: { backgroundColor: palette.pink },
  chipErrorText: { color: palette.red },
  chipText: { color: palette.accentInk, fontSize: 13, fontWeight: '800' },
  stack: { gap: 10, paddingBottom: 5 },
  tags: { gap: 6, paddingBottom: 2 },
  tag: { borderWidth: 1, borderColor: palette.border, borderRadius: 24, paddingHorizontal: 14, minHeight: 40, justifyContent: 'center' },
  tagActive: { backgroundColor: dark ? palette.primary : palette.tint, borderColor: dark ? palette.primary : palette.tint },
  tagActiveText: { color: dark ? palette.onPrimary : palette.accentInk },
  card: { padding: 14, backgroundColor: palette.surface, borderWidth: 1, borderColor: palette.border, borderRadius: 17, gap: 10 },
  registerControls: { gap: 12 },
  field: { gap: 6 },
  input: { borderWidth: 1, borderColor: palette.border, backgroundColor: palette.surface, borderRadius: 11, paddingHorizontal: 12, minHeight: 48, color: palette.ink, fontSize: 16 },
  button: { paddingHorizontal: 14, paddingVertical: 10, minHeight: 46, alignItems: 'center', justifyContent: 'center', backgroundColor: palette.primary, borderRadius: 12 },
  buttonText: { color: palette.onPrimary, fontWeight: '800', fontSize: 14, textAlign: 'center' },
  secondary: { backgroundColor: palette.tint },
  secondaryText: { color: palette.accentInk },
  pressed: { opacity: 0.75 },
  disabled: { backgroundColor: palette.tint },
  disabledText: { color: palette.muted },
  selection: { backgroundColor: palette.tint },
  row: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  flex: { flex: 1 },
  plus: { fontSize: 23, color: palette.accentInk, fontWeight: '700' },
  list: { flex: 1 },
  nav: { padding: 4, flexDirection: 'row', backgroundColor: palette.surface, borderWidth: 1, borderColor: palette.border, borderRadius: 13 },
  navTab: { paddingVertical: 12, borderRadius: 10, flex: 1, alignItems: 'center', minHeight: 44 },
  note: { padding: 10, color: palette.accentInk, backgroundColor: palette.tint, borderRadius: 10, fontSize: 13 },
  error: { padding: 10, color: palette.red, backgroundColor: palette.pink, borderRadius: 10, fontSize: 14 },
  rule: { height: 1, backgroundColor: palette.border },
});

const defaultAppearance = { palette: mintPalette, styles: registerStyles(mintPalette) };
const RegisterAppearance = createContext(defaultAppearance);
