import {createRequire} from 'module'; import fs from 'fs';
const require = createRequire(import.meta.url); const esbuild = require('esbuild');
const ok = (c, m) => { console.log((c ? 'OK   ' : 'FALHA') + ' ' + m); if (!c) process.exitCode = 1; };
const SID = 'AC' + 'a'.repeat(32), TOK = 'b'.repeat(32);
const db = {perfis: {M: {perfil: 'master', ativo: true}, C: {perfil: 'corretor', ativo: true}}, gateway: null, templates: [], envios: [], extra: 0};
const tabela = t => { const o = {_f: {}, _u: null,
  select() { return o; }, eq(c, v) { o._f[c] = v; return o; }, gte() { return o; }, neq() { return o; }, in() { return o; }, not() { return o; }, limit() { return o; },
  insert(row) { db.envios.push({id: 'e' + db.envios.length, ...row}); return Promise.resolve({error: null}); },
  update(v) { o._u = v; return o; },
  maybeSingle() { if (t === 'perfis') return Promise.resolve({data: db.perfis[o._f.id] || null}); if (t === 'sms_gateway') return Promise.resolve({data: db.gateway});
    if (t === 'email_gateway') return Promise.resolve({data: {remetente_nome: 'Imobiliária 2.0'}}); if (t === 'sms_templates') return Promise.resolve({data: db.templates.find(x => x.data.chave === o._f['data->>chave']) || null}); },
  then(a, b) { if (o._u) { const e = db.envios.find(x => x.id === o._f.id); if (e) Object.assign(e, o._u); return Promise.resolve({error: null}).then(a, b); }
    if (t === 'sms_envios') return Promise.resolve({count: db.envios.filter(e => e.status !== 'erro').length + db.extra, data: db.envios.filter(e => e.sid && ['queued', 'sent'].includes(e.status))}).then(a, b);
    return Promise.resolve({data: []}).then(a, b); } }; return o; };
globalThis.__mock = {createClient: () => ({auth: {getUser: tk => Promise.resolve({data: {user: ['M', 'C'].includes(tk) ? {id: tk} : null}})}, from: tabela})};
// Twilio simulado
const chamadas = []; let twilio = (url, opt, form) => ({status: 201, body: {sid: 'SM' + chamadas.length, status: 'queued', num_segments: '1'}});
globalThis.fetch = async (url, opt) => { const form = opt.body ? Object.fromEntries(new URLSearchParams(opt.body)) : null; chamadas.push({url, opt, form}); const r = twilio(url, opt, form); return new Response(JSON.stringify(r.body), {status: r.status}); };
let js = esbuild.transformSync(fs.readFileSync(decodeURIComponent(new URL('../../supabase/functions/enviar-sms/index.ts', import.meta.url).pathname), 'utf8'), {loader: 'ts', format: 'esm'}).code
  .replace(/import\s*\{\s*createClient\s*\}\s*from\s*"npm:@supabase\/supabase-js@[^"]+";/, 'const { createClient } = globalThis.__mock;');
