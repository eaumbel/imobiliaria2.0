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
// ---------- Imóveis (anúncio + informações internas + fotos) ----------
const D = '55555555-5555-5555-5555-555555555555';
await db.exec(`insert into auth.users (id) values ('${D}'); insert into public.perfis (id, login, nome, perfil) values ('${D}', 'dani', 'Dani Corretora', 'corretor');`);
const ins = (uid, id, d) => como(uid, () => q(`insert into public.imoveis (id, data) values ($1, $2)`, [id, JSON.stringify(d)]));
const upd = (uid, id, d) => como(uid, () => q(`update public.imoveis set data = $2 where id = $1 returning id`, [id, JSON.stringify(d)]));
const insI = (uid, id, d) => como(uid, () => q(`insert into public.imoveis_interno (id, data) values ($1, $2)`, [id, JSON.stringify(d)]));
const imv = async id => (await q(`select data from public.imoveis where id = $1`, [id]))[0]?.data;
const veI = async uid => (await como(uid, () => q(`select id from public.imoveis_interno order by id`))).map(r => r.id);
const ve = async uid => (await como(uid, () => q(`select id from public.imoveis order by id`))).map(r => r.id);
const pode = async (uid, p) => (await como(uid, () => q(`select public.pode($1) as v`, [p])))[0].v;
ok(await pode(A, 'imoveis') && await pode(CO, 'imoveis') && await pode(A, 'clientes'), 'menu Imóveis liberado por padrão (e Clientes continua)');
const END = {cep: '86050-000', logradouro: 'Av. Ayrton Senna', numero: '1200', bairro: 'Gleba Palhano', cidade: 'Londrina', uf: 'PR'};
const BASE = {finalidade: 'venda', tipo: 'Apartamento', endereco: END, valorVenda: 850000, condominio: 980, titulo: 'Apartamento à venda com 3 quartos na Gleba Palhano, Londrina',
  descricao: 'Apartamento com 3 quartos, sendo 1 suíte, sacada gourmet e 2 vagas. Prédio de 25 andares com lazer completo.', criadoPor: B, fotos: [{path: 'forjado'}]};
await ins(A, 'i1', BASE);
let r = await imv('i1');
ok(r.codigo === 'AP0001' && r.corretorId === A && r.criadoPor === A && r.criadoNome === 'Ana Corretora' && r.status === 'disponivel' && Array.isArray(r.fotos) && !r.fotos.length,
  'cadastro: código AP0001 gerado, responsável e autoria carimbados, fotos forjadas ignoradas');
