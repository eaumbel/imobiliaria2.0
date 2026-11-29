import {PGlite} from '@electric-sql/pglite';
import fs from 'fs';
const MIG = decodeURIComponent(new URL('../../supabase/migrations/', import.meta.url).pathname);
const migracoes = () => fs.readdirSync(MIG).filter(f => f.endsWith('.sql')).sort();
// O banco de teste não tem a extensão pg_net do Supabase (usada no push): o "create extension" é retirado
// e a função net.http_post é simulada (registra as chamadas em net._chamadas)
const lerMig = nome => fs.readFileSync(MIG + nome, 'utf8').replace(/create\s+extension\s+if\s+not\s+exists\s+pg_net[^;]*;/gi, '-- pg_net simulado no teste');
const db = new PGlite();
const q = async (sql, params) => (await db.query(sql, params)).rows;
const ok = (c, msg) => { console.log((c ? 'OK   ' : 'FALHA') + ' ' + msg); if (!c) process.exitCode = 1; };

// ---- Simulação mínima do Supabase ----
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
  alter default privileges in schema public grant execute on functions to anon, authenticated;
`);
for (const f of migracoes()) {
  try { await db.exec(lerMig(f)); console.log('migração ok:', f); }
  catch (e) { console.log('MIGRAÇÃO FALHOU:', f, e.message); process.exit(1); }
}
// rodar de novo (idempotência)
for (const f of migracoes()) {
  try { await db.exec(lerMig(f)); } catch (e) { console.log('2ª EXECUÇÃO FALHOU:', f, e.message); process.exit(1); }
}
console.log('migrações rodadas 2x sem erro');
const M = '11111111-1111-1111-1111-111111111111', CO = '22222222-2222-2222-2222-222222222222', A = '33333333-3333-3333-3333-333333333333', B = '44444444-4444-4444-4444-444444444444';
await db.exec(`insert into auth.users (id) values ('${M}'), ('${CO}'), ('${A}'), ('${B}');
  insert into public.perfis (id, login, nome, perfil) values ('${M}', 'gil', 'Gil Master', 'master'), ('${CO}', 'cami', 'Camila Coord', 'coordenador'),
   ('${A}', 'ana', 'Ana Corretora', 'corretor'), ('${B}', 'beto', 'Beto Corretor', 'corretor');`);
async function como(uid, fn, papel = 'authenticated') {
  await db.exec(`reset role; select set_config('test.uid', '${uid || ''}', false); set role ${papel};`);
  try { return await fn(); } finally { await db.exec('reset role'); }
}
const erroDe = async fn => { try { await fn(); return null; } catch (e) { return (e.code || '') + ' ' + e.message; } };
const salvar = (uid, p) => como(uid, () => q(`select public.email_gateway_salvar($1) as r`, [JSON.stringify(p)]));
const base = {provedor: 'gmail', host: 'smtp.gmail.com', porta: 465, seguranca: 'ssl', usuario: 'contato@imob.com.br', senha: 'abcd efgh ijkl mnop', remetente_nome: 'Imobiliária 2.0', ativo: true};
// gateway
let e = await erroDe(() => salvar(A, base)); ok(/Somente o Master/.test(e), 'corretor não altera o servidor de e-mail');
e = await erroDe(() => salvar(CO, base)); ok(/Somente o Master/.test(e), 'coordenador também não');
let r = (await salvar(M, base))[0].r;
ok(r.tem_senha === true && r.remetente_email === 'contato@imob.com.br' && !('senha' in r), 'master salva; remetente = login quando vazio; resposta sem a senha');
let g = (await q(`select * from public.email_gateway`))[0];
ok(g.senha === 'abcd efgh ijkl mnop' && g.porta === 465, 'senha gravada no servidor');
e = await erroDe(() => como(M, () => q(`select senha from public.email_gateway`))); ok(/permission denied/.test(e), 'nem o Master lê a senha pela tela: ' + e);
let vis = await como(M, () => q(`select host, usuario, tem_senha from public.email_gateway`)); ok(vis.length === 1 && vis[0].tem_senha === true, 'master vê as demais colunas e se há senha');
vis = await como(A, () => q(`select host from public.email_gateway`)); ok(vis.length === 0, 'corretor não vê a configuração');
e = await erroDe(() => como(null, () => q(`select host from public.email_gateway`), 'anon')); ok(!!e, 'visitante sem login não acessa');
await salvar(M, {...base, senha: '', remetente_nome: 'Outra'});
g = (await q(`select * from public.email_gateway`))[0]; ok(g.senha === 'abcd efgh ijkl mnop' && g.remetente_nome === 'Outra', 'senha em branco mantém a atual');
await salvar(M, {...base, senha: 'nova'}); ok((await q(`select senha from public.email_gateway`))[0].senha === 'nova', 'senha nova substitui');
await salvar(M, {...base, senha: '', remover_senha: true}); ok((await q(`select tem_senha from public.email_gateway`))[0].tem_senha === false, 'remover senha');
e = await erroDe(() => como(M, () => q(`update public.email_gateway set senha = 'x'`))); ok(!!e, 'gravação direta na tabela bloqueada (só pela função)');
for (const [p, re, m] of [[{...base, host: 'gmail'}, /servidor SMTP/, 'servidor inválido'], [{...base, porta: 70000}, /Porta/, 'porta inválida'], [{...base, usuario: ''}, /login/, 'login obrigatório'],
  [{...base, seguranca: 'x'}, /Segurança/, 'segurança inválida'], [{...base, responder_para: 'abc'}, /resposta/, 'e-mail de resposta inválido']]) {
  e = await erroDe(() => salvar(M, p)); ok(re.test(e), m);
}
// templates
const tpl = (uid, id, d) => como(uid, () => q(`insert into public.email_templates (id, data) values ($1, $2) on conflict (id) do update set data = excluded.data`, [id, JSON.stringify(d)]));
const T1 = {nome: 'Boas-vindas', chave: ' Boas-Vindas ', assunto: 'Olá {{nome}}', corpo: 'Bem-vindo', formato: 'xx'};
e = await erroDe(() => tpl(A, 't1', T1)); ok(!!e, 'corretor não cria template');
await tpl(M, 't1', T1);
let t = (await q(`select data from public.email_templates where id = 't1'`))[0].data;
ok(t.chave === 'boas-vindas' && t.formato === 'texto' && t.ativo === true, 'chave normalizada, formato e ativo padrão');
e = await erroDe(() => tpl(M, 't2', {...T1, nome: 'Outro'})); ok(/Já existe um template com a chave/.test(e), 'chave repetida recusada');
e = await erroDe(() => tpl(M, 't3', {...T1, chave: 'com espaço'})); ok(/A chave deve ter/.test(e), 'chave inválida recusada');
e = await erroDe(() => tpl(M, 't3', {...T1, chave: 'x2', assunto: ''})); ok(/assunto/.test(e), 'assunto obrigatório');
e = await erroDe(() => tpl(M, 't3', {...T1, chave: 'x2', corpo: ' '})); ok(/mensagem/.test(e), 'mensagem obrigatória');
await tpl(M, 't1', {...T1, assunto: 'Novo assunto'}); ok((await q(`select data from public.email_templates where id='t1'`))[0].data.assunto === 'Novo assunto', 'editar o próprio template mantém a chave');
ok((await como(A, () => q(`select * from public.email_templates`))).length === 0 && (await como(M, () => q(`select * from public.email_templates`))).length === 1, 'templates: só o Master vê');
// envios
e = await erroDe(() => como(M, () => q(`insert into public.email_envios (para, status) values ('a@b.com', 'ok')`))); ok(!!e, 'ninguém grava envio pela tela');
await q(`insert into public.email_envios (para, status) values ('a@b.com', 'ok')`);
ok((await como(M, () => q(`select * from public.email_envios`))).length === 1 && (await como(A, () => q(`select * from public.email_envios`))).length === 0, 'envios: só o Master consulta');
console.log(process.exitCode ? 'HÁ FALHAS' : 'TUDO OK');
