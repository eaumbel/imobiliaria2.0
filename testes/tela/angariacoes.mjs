// Teste de navegador do menu Angariações (Supabase simulado com as mesmas regras da migração)
import {abrir, ir} from './capturar.mjs';
import {GESTOR, ANA} from './dados-ficticios.mjs';
import fs from 'fs';
const OUT = process.argv[2];
const ok = (c, m) => { console.log((c ? 'OK   ' : 'FALHA') + ' ' + m); if (!c) process.exitCode = 1; };
const SEED = (ids) => [
  {id: 'g1', data: {referencia: 'AP-1042', dataAngariacao: '2026-11-03', exclusividade: 'sim', dias: 90, corretorId: ids.ana, corretorNome: 'Ana Ribeiro', criadoTs: Date.parse('2026-11-03T10:00:00-03:00')}},
  {id: 'g2', data: {referencia: 'CA-77', dataAngariacao: '2026-11-10', exclusividade: 'nao', corretorId: ids.ana, corretorNome: 'Ana Ribeiro', criadoTs: Date.parse('2026-11-10T10:00:00-03:00')}},
  {id: 'g3', data: {referencia: 'TE-9', dataAngariacao: '2026-11-12', exclusividade: 'sim', dias: 120, corretorId: ids.bruno, corretorNome: 'Bruno Castro', criadoTs: Date.parse('2026-11-12T10:00:00-03:00')}},
  {id: 'g4', data: {referencia: '=HYPERLINK("x")', dataAngariacao: '2026-11-13', exclusividade: 'nao', corretorId: ids.camila, corretorNome: 'Camila Duarte', criadoTs: Date.parse('2026-11-13T10:00:00-03:00')}},
  {id: 'g5', data: {referencia: 'LJ-3', dataAngariacao: '2026-10-20', exclusividade: 'sim', dias: 30, corretorId: ids.ana, corretorNome: 'Ana Ribeiro', criadoTs: Date.parse('2026-10-20T10:00:00-03:00')}},
];
const instala = (page, seed) => page.evaluate(seed => {
  const db = new Map(seed.map(r => [r.id, r]));
  const vis = () => [...db.values()].filter(r => (ME.perfil === 'master' || ME.perfil === 'coordenador') || r.data.corretorId === ME.id || r.data.angariadorId === ME.id);
  const fromOrig = window.__fake.from;
  window.__db = db;
  const norm = t => String(t || '').toUpperCase().replace(/[^\p{L}\p{N}]/gu, '');
  const rpcOrig = window.__fake.rpc;
  window.__rpcFora = false;
  window.__fake.rpc = async (fn, a) => {
    if (fn !== 'angariacao_referencia') return rpcOrig(fn, a);
    if (window.__rpcFora) return {data: null, error: {code: 'PGRST202', message: 'Could not find the function'}};
    if (window.__rpcMente) return {data: null, error: null};
    const r = [...db.values()].find(x => x.id !== a.p_ignorar_id && norm(x.data.referencia) === norm(a.p_ref));
    return {data: r ? {referencia: r.data.referencia, dataAngariacao: r.data.dataAngariacao, criadoTs: r.data.criadoTs, corretorNome: r.data.corretorNome} : null, error: null};
  };
  window.__fake.from = t => t !== 'angariacoes' ? fromOrig(t) : {
    select: () => ({then: (a, b) => Promise.resolve({data: vis().map(r => ({id: r.id, data: r.data})), error: null}).then(a, b)}),
    upsert: async ({id, data}) => {   // gatilho do servidor: carimba quem cadastrou, preserva no update
      const old = db.get(id);
      const dupl = [...db.values()].find(x => x.id !== id && norm(x.data.referencia) === norm(data.referencia));
      if (dupl && (!old || norm(old.data.referencia) !== norm(data.referencia))) return {error: {code: '23505', message: `A referência ${dupl.data.referencia} já foi cadastrada em 03/11/2026 às 10:00 por ${dupl.data.corretorNome}.`}};
      if (old && !(ME.perfil !== 'corretor' || old.data.corretorId === ME.id)) return {error: {code: '42501', message: 'row-level security'}};
      const d = {...data}; if (d.exclusividade !== 'sim') delete d.dias;
      const escolhe = ME.perfil !== 'corretor', antes = old ? (old.data.angariadorId || old.data.corretorId) : ME.id;
      d.angariadorId = escolhe && d.angariadorId ? d.angariadorId : antes; d.angariadorNome = list('corretores').find(c => c.id === d.angariadorId)?.nome || '';
      Object.assign(d, old ? {corretorId: old.data.corretorId, corretorNome: old.data.corretorNome, criadoTs: old.data.criadoTs} : {corretorId: ME.id, corretorNome: ME.nome, criadoTs: Date.now()});
      db.set(id, {id, data: d}); return {error: null};
    },
    delete: () => ({eq: async (_, id) => { db.delete(id); return {error: null}; }}),
  };
}, seed);
const ids = async page => page.evaluate(() => { const by = n => list('corretores').find(c => c.nome.startsWith(n))?.id; return {ana: by('Ana'), bruno: by('Bruno'), camila: by('Camila')}; });
const linhasAng = page => page.$$eval('#view table.t.vis tbody tr', trs => trs.map(tr => [...tr.cells].map(td => td.textContent.trim())));
const linhas = async page => (await linhasAng(page)).map(r => r.filter((_, i) => i !== 2));
const toast = page => page.evaluate(() => [...document.querySelectorAll('.toast')].map(t => t.textContent.trim()).pop() || '');
async function abrirComo(nome) {
  const r = await abrir({usuario: nome === 'corretor' ? ANA : GESTOR, escala: 1});
  const I = await ids(r.page);
  await instala(r.page, SEED(I));
  if (nome === 'coordenador') await r.page.evaluate(() => { ME = list('corretores').find(c => c.perfil === 'coordenador'); });
  if (nome === 'bruno') await r.page.evaluate(() => { ME = list('corretores').find(c => c.nome.startsWith('Bruno')); });
  await r.page.evaluate(async () => { await loadTable('angariacoes'); render(); });
  return {...r, I};
}

