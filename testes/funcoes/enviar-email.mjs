// Executa a função enviar-email no Node com Supabase simulado e um servidor SMTP local de verdade (SSL, porta própria)
import {createRequire} from 'module'; import fs from 'fs';
const require = createRequire(import.meta.url);
const esbuild = require('esbuild'), nodemailer = require('nodemailer'), {SMTPServer} = require('smtp-server'), {simpleParser} = require('mailparser'), selfsigned = require('selfsigned');
const ok = (c, m) => { console.log((c ? 'OK   ' : 'FALHA') + ' ' + m); if (!c) process.exitCode = 1; };
const ARQ = decodeURIComponent(new URL('../../supabase/functions/enviar-email/index.ts', import.meta.url).pathname);
// ---- servidor SMTP local (SSL direto, como o Gmail na 465)
const pems = selfsigned.generate([{name: 'commonName', value: 'localhost'}], {days: 1, keySize: 2048});
const recebidos = [];
const smtp = new SMTPServer({secure: true, key: pems.private, cert: pems.cert, authMethods: ['PLAIN', 'LOGIN'],
  onAuth(a, s, cb) { if (a.username === 'contato@imob.com.br' && a.password === 'senha-de-app') cb(null, {user: a.username}); else cb(new Error('535-5.7.8 Username and Password not accepted')); },
  onData(stream, s, cb) { simpleParser(stream).then(m => { recebidos.push(m); cb(); }); }});
await new Promise(r => smtp.listen(0, '127.0.0.1', r));
const PORTA = smtp.server.address().port;
// ---- Supabase simulado
const db = {perfis: {M: {perfil: 'master', ativo: true}, C: {perfil: 'corretor', ativo: true}}, gateway: null, templates: [], envios: []};
const tabela = t => ({
  _f: {}, select(c, o) { this._count = o?.count; return this; }, eq(c, v) { this._f[c] = v; return this; }, gte() { return this; },
  insert(row) { if (t === 'email_envios') db.envios.push(row); return Promise.resolve({error: null}); },
  maybeSingle() {
    if (t === 'perfis') return Promise.resolve({data: db.perfis[this._f.id] || null});
    if (t === 'email_gateway') return Promise.resolve({data: db.gateway});
    if (t === 'email_templates') return Promise.resolve({data: db.templates.find(x => x.data.chave === this._f['data->>chave']) || null});
  },
  then(a, b) { return Promise.resolve(t === 'email_envios' ? {count: db.envios.filter(e => e.status === 'ok').length + (db.extra || 0)} : {data: []}).then(a, b); },
});
globalThis.__mock = {createClient: () => ({auth: {getUser: tk => Promise.resolve({data: {user: ['M', 'C'].includes(tk) ? {id: tk} : null}})}, from: t => tabela(t)})};
// nodemailer de verdade; só aceita o certificado de teste
globalThis.__nodemailer = {createTransport: o => { globalThis.__opcoes = o; return nodemailer.createTransport({...o, tls: {rejectUnauthorized: false}}); }};
let js = esbuild.transformSync(fs.readFileSync(ARQ, 'utf8'), {loader: 'ts', format: 'esm'}).code
  .replace(/import\s*\{\s*createClient\s*\}\s*from\s*"npm:@supabase\/supabase-js@[^"]+";/, 'const { createClient } = globalThis.__mock;')
  .replace(/import nodemailer from "npm:nodemailer@[^"]+";/, 'const nodemailer = globalThis.__nodemailer;');
const env = {SUPABASE_URL: 'u', SUPABASE_SERVICE_ROLE_KEY: 'CHAVE-SERVICO'};
globalThis.Deno = {env: {get: k => env[k]}, serve: h => { globalThis.__h = h; }};
const mod = await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));
const chamar = async (quem, body) => { const r = await globalThis.__h(new Request('http://x', {method: 'POST', headers: {Authorization: 'Bearer ' + quem}, body: JSON.stringify(body)})); return {status: r.status, j: await r.json()}; };

let r = await chamar('C', {acao: 'testar'}); ok(r.status === 403, 'corretor não usa o envio pela tela');
r = await chamar('X', {acao: 'testar'}); ok(r.status === 401, 'sem sessão: 401');
r = await chamar('M', {acao: 'testar'}); ok(r.status === 400 && /ainda não foi configurado/.test(r.j.erro), 'sem configuração: orienta a configurar');
db.gateway = {host: '127.0.0.1', porta: PORTA, seguranca: 'ssl', usuario: 'contato@imob.com.br', senha: 'errada', remetente_nome: 'Imobiliária 2.0', remetente_email: 'contato@imob.com.br', responder_para: 'gestor@imob.com.br', ativo: true};
r = await chamar('M', {acao: 'testar'});
ok(r.j.ok === false && /senha de app/.test(r.j.msg), 'senha errada: explica a senha de app do Gmail → ' + r.j.msg.slice(0, 90));
db.gateway.senha = 'senha-de-app';
r = await chamar('M', {acao: 'testar'}); ok(r.j.ok === true && typeof r.j.ms === 'number', `testar conexão: OK em ${r.j.ms} ms`);
ok(globalThis.__opcoes.secure === true && globalThis.__opcoes.port === PORTA, 'porta SSL usa conexão segura direta (secure)');
// template
db.templates.push({data: {nome: 'Boas-vindas', chave: 'boas-vindas', assunto: 'Olá, {{nome}}! Bem-vindo à {{empresa}}', formato: 'texto', ativo: true,
  corpo: 'Oi **{{nome}}**,\n\nSeu atendimento com {{corretor}} está confirmado.\nQualquer dúvida, [fale conosco](https://imob.exemplo/contato).\n\n[[Ver imóvel|{{link}}]]'}});
