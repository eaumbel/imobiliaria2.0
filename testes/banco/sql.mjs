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

const U1 = '11111111-1111-1111-1111-111111111111', U2 = '22222222-2222-2222-2222-222222222222';
await db.exec(`insert into auth.users values ('${U1}'), ('${U2}');
  insert into public.perfis (id, login, nome, perfil) values ('${U1}', 'ana', 'Ana Corretora', 'corretor'), ('${U2}', 'beto', 'Beto Corretor', 'corretor');`);

// Executa como um papel; uid opcional; cabeçalhos simulam o IP
async function como(papel, uid, fn, ip = '177.12.34.56') {
  await db.exec(`reset role; select set_config('test.uid', '${uid || ''}', false); select set_config('request.headers', '${JSON.stringify({'x-forwarded-for': ip + ', 10.0.0.1'})}', false); set role ${papel};`);
  try { return await fn(); } finally { await db.exec('reset role'); }
}
const erroDe = async fn => { try { await fn(); return null; } catch (e) { return e.message; } };

// 1) Corretor cria rascunho (upsert como o site faz) e tenta forjar campos protegidos
await como('authenticated', U1, () => q(`insert into public.propostas (id, data) values ('p1', '{"campos":{"nome":"João"},"corretorId":"${U2}","proponenteAss":{"x":1},"arquivos":{"atual":"x"}}')
  on conflict (id) do update set data = excluded.data`));
let r = (await q(`select * from public.propostas where id='p1'`))[0];
ok(r.status === 'aguardando_assinaturas', 'rascunho criado com status aguardando_assinaturas');
ok(r.data.corretorId === U1 && !r.data.proponenteAss && !r.data.arquivos, 'campos protegidos não podem ser forjados (corretorId do servidor)');
await como('authenticated', U1, () => q(`insert into public.propostas (id, data) values ('p1', '{"campos":{"nome":"João da Silva"}}') on conflict (id) do update set data = excluded.data`));
r = (await q(`select * from public.propostas where id='p1'`))[0];
ok(r.data.campos.nome === 'João da Silva' && r.data.corretorId === U1, 'rascunho editável pelo dono');
ok((await como('authenticated', U2, () => q(`select id from public.propostas`))).length === 0, 'outro corretor não vê a proposta');
ok((await como('anon', null, () => q(`select id from public.propostas`))).length === 0, 'sem login não vê a tabela');
let e = await erroDe(() => como('authenticated', U2, () => q(`select public.proposta_carimbar_proponente('p1', '{}', '{}')`)));
ok(!!e, 'outro corretor não consegue assinar pelo proponente: ' + e);
e = await erroDe(() => como('authenticated', U1, () => q(`update public.propostas set status='concluido' where id='p1'`)));
r = (await q(`select status from public.propostas where id='p1'`))[0];
ok(r.status === 'aguardando_assinaturas', 'status não pode ser alterado direto pelo corretor');

// 2) Proponente assina
const c1 = (await como('authenticated', U1, () => q(`select public.proposta_carimbar_proponente('p1', '{"lat":-23.3,"lon":-51.1}', '{"documento":true}') as j`)))[0].j;
ok(c1.token && c1.token.length === 64 && c1.data.proponenteAss.ip === '177.12.34.56' && /T\d\d:\d\d/.test(c1.data.proponenteAss.assinadoLocal), 'carimbo do proponente: IP ' + c1.data.proponenteAss.ip + ', hora ' + c1.data.proponenteAss.assinadoLocal);
e = await erroDe(() => como('authenticated', U1, () => q(`insert into public.propostas (id, data) values ('p1', '{"campos":{"nome":"Outro"}}') on conflict (id) do update set data = excluded.data`)));
ok(!!e, 'depois de assinada, a proposta não pode ser editada: ' + e);
e = await erroDe(() => como('authenticated', U1, () => q(`select public.proposta_finalizar_proponente('p1', 'a', 'b')`)));
ok(!!e, 'não finaliza sem os arquivos enviados: ' + e);
const base = `${U1}/propostas/p1`;
await como('authenticated', U1, () => q(`insert into storage.objects (bucket_id, name) values ('contratos', '${base}-${c1.token}-proposta.pdf'), ('contratos', '${base}-dossie-proponente.pdf')`));
const f1 = (await como('authenticated', U1, () => q(`select public.proposta_finalizar_proponente('p1', 'AB12', 'cd34') as j`)))[0].j;
ok(f1.status === 'aguardando_aceite' && new Date(f1.token_expira) > new Date(), 'link liberado, status aguardando_aceite, expira ' + f1.token_expira);
const tk1 = f1.token;