// ---------- MASTER ----------
{
  const {browser, page, erros, I} = await abrirComo('master');
  ok((await page.$$eval('#nav a', as => as.map(a => a.textContent.trim()))).includes('Angariações'), 'master: menu Angariações aparece');
  await page.click('.dock-it[href=\"#angariacoes\"]'); await page.waitForTimeout(300);
  ok(await page.$eval('#page-title', e => e.textContent) === 'Angariações', 'master: abre a tela');
  ok(await page.$eval('#ang-de', e => e.value) === '2026-11-01' && await page.$eval('#ang-ate', e => e.value) === '2026-11-30', 'filtro padrão: mês atual (01/11 a 30/11)');
  let L = await linhas(page);
  ok(L.length === 4, `master vê as 4 angariações de novembro de todos (${L.length})`);
  ok(L[0][1].startsWith('=HYPERLINK') && L[0][4] === 'Camila Duarte' && L[3][1] === 'AP-1042', 'ordem: mais recente primeiro; coluna Corretor que cadastrou');
  ok(L.find(r => r[1] === 'AP-1042')[2] === 'Sim' && L.find(r => r[1] === 'AP-1042')[3] === '90' && L.find(r => r[1] === 'CA-77')[3] === '—', 'colunas Exclusividade e Dias');
  await page.selectOption('#ang-cor', I.ana); await page.waitForTimeout(200);
  L = await linhas(page);
  ok(L.length === 2 && L.every(r => r[4] === 'Ana Ribeiro'), 'filtro Corretor que cadastrou (Ana): 2');
  await page.fill('#ang-de', '2026-10-01'); await page.dispatchEvent('#ang-de', 'change'); await page.waitForTimeout(200);
  L = await linhas(page);
  ok(L.length === 3 && L.some(r => r[1] === 'LJ-3') && await page.$eval('#ang-ate', e => e.value) === '2026-11-30', 'data início em outubro inclui a de 20/10 e mantém a data fim 30/11');
  await page.fill('#ang-ate', '2026-10-31'); await page.dispatchEvent('#ang-ate', 'change'); await page.waitForTimeout(200);
  L = await linhas(page);
  ok(L.length === 1 && L[0][1] === 'LJ-3', 'data fim 31/10 deixa só outubro');
  await page.fill('#ang-ate', '2026-09-01'); await page.dispatchEvent('#ang-ate', 'change'); await page.waitForTimeout(200);
  ok(/anterior à data início/.test(await toast(page)) && await page.$eval('#ang-ate', e => e.value) === '2026-10-31', 'data fim antes do início é recusada');
  // volta ao padrão
  await page.evaluate(() => { state.ang = {de: '2026-11-01', ate: '', corretor: 'all'}; render(); });
  await page.screenshot({path: OUT + '/ang-master.png', fullPage: true});

  // ---- formulário
  await page.click('[data-act="ang-new"]'); await page.waitForTimeout(250);
  ok(await page.$eval('#ang-data', e => e.value) === '2026-11-14', 'formulário: data da angariação já vem com hoje');
  ok(await page.$eval('#ang-dias-f', e => e.hidden), 'formulário: campo Dias escondido até marcar Sim');
  await page.fill('#ang-ref', 'AP-2001'); await page.click('#ang-save'); await page.waitForTimeout(200);
  ok(/Sim ou Não/.test(await toast(page)), 'sem marcar exclusividade: recusa');
  await page.click('input[name="ang-exc"][value="sim"]'); await page.waitForTimeout(100);
  ok(!(await page.$eval('#ang-dias-f', e => e.hidden)), 'marcou Sim: aparece o campo Dias');
  await page.click('#ang-save'); await page.waitForTimeout(200);
  ok(/dias de exclusividade/.test(await toast(page)), 'Sim sem dias: recusa');
  await page.type('#ang-dias', 'a1b2c3456789');
  ok(await page.$eval('#ang-dias', e => e.value) === '12345', 'Dias aceita só números e no máximo 5 dígitos');
  await page.screenshot({path: OUT + '/ang-form.png'});
  await page.click('input[name="ang-exc"][value="nao"]'); await page.waitForTimeout(100);
  ok(await page.$eval('#ang-dias-f', e => e.hidden), 'marcou Não: campo Dias some');
  await page.click('input[name="ang-exc"][value="sim"]'); await page.fill('#ang-dias', '180');
  await page.click('#ang-save'); await page.waitForTimeout(500);
  L = await linhas(page);
  const nova = L.find(r => r[1] === 'AP-2001');
  ok(nova && nova[2] === 'Sim' && nova[3] === '180' && nova[4] === 'Ricardo Almeida', 'nova angariação aparece na planilha, cadastrada pelo usuário logado');
  ok(await page.evaluate(() => __db.get([...__db.keys()].pop()).data.corretorId === ME.id), 'gravada no servidor com o cadastrante carimbado');
  // editar a da Ana (master pode) — cadastrante preservado
  await page.click(`[data-act="ang-edit"][data-id="g1"]`); await page.waitForTimeout(250);
  ok(/Cadastrada por/.test(await page.$eval('#ang-form', f => f.textContent)) && await page.$eval('#ang-dias', e => e.value) === '90', 'editar: formulário preenchido e mostra quem cadastrou');
  await page.fill('#ang-dias', '60'); await page.click('#ang-save'); await page.waitForTimeout(400);
  L = await linhas(page);
  ok(L.find(r => r[1] === 'AP-1042')[3] === '60' && L.find(r => r[1] === 'AP-1042')[4] === 'Ana Ribeiro', 'master editou a da Ana; cadastrante continua Ana');
  // excluir
  await page.click(`[data-act="ang-del"][data-id="g2"]`); await page.waitForTimeout(200); await page.click('#cf-ok'); await page.waitForTimeout(400);
  ok(!(await linhas(page)).some(r => r[1] === 'CA-77'), 'excluir com confirmação');

  // ---- exportações
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('[data-act="ang-csv"]')]);
  const csv = fs.readFileSync(await dl.path(), 'utf8');
  const lin = csv.replace(/^﻿/, '').split('\r\n');
  ok(csv.charCodeAt(0) === 0xfeff && lin[0] === 'Data da angariação;Referência;Angariador;Exclusividade;Dias;Corretor que cadastrou;Registrada em', 'Excel: cabeçalho certo, separador ; e acentos (BOM)');
  ok(lin.length === 1 + (await linhas(page)).length && dl.suggestedFilename() === 'angariacoes-2026-11-01_a_2026-11-30.csv', `Excel: mesmas linhas do filtro (${lin.length - 1}) e nome ${dl.suggestedFilename()}`);
  ok(lin.some(l => l.startsWith('13/11/2026;"\'=HYPERLINK(""x"")";Camila Duarte')), 'Excel: referência começando com = vira texto (sem fórmula)');
  const [dp] = await Promise.all([page.waitForEvent('download', {timeout: 20000}), page.click('[data-act="ang-pdf"]')]);
  const pdf = fs.readFileSync(await dp.path());
  ok(pdf.slice(0, 5).toString() === '%PDF-' && pdf.length > 3000 && dp.suggestedFilename().endsWith('.pdf'), `PDF gerado (${pdf.length} bytes)`);
  fs.copyFileSync(await dp.path(), OUT + '/angariacoes.pdf');

  // ---- Painel
  await ir(page, 'inicio');
  const painel = await page.evaluate(() => { const h = [...document.querySelectorAll('#view .card-h h2')].find(h => h.textContent === 'Angariações')?.closest('.card');
    return h ? {stats: [...h.querySelectorAll('.mini')].map(m => [...m.children].map(c => c.textContent.trim()).join(' ')), linhas: h.querySelectorAll('tbody tr').length} : null; });
  ok(painel && painel.stats.join('|') === 'Angariações 4|Com exclusividade 3|Sem exclusividade 1|% com exclusividade 75%', 'Painel: bloco Angariações com os números do mês: ' + (painel && painel.stats.join(' | ')));
  ok(painel && painel.linhas === 4, 'Painel: resumo por corretor (Ana, Bruno, Camila e Ricardo)');
  await page.screenshot({path: OUT + '/ang-painel.png', fullPage: true});
  await page.selectOption('#dash-cor', I.ana); await page.waitForTimeout(200);
  const pAna = await page.evaluate(() => [...[...document.querySelectorAll('#view .card-h h2')].find(h => h.textContent === 'Angariações').closest('.card').querySelectorAll('.mini b')].map(b => b.textContent).join(','));
  ok(pAna === '1,1,0,100%', 'Painel filtrado pela Ana: só as dela no mês (' + pAna + ')');
  await page.click('[data-act="ang-ver"]'); await page.waitForTimeout(400);
  ok(await page.$eval('#page-title', e => e.textContent) === 'Angariações' && await page.$eval('#ang-angf', e => e.value) === I.ana, '"Ver angariações" abre a tela com o mesmo período, filtrada pelo angariador');
  ok(!erros.length, 'master: sem erros de JavaScript ' + (erros.length ? JSON.stringify(erros) : ''));
  await browser.close();
}
// ---------- ANGARIADOR (Master escolhe; corretor escolhido passa a ver) ----------
{
  const {browser, page, erros, I} = await abrirComo('master');
  await ir(page, 'angariacoes');
  await page.click('[data-act="ang-new"]'); await page.waitForTimeout(250);
  const ops = await page.$$eval('#ang-angariador option', os => os.map(o => o.textContent.trim()));
  ok(await page.$eval('#ang-angariador', e => e.value) === await page.evaluate(() => ME.id), 'master: campo Angariador aparece, já com ele mesmo selecionado');
  ok(ops.some(t => / · Corretor$/.test(t)) && ops.some(t => / · Coordenador$/.test(t)) && ops.some(t => / · Master$/.test(t)), 'lista do Angariador tem corretores, coordenador e master (' + (ops.length - 1) + ' usuários)');
  await page.selectOption('#ang-angariador', ''); await page.fill('#ang-ref', 'AP-ANG'); await page.click('input[name="ang-exc"][value="nao"]');
  await page.click('#ang-save'); await page.waitForTimeout(200);
  ok(await page.$eval('#ang-angariador', e => e.classList.contains('err')), 'Angariador é obrigatório para o master');
  await page.selectOption('#ang-angariador', I.bruno); await page.click('#ang-save'); await page.waitForTimeout(400);
  const r = (await linhasAng(page)).find(x => x[1] === 'AP-ANG');
  ok(r && r[2] === 'Bruno Castro' && r[5] === 'Ricardo Almeida', 'linha mostra Angariador (Bruno) e Corretor que cadastrou (Ricardo)');
  await page.selectOption('#ang-angf', I.bruno); await page.waitForTimeout(200);
  const rb = await linhasAng(page);
  ok(rb.length === 2 && rb.every(x => x[2] === 'Bruno Castro'), 'filtro Angariador (Bruno): 2');
  await page.evaluate(() => { state.ang.angariador = 'all'; render(); });
  await page.click('[data-act="ang-edit"][data-id="g1"]'); await page.waitForTimeout(250);
  ok(await page.$eval('#ang-angariador', e => e.value) === I.ana, 'editar angariação antiga: angariador = quem cadastrou (Ana)');
  await page.click('[data-act="modal-close"]');
  await page.screenshot({path: OUT + '/ang-angariador.png', fullPage: true});
  await page.click('[data-act="ang-new"]'); await page.waitForTimeout(250);
  await page.screenshot({path: OUT + '/ang-form-master.png'});
  await page.click('[data-act="modal-close"]');
  await ir(page, 'inicio');
  const pb = await page.evaluate(() => { const c = [...document.querySelectorAll('#view .card-h h2')].find(h => h.textContent === 'Angariações').closest('.card');
    return [...c.querySelectorAll('tbody tr')].map(tr => [...tr.cells].map(td => td.textContent.trim()).slice(0, 2).join('=')).join(' | '); });
  ok(/Bruno Castro=2/.test(pb), 'Painel conta por angariador (Bruno = 2): ' + pb);
  ok(!erros.length, 'angariador: sem erros de JavaScript ' + (erros.length ? JSON.stringify(erros) : ''));
  // o Bruno (corretor) passa a ver a angariação do Master em que ele é o angariador, mas não edita
  const nova = await page.evaluate(() => [...__db.values()].find(r => r.data.referencia === 'AP-ANG'));
  await browser.close();
  const b = await abrirComo('bruno');
  await b.page.evaluate(async nova => { __db.set(nova.id, nova); await loadTable('angariacoes'); render(); }, nova);
  await ir(b.page, 'angariacoes');
  const lb = await linhasAng(b.page), x = lb.find(y => y[1] === 'AP-ANG');
  ok(x && x[2] === 'Bruno Castro' && lb.length === 2, 'corretor angariador vê a angariação cadastrada pelo Master para ele');
  ok(!(await b.page.$(`[data-act="ang-edit"][data-id="${nova.id}"]`)), 'corretor angariador não edita a que o Master cadastrou (só vê)');
  ok(!(await b.page.$('#ang-angf')) && !(await b.page.$('#ang-cor')), 'corretor: sem filtros de angariador/cadastrante');
  await b.browser.close();
}
// ---------- COORDENADOR ----------
{
  const {browser, page, erros} = await abrirComo('coordenador');
  await ir(page, 'angariacoes');
  ok((await linhas(page)).length === 4 && !!(await page.$('#ang-cor')), 'coordenador: vê as de todos e tem o filtro de corretor');
  ok((await page.$$('[data-act="ang-edit"]')).length === 4, 'coordenador: pode editar as de todos (permissão padrão)');
  ok(!erros.length, 'coordenador: sem erros de JavaScript');
  await browser.close();
}
// ---------- CORRETOR (Ana) ----------
{
  const {browser, page, erros} = await abrirComo('corretor');
  ok((await page.$$eval('#nav a', as => as.map(a => a.textContent.trim()))).includes('Angariações'), 'corretor: menu Angariações aparece');
  await ir(page, 'angariacoes');
  const L = await linhas(page);
  ok(L.length === 2 && L.every(r => r[4] === 'Ana Ribeiro'), 'corretor: vê só as próprias');
  ok(!(await page.$('#ang-cor')) && /Suas angariações/.test(await page.$eval('#view', v => v.textContent)), 'corretor: sem filtro de corretor (aviso "Suas angariações")');
  await page.click('[data-act="ang-new"]'); await page.waitForTimeout(250);
  ok(!(await page.$('#ang-angariador')), 'corretor: formulário NÃO mostra o campo Angariador');
  await page.fill('#ang-ref', 'CS-50'); await page.click('input[name="ang-exc"][value="nao"]'); await page.click('#ang-save'); await page.waitForTimeout(400);
  ok((await linhasAng(page)).some(r => r[1] === 'CS-50' && r[2] === 'Ana Ribeiro' && r[5] === 'Ana Ribeiro' && r[3] === 'Não'), 'corretor: cadastra; angariador e cadastrante = ela mesma');
  await ir(page, 'inicio');
  const p = await page.evaluate(() => [...[...document.querySelectorAll('#view .card-h h2')].find(h => h.textContent === 'Angariações').closest('.card').querySelectorAll('.mini b')].map(b => b.textContent).join(','));
  ok(p === '3,1,2,33%' && !(await page.evaluate(() => [...document.querySelectorAll('#view .card-h h2')].find(h => h.textContent === 'Angariações').closest('.card').querySelector('tbody'))), 'corretor: Painel mostra só os números dela, sem tabela da equipe (' + p + ')');
  await page.screenshot({path: OUT + '/ang-painel-corretor.png', fullPage: true});
  ok(!erros.length, 'corretor: sem erros de JavaScript ' + (erros.length ? JSON.stringify(erros) : ''));
  await browser.close();
}
// ---------- CORRETOR (Bruno) não vê nem edita as da Ana ----------
{
  const {browser, page} = await abrirComo('bruno');
  await ir(page, 'angariacoes');
  const L = await linhas(page);
  ok(L.length === 1 && L[0][1] === 'TE-9', 'outro corretor: vê só a dele');
  await page.evaluate(() => ACTIONS['ang-edit']({dataset: {id: 'g1'}}));
  ok(!(await page.$('#ang-form')), 'outro corretor: não abre edição de angariação que não é dele');
  await browser.close();
}
// ---------- REFERÊNCIA REPETIDA ----------
{
  const {browser, page, erros} = await abrirComo('bruno');
  await ir(page, 'angariacoes');
  ok(!(await linhas(page)).some(r => r[1] === 'AP-1042'), 'Bruno não enxerga a AP-1042 da Ana na planilha');
  await page.click('[data-act="ang-new"]'); await page.waitForTimeout(250);
  ok(await page.$eval('#ang-dup', e => e.hidden), 'alerta escondido ao abrir o formulário');
  await page.fill('#ang-ref', 'ap 1042'); await page.click('input[name="ang-exc"][value="nao"]');
  const antes = await page.evaluate(() => __db.size);
  await page.click('#ang-save'); await page.waitForTimeout(400);
  const txt = await page.$eval('#ang-dup', e => e.hidden ? '' : e.textContent.replace(/\s+/g, ' ').trim());
  ok(/Referência já cadastrada/.test(txt) && /A referência AP-1042 já foi cadastrada em 03\/11\/2026 às 10:00 por Ana Ribeiro \(angariação de 03\/11\/2026\)/.test(txt) && /não foi cadastrada novamente/.test(txt),
    'alerta no formulário: quando e quem cadastrou → ' + txt);
  ok(await page.evaluate(() => __db.size) === antes && !!(await page.$('#ang-form')), 'nada foi gravado e o formulário continua aberto com os dados');
  ok(await page.$eval('#ang-ref', e => e.classList.contains('err') && document.activeElement === e), 'campo Referência destacado e com o cursor');
  await page.screenshot({path: OUT + '/ang-duplicada.png'});
  await page.type('#ang-ref', 'B');
  ok(await page.$eval('#ang-dup', e => e.hidden), 'ao corrigir a referência o alerta some');
  await page.click('#ang-save'); await page.waitForTimeout(400);
  ok((await linhas(page)).some(r => r[1] === 'ap 1042B'), 'referência corrigida cadastra normalmente');
  // edição da própria angariação, mantendo a referência: não acusa duplicata
  await page.click('[data-act="ang-edit"][data-id="g3"]'); await page.waitForTimeout(250);
  await page.fill('#ang-dias', '150'); await page.click('#ang-save'); await page.waitForTimeout(400);
  ok(!(await page.$('#ang-form')) && (await linhas(page)).find(r => r[1] === 'TE-9')[3] === '150', 'editar a própria (mesma referência) salva sem alerta');
  // banco sem a atualização: confere as visíveis
  await page.evaluate(() => { window.__rpcFora = true; });
  await page.click('[data-act="ang-new"]'); await page.waitForTimeout(250);
  await page.fill('#ang-ref', 'te 9'); await page.click('input[name="ang-exc"][value="nao"]'); await page.click('#ang-save'); await page.waitForTimeout(400);
  ok(/A referência TE-9 já foi cadastrada/.test(await page.$eval('#ang-dup', e => e.textContent)), 'sem a consulta no servidor: ainda barra a repetida entre as visíveis');
  await page.click('[data-act="modal-close"]');
  // cadastro simultâneo: a consulta não acusou, mas o banco recusa
  await page.evaluate(() => { window.__rpcFora = false; window.__rpcMente = true; });
  await page.click('[data-act="ang-new"]'); await page.waitForTimeout(250);
  await page.fill('#ang-ref', 'CA77'); await page.click('input[name="ang-exc"][value="nao"]'); await page.click('#ang-save'); await page.waitForTimeout(400);
  const t2 = await page.$eval('#ang-dup', e => e.hidden ? '' : e.textContent);
  ok(/A referência CA-77 já foi cadastrada em 03\/11\/2026 às 10:00 por Ana Ribeiro/.test(t2) && !(await linhas(page)).some(r => r[1] === 'CA77'), 'cadastro simultâneo: recusa do banco aparece no mesmo alerta e não grava');
  ok(!erros.length, 'referência repetida: sem erros de JavaScript ' + (erros.length ? JSON.stringify(erros) : ''));
  await browser.close();
}
// ---------- celular ----------
{
  const {browser, page} = await abrir({usuario: ANA, largura: 390, altura: 844, escala: 2, movel: true});
  const I = await ids(page); await instala(page, SEED(I)); await page.evaluate(async () => { await loadTable('angariacoes'); render(); });
  await ir(page, 'angariacoes'); await page.screenshot({path: OUT + '/ang-celular.png', fullPage: true});
  ok(!(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)), 'celular: sem rolagem horizontal na página');
  await page.click('[data-act="ang-new"]'); await page.waitForTimeout(250); await page.click('input[name="ang-exc"][value="sim"]');
  await page.screenshot({path: OUT + '/ang-form-celular.png'});
  await browser.close();
}
// ---------- banco sem a migração ----------
{
  const {browser, page, erros} = await abrir({usuario: GESTOR, escala: 1});
  await page.evaluate(async () => { const f = window.__fake.from; window.__fake.from = t => t === 'angariacoes' ? {select: () => ({then: (a, b) => Promise.resolve({data: null, error: {message: 'relation does not exist'}}).then(a, b)})} : f(t); await loadTable('angariacoes'); render(); });
  ok(await page.evaluate(() => !!document.querySelector('#view')) && !erros.length, 'sem migração: Painel continua funcionando');
  await ir(page, 'angariacoes');
  ok(/20261117100000_angariacoes\.sql/.test(await page.$eval('#view', v => v.textContent)), 'sem migração: tela avisa qual SQL rodar');
  await browser.close();
}
console.log(process.exitCode ? 'HÁ FALHAS' : 'TUDO OK');