await ins(A, 'i2', {...BASE, tipo: 'Casa', codigo: ''});
ok((await imv('i2')).codigo === 'CA0002', 'código com prefixo pelo tipo (CA0002)');
ok(/23505.*AP0001/.test(await erroDe(() => ins(A, 'i3', {...BASE, codigo: 'ap0001'}))), 'código repetido recusado (sem diferenciar maiúscula)');
const falta = async (patch, re, msg) => ok(new RegExp(re).test(await erroDe(() => ins(A, 'x' + Math.random(), {...BASE, ...patch})) || ''), msg);
await falta({finalidade: 'temporada'}, 'venda, aluguel', 'finalidade obrigatória e válida');
await falta({tipo: ''}, 'tipo do imóvel', 'tipo obrigatório');
await falta({endereco: {...END, cep: '8605'}}, 'CEP', 'CEP obrigatório');
await falta({endereco: {...END, logradouro: ' '}}, 'rua', 'rua obrigatória');
await falta({endereco: {...END, numero: ''}}, 'número do endereço', 'número obrigatório (ou S/N)');
await falta({endereco: {...END, bairro: ''}}, 'bairro', 'bairro obrigatório');
await falta({endereco: {...END, cidade: ''}}, 'cidade', 'cidade obrigatória');
await falta({endereco: {...END, uf: 'Paraná'}}, 'UF', 'UF obrigatória');
await falta({valorVenda: 0}, 'valor de venda', 'venda exige valor de venda');
await falta({finalidade: 'aluguel', valorVenda: null}, 'valor do aluguel', 'aluguel exige valor do aluguel');
await falta({finalidade: 'venda_aluguel', valorAluguel: null}, 'valor do aluguel', 'venda e aluguel exige os dois valores');
await falta({finalidade: 'lancamento', valorVenda: null}, 'a partir de', 'lançamento exige valor a partir de');
await falta({condominio: null}, 'condomínio', 'condomínio obrigatório');
await falta({valorVenda: '850000'}, 'valor de venda', 'valor tem de ser número');
await falta({titulo: ''}, 'título', 'título obrigatório');
await ins(A, 'i4', {...BASE, finalidade: 'venda_aluguel', valorAluguel: 4200, condominio: null, condominioIsento: true});
ok((await imv('i4')).condominio === 0, 'sem condomínio: marcado como isento, grava 0');
// número do andar / apartamento
const unidade = async (txt, bloqueia) => { const e = await erroDe(() => ins(A, 'u' + Math.random(), {...BASE, descricao: txt})); ok(bloqueia ? /andar nem do apartamento/.test(e || '') : !e, (bloqueia ? 'barra: ' : 'aceita: ') + txt + (e && !bloqueia ? ' → ' + e : '')); };
for (const t of ['Lindo apto 1203 com vista', 'Unidade 54 reformada', 'Ap. 32, sol da manhã', 'Apartamento nº 1502', 'Fica no 12º andar', 'no 7 andar', 'Andar 15, vista livre', 'Localizado no décimo andar', 'apartamento: 803']) await unidade(t, true);
for (const t of ['Apartamento 3 quartos com suíte', 'Apartamento com 120 m2', 'Prédio de 25 andares', 'Andar alto, vista definitiva', 'Unidade com 2 vagas', 'Apto 3 dormitórios', 'Ap 2 suítes']) await unidade(t, false);
ok(/andar nem do apartamento/.test(await erroDe(() => ins(A, 'u9', {...BASE, titulo: 'Apto 101 no centro'})) || ''), 'barra também no título');
// visibilidade e edição
ok((await ve(B)).includes('i1') && (await ve(CO)).includes('i1'), 'anúncio: todos com o menu veem o estoque');
await db.exec(`insert into public.config (id, data) values ('permissoes', '{"corretor": {"imoveis": false}}') on conflict (id) do update set data = excluded.data`);
ok(!(await ve(B)).length, 'sem a permissão Imóveis o corretor não lê');
await db.exec(`delete from public.config where id = 'permissoes'`);
ok(/42501|0 rows|^$/.test(await erroDe(() => upd(B, 'i1', {...BASE, titulo: 'Outro'})) || '') && (await imv('i1')).titulo === BASE.titulo, 'outro corretor não edita');
await upd(A, 'i1', {...BASE, titulo: 'Apartamento 3 quartos na Gleba Palhano', corretorId: B, codigo: 'XX9', criadoPor: B});
r = await imv('i1');
ok(r.titulo === 'Apartamento 3 quartos na Gleba Palhano' && r.corretorId === A && r.criadoPor === A && r.codigo === 'XX9', 'responsável edita; não troca corretor nem autoria (código pode ser ajustado)');
await upd(CO, 'i1', {...r, corretorId: B});
ok((await imv('i1')).corretorId === B && (await imv('i1')).corretorNome === 'Beto Corretor', 'coordenador escolhe o corretor responsável');
// informações internas
await como(M, () => q(`insert into public.clientes (id, data) values ('c1', $1), ('c2', $2)`, [JSON.stringify({tipo: 'pf', nome: 'Maria Dona', telefone: '43999990000', corretorId: A}), JSON.stringify({tipo: 'pf', nome: 'Zé Outro', telefone: '43999990001', corretorId: D})]));
ok(/42501/.test(await erroDe(() => insI(A, 'i2', {proprietarios: ['c2'], exclusividade: 'nao'})) || ''), 'não vincula proprietário que o corretor não enxerga');
ok(/não encontrado/.test(await erroDe(() => insI(A, 'i2', {proprietarios: ['nada'], exclusividade: 'nao'})) || ''), 'proprietário tem de existir em Clientes');
ok(/exclusividade/.test(await erroDe(() => insI(A, 'i2', {proprietarios: ['c1']})) || ''), 'representação (com/sem exclusividade) obrigatória');
ok(/prazo da exclusividade/.test(await erroDe(() => insI(A, 'i2', {proprietarios: ['c1'], exclusividade: 'sim'})) || ''), 'exclusividade exige prazo em dias');
await insI(A, 'i2', {proprietarios: ['c1'], exclusividade: 'sim', exclusividadeDias: 180, exclusividadeInicio: '2026-12-01', unidade: '1203', andar: '12', chaves: 'Portaria'});
ok(/42501|row-level/.test(await erroDe(() => insI(B, 'i4', {proprietarios: [], exclusividade: 'nao'})) || ''), 'internas: só quem edita o imóvel grava');
ok((await veI(A)).includes('i2') && !(await veI(B)).includes('i2') && (await veI(CO)).includes('i2') && (await veI(M)).includes('i2'), 'internas: responsável e equipe veem; outro corretor não');
await como(M, () => q(`insert into public.imoveis_interno (id, data) values ('i4', $1)`, [JSON.stringify({proprietarios: ['c1', 'c2'], exclusividade: 'nao', exclusividadeDias: 30})]));
ok(!(await q(`select data from public.imoveis_interno where id = 'i4'`))[0].data.exclusividadeDias, 'sem exclusividade: prazo descartado');
ok((await q(`select count(*)::int n from public.imoveis_interno where data -> 'proprietarios' ? 'c1'`))[0].n === 2, 'um cliente pode ser dono de vários imóveis');
ok(!(await como(null, () => q(`select id from public.imoveis_interno`), 'anon').catch(() => [])).length && !(await como(null, () => q(`select id from public.imoveis`), 'anon').catch(() => [])).length, 'anônimo (página externa) não lê nada pela tabela');
// fotos
const sobe = (uid, path) => como(uid, () => q(`insert into storage.objects (bucket_id, name) values ('imoveis', $1)`, [path]));
const reg = (uid, id, f) => como(uid, () => q(`select public.imovel_foto_registrar($1, $2) as f`, [id, JSON.stringify(f)]));
ok(/row-level|42501/.test(await erroDe(() => sobe(B, 'i2/x.jpg')) || ''), 'fotos: outro corretor não envia');
for (let n = 1; n <= 15; n++) { await sobe(A, `i2/f${n}.jpg`); await reg(A, 'i2', {path: `i2/f${n}.jpg`, largura: 1920, altura: 1080, tamanho: 300000}); }
await sobe(A, 'i2/f16.jpg');
ok(/até 15 fotos/.test(await erroDe(() => reg(A, 'i2', {path: 'i2/f16.jpg'})) || ''), 'limite de 15 fotos');
ok(/não chegou/.test(await erroDe(() => reg(A, 'i4', {path: 'i4/nada.jpg'})) || ''), 'registrar exige o arquivo enviado');
ok(/Arquivo inválido/.test(await erroDe(() => reg(A, 'i4', {path: 'i2/f1.jpg'})) || ''), 'foto de outro imóvel recusada');
let fotos = (await imv('i2')).fotos;
ok(fotos.length === 15 && fotos[0].largura === 1920, '15 fotos registradas');
await upd(A, 'i2', {...(await imv('i2')), fotos: []});
ok((await imv('i2')).fotos.length === 15, 'editar o imóvel não apaga as fotos');
const ordem = fotos.map(f => f.id).reverse();
ok(/mudou/.test(await erroDe(() => como(A, () => q(`select public.imovel_fotos_ordenar('i2', $1)`, [JSON.stringify(ordem.slice(1))]))) || ''), 'reordenar exige as mesmas fotos');
await como(A, () => q(`select public.imovel_fotos_ordenar('i2', $1)`, [JSON.stringify(ordem)]));
ok((await imv('i2')).fotos[0].path === 'i2/f15.jpg', 'reordenar: a nova capa é a primeira');
const rem = (await como(A, () => q(`select public.imovel_foto_remover('i2', $1) as f`, [ordem[0]])))[0].f;
ok(rem.path === 'i2/f15.jpg' && (await imv('i2')).fotos.length === 14, 'remover devolve o caminho para apagar o arquivo');
// apagar
ok(/42501|^$/.test(await erroDe(() => como(B, () => q(`delete from public.imoveis where id = 'i2'`))) || '') && !!(await imv('i2')), 'outro corretor não apaga');
await como(A, () => q(`delete from public.imoveis where id = 'i2'`));
ok(!(await imv('i2')) && !(await q(`select 1 from public.imoveis_interno where id = 'i2'`)).length, 'quem cadastrou apaga; internas vão junto');
console.log(process.exitCode ? 'HÁ FALHAS' : 'TUDO OK');
