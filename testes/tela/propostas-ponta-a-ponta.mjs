import {PGlite} from '@electric-sql/pglite';
import {createRequire} from 'module';
import fs from 'fs'; import path from 'path'; import crypto from 'crypto';
const require = createRequire(import.meta.url);
const {chromium} = require('playwright');
const AQUI = path.dirname(decodeURIComponent(new URL(import.meta.url).pathname));
const SP = AQUI, OUT = path.join(AQUI, '../saida/telas/propostas'), ROOT = path.resolve(AQUI, '../../gestao');
const MIG = decodeURIComponent(new URL('../../supabase/migrations/', import.meta.url).pathname);
const migracoes = () => fs.readdirSync(MIG).filter(f => f.endsWith('.sql')).sort();
// O banco de teste não tem a extensão pg_net do Supabase (usada no push): o "create extension" é retirado
// e a função net.http_post é simulada (registra as chamadas em net._chamadas)
const lerMig = nome => fs.readFileSync(MIG + nome, 'utf8').replace(/create\s+extension\s+if\s+not\s+exists\s+pg_net[^;]*;/gi, '-- pg_net simulado no teste');
fs.mkdirSync(OUT, {recursive: true});
const ok = (c, msg) => { console.log((c ? 'OK   ' : 'FALHA') + ' ' + msg); if (!c) process.exitCode = 1; };

// ---------- Banco de teste (migrações reais) ----------
const db = new PGlite();
await db.exec(`
  create role anon nologin; create role authenticated nologin; create role service_role nologin;
  create schema auth; create schema storage; create schema extensions; create schema net;
  create table net._chamadas (id bigserial primary key, url text, body jsonb, headers jsonb, em timestamptz default now());
  create function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds int default 5000) returns bigint language sql as $$ insert into net._chamadas (url, body, headers) values (url, body, headers) returning id $$;
  grant usage on schema net, extensions to anon, authenticated;
  create table auth.users (id uuid primary key, raw_user_meta_data jsonb, raw_app_meta_data jsonb, email text);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
  create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (id bigserial primary key, bucket_id text, name text, owner uuid default nullif(current_setting('test.uid', true), '')::uuid, unique(bucket_id, name));
  alter table storage.objects enable row level security;
  create function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
  create publication supabase_realtime;
  grant usage on schema public, storage, auth to anon, authenticated;
  grant all on all tables in schema storage to anon, authenticated;
  grant usage on all sequences in schema storage to anon, authenticated;
  alter default privileges in schema public grant all on tables to anon, authenticated;
  alter default privileges in schema public grant execute on functions to anon, authenticated;`);
