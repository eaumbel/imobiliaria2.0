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
const salvar = (uid, p) => como(uid, () => q(`select public.sms_gateway_salvar($1) as r`, [JSON.stringify(p)]));
const SID = 'AC' + 'a'.repeat(32), TOK = 'b'.repeat(32);
const base = {account_sid: SID, auth_token: TOK, remetente: '+1 (555) 123-4567', ativo: true};
let e = await erroDe(() => salvar(A, base)); ok(/Somente o Master/.test(e), 'corretor não altera');
let r = (await salvar(M, base))[0].r;
ok(r.tem_token && r.remetente === '+15551234567' && !('auth_token' in r), 'master salva; remetente normalizado; resposta sem o token');
e = await erroDe(() => como(M, () => q(`select auth_token from public.sms_gateway`))); ok(/permission denied/.test(e), 'nem o Master lê o token pela tela');
ok((await como(M, () => q(`select account_sid, tem_token from public.sms_gateway`)))[0].tem_token === true, 'master vê se há token');
ok((await como(A, () => q(`select account_sid from public.sms_gateway`))).length === 0, 'corretor não vê');
await salvar(M, {...base, auth_token: ''}); ok((await q(`select auth_token from public.sms_gateway`))[0].auth_token === TOK, 'token em branco mantém o atual');
await salvar(M, {...base, remetente: 'MG' + 'c'.repeat(32)}); ok((await q(`select remetente from public.sms_gateway`))[0].remetente.startsWith('MG'), 'aceita Messaging Service SID');
for (const [p, re, m] of [[{...base, account_sid: 'xx'}, /Account SID/, 'SID inválido'], [{...base, auth_token: 'curto'}, /Auth Token/, 'token inválido'], [{...base, remetente: '43999990000'}, /Remetente inválido/, 'remetente sem + recusado']]) {
  e = await erroDe(() => salvar(M, p)); ok(re.test(e), m);
}
await salvar(M, {...base, remover_token: true}); ok((await q(`select tem_token from public.sms_gateway`))[0].tem_token === false, 'remover token');
e = await erroDe(() => como(M, () => q(`update public.sms_gateway set auth_token = 'x'`))); ok(!!e, 'gravação direta bloqueada');
const tpl = (uid, id, d) => como(uid, () => q(`insert into public.sms_templates (id, data) values ($1, $2) on conflict (id) do update set data = excluded.data`, [id, JSON.stringify(d)]));
e = await erroDe(() => tpl(A, 's1', {nome: 'X', chave: 'x1', texto: 'oi'})); ok(!!e, 'corretor não cria template');
await tpl(M, 's1', {nome: 'Lembrete', chave: ' Lembrete-Visita ', texto: 'Oi {{nome}}'});
let t = (await q(`select data from public.sms_templates`))[0].data; ok(t.chave === 'lembrete-visita' && t.semAcentos === true && t.ativo === true, 'chave normalizada; sem acentos e ativo por padrão');
e = await erroDe(() => tpl(M, 's2', {nome: 'Outro', chave: 'lembrete-visita', texto: 'x'})); ok(/Já existe/.test(e), 'chave repetida');
e = await erroDe(() => tpl(M, 's2', {nome: 'Outro', chave: 'ok2', texto: 'x'.repeat(1001)})); ok(/1.000/.test(e), 'texto longo demais');
e = await erroDe(() => como(M, () => q(`insert into public.sms_envios (para, status) values ('+55', 'ok')`))); ok(!!e, 'ninguém grava envio pela tela');
console.log(process.exitCode ? 'HÁ FALHAS' : 'TUDO OK');
