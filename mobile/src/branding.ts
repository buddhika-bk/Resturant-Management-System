import type { Branding } from './model';

const white = '#FFFFFF';
const black = '#000000';
const hexColor = /^#[0-9a-f]{6}$/i;
const imageData = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

export const mintPalette = {
  bg: '#F2F8F5', surface: white, ink: '#102D25', muted: '#4C6C61', border: '#D6E6DF',
  primary: '#116448', onPrimary: white, accentInk: '#116448', tint: '#D4F6E4', glow: '#D4F6E4',
  red: '#932D33', pink: '#FCECEE',
};

const darkPalette = {
  bg: '#0C100E', surface: '#141A16', ink: '#EDF4EE', muted: '#B4C2B8', border: '#35463C',
  primary: '#C7F86B', onPrimary: '#17230D', accentInk: '#85E8AC', tint: '#20362A', glow: '#23573A',
  red: '#FFC0BA', pink: '#422B2C',
};

function channels(color: string) {
  return [1, 3, 5].map(start => Number.parseInt(color.slice(start, start + 2), 16));
}

function mix(color: string, background: string, amount: number) {
  const base = channels(background);
  return '#' + channels(color).map((channel, index) => Math.round(channel * amount + base[index] * (1 - amount))
    .toString(16).padStart(2, '0')).join('');
}

function luminance(color: string) {
  const [red, green, blue] = channels(color).map(channel => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return red * 0.2126 + green * 0.7152 + blue * 0.0722;
}

export function businessLogo(logo?: string | null) {
  return typeof logo === 'string' && imageData.test(logo) ? logo : null;
}

export function businessTheme(branding?: Branding) {
  const theme = branding?.theme;
  if (!branding?.canCustomizeTheme || !theme || !hexColor.test(theme.primary)) return null;
  return {
    primary: theme.primary,
    secondary: theme.mode === 'gradient' && theme.secondary && hexColor.test(theme.secondary) ? theme.secondary : null,
  };
}

export function businessPalette(primary: string | null, dark = false) {
  const base = dark ? darkPalette : mintPalette;
  if (!primary) return base;
  const lightness = luminance(primary);
  const lightAccent = lightness <= 0.13 ? primary : mix(primary, black, 0.4);
  const accentInk = dark ? mix(primary, white, 0.25) : lightAccent;
  const background = dark ? darkPalette.bg : white;
  return {
    ...base,
    bg: mix(primary, background, dark ? 0.04 : 0.06),
    border: dark ? mix(primary, darkPalette.border, 0.18) : mix(primary, white, 0.18),
    primary, onPrimary: lightness > 0.179 ? black : white, accentInk,
    tint: mix(primary, background, dark ? 0.18 : 0.13),
    glow: dark ? mix(primary, background, 0.28) : base.glow,
  };
}
