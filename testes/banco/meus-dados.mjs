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

const U1 = '11111111-1111-1111-1111-111111111111', U2 = '22222222-2222-2222-2222-222222222222', U3 = '33333333-3333-3333-3333-333333333333', U4 = '44444444-4444-4444-4444-444444444444';
await db.exec(`insert into auth.users (id) values ('${U1}'), ('${U2}'), ('${U3}'), ('${U4}');
  insert into public.perfis (id, login, nome, perfil, creci, permissoes) values
   ('${U1}', 'ana', 'Ana Corretora', 'corretor', 'F-1', '{"vendas":true}'), ('${U2}', 'beto', 'Beto Corretor', 'corretor', 'F-2', '{}'),
   ('${U3}', 'gil', 'Gil Master', 'master', '', '{}'), ('${U4}', 'ivo', 'Ivo Inativo', 'coordenador', 'F-4', '{}');
  update public.perfis set ativo = false where id = '${U4}';`);
async function como(papel, uid, fn) {
  await db.exec(`reset role; select set_config('test.uid', '${uid || ''}', false); set role ${papel};`);
  try { return await fn(); } finally { await db.exec('reset role'); }
}
const erroDe = async fn => { try { await fn(); return null; } catch (e) { return (e.code || '') + ' ' + e.message; } };
const chama = (uid, a, papel = 'authenticated') => como(papel, uid, () => q(`select * from public.salvar_meus_dados($1, $2, $3, $4, $5)`, a));
const perfil = async id => (await q(`select * from public.perfis where id = $1`, [id]))[0];

// 1) corretor edita o próprio cadastro
let r = await chama(U1, ['Ana Paula Ferreira', '(43) 99999-0001', 'Ana@Email.com ', 'F-41233', 'Locação']);
let p = await perfil(U1);
ok(r.length === 1 && r[0].nome === 'Ana Paula Ferreira', 'corretor salva e recebe o perfil atualizado');
ok(p.telefone === '(43) 99999-0001' && p.email === 'ana@email.com' && p.creci === 'F-41233' && p.especialidade === 'Locação', 'campos pessoais gravados (e-mail normalizado)');
ok(p.login === 'ana' && p.perfil === 'corretor' && p.ativo === true && p.permissoes.vendas === true, 'login, perfil, status e permissões intactos');
const au = (await q(`select raw_user_meta_data from auth.users where id = $1`, [U1]))[0];
ok(au.raw_user_meta_data?.display_name === 'Ana Paula Ferreira · Corretor', 'nome sincronizado no login do Supabase: ' + au.raw_user_meta_data?.display_name);
ok((await perfil(U2)).nome === 'Beto Corretor', 'cadastro de outro usuário não muda');

// 2) validações no servidor
let e = await erroDe(() => chama(U1, ['Ana', '(43) 99999-0001', 'sem-arroba', 'F-1', '']));
ok(/22023/.test(e) && /e-mail/i.test(e), 'e-mail inválido recusado: ' + e);
e = await erroDe(() => chama(U1, ['Ana Paula', '999', 'a@b.com', 'F-1', '']));
ok(/telefone/i.test(e || ''), 'telefone sem DDD recusado: ' + e);
e = await erroDe(() => chama(U1, ['Al', '(43) 99999-0001', 'a@b.com', 'F-1', '']));
ok(/nome/i.test(e || ''), 'nome curto recusado: ' + e);
e = await erroDe(() => chama(U1, ['Ana Paula', '(43) 99999-0001', 'a@b.com', '  ', '']));
ok(/CRECI/i.test(e || ''), 'corretor sem CRECI recusado: ' + e);
ok((await perfil(U1)).nome === 'Ana Paula Ferreira', 'tentativas recusadas não alteram nada');

// 3) master sem CRECI pode salvar
r = await chama(U3, ['Gil Master Souza', '43 3333-4444', 'gil@x.com.br', '', 'Gestão de vendas']);
ok(r[0].nome === 'Gil Master Souza' && (await perfil(U3)).perfil === 'master', 'master salva sem CRECI');

// 4) acessos indevidos
e = await erroDe(() => chama(U4, ['Ivo Novo Nome', '(43) 99999-0004', 'ivo@x.com', 'F-4', '']));
ok(/inativo/i.test(e || '') && (await perfil(U4)).nome === 'Ivo Inativo', 'usuário inativo não altera: ' + e);
e = await erroDe(() => chama(null, ['X Y Z', '(43) 99999-0004', 'x@x.com', 'F', ''], 'anon'));
ok(/permission denied/i.test(e || ''), 'sem login (anon) não executa: ' + e);
e = await erroDe(() => chama('99999999-9999-9999-9999-999999999999', ['X Y Z', '(43) 99999-0004', 'x@x.com', 'F', '']));
ok(/não encontrado/i.test(e || ''), 'login sem cadastro recusado: ' + e);
e = await erroDe(() => como('authenticated', U1, () => q(`update public.perfis set perfil = 'master' where id = '${U1}' returning id`)));
ok((await perfil(U1)).perfil === 'corretor', 'UPDATE direto na tabela continua bloqueado (sem política): ' + (e || 'nenhuma linha alterada'));
console.log(process.exitCode ? 'HÁ FALHAS' : 'TUDO OK');
