// Captura telas reais do sistema Imobiliária 2.0 com dados fictícios (Supabase simulado em memória).
// Uso: node capturar.mjs [lista de telas]   → salva PNGs 2x em ../captura/telas/
import {createRequire} from 'module';
import fs from 'fs'; import path from 'path';
import {tabelas, GESTOR} from './dados-ficticios.mjs';
const require = createRequire(import.meta.url);
const {chromium} = require('playwright');
const AQUI0 = path.dirname(decodeURIComponent(new URL(import.meta.url).pathname));
const APP = path.resolve(AQUI0, '../../gestao'), LIBS = path.join(AQUI0, 'libs');
const DIR = path.join(AQUI0, '../saida/telas');
const FONTES = path.dirname(path.dirname(require.resolve('@fontsource/manrope/package.json')));
fs.mkdirSync(DIR, {recursive: true});

const FONT_CSS = [['sora', 'Sora', [500, 600, 700]], ['manrope', 'Manrope', [400, 500, 600, 700, 800]]]
  .flatMap(([pk, fam, ws]) => ws.map(w => `@font-face{font-family:'${fam}';font-style:normal;font-weight:${w};font-display:block;src:url(/fontes/${pk}/files/${pk}-latin-${w}-normal.woff2) format('woff2')}`)).join('\n');
const FAKE = `(() => {
  const T = ${JSON.stringify(tabelas)};
  const ok = data => Promise.resolve({data, error: null});
  window.__T = T; window.__log = [];
  const sel = (t, cols) => { const rows = T[t] || []; if (['perfis', 'propostas', 'notificacoes', 'email_gateway', 'email_envios', 'sms_gateway', 'sms_envios'].includes(t)) return rows; return rows.map(r => ({id: r.id, data: r.data})); };
  // consulta encadeável (order, limit, eq, in) que também funciona com await; gravações ficam guardadas em T
  const qy = (fn) => { const f = []; const o = {then: (a, b) => Promise.resolve().then(() => fn(f)).then(a, b)};
    o.eq = (c, v) => { f.push(r => (c in r ? r[c] : r.data?.[c]) === v); return o; }; o.in = (c, vs) => { f.push(r => vs.includes(r[c])); return o; };
    ['order', 'limit', 'select', 'single'].forEach(m => o[m] = () => o); return o; };
  const tab = t => (T[t] = T[t] || []);
  const grava = (t, v) => { (Array.isArray(v) ? v : [v]).forEach(x => { const i = tab(t).findIndex(r => r.id === x.id); if (i >= 0) tab(t)[i] = {...tab(t)[i], ...x}; else tab(t).push(x); }); };
  window.__fake = {
    auth: {getSession: async () => ({data: {session: null}}), onAuthStateChange: () => {}, signOut: async () => ({})},
    from: t => ({select: cols => qy(f => ({data: sel(t, cols).filter(r => f.every(fn => fn(r))), error: null})),
      upsert: (v) => { window.__log.push(['upsert', t, v]); if (t !== 'ponto') grava(t, v); return ok(null); },
      insert: (v) => { window.__log.push(['insert', t, v]); return qy(() => { if (window.__erroGravar) return {data: null, error: window.__erroGravar}; grava(t, v); return {data: null, error: null}; }); },
      update: (v) => { window.__log.push(['update', t, v]); return qy(f => { if (window.__erroGravar) return {data: null, error: window.__erroGravar}; tab(t).filter(r => f.every(fn => fn(r))).forEach(r => Object.assign(r, v)); return {data: null, error: null}; }); },
      delete: () => { window.__log.push(['delete', t]); return qy(f => { T[t] = tab(t).filter(r => !f.every(fn => fn(r))); return {data: null, error: null}; }); }}),
    rpc: async (nome, args) => { window.__log.push(['rpc', nome, args]); return window.__rpc ? window.__rpc(nome, args) : {data: null, error: {message: 'demo'}}; },
    channel: () => ({on() { return this; }, subscribe() { return this; }}), removeChannel() {},
    storage: {from: () => ({upload: async () => ({error: null}), download: async () => ({error: {message: 'demo'}}), createSignedUrl: async () => ({data: {signedUrl: ''}}), remove: async () => ({})})}
  };
  window.supabase = {createClient: () => window.__fake};
})();`;