for (const f of migracoes()) await db.exec(lerMig(f));
const U1 = '11111111-1111-1111-1111-111111111111';
await db.exec(`insert into auth.users (id) values ('${U1}'); insert into public.perfis (id, login, nome, perfil, creci) values ('${U1}', 'ana', 'Ana Corretora', 'corretor', '12345-F');`);
const ARQ = new Map();
let fila = Promise.resolve();
const exclusivo = fn => { const p = fila.then(fn, fn); fila = p.catch(() => {}); return p; };
async function sql(papel, uid, ip, texto, params = []) {
  return exclusivo(async () => {
    await db.exec(`reset role; select set_config('test.uid', '${uid || ''}', false); select set_config('request.headers', '${JSON.stringify({'x-forwarded-for': ip})}', false); select set_config('app.proposta_rpc', '', false); set role ${papel};`);
    try { return {rows: (await db.query(texto, params)).rows}; }
    catch (e) { return {erro: e.message}; }
    finally { await db.exec('reset role'); }
  });
}
// Ponte: o "Supabase" do navegador executa SQL no banco de teste com o papel de quem está na página
async function ponte(op, a) {
  const {papel, uid, ip} = a;
  if (op === 'select') { const r = await sql(papel, uid, ip, `select ${a.cols === '*' ? '*' : a.cols} from public.${a.tabela}`); return r; }
  if (op === 'upsert') return sql(papel, uid, ip, `insert into public.${a.tabela} (id, data) values ($1, $2) on conflict (id) do update set data = excluded.data returning ${a.cols || 'id'}`, [a.id, JSON.stringify(a.data)]);
  if (op === 'insert') return sql(papel, uid, ip, `insert into public.${a.tabela} (id, data) values ($1, $2) returning ${a.cols || 'id'}`, [a.id, JSON.stringify(a.data)]);
  if (op === 'update') return sql(papel, uid, ip, `update public.${a.tabela} set data = $2 where id = $1 returning ${a.cols || 'id'}`, [a.id, JSON.stringify(a.data)]);
  if (op === 'delete') return sql(papel, uid, ip, `delete from public.${a.tabela} where id = $1`, [a.id]);
  if (op === 'rpc') {
    const ks = Object.keys(a.args);
    return sql(papel, uid, ip, `select public.${a.nome}(${ks.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as j`, ks.map(k => typeof a.args[k] === 'object' && a.args[k] !== null ? JSON.stringify(a.args[k]) : a.args[k]));
  }
  if (op === 'upload') {
    const r = await sql(papel, uid, ip, `insert into storage.objects (bucket_id, name) values ('contratos', $1)`, [a.path]);
    if (!r.erro) ARQ.set(a.path, a.b64); return r;
  }
  if (op === 'download') {
    const r = await sql(papel, uid, ip, `select name from storage.objects where bucket_id = 'contratos' and name = $1`, [a.path]);
    if (r.erro || !r.rows.length) return {erro: r.erro || 'Object not found'};
    return {b64: ARQ.get(a.path)};
  }
}
const FAKE = `(() => {
  const P = () => ({papel: window.__papel || 'anon', uid: window.__uid || '', ip: window.__ip || '200.10.20.30'});
  const res = r => r.erro ? {data: null, error: {message: r.erro}} : {data: r.rows, error: null};
  const um = r => r.erro ? {data: null, error: {message: r.erro}} : {data: r.rows[0], error: null};
  const b64 = async b => { const a = new Uint8Array(await b.arrayBuffer()); let s = ''; for (let i = 0; i < a.length; i += 8192) s += String.fromCharCode.apply(null, a.subarray(i, i + 8192)); return btoa(s); };
  const cadeia = (exec) => ({select: cols => ({single: async () => um(await exec(cols)), then: (ok, no) => exec(cols).then(res).then(ok, no)}), then: (ok, no) => exec().then(r => r.erro ? {error: {message: r.erro}} : {error: null}).then(ok, no)});
  function from(t) {
    return {
      select: cols => ({then: (ok, no) => window.__ponte('select', {...P(), tabela: t === 'perfis' ? 'perfis' : t, cols}).then(res).then(ok, no)}),
      upsert: row => cadeia(cols => window.__ponte('upsert', {...P(), tabela: t, id: row.id, data: row.data, cols})),
      insert: row => cadeia(cols => window.__ponte('insert', {...P(), tabela: t, id: row.id, data: row.data, cols})),
      update: ({data}) => ({eq: (_, id) => cadeia(cols => window.__ponte('update', {...P(), tabela: t, id, data, cols}))}),
      delete: () => ({eq: (_, id) => window.__ponte('delete', {...P(), tabela: t, id}).then(r => ({error: r.erro ? {message: r.erro} : null})), in: async () => ({error: null})})
    };
  }
  window.__fake = {
    auth: {getSession: async () => ({data: {session: null}}), onAuthStateChange: () => {}, signOut: async () => ({})},
    from, rpc: async (nome, args) => { const r = await window.__ponte('rpc', {...P(), nome, args}); return r.erro ? {data: null, error: {message: r.erro}} : {data: r.rows[0].j, error: null}; },
    channel: () => ({on() { return this; }, subscribe() { return this; }}), removeChannel() {},
    storage: {from: () => ({
      upload: async (p, b) => { const r = await window.__ponte('upload', {...P(), path: p, b64: await b64(b)}); return r.erro ? {data: null, error: {message: r.erro}} : {data: {path: p}, error: null}; },
      download: async p => { const r = await window.__ponte('download', {...P(), path: p}); if (r.erro) return {data: null, error: {message: r.erro}}; const s = atob(r.b64), a = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i); return {data: new Blob([a], {type: 'application/pdf'}), error: null}; },
      createSignedUrl: async p => ({data: {signedUrl: 'https://exemplo.supabase.co/sign/' + p}}),
      remove: async () => ({})
    })}
  };
  window.supabase = {createClient: () => window.__fake};
})();`;