const env = {SUPABASE_URL: 'u', SUPABASE_SERVICE_ROLE_KEY: 'CHAVE'};
globalThis.Deno = {env: {get: k => env[k]}, serve: h => { globalThis.__h = h; }};
const mod = await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));
const chamar = async (quem, body) => { const r = await globalThis.__h(new Request('http://x', {method: 'POST', headers: {Authorization: 'Bearer ' + quem}, body: JSON.stringify(body)})); return {status: r.status, j: await r.json()}; };
// funções puras
ok(mod.telefoneE164('(43) 99999-0000') === '+5543999990000' && mod.telefoneE164('043999990000') === '+5543999990000' && mod.telefoneE164('55 43 99999-0000') === '+5543999990000' && mod.telefoneE164('+1 555 123 4567') === '+15551234567' && mod.telefoneE164('123') === null, 'números: (43) 99999-0000 → +5543999990000; outros países com +');
let s = mod.segmentos('a'.repeat(160)); ok(s.gsm && s.partes === 1, '160 caracteres sem acento = 1 SMS');
s = mod.segmentos('a'.repeat(161)); ok(s.partes === 2, '161 = 2 partes');
s = mod.segmentos('ã' + 'a'.repeat(69)); ok(!s.gsm && s.partes === 1, 'com acento: 70 por SMS'); s = mod.segmentos('ã' + 'a'.repeat(70)); ok(s.partes === 2, '71 com acento = 2 partes');
ok(mod.montarSms('Olá {{nome}}, visita às {{hora_v}} — {{empresa}}', {nome: 'Zé', hora_v: '15h'}, 'Imobiliária 2.0', true) === 'Ola Ze, visita as 15h - Imobiliaria 2.0', 'variáveis e remoção de acentos');
// fluxo
let r = await chamar('C', {acao: 'testar'}); ok(r.status === 403, 'corretor não usa');
r = await chamar('M', {acao: 'testar'}); ok(r.status === 400 && /ainda não foi configurado/.test(r.j.erro), 'sem configuração: orienta');
db.gateway = {account_sid: SID, auth_token: TOK, remetente: '+15551234567', ativo: true};
twilio = () => ({status: 401, body: {code: 20003, message: 'Authenticate'}});
r = await chamar('M', {acao: 'testar'}); ok(r.j.ok === false && /Account SID ou o Auth Token/.test(r.j.msg), 'credenciais erradas: explica');
twilio = () => ({status: 200, body: {friendly_name: 'Imob', status: 'active', type: 'Trial'}});
r = await chamar('M', {acao: 'testar'}); ok(r.j.ok && r.j.tipo === 'Trial', 'testar conta: OK (mostra se é Trial)');
const c0 = chamadas.at(-1); ok(c0.url === `https://api.twilio.com/2010-04-01/Accounts/${SID}.json` && c0.opt.headers.authorization === 'Basic ' + Buffer.from(SID + ':' + TOK).toString('base64'), 'autenticação Basic com SID e token');
twilio = (u, o, f) => ({status: 201, body: {sid: 'SM1', status: 'queued', num_segments: '1'}});
db.templates.push({data: {chave: 'lembrete', texto: 'Olá {{nome}}! Visita amanhã às {{hora}}. {{empresa}}', semAcentos: true, ativo: true}});
r = await chamar('M', {acao: 'enviar', para: '(43) 99999-0000', template: 'lembrete', dados: {nome: 'Maria'}});
const f = chamadas.at(-1).form;
ok(r.j.ok && f.To === '+5543999990000' && f.From === '+15551234567' && /^Ola Maria! Visita amanha as \d\d:\d\d\. Imobiliaria 2\.0$/.test(f.Body), 'envio com template: número normalizado, remetente, texto sem acentos → ' + f.Body);
ok(db.envios.at(-1).status === 'queued' && db.envios.at(-1).sid === 'SM1' && db.envios.at(-1).template === 'lembrete', 'registrado com SID e status');
db.gateway.remetente = 'MG' + 'c'.repeat(32);
r = await chamar('CHAVE', {acao: 'enviar', para: ['43999990000', '+5511988887777'], texto: 'Aviso {{x}}', semAcentos: false, dados: {x: 'ação'}});
ok(r.j.enviados === 2 && chamadas.at(-1).form.MessagingServiceSid === db.gateway.remetente && chamadas.at(-1).form.Body === 'Aviso ação' && db.envios.at(-1).origem === 'rotina', 'rotina: 2 números, Messaging Service, mantém acentos quando pedido');
r = await chamar('M', {acao: 'enviar', para: '123', texto: 'x'}); ok(r.status === 400 && /Celular inválido/.test(r.j.erro), 'celular inválido');
twilio = () => ({status: 400, body: {code: 21608, message: 'unverified'}});
r = await chamar('M', {acao: 'enviar', para: '43999990000', texto: 'x', teste: true}); ok(r.status === 502 && /trial/.test(r.j.erro) && db.envios.at(-1).status === 'erro', 'conta trial com número não verificado: explica e registra a falha');
twilio = () => ({status: 400, body: {code: 21408, message: 'perm'}}); r = await chamar('M', {acao: 'enviar', para: '43999990000', texto: 'x'}); ok(/Geo permissions/.test(r.j.erro), 'Brasil não liberado no Twilio: explica');
db.gateway.ativo = false; r = await chamar('M', {acao: 'enviar', para: '43999990000', texto: 'x'}); ok(/desligado/.test(r.j.erro), 'envio desligado'); db.gateway.ativo = true;
db.extra = 200; twilio = () => ({status: 201, body: {sid: 'SM9', status: 'queued'}}); r = await chamar('M', {acao: 'enviar', para: '43999990000', texto: 'x'}); ok(r.status === 429, 'limite diário'); db.extra = 0;
twilio = (u) => ({status: 200, body: {status: 'delivered'}});
r = await chamar('M', {acao: 'status'}); ok(r.j.ok && r.j.atualizados >= 1 && db.envios.find(e => e.sid === 'SM1').status === 'delivered', 'atualizar status: entregue');
console.log(process.exitCode ? 'HÁ FALHAS' : 'TUDO OK');