const AQUI = AQUI0;
export async function abrir({largura = 1440, altura = 900, escala = 2, movel = false, usuario = GESTOR, layout = ''} = {}) {
  // Câmera simulada = ilustração neutra (sem rosto real) segurando o documento-espécime
  const browser = await chromium.launch({args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--lang=pt-BR', ...(fs.existsSync(path.join(AQUI, 'selfie-ilustracao.y4m')) ? [`--use-file-for-fake-video-capture=${path.join(AQUI, 'selfie-ilustracao.y4m')}`] : [])], env: {...process.env, LANG: 'pt_BR.UTF-8', LANGUAGE: 'pt_BR'}});
  const ctx = await browser.newContext({viewport: {width: largura, height: altura}, deviceScaleFactor: escala, colorScheme: 'light', isMobile: movel, hasTouch: movel,
    timezoneId: 'America/Sao_Paulo', locale: 'pt-BR', permissions: ['geolocation', 'camera'], geolocation: {latitude: -23.300000, longitude: -51.150000, accuracy: 12}});
  await ctx.addInitScript(() => {
    // Relógio fixo: sexta, 14/11/2026 17:20 (Brasília), para o painel e as datas ficarem estáveis
    const T0 = new Date('2026-11-14T17:20:00-03:00').getTime(), D = Date, ini = D.now();
    class FD extends D { constructor(...a) { super(...(a.length ? a : [T0 + (D.now() - ini)])); } static now() { return T0 + (D.now() - ini); } }
    window.Date = FD;
  });
  await ctx.route('**/*', async route => {
    const u = new URL(route.request().url());
    if (u.hostname === 'app.test') {
      // Modelos de PDF: cópias fictícias só para o vídeo (marca "Imobiliária 2.0")
      const fict = u.pathname.match(/modelos\/(autorizacao-venda|proposta-compra)\.pdf$/);
      if (fict) return route.fulfill({body: fs.readFileSync(path.join(AQUI, 'pdf-ficticio', fict[1] + '.pdf')), contentType: 'application/pdf'});
      if (u.pathname.startsWith('/__arquivo/')) return route.fulfill({body: fs.readFileSync(path.join(AQUI, 'pdf-ficticio', path.basename(u.pathname))), contentType: 'application/pdf'});
      if (u.pathname.startsWith('/fontes/')) return route.fulfill({body: fs.readFileSync(path.join(FONTES, u.pathname.slice(8))), contentType: 'font/woff2'});
      const f = path.join(APP, decodeURIComponent(u.pathname.replace(/^\/gestao\/?/, '')) || 'index.html');
      const file = fs.existsSync(f) && fs.statSync(f).isFile() ? f : path.join(APP, 'index.html');
      return route.fulfill({body: fs.readFileSync(file), contentType: file.endsWith('.pdf') ? 'application/pdf' : file.endsWith('.js') ? 'text/javascript' : 'text/html'});
    }
    if (u.hostname === 'fonts.googleapis.com') return route.fulfill({body: FONT_CSS.replaceAll('url(/fontes/', 'url(https://app.test/fontes/'), contentType: 'text/css'});
    if (u.href.includes('supabase-js')) return route.fulfill({body: FAKE, contentType: 'text/javascript'});
    if (u.hostname === 'cdnjs.cloudflare.com') return route.fulfill({body: fs.readFileSync(path.join(LIBS, path.basename(u.pathname))), contentType: 'text/javascript'});
    if (u.hostname === 'nominatim.openstreetmap.org') return route.fulfill({contentType: 'application/json', headers: {'access-control-allow-origin': '*'}, body: JSON.stringify({address: {road: 'Rua Exemplo', house_number: '100', suburb: 'Centro', city: 'Londrina', 'ISO3166-2-lvl4': 'BR-PR', postcode: '86000-000'}})});
    if (u.pathname.includes('/functions/v1/')) return route.fulfill({contentType: 'application/json', body: '{"configurado":true}'});
    return route.abort();
  });
  const page = await ctx.newPage();
  const erros = []; page.on('pageerror', e => erros.push(e.message));
  await page.goto('https://app.test/gestao/');
  if (layout) await page.evaluate(l => { window.__T.config = (window.__T.config || []).filter(r => r.id !== 'aparencia'); window.__T.config.push({id: 'aparencia', data: {layout: l}}); }, layout);
  await page.evaluate(async g => {
    // Textos dos formulários: troca a empresa real pela imobiliária fictícia
    const troca = t => t.replace(/PATRIMONIO GESTÃO DE BENS LONDRINA/g, 'IMOBILIÁRIA 2.0 GESTÃO DE IMÓVEIS').replace(/64\.068\.053\/0001-27/g, '00.000.000/0001-00')
      .replace(/J9323/g, 'J0000').replace(/Rua Bento Munhoz da Rocha Neto Nº 2555 Sala 01 e 02, Jardim do Lago/g, 'Avenida Exemplo Nº 1000, Sala 10, Centro');
    for (const m of Object.values(MODELOS)) { if (m.textos) m.textos.forEach(x => { x.p = troca(x.p); }); if (m.intro) m.intro = troca(m.intro); if (m.termos) m.termos = m.termos.map(troca); }
    await loadAll(); ME = S.corretores.get(g); render();
  }, usuario);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
  return {browser, page, erros};
}
export const ir = async (page, view) => { await page.evaluate(v => { go(v); window.scrollTo(0, 0); }, view); await page.waitForTimeout(400); };

if (process.argv[1] === new URL(import.meta.url).pathname) {
  const {browser, page, erros} = await abrir();
  for (const v of ['inicio', 'vendas', 'ponto', 'contratos']) { await ir(page, v); await page.screenshot({path: path.join(DIR, `${v}.png`)}); }
  console.log('telas:', fs.readdirSync(DIR).join(', '), '| erros:', JSON.stringify(erros));
  await browser.close();
}
