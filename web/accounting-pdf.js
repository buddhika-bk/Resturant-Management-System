import {accountingPdfLayout} from './accounting-pdf-layout';

const mintLogoPath = '/mintpos-footer-logo.png';
const fonts = {
  Roboto: {normal: 'Roboto-Regular.ttf', bold: 'Roboto-Medium.ttf', italics: 'Roboto-Italic.ttf', bolditalics: 'Roboto-MediumItalic.ttf'},
};
const sinhala = /[\u0d80-\u0dff]/u;
const tamil = /[\u0b80-\u0bff]/u;
const regionalRuns = /([\u0d80-\u0dff\u200c\u200d]+|[\u0b80-\u0bff\u200c\u200d]+)/u;

function printText(value) {
  const text = String(value ?? '');
  if (!sinhala.test(text) && !tamil.test(text)) return text;
  return text.split(regionalRuns).filter(Boolean).map(part => {
    if (sinhala.test(part)) return {text: part, font: 'NotoSinhala'};
    if (tamil.test(part)) return {text: part, font: 'NotoTamil'};
    return {text: part};
  });
}

async function png(source) {
  if (!source) return null;
  const logo = new Image();
  logo.src = source;
  await logo.decode();
  const scale = Math.min(1, 720 / Math.max(logo.naturalWidth, logo.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(logo.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(logo.naturalHeight * scale));
  canvas.getContext('2d').drawImage(logo, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/png');
}

async function loadFont(file) {
  const {default: url} = await file;
  const response = await fetch(url);
  if (!response.ok) throw new Error('The PDF font could not be loaded.');
  const bytes = new Uint8Array(await response.arrayBuffer());
  return btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(''));
}

async function loadFonts(content) {
  const scripts = [];
  if (sinhala.test(content)) scripts.push(['NotoSinhala',
    import('@fontsource/noto-sans-sinhala/files/noto-sans-sinhala-sinhala-400-normal.woff?url'),
    import('@fontsource/noto-sans-sinhala/files/noto-sans-sinhala-sinhala-600-normal.woff?url'),
  ]);
  if (tamil.test(content)) scripts.push(['NotoTamil',
    import('@fontsource/noto-sans-tamil/files/noto-sans-tamil-tamil-400-normal.woff?url'),
    import('@fontsource/noto-sans-tamil/files/noto-sans-tamil-tamil-600-normal.woff?url'),
  ]);
  const available = {...fonts};
  const files = {};
  await Promise.all(scripts.map(async ([name, regularFile, boldFile]) => {
    const normal = `${name}-regular.woff`;
    const bold = `${name}-semibold.woff`;
    const [regularFont, boldFont] = await Promise.all([loadFont(regularFile), loadFont(boldFile)]);
    files[normal] = regularFont;
    files[bold] = boldFont;
    available[name] = {normal, bold, italics: normal, bolditalics: bold};
  }));
  return {available, files};
}

export async function downloadAccountingPdf(detail, business) {
  const mintLogoUrl = new URL(mintLogoPath, window.location.origin).href;
  const text = JSON.stringify([detail, business.name, business.email, business.phone]);
  const [{default: pdfMake}, {default: roboto}, {available, files}, shopLogo, mintLogo] = await Promise.all([
    import('pdfmake/build/pdfmake.js'), import('pdfmake/build/vfs_fonts.js'), loadFonts(text),
    png(business.branding?.logo).catch(() => null), Promise.resolve(null),
  ]);
  const layout = accountingPdfLayout({document: detail, business, shopLogo, mintLogo, mintLogoUrl, printText});
  const stream = pdfMake.createPdf(layout, undefined, available, {...roboto, ...files}).getStream();
  const blob = await new Promise((resolve, reject) => {
    const chunks = [];
    stream.on('data', chunk => chunks.push(chunk));
    stream.once('error', reject);
    stream.once('end', () => resolve(new Blob(chunks, {type: 'application/pdf'})));
    stream.end();
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${detail.number}.pdf`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