r = await chamar('M', {acao: 'enviar', para: 'cliente@exemplo.com', template: 'boas-vindas', dados: {nome: 'Maria <script>', corretor: 'Ana', link: 'https://imob.exemplo/i?a=1&b=2'}});
ok(r.status === 200 && r.j.ok, 'envio com template: OK');
let m = recebidos.at(-1);
ok(m.subject === 'Olá, Maria <script>! Bem-vindo à Imobiliária 2.0', 'assunto com variáveis → ' + m.subject);
ok(/<b>Maria &lt;script&gt;<\/b>/.test(m.html) && !/<script>/.test(m.html), 'variáveis escapadas no HTML (sem injeção)');
ok(/href="https:\/\/imob.exemplo\/i\?a=1&amp;b=2"[^>]*>Ver imóvel/.test(m.html) && /background:#b5121b/.test(m.html), 'botão vermelho com o link');
ok(/<a href="https:\/\/imob.exemplo\/contato"[^>]*>fale conosco<\/a>/.test(m.html), 'link no texto');
ok(/Seu atendimento com Ana está confirmado\.\nQualquer dúvida, fale conosco \(https:\/\/imob.exemplo\/contato\)/.test(m.text), 'versão em texto puro para quem não lê HTML');
ok(m.from.value[0].name === 'Imobiliária 2.0' && m.from.value[0].address === 'contato@imob.com.br' && m.replyTo.value[0].address === 'gestor@imob.com.br', 'remetente e "responder para"');
ok(db.envios.at(-1).status === 'ok' && db.envios.at(-1).template === 'boas-vindas' && db.envios.at(-1).origem === 'tela', 'envio registrado');
// teste de template não salvo (avulso), formato html sem moldura
r = await chamar('M', {acao: 'enviar', para: ['a@exemplo.com', 'b@exemplo.com'], assunto: 'Aviso {{data}}', corpo: '<h1>Oi {{nome}}</h1>', formato: 'html', moldura: false, dados: {nome: 'Zé'}, teste: true});
m = recebidos.at(-1);
ok(r.j.ok && m.subject.startsWith('[TESTE] Aviso ') && m.html.trim() === '<h1>Oi Zé</h1>' && m.to.value.length === 2, 'avulso em HTML, sem moldura, 2 destinatários, marcado [TESTE]');
// validações
r = await chamar('M', {acao: 'enviar', para: 'nao-é-email', template: 'boas-vindas'}); ok(r.status === 400 && /E-mail inválido/.test(r.j.erro), 'e-mail inválido');
r = await chamar('M', {acao: 'enviar', para: 'a@b.com', template: 'nao-existe'}); ok(r.status === 404, 'template inexistente');
db.gateway.ativo = false;
r = await chamar('M', {acao: 'enviar', para: 'a@b.com', template: 'boas-vindas'}); ok(r.status === 400 && /desligado/.test(r.j.erro), 'envio desligado bloqueia (exceto testes)');
db.gateway.ativo = true;
// rotina automática com a chave do servidor
r = await chamar('CHAVE-SERVICO', {acao: 'enviar', para: 'c@exemplo.com', template: 'boas-vindas', dados: {nome: 'Rotina'}});
ok(r.j.ok && db.envios.at(-1).origem === 'rotina', 'rotina automática (chave do servidor) envia e fica registrada como rotina');
db.extra = 449;
r = await chamar('M', {acao: 'enviar', para: 'a@b.com', template: 'boas-vindas'}); ok(r.status === 429 && /Limite de 450/.test(r.j.erro), 'limite diário (Gmail)');
db.extra = 0;
// porta bloqueada
db.gateway.porta = 587; db.gateway.host = '127.0.0.1'; db.gateway.seguranca = 'starttls';
r = await chamar('M', {acao: 'testar'}); ok(r.j.ok === false && /porta 465/.test(r.j.msg), 'porta 587 sem resposta: avisa que o Supabase bloqueia e indica a 465');
smtp.close();
console.log(process.exitCode ? 'HÁ FALHAS' : 'TUDO OK'); process.exit();