// 3) Link público (sem login)
const pub = (await como('anon', null, () => q(`select public.proposta_publica($1) as j`, [tk1])))[0].j;
ok(pub.etapa === 'proprietario' && pub.campos.nome === 'João da Silva' && !pub.proponenteAss.identidade, 'link público mostra a proposta (sem dados do dossiê)');
ok((await como('anon', null, () => q(`select public.proposta_publica('x') as j`)))[0].j.erro === 'invalido', 'código inválido é recusado');
ok((await como('anon', null, () => q(`select name from storage.objects`))).map(x => x.name).join() === `${base}-${tk1}-proposta.pdf`, 'sem login só lê o PDF atual da proposta (não lê o dossiê)');
e = await erroDe(() => como('anon', null, () => q(`insert into storage.objects (bucket_id, name) values ('contratos', '${base}-outro-final.pdf')`)));
ok(!!e, 'sem login não envia arquivo fora do código do link');
e = await erroDe(() => como('anon', null, () => q(`select public.proposta_publica_carimbar($1, 'aceite_contra', '{}', '{}', '{}', '{}')`, [tk1])));
ok(!!e, 'ação errada para a etapa é recusada');
e = await erroDe(() => como('anon', null, () => q(`select * from public.proposta_por_token($1)`, [tk1])));
ok(!!e, 'função interna não pode ser chamada sem login');

// 3a) Proprietário faz contra-proposta
const c2 = (await como('anon', null, () => q(`select public.proposta_publica_carimbar($1, 'contraproposta', '{"lat":1,"lon":2}', '{"documento":true}', '{"nome":"Maria Dona","cpf":"111"}', '{"valor_total_2":"R$ 900.000,00","condicoes_de_pagamento_2":"à vista","hack":"x"}') as j`, [tk1], '200.1.2.3')))[0].j;
ok(c2.carimbo.ip === '177.12.34.56' && c2.contra.valor_total_2 && !c2.contra.hack, 'contra-proposta carimbada (só campos permitidos)');
await como('anon', null, () => q(`insert into storage.objects (bucket_id, name) values ('contratos', '${base}-${tk1}-contraproposta.pdf'), ('contratos', '${base}-${tk1}-dossie-proprietario.pdf')`));
const f2 = (await como('anon', null, () => q(`select public.proposta_publica_finalizar($1, 'ee', 'ff') as j`, [tk1])))[0].j;
r = (await q(`select * from public.propostas where id='p1'`))[0];
ok(f2.status === 'contraproposta' && r.token !== tk1 && r.data.arquivos.atual.endsWith('-contraproposta.pdf'), 'status contraproposta, novo link gerado para o proponente');
ok((await como('anon', null, () => q(`select public.proposta_publica($1) as j`, [tk1])))[0].j.erro === 'invalido', 'link antigo do proprietário deixou de valer');
const tk2 = r.token;
const pub2 = (await como('anon', null, () => q(`select public.proposta_publica($1) as j`, [tk2])))[0].j;
ok(pub2.etapa === 'proponente' && pub2.contra.valor_total_2 === 'R$ 900.000,00', 'novo link: etapa do proponente com a contra-proposta');

