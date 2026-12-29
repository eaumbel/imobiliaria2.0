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
// ---------- Clientes (PF e PJ) ----------
const D = '55555555-5555-5555-5555-555555555555';
await db.exec(`insert into auth.users (id) values ('${D}'); insert into public.perfis (id, login, nome, perfil) values ('${D}', 'dani', 'Dani Corretora', 'corretor');`);
const ins = (uid, id, d) => como(uid, () => q(`insert into public.clientes (id, data) values ($1, $2)`, [id, JSON.stringify(d)]));
const upd = (uid, id, d) => como(uid, () => q(`update public.clientes set data = $2 where id = $1 returning id`, [id, JSON.stringify(d)]));
const cli = async id => (await q(`select data from public.clientes where id = $1`, [id]))[0]?.data;
const ve = async uid => (await como(uid, () => q(`select id from public.clientes order by id`))).map(r => r.id);
const pode = async (uid, p) => (await como(uid, () => q(`select public.pode($1) as v`, [p])))[0].v;
ok(await pode(A, 'clientes') && await pode(CO, 'clientes'), 'menu Clientes liberado por padrão para Corretor e Coordenador');
// validação
const PF = {tipo: 'pf', nome: '  Maria Helena Souza ', cpf: '529.982.247-25', telefone: '(43) 99999-0000', estadoCivil: 'casado', conjuge: {nome: 'João Souza', cpf: '111.444.777-35'}, criadoPor: B, documentos: [{path: 'forjado'}]};
await ins(A, 'c1', PF);
let c = await cli('c1');
ok(c.nome === 'Maria Helena Souza' && c.documento === '52998224725' && c.criadoPor === A && c.criadoNome === 'Ana Corretora' && c.corretorId === A && c.criadoTs > 0, 'PF gravada: nome aparado, CPF só números, criador e responsável carimbados');
ok(Array.isArray(c.documentos) && c.documentos.length === 0, 'documentos forjados na criação são ignorados');
let e = await erroDe(() => ins(A, 'cx', {tipo: 'pf', nome: 'X', cpf: '123.456.789-00', telefone: '1'})); ok(/CPF inválido/.test(e), 'CPF com dígito errado é recusado');
e = await erroDe(() => ins(A, 'cx', {tipo: 'pf', nome: 'X', cpf: '111.111.111-11', telefone: '1'})); ok(/CPF inválido/.test(e), 'CPF com números repetidos é recusado');
e = await erroDe(() => ins(A, 'cx', {tipo: 'pf', nome: ' ', telefone: '1'})); ok(/nome completo/.test(e), 'nome obrigatório');
e = await erroDe(() => ins(A, 'cx', {tipo: 'pf', nome: 'Sem contato'})); ok(/telefone ou e-mail/.test(e), 'pelo menos um telefone ou e-mail');
e = await erroDe(() => ins(A, 'cx', {tipo: 'xx', nome: 'X', telefone: '1'})); ok(/física ou jurídica/.test(e), 'tipo obrigatório (PF ou PJ)');
e = await erroDe(() => ins(A, 'cx', {tipo: 'pf', nome: 'X', telefone: '1', conjuge: {cpf: '123'}})); ok(/cônjuge inválido/.test(e), 'CPF do cônjuge conferido');
e = await erroDe(() => ins(B, 'cx', {...PF, cpf: '52998224725'}));
ok(/23505/.test(e) && /Este CPF já está cadastrado/.test(e) && /Ana Corretora/.test(e), 'CPF repetido: avisa quando e quem cadastrou → ' + e);
const r = (await como(B, () => q(`select public.cliente_documento('529.982.247-25') as r`)))[0].r;
ok(r && r.corretorNome === 'Ana Corretora' && r.nome === null, 'consulta de CPF repetido: diz quem cadastrou sem revelar o nome do cliente a quem não o vê');
// PJ
await ins(B, 'p1', {tipo: 'pj', razaoSocial: 'Construtora Horizonte Ltda', cnpj: '11.222.333/0001-81', email: 'contato@horizonte.com.br', representante: {nome: 'Carlos Lima', cpf: '529.982.247-25'}});
c = await cli('p1'); ok(c.razaoSocial === 'Construtora Horizonte Ltda' && c.documento === '11222333000181', 'PJ gravada com CNPJ só números');
e = await erroDe(() => ins(B, 'px', {tipo: 'pj', razaoSocial: 'X', cnpj: '11.222.333/0001-00', email: 'a@b.co'})); ok(/CNPJ inválido/.test(e), 'CNPJ com dígito errado é recusado');
e = await erroDe(() => ins(B, 'px', {tipo: 'pj', email: 'a@b.co'})); ok(/razão social/.test(e), 'razão social obrigatória');
e = await erroDe(() => ins(B, 'px', {tipo: 'pj', razaoSocial: 'X', email: 'a@b.co', representante: {cpf: '999'}})); ok(/representante inválido/.test(e), 'CPF do representante conferido');
// quem vê
ok(JSON.stringify(await ve(A)) === '["c1"]' && JSON.stringify(await ve(B)) === '["p1"]' && JSON.stringify(await ve(D)) === '[]', 'corretor vê só os próprios clientes');
ok(JSON.stringify(await ve(CO)) === '["c1","p1"]' && JSON.stringify(await ve(M)) === '["c1","p1"]', 'coordenador e master veem todos');
let rr = await upd(D, 'c1', {...c, nome: 'invasão'}); ok(rr.length === 0, 'corretor de fora não altera o cliente');
// responsável
await ins(CO, 'c2', {tipo: 'pf', nome: 'Cliente do Beto', telefone: '1', corretorId: B});
ok((await cli('c2')).corretorId === B && (await ve(B)).includes('c2'), 'coordenador escolhe o corretor responsável; o responsável passa a ver');
await ins(A, 'c3', {tipo: 'pf', nome: 'Tentativa', telefone: '1', corretorId: B});
ok((await cli('c3')).corretorId === A, 'corretor não consegue colocar outro como responsável');
c = await cli('c1'); await upd(A, 'c1', {...c, criadoPor: B, criadoTs: 1, documentos: [{x: 1}]});
c = await cli('c1'); ok(c.criadoPor === A && c.criadoTs > 1 && c.documentos.length === 0, 'criador, data e documentos não mudam pela edição');
// documentos
await como(A, () => q(`insert into storage.objects (bucket_id, name) values ('clientes', 'c1/d1-certidao.pdf')`));
e = await erroDe(() => como(D, () => q(`insert into storage.objects (bucket_id, name) values ('clientes', 'c1/d2-x.pdf')`))); ok(!!e, 'quem não pode editar o cliente não envia documento');
const doc = (await como(A, () => q(`select public.cliente_documento_registrar('c1', $1) as a`, [JSON.stringify({path: 'c1/d1-certidao.pdf', nome: 'Certidão de casamento.pdf', categoria: 'Certidão de casamento', tipo: 'application/pdf', tamanho: 999})])))[0].a;
c = await cli('c1'); ok(c.documentos.length === 1 && c.documentos[0].categoria === 'Certidão de casamento' && c.documentos[0].porId === A, 'certidão registrada com categoria e autor');
e = await erroDe(() => como(A, () => q(`select public.cliente_documento_registrar('c1', $1)`, [JSON.stringify({path: 'c1/nao-existe.pdf'})]))); ok(/não chegou/.test(e), 'arquivo não enviado é recusado');
ok((await como(D, () => q(`select name from storage.objects where bucket_id = 'clientes'`))).length === 0 && (await como(CO, () => q(`select name from storage.objects where bucket_id = 'clientes'`))).length === 1, 'documentos: só quem vê o cliente abre');
const rem = (await como(A, () => q(`select public.cliente_documento_remover('c1', $1) as a`, [doc.id])))[0].a;
ok(rem.path === 'c1/d1-certidao.pdf' && (await cli('c1')).documentos.length === 0, 'remover documento');
// excluir
let del = await como(B, () => q(`delete from public.clientes where id = 'c1' returning id`)); ok(del.length === 0, 'corretor não exclui cliente de outro');
del = await como(A, () => q(`delete from public.clientes where id = 'c3' returning id`)); ok(del.length === 1, 'quem cadastrou exclui');
e = await erroDe(() => como(null, () => q(`select * from public.clientes`), 'anon')); ok(!!e, 'visitante sem login não acessa clientes');
console.log(process.exitCode ? 'HÁ FALHAS' : 'TUDO OK');