const browser = await chromium.launch({args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']});
const erros = [];
async function novaPagina(mobile) {
  const ctx = await browser.newContext({...(mobile ? {viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true} : {viewport: {width: 1280, height: 900}}),
    permissions: ['geolocation', 'camera', 'clipboard-read', 'clipboard-write'], geolocation: {latitude: -23.310436, longitude: -51.162803, accuracy: 12}, acceptDownloads: true});
  await ctx.exposeBinding('__ponte', (src, op, a) => ponte(op, a));
  await ctx.route('**/*', async route => {
    const u = new URL(route.request().url());
    if (u.hostname === 'app.test') {
      const f = path.join(ROOT, decodeURIComponent(u.pathname.replace(/^\/gestao\/?/, '')) || 'index.html');
      const file = fs.existsSync(f) && fs.statSync(f).isFile() ? f : path.join(ROOT, 'index.html');
      return route.fulfill({body: fs.readFileSync(file), contentType: file.endsWith('.pdf') ? 'application/pdf' : file.endsWith('.js') ? 'text/javascript' : 'text/html'});
    }
    if (u.href.includes('supabase-js')) return route.fulfill({body: FAKE, contentType: 'text/javascript'});
    if (u.hostname === 'cdnjs.cloudflare.com') return route.fulfill({body: fs.readFileSync(path.join(SP, 'libs', path.basename(u.pathname))), contentType: 'text/javascript'});
    if (u.hostname === 'nominatim.openstreetmap.org') return route.fulfill({contentType: 'application/json', headers: {'access-control-allow-origin': '*'}, body: JSON.stringify({address: {road: 'Avenida Higienópolis', house_number: '1100', suburb: 'Centro', city: 'Londrina', 'ISO3166-2-lvl4': 'BR-PR', postcode: '86020-080'}})});
    if (u.pathname.includes('/functions/v1/')) return route.fulfill({contentType: 'application/json', body: '{"configurado":true}'});
    if (/fonts\.(googleapis|gstatic)/.test(u.hostname)) return route.fulfill({body: '', contentType: 'text/css'});
    return route.abort();
  });
  const pg = await ctx.newPage();
  pg.on('pageerror', e => erros.push('pageerror: ' + e.message));
  pg.on('console', m => { if (m.type() === 'error') erros.push('console: ' + m.text().slice(0, 300)); });
  return pg;
}
async function assinarWizard(pg, nome) {
  await pg.waitForSelector('#ass-passos');
  await pg.click('[data-cam="frente"]'); await pg.waitForFunction(() => document.querySelector('#prev-frente video')?.videoWidth > 0); await pg.click('[data-capturar="frente"]');
  await pg.check('#sem-verso'); await pg.click('#ass-avancar');
  await pg.click('[data-cam="selfie"]'); await pg.waitForFunction(() => document.querySelector('#prev-selfie video')?.videoWidth > 0); await pg.click('[data-capturar="selfie"]');
  await pg.waitForFunction(() => !document.querySelector('#ass-avancar').disabled, null, {timeout: 15000}); await pg.click('#ass-avancar');
  const b = await (await pg.$('#sig')).boundingBox();
  await pg.mouse.move(b.x + b.width * .2, b.y + b.height * .6); await pg.mouse.down();
  for (const [x, y] of [[.3, .3], [.4, .7], [.5, .35], [.6, .65], [.75, .4]]) await pg.mouse.move(b.x + b.width * x, b.y + b.height * y, {steps: 6});
  await pg.mouse.up(); await pg.check('#ass-aceite');
  await pg.screenshot({path: `${OUT}/${nome}-wizard.png`});
  await pg.click('#ass-avancar');
}
const estado = async id => (await db.query(`select status, token, data from public.propostas where id = $1`, [id])).rows[0];

try {
  // ---------- 1) Corretor cria a proposta ----------
  const sis = await novaPagina(false);
  await sis.goto('https://app.test/gestao/'); await sis.waitForTimeout(400);
  await sis.evaluate(async uid => {
    window.__papel = 'authenticated'; window.__uid = uid; window.__ip = '177.12.34.56';
    window.__links = []; document.addEventListener('click', e => { const a = e.target.closest && e.target.closest('a'); if (a && /^(mailto|https:\/\/(web\.whatsapp|wa\.me))/.test(a.href)) { window.__links.push(a.href); e.preventDefault(); } }, true);
    await loadTable('corretores'); ME = S.corretores.get(uid); await loadTable('contratos'); await loadTable('propostas'); go('contratos');
  }, U1);
  await sis.screenshot({path: `${OUT}/1-home.png`, fullPage: true});
  await sis.click('[data-act="ct-abrir"][data-m="proposta-compra"]');
  await sis.fill('#ct-ref_imovel', 'AP-1502');
  await sis.fill('#ct-imovel', 'Apartamento 1502, Torre B, Edifício Solar — Rua Professor João Cândido, 1234, Centro, Londrina/PR');
  await sis.fill('#ct-nome', 'Carlos Eduardo Pereira');
  await sis.type('#ct-cpf_cnpj', '98765432100');
  await sis.fill('#ct-telefone_ou_e_mail', 'carlos@example.com');
  await sis.fill('#ct-nome_2', 'Juliana Pereira'); await sis.type('#ct-cpf', '12312312399'); await sis.fill('#ct-telefone_ou_e_mail_2', '(43) 99999-1111');
  await sis.type('#ct-valor_total', '78000000');
  await sis.fill('#ct-condicoes_de_pagamento', 'Entrada de R$ 200.000,00 na assinatura do contrato.\nSaldo de R$ 580.000,00 por financiamento bancário (Caixa), com prazo de até 60 dias para aprovação.');
  await sis.fill('#ct-condicoes_gerais', 'Imóvel entregue livre e desocupado, com 2 vagas de garagem. Proposta condicionada à aprovação do financiamento.');
  await sis.waitForFunction(() => /Salvo às/.test(document.querySelector('#pp-salvo')?.textContent || ''), null, {timeout: 10000});
  const ppId = await sis.evaluate(() => state.pp.id);
  let e = await estado(ppId);
  ok(e && e.status === 'aguardando_assinaturas' && e.data.campos.nome === 'Carlos Eduardo Pereira' && e.data.corretorId === U1, 'proposta salva automaticamente no banco (aguardando_assinaturas)');
  await sis.screenshot({path: `${OUT}/2-form.png`, fullPage: true});
  await sis.click('[data-act="ct-voltar"]');
  const pillTxt = await sis.$eval('.pp-tab tbody tr .pill', x => x.className + '|' + x.textContent);
  ok(pillTxt.includes('bad') && pillTxt.includes('Aguardando assinaturas'), 'lista Propostas realizadas: "Aguardando assinaturas" em vermelho');
  await sis.screenshot({path: `${OUT}/3-lista.png`, fullPage: true});

  // ---------- 2) Proponente assina ----------
  await sis.click(`[data-act="pp-editar"][data-id="${ppId}"]`);
  await sis.click('[data-act="pp-assinar"]');
  await assinarWizard(sis, '4-proponente');
  await sis.waitForSelector('#pp-url', {timeout: 30000});
  e = await estado(ppId);
  const link1 = await sis.$eval('#pp-url', x => x.value);
  ok(e.status === 'aguardando_aceite' && link1.endsWith(e.token) && e.data.proponenteAss.ip === '177.12.34.56', 'proponente assinou: aguardando_aceite, link gerado, IP do servidor');
  const arqP = e.data.arquivos;
  ok(crypto.createHash('sha256').update(Buffer.from(ARQ.get(arqP.proposta), 'base64')).digest('hex') === arqP.hashProposta, 'SHA-256 da proposta confere');
  await sis.screenshot({path: `${OUT}/5-ver-link.png`});
  await sis.click('#pp-wa'); await sis.click('#pp-mail');
  const lk = await sis.evaluate(() => window.__links);
  ok(lk.length === 2 && lk.every(x => x.includes(encodeURIComponent(link1).slice(0, 40)) || decodeURIComponent(x).includes(link1)), 'WhatsApp Web e e-mail levam o link');
  await sis.click('[data-act="modal-close"]');
  ok((await sis.$eval('.pp-tab tbody tr .pill', x => x.textContent)) === 'Aguardando aceite', 'lista mostra "Aguardando aceite"');

  // ---------- 3) Proprietário (sem login) faz contra-proposta ----------
  const pub = await novaPagina(true);
  await pub.goto(link1.replace(/^https?:\/\/[^/]+/, 'https://app.test'));
  await pub.waitForSelector('#pub-pdf img', {timeout: 20000});
  ok(await pub.evaluate(() => document.querySelector('.app').hidden && !document.querySelector('#publico-root').hidden), 'link abre a página pública, sem o sistema');
  // a página pública cabe na tela do celular, mesmo com fonte larga (DejaVu Sans, comum em Android/Linux)
  const largura = async () => pub.evaluate(() => document.documentElement.scrollWidth);
  ok(await largura() <= 390, `página pública cabe na tela do celular (${await largura()} px)`);
  await pub.addStyleTag({content: '*{font-family:"DejaVu Sans",sans-serif !important}'});
  ok(await largura() <= 390, `com fonte larga também cabe (${await largura()} px)`);
  await pub.screenshot({path: `${OUT}/6-pub-proprietario.png`, fullPage: true});
  await pub.click('#pub-assinar');
  ok(await pub.evaluate(() => !document.querySelector('#ass-passos')), 'exige nome e CPF antes de assinar');
  await pub.click('[data-pub-acao="contraproposta"]');
  await pub.fill('#pub-nome', 'Maria Helena Souza'); await pub.type('#pub-cpf', '11122233344');
  await pub.type('#pub-valor_total_2', '82000000');
  await pub.fill('#pub-condicoes_de_pagamento_2', 'Entrada de R$ 250.000,00 e saldo financiado.');
  await pub.fill('#pub-condicoes_gerais_2', 'Mantidas as demais condições.');
  await pub.screenshot({path: `${OUT}/7-pub-contra.png`, fullPage: true});
  await pub.evaluate(() => { window.__ip = '189.40.50.60'; });
  await pub.click('#pub-assinar');
  await assinarWizard(pub, '8-proprietario');
  await pub.waitForSelector('#pub-baixar', {timeout: 30000});
  e = await estado(ppId);
  ok(e.status === 'contraproposta' && e.data.proprietarioAss.ip === '189.40.50.60' && e.data.contra.valor_total_2 === 'R$ 820.000,00' && e.token && !link1.endsWith(e.token), 'contra-proposta: status contraproposta, IP do proprietário, novo link');
  await pub.screenshot({path: `${OUT}/9-pub-fim.png`, fullPage: true});
  await pub.goto(link1.replace(/^https?:\/\/[^/]+/, 'https://app.test')); await pub.waitForSelector('.pub .empty b');
  ok((await pub.$eval('.pub .empty b', x => x.textContent)) === 'Link inválido', 'link antigo do proprietário não funciona mais');

  // ---------- 4) Proponente aceita a contra-proposta ----------
  await sis.evaluate(() => loadTable('propostas').then(() => render()));
  ok((await sis.$eval('.pp-tab tbody tr .pill', x => x.className + '|' + x.textContent)).includes('orange|Contra-proposta recebida'), 'lista mostra "Contra-proposta recebida"');
  await sis.click(`[data-act="pp-ver"][data-id="${ppId}"]`);
  const link2 = await sis.$eval('#pp-url', x => x.value);
  await sis.waitForSelector('#pp-pdf img', {timeout: 20000});
  await sis.screenshot({path: `${OUT}/10-ver-contra.png`});
  await sis.click('[data-act="modal-close"]');
  await pub.goto(link2.replace(/^https?:\/\/[^/]+/, 'https://app.test'));
  await pub.waitForSelector('#pub-pdf img', {timeout: 20000});
  ok((await pub.$eval('#pub-nome', x => x.value)) === 'Carlos Eduardo Pereira', 'link do proponente: nome já preenchido');
  await pub.screenshot({path: `${OUT}/11-pub-proponente.png`, fullPage: true});
  await pub.evaluate(() => { window.__ip = '200.99.88.77'; });
  await pub.click('#pub-assinar');
  await assinarWizard(pub, '12-aceite-contra');
  await pub.waitForSelector('#pub-baixar', {timeout: 30000});
  e = await estado(ppId);
  ok(e.status === 'concluido' && e.token === null && e.data.aceiteContraAss.ip === '200.99.88.77', 'proponente aceitou a contra-proposta: Concluído');
  const fin = Buffer.from(ARQ.get(e.data.arquivos.final), 'base64');
  fs.writeFileSync(`${OUT}/final-contra.pdf`, fin);
  ok(crypto.createHash('sha256').update(fin).digest('hex') === e.data.arquivos.hashFinal, 'SHA-256 do PDF final confere');
  await sis.evaluate(() => loadTable('propostas').then(() => render()));
  ok((await sis.$eval('.pp-tab tbody tr .pill', x => x.className + '|' + x.textContent)).includes('ok|Concluído'), 'lista mostra "Concluído" em verde');

  // ---------- 5) Segunda proposta: aceite direto do proprietário ----------
  await sis.click('[data-act="ct-abrir"][data-m="proposta-compra"]');
  await sis.fill('#ct-nome', 'Pedro Alves'); await sis.fill('#ct-imovel', 'Casa — Rua das Flores, 45'); await sis.type('#ct-valor_total', '45000000');
  await sis.click('[data-act="pp-assinar"]');
  await assinarWizard(sis, '13-proponente2');
  await sis.waitForSelector('#pp-url', {timeout: 30000});
  const link3 = await sis.$eval('#pp-url', x => x.value); const id2 = await sis.evaluate(() => [...S.propostas.values()].find(r => r.proponente === 'Pedro Alves').id);
  await sis.click('[data-act="modal-close"]');
  await pub.goto(link3.replace(/^https?:\/\/[^/]+/, 'https://app.test')); await pub.waitForSelector('#pub-pdf img', {timeout: 20000});
  await pub.fill('#pub-nome', 'Roberto Lima'); await pub.type('#pub-cpf', '55566677788');
  await pub.click('#pub-assinar'); await assinarWizard(pub, '14-aceite');
  await pub.waitForSelector('#pub-baixar', {timeout: 30000});
  e = await estado(id2);
  ok(e.status === 'concluido' && e.data.acao === 'aceite', 'aceite direto do proprietário: Concluído');
  fs.writeFileSync(`${OUT}/final-aceite.pdf`, Buffer.from(ARQ.get(e.data.arquivos.final), 'base64'));
  fs.writeFileSync(`${OUT}/dossie-proprietario.pdf`, Buffer.from(ARQ.get(e.data.arquivos.dossieProprietario), 'base64'));
  await sis.evaluate(() => loadTable('propostas').then(() => render()));
  await sis.screenshot({path: `${OUT}/15-lista-final.png`, fullPage: true});
} catch (err) { console.log('FALHOU', err.message); process.exitCode = 1; }
console.log('erros do navegador', JSON.stringify(erros));
await browser.close();
