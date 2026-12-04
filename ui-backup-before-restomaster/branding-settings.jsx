import { useEffect, useRef, useState } from 'react';
import { Icon } from './icons';
import './branding-settings.css';

const logoTypes = 'image/png,image/jpeg,image/webp';
const logoMaxBytes = 512 * 1024;
const logoMaxEdge = 2048;
const defaultTheme = { mode: 'solid', primary: '#0e2a6c', secondary: '#809ad8' };
const channels = ['red', 'green', 'blue'];

const errorMessage = error => error?.message || 'Something went wrong. Please try again.';
const toRgb = hex => hex.slice(1).match(/.{2}/g).map(channel => String(parseInt(channel, 16)));
const toHex = rgb => '#' + rgb.map(channel => Number(channel).toString(16).padStart(2, '0')).join('').toUpperCase();
const normalizedHex = input => /^#?[\da-f]{6}$/i.test(input.trim()) ? '#' + input.trim().replace(/^#/, '').toUpperCase() : null;
const validRgb = channel => /^\d{1,3}$/.test(channel) && Number(channel) <= 255;
const colorFields = color => ({ value: color, hex: color, rgb: toRgb(color), invalid: '' });
const themeFields = (theme = defaultTheme) => ({ mode: theme.mode, primary: colorFields(theme.primary), secondary: colorFields(theme.secondary) });

