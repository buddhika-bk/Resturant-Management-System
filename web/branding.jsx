import {Icon} from './icons';
import {AppearanceToggle} from './appearance';

const hexColor = /^#[0-9a-f]{6}$/i;
const black = [0,0,0];
const white = [255,255,255];
const night = [12,16,14];
const weights = [.2126,.7152,.0722];

function channels(color) {
  return [1,3,5].map(offset=>parseInt(color.slice(offset,offset+2),16));
}

function mix(a,b,part) {
  return a.map((channel,index)=>Math.round(channel+(b[index]-channel)*part));
}

function luminance(color) {
  return color.reduce((sum,value,index)=>{
    const channel=value/255;
    const linear=channel<=.04045 ? channel/12.92 : ((channel+.055)/1.055)**2.4;
    return sum+linear*weights[index];
  },0);
}

const css = color=>`rgb(${color.join(', ')})`;

export function themeStyles(theme) {
  if (!theme || !hexColor.test(theme.primary) || !['solid','gradient'].includes(theme.mode)) return undefined;
  const start = theme.primary;
  const gradient = theme.mode==='gradient' && hexColor.test(theme.secondary);
  const end = gradient ? theme.secondary : start;
  const first = channels(start), last = channels(end);
  const total = mix(first,last,.5);
  const fill = gradient ? `linear-gradient(120deg, ${start}, ${end})` : start;
  let ink = first;
  while (luminance(ink)>.14) ink=mix(ink,black,.18);
  let nightInk = first;
  while (luminance(nightInk)<.48) nightInk=mix(nightInk,white,.18);
  const stops = Array.from({length:17},(_,i)=>luminance(mix(first,last,i/16)));
  const darkEnough = Math.max(...stops)<=.175;
  const lightEnough = Math.min(...stops)>=.185;
  const useGradientForControls = gradient && (darkEnough || lightEnough);
  const onAction = useGradientForControls ? (darkEnough?'white':'#000') : (luminance(first)>.179?'#000':'white');
  return {
    '--shop-primary': start,
    '--shop-secondary': end,
    '--shop-fill':fill,
    '--shop-action':useGradientForControls?fill:start,
    '--shop-on-action':onAction,
    '--shop-light-ink':css(ink),
    '--shop-light-tint':css(mix(total,white,.9)),
    '--shop-light-border':css(mix(total,white,.74)),
    '--shop-light-page':css(mix(total,white,.975)),
    '--shop-dark-ink':css(nightInk),
    '--shop-dark-tint':css(mix(total,night,.84)),
    '--shop-dark-border':css(mix(total,night,.66)),
    '--shop-dark-page':css(mix(total,night,.97)),
    '--shop-series-2':css(mix(gradient ? last : first,white,gradient ? .22 : .38)),
  };
}

export function ShopLogo({business,className='',decorative=false}) {
  const source = business?.branding?.logo;
  return source ? <img className={`shop-logo ${className}`} src={source} alt={decorative?'':`${business.name} logo`}/> : null;
}

export function WorkspaceBrand({business}) {
  if (business?.branding?.logo) return <ShopLogo business={business} className="shop-wordmark"/>;
  return <span className="brand"><span className="brand-icon"><Icon name="kitchen" size={21}/></span><span>Resto<span className="brand-pos">Master</span></span></span>;
}

export function ShopIdentity({business,description}) {
  return <span className="shop-identity">
    {business.branding?.logo ? <ShopLogo business={business} className="shop-identity-logo" decorative/> : <span className="shop-identity-fallback" aria-hidden="true"><Icon name="leaf" size={21}/></span>}
    <span className="shop-identity-copy"><strong title={business.name}>{business.name}</strong><small>{description}</small></span>
  </span>;
}

export function PoweredFooter() {
  return <footer className="powered-footer">
    <p className="footer-copy">
      <span className="footer-copyright">
        <span>Copyright © <strong>2026</strong></span>{' '}
        <span className="footer-wordmark"><strong className="footer-brand-text">Resto<span>Master</span></strong>,</span>
      </span>{' '}
      <span className="footer-attribution">
        <span>All rights reserved.</span>{' '}
        <span>Powered by <a href="https://webpoint.lk/" target="_blank" rel="noopener noreferrer">webpoint.lk</a></span>
      </span>
    </p>
  </footer>;
}

export function AuthScaffold({children}) {
  return <div className="auth-scaffold"><AppearanceToggle className="auth-appearance"/>{children}<PoweredFooter/></div>;
}