// 3b) Proponente aceita a contra-proposta
await como('anon', null, () => q(`select public.proposta_publica_carimbar($1, 'aceite_contra', '{}', '{}', '{"nome":"João da Silva"}', '{}')`, [tk2]));
await como('anon', null, () => q(`insert into storage.objects (bucket_id, name) values ('contratos', '${base}-${tk2}-final.pdf'), ('contratos', '${base}-${tk2}-dossie-proponente-aceite.pdf')`));
const f3 = (await como('anon', null, () => q(`select public.proposta_publica_finalizar($1, '11', '22') as j`, [tk2])))[0].j;
r = (await q(`select * from public.propostas where id='p1'`))[0];
ok(f3.status === 'concluido' && r.token === null && r.data.arquivos.final.endsWith('-final.pdf') && r.data.contra.valor_total_2, 'concluído, link encerrado, contra-proposta preservada');
ok((await como('anon', null, () => q(`select public.proposta_publica($1) as j`, [tk2])))[0].j.erro === 'invalido', 'link encerrado após a conclusão');

// 4) Aceite direto + expiração + cancelamento + novo link
await como('authenticated', U1, () => q(`insert into public.propostas (id, data) values ('p2', '{"campos":{"nome":"Ana"}}')`));
const t2 = (await como('authenticated', U1, () => q(`select public.proposta_carimbar_proponente('p2', '{}', '{}') as j`)))[0].j.token;
await como('authenticated', U1, () => q(`insert into storage.objects (bucket_id, name) values ('contratos', '${U1}/propostas/p2-${t2}-proposta.pdf'), ('contratos', '${U1}/propostas/p2-dossie-proponente.pdf')`));
await como('authenticated', U1, () => q(`select public.proposta_finalizar_proponente('p2', 'aa', 'bb')`));
await db.exec(`select set_config('app.proposta_rpc','1',false); update public.propostas set token_expira = now() - interval '1 minute' where id='p2'; select set_config('app.proposta_rpc','',false);`);
ok((await como('anon', null, () => q(`select public.proposta_publica($1) as j`, [t2])))[0].j.erro === 'expirado', 'link expirado é recusado');
const nl = (await como('authenticated', U1, () => q(`select public.proposta_novo_link('p2') as j`)))[0].j;
ok(nl.token !== t2 && (await como('anon', null, () => q(`select public.proposta_publica($1) as j`, [nl.token])))[0].j.etapa === 'proprietario', 'novo link funciona');
await como('anon', null, () => q(`select public.proposta_publica_carimbar($1, 'aceite', '{}', '{}', '{"nome":"Dono"}', '{}')`, [nl.token]));
await como('anon', null, () => q(`insert into storage.objects (bucket_id, name) values ('contratos', '${U1}/propostas/p2-${nl.token}-final.pdf'), ('contratos', '${U1}/propostas/p2-${nl.token}-dossie-proprietario.pdf')`));
ok((await como('anon', null, () => q(`select public.proposta_publica_finalizar($1, 'aa', 'bb') as j`, [nl.token])))[0].j.status === 'concluido', 'aceite direto do proprietário → concluído');
await como('authenticated', U1, () => q(`insert into public.propostas (id, data) values ('p3', '{}')`));
ok((await como('authenticated', U1, () => q(`select public.proposta_cancelar('p3') as j`)))[0].j.status === 'cancelada', 'corretor cancela proposta');
const fd = (await q(`select public.fim_dias_uteis(5) as d, extract(isodow from (public.fim_dias_uteis(5) at time zone 'America/Sao_Paulo')) as dow`))[0];
ok(fd.dow <= 5, '5 dias úteis termina em dia útil: ' + fd.d.toISOString());
// contratos (migração anterior) continua com IP
await como('authenticated', U1, () => q(`insert into public.contratos (id, data) values ('c1', '{"cliente":"x"}')`));
ok((await q(`select data->>'ip' as ip from public.contratos where id='c1'`))[0].ip === '177.12.34.56', 'contratos: IP gravado pela migração de identidade');