function readLogo(file) {
  if (!logoTypes.split(',').includes(file.type)) {
    return Promise.reject(new Error('Choose a PNG, JPEG, or WebP image.'));
  }
  if (file.size > logoMaxBytes) {
    return Promise.reject(new Error('Choose a logo of 512 KB or less.'));
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('This image could not be opened. Choose another file.'));
    reader.onload = () => {
      const image = new Image();
      image.onerror = reader.onerror;
      image.onload = () => {
        if (image.naturalWidth > logoMaxEdge || image.naturalHeight > logoMaxEdge) {
          reject(new Error('Choose a logo no larger than 2048 × 2048 pixels.'));
        } else {
          resolve(reader.result);
        }
      };
      image.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

function LogoSettings({ logo, businessName, pending, save }) {
  const [draft, setDraft] = useState(null);
  const [error, setError] = useState('');
  const [reading, setReading] = useState(false);
  const fileVersion = useRef(0);
  const displayedLogo = draft?.src ?? logo;

  async function choose(file) {
    if (!file) return;
    const version = ++fileVersion.current;
    setReading(true);
    setError('');
    setDraft(null);
    try {
      const src = await readLogo(file);
      if (version === fileVersion.current) setDraft({ src, name: file.name });
    } catch (failure) {
      if (version === fileVersion.current) setError(errorMessage(failure));
    } finally {
      if (version === fileVersion.current) setReading(false);
    }
  }

  async function saveLogo(value, message) {
    setError('');
    try {
      await save({ logo: value }, message);
      setDraft(null);
    } catch (failure) {
      setError(errorMessage(failure));
    }
  }

  return <section className="branding-logo-panel" aria-labelledby="branding-logo-title">
    <h3 id="branding-logo-title">Shop logo</h3>
    <div className="branding-logo-preview">
      {displayedLogo ? <img src={displayedLogo} alt={`${businessName || 'Shop'} logo preview`}/> : <span className="branding-logo-empty"><Icon name="stores" size={26}/> No logo uploaded</span>}
    </div>
    <label className="admin-button branding-upload">
      <Icon name="plus" size={16}/> Choose logo
      <input className="sr-only" type="file" aria-label="Upload shop logo" accept={logoTypes} disabled={pending} onChange={event => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        void choose(file);
      }}/>
    </label>
    <p className="admin-muted branding-help">PNG, JPEG, or WebP. Up to 512 KB and 2048 × 2048 pixels.</p>
    {reading && <p className="admin-muted" role="status">Checking image…</p>}
    {draft && <div className="branding-file"><p className="admin-muted">{draft.name}</p>
      <button type="button" className="admin-button text" onClick={() => { setDraft(null); setError(''); }} disabled={pending}>Discard</button>
    </div>}
    {error && <p className="admin-notice error" role="alert">{error}</p>}
    <div className="admin-actions">
      {draft && <button type="button" className="admin-button primary" disabled={pending || reading} onClick={() => saveLogo(draft.src, 'Shop logo saved.')}>Save logo</button>}
      {logo && <button type="button" className="admin-button" disabled={pending || reading} onClick={() => saveLogo(null, 'Shop logo removed.')}>Remove logo</button>}
    </div>
  </section>;
}

function ColorFields({ label, value, onChange, disabled }) {
  function updateHex(input) {
    const hex = normalizedHex(input);
    onChange(hex ? { ...colorFields(hex), hex: input } : { ...value, hex: input, invalid: 'hex' });
  }

  function updateChannel(index, input) {
    const rgb = value.rgb.map((component, position) => position === index ? input : component);
    onChange(rgb.every(validRgb) ? { ...colorFields(toHex(rgb)), rgb } : { ...value, rgb, invalid: 'rgb' });
  }

  return <fieldset className="branding-color-fields" disabled={disabled}>
    <legend>{label} color</legend>
    <div className="branding-color-top">
      <label className="admin-field branding-picker"><span>Picker</span><input type="color" aria-label={`${label} color picker`} value={value.value.toLowerCase()} onChange={event => onChange(colorFields(event.target.value.toUpperCase()))}/></label>
      <label className="admin-field"><span>HEX</span><input type="text" spellCheck="false" autoComplete="off" maxLength={7} aria-label={`${label} HEX`}
        aria-invalid={value.invalid === 'hex'} value={value.hex} onChange={event => updateHex(event.target.value)} onBlur={() => {
          if (!value.invalid && value.hex !== value.value) onChange({ ...value, hex: value.value });
        }}/></label>
    </div>
    <div className="branding-rgb" role="group" aria-label={`${label} RGB`}>
      {channels.map((channel, index) => <label className="admin-field" key={channel}><span>{channel[0].toUpperCase()}</span>
        <input type="text" inputMode="numeric" autoComplete="off" maxLength={3} aria-label={`${label} ${channel}`} aria-invalid={value.invalid === 'rgb' && !validRgb(value.rgb[index])} value={value.rgb[index]} onChange={event => updateChannel(index, event.target.value)}/>
      </label>)}
    </div>
    {value.invalid && <p className="branding-field-error" role="status">{value.invalid === 'hex' ? 'Enter a six-digit HEX color.' : 'Enter RGB values from 0 to 255.'}</p>}
  </fieldset>;
}

function ThemeSettings({ theme, businessName, pending, save }) {
  const [draft, setDraft] = useState(() => themeFields(theme || undefined));
  const [error, setError] = useState('');
  const gradient = draft.mode === 'gradient';
  const invalid = draft.primary.invalid || (gradient && draft.secondary.invalid);
  const background = gradient ? `linear-gradient(120deg, ${draft.primary.value}, ${draft.secondary.value})` : draft.primary.value;

  async function saveTheme(nextTheme, message) {
    setError('');
    try {
      const result = await save({ theme: nextTheme }, message);
      setDraft(themeFields(result.theme || undefined));
    } catch (failure) {
      setError(errorMessage(failure));
    }
  }

  function apply(event) {
    event.preventDefault();
    if (invalid || pending) return;
    void saveTheme({ mode: draft.mode, primary: draft.primary.value, secondary: draft.secondary.value }, 'Shop theme applied.');
  }

  return <section className="branding-theme-panel" aria-labelledby="branding-theme-title">
    <h3 id="branding-theme-title">Theme colors</h3>
    <form className="branding-theme-form" onSubmit={apply}>
      <fieldset className="branding-mode" disabled={pending}>
        <legend>Theme style</legend>
        {['solid', 'gradient'].map(mode => <label key={mode}>
          <input type="radio" name="shop-theme-style" value={mode} checked={draft.mode === mode} onChange={() => setDraft(current => ({ ...current, mode }))}/>
          <span>{mode === 'solid' ? 'Solid' : 'Gradient'}</span>
        </label>)}
      </fieldset>
      <div className="branding-preview" style={{ background }} aria-label={`Theme preview ${gradient ? `from ${draft.primary.value} to ${draft.secondary.value}` : draft.primary.value}`} role="img">
        <span>{businessName || 'Shop workspace'}</span>
      </div>
      <div className="branding-colors">
        <ColorFields label="Primary" value={draft.primary} onChange={primary => setDraft(current => ({ ...current, primary }))} disabled={pending}/>
        {gradient && <ColorFields label="Secondary" value={draft.secondary} onChange={secondary => setDraft(current => ({ ...current, secondary }))} disabled={pending}/>}
      </div>
      {error && <p className="admin-notice error" role="alert">{error}</p>}
      <div className="admin-actions">
        <button type="submit" className="admin-button primary" disabled={pending || Boolean(invalid)}>Apply theme</button>
        {theme && <button type="button" className="admin-button" disabled={pending} onClick={() => saveTheme(null, 'Default theme restored.')}>Restore default colors</button>}
      </div>
    </form>
  </section>;
}

export function BrandingSettings({ api, businessName, themeAccess, refreshSession, toast }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let active = true;
    api('branding').then(result => { if (active) setData(result); })
      .catch(failure => { if (active) setError(errorMessage(failure)); });
    return () => { active = false; };
  }, [api, retry, themeAccess]);

  async function save(body, message) {
    setPending(true);
    try {
      const result = await api('branding', { method: 'PATCH', body });
      setData(result);
      try {
        await refreshSession?.();
        toast(message);
      } catch {
        toast('Branding saved. Refresh the page to see your changes.', 'error');
      }
      return result;
    } finally {
      setPending(false);
    }
  }

  return <section className="admin-card branding-settings" id="branding-settings" aria-labelledby="branding-title">
    <header className="admin-card-header"><div><h2 id="branding-title">Shop branding</h2><p>Personalize your shop workspace and register.</p></div></header>
    {data ? <div className="branding-layout">
      <LogoSettings logo={data.logo} businessName={businessName} pending={pending} save={save}/>
      {data.canCustomizeTheme && themeAccess !== false ? <ThemeSettings theme={data.theme} businessName={businessName} pending={pending} save={save}/>
        : <div className="branding-locked"><span><Icon name="lock" size={19}/></span><div><h3>Theme colors</h3><p className="admin-muted">Custom colors unlock when your paid plan is activated.</p></div></div>}
    </div> : <div className="admin-section-padding">
      {error ? <div className="admin-stack"><p className="admin-notice error" role="alert">{error}</p><div><button type="button" className="admin-button" onClick={() => { setError(''); setRetry(current => current + 1); }}>Try again</button></div></div>
        : <p className="admin-muted" role="status">Loading branding…</p>}
    </div>}
  </section>;
}
