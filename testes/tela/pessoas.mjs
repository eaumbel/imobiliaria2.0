// Gestão de Pessoas: autoavaliação, notas do gestor escondidas até a 1:1, liberação, PDI, feedback e permissões
import {abrir, ir} from './capturar.mjs';
import {GESTOR, ANA, BRUNO, CAMILA} from './dados-ficticios.mjs';
const OUT = process.argv[2] || '/tmp';
const ok = (c, m) => { console.log((c ? 'OK   ' : 'FALHA') + ' ' + m); if (!c) process.exitCode = 1; };
const notas = f => Object.fromEntries(Array.from({length: 17}, (_, i) => [i + 1, f(i + 1)]));
// Simula o servidor: liberar exige 1:1 (as regras completas são testadas em banco/pessoas.mjs)
const preparar = async (page, dados) => { await page.evaluate(async d => {
  Object.assign(window.__T, d);
  window.__rpc = (n, a) => { const T = window.__T, acha = (t, id) => (T[t] || []).find(r => r.id === id);
    if (n === 'pessoas_liberar') { const x = acha('pessoas_notas', a.p_id), av = acha('pessoas_avaliacoes', a.p_id);
      if (!(T.pessoas_reunioes || []).some(r => r.data.corretorId === x.data.corretorId && r.data.data >= av.data.data)) return {data: null, error: {code: '22023', message: 'Registre a reunião 1:1 antes de liberar as notas.'}};
      x.data = {...x.data, liberada: true}; (T.pessoas_pdi || []).filter(p => p.data.avaliacaoId === a.p_id).forEach(p => { p.data = {...p.data, liberado: true}; }); return {data: x.data, error: null}; }
    if (n === 'pessoas_marcar') { const r = acha(a.p_origem === 'pdi' ? 'pessoas_pdi' : 'pessoas_reunioes', a.p_id); (a.p_origem === 'pdi' ? r.data.itens[a.p_item].acoes : r.data.compromissos)[a.p_acao].ok = a.p_ok; return {data: null, error: null}; }
    if (n === 'pessoas_pilares_ativos') return window.__semPilares ? {data: null, error: {message: 'function not found'}} : {data: [], error: null};
    return {data: null, error: {message: 'demo'}}; };
  await loadAll(); render(); }, dados); await page.waitForTimeout(200); };
const txt = page => page.$eval('#view', e => e.innerText), T = (page, t) => page.evaluate(x => window.__T[x] || [], t);
const toastTxt = page => page.$$eval('#toasts .toast', t => t.map(x => x.textContent).join(' | '));
// clica na nota com o pilar no meio da tela (a barra de salvar fica fixa embaixo)
const marca = async (page, n, v) => { const l = page.locator(`[name="pes-n${n}"][value="${v}"]`); await l.evaluate(e => e.closest('section').scrollIntoView({block: 'center'})); await l.check({force: true}); };
const row = (id, data) => ({id, data});
const base = () => ({
  pessoas_avaliacoes: [row('a1', {corretorId: ANA, data: '2026-10-10', auto: notas(() => 3), enviada: true, criadoTs: 1}), row('b1', {corretorId: BRUNO, data: '2026-11-10', auto: notas(() => 4), enviada: true, criadoTs: 2, comentario: 'Quero falar de visitas'}), row('c1', {corretorId: CAMILA, data: '2026-11-01', auto: notas(() => 3), enviada: true, criadoTs: 3})],
  pessoas_notas: [row('a1', {corretorId: ANA, notas: notas(n => n % 5 === 0 ? 2 : 3), liberada: true, parecer: 'Boa evolução'}), row('c1', {corretorId: CAMILA, notas: notas(n => n % 4 ? 4 : 3), liberada: false})],
  pessoas_pdi: [row('p1', {corretorId: ANA, avaliacaoId: 'a1', inicio: '2026-09-10', revisao: '2026-11-20', status: 'ativo', liberado: true, itens: [{pilar: 5, nota: 2, comportamento: 'x', acoes: [{t: 'Checklist documental', ok: false}], meta: '100%'}]})],
  pessoas_reunioes: [row('r1', {corretorId: ANA, data: '2026-10-12', foco: 'Documentos', compromissos: [{t: 'Rever 3 matrículas', prazo: '2026-10-20', ok: false}]})], pessoas_feedbacks: []});

{ // ---------- Gestor ----------
  const {browser, page, erros} = await abrir({escala: 1}); await preparar(page, base()); await ir(page, 'pessoas');
  let v = await txt(page);
  ok(await page.$$eval('.pes-mapa tbody tr', r => r.length) === 6, 'painel: mapa com os 6 corretores');
  ok(/Bruno Castro enviou a autoavaliação/.test(v) && /Ana Ribeiro com PDI há 65 dias/.test(v) && /Camila Duarte aguarda a 1:1/.test(v) && /Diego Ferraz sem avaliação/.test(v), 'painel: pendências de avaliação, liberação, PDI e quem falta avaliar');
  await page.screenshot({path: OUT + '/pessoas-painel.png', fullPage: true});
  await page.click('[data-act="pes-pedir"]'); await page.waitForTimeout(300);
  ok((await T(page, 'pessoas_avaliacoes')).length === 4 && /recebeu o pedido/.test(await toastTxt(page)), 'pedir avaliação cria o pedido');
  // notas do Bruno
  await page.click('.pes-mapa [data-act="pes-ficha"][data-id="' + BRUNO + '"]'); await page.waitForTimeout(200); v = await txt(page);
  ok(/aparecem depois que você der todas as notas/.test(v) && !/Quero falar de visitas/.test(v), 'ficha: a autoavaliação não influencia o gestor antes das notas dele');
  await page.click('[data-act="pes-notas"]'); await page.waitForTimeout(200);
  for (let n = 1; n <= 16; n++) await marca(page, n, `${n === 14 || n === 4 ? 2 : 3}`);
  ok(/16 de 17/.test(await page.$eval('#pes-cont', e => e.textContent)), 'contador de pilares com nota');
  await page.evaluate(() => { state.dirty = false; render(); });
  ok(await page.isChecked('[name="pes-n14"][value="2"]'), 'rascunho resiste a uma atualização da tela');
  await page.evaluate(() => go('agenda')); await ir(page, 'pessoas');
  ok(await page.isChecked('[name="pes-n14"][value="2"]'), 'e também a sair para outro menu e voltar');
  await marca(page, 17, 3); await page.fill('#pes-f-e14', '6 visitas sem feedback'); await page.fill('#pes-f-parecer', 'Foco em visitas');
  await page.screenshot({path: OUT + '/pessoas-notas.png'});
  await page.click('[data-act="pes-f-salvar"]'); await page.waitForTimeout(300);
  let n = (await T(page, 'pessoas_notas')).find(r => r.id === 'b1').data;
  ok(Object.keys(n.notas).length === 17 && n.evid[14] === '6 visitas sem feedback' && !n.liberada, 'notas gravadas, sem liberar');
  v = await txt(page);
  ok(/o corretor não as vê/.test(v) && /Quero falar de visitas/.test(v) && !(await page.$('[data-act="pes-liberar"]')), 'sem 1:1 não há botão de liberar; agora aparece a comparação');
  // PDI antes da 1:1
  await page.click('[data-act="pes-pdi"]'); await page.waitForTimeout(200);
  ok(await page.inputValue('#pes-f-p0') === '4' && await page.inputValue('#pes-f-p1') === '14' && /proprietários/.test(await page.inputValue('#pes-f-a0')), 'PDI sugere os pilares com nota baixa e as ações');
  await page.selectOption('#pes-f-p2', '7'); await page.waitForTimeout(150);
  ok(/exclusividade/i.test(await page.inputValue('#pes-f-m2')), 'escolher outro pilar preenche a sugestão dele');
  await page.click('[data-act="pes-f-salvar"]'); await page.waitForTimeout(300);
  let p = (await T(page, 'pessoas_pdi')).find(r => r.data.corretorId === BRUNO).data;
  ok(p.itens.length === 3 && p.itens[0].nota === 2 && p.itens[2].nota === 3 && p.avaliacaoId === 'b1', 'PDI gravado com as notas da avaliação');
  ok(/ainda não vê este plano/.test(await txt(page)), 'avisa que o corretor ainda não vê o PDI');
  // 1:1 liberando
  await page.click('[data-act="pes-reuniao"]'); await page.waitForTimeout(200);
  await page.fill('#pes-f-data', '2026-11-05'); await page.waitForTimeout(150);
  ok(await page.isDisabled('#pes-f-liberar'), '1:1 anterior à avaliação não permite liberar');
  await page.fill('#pes-f-data', '2026-11-14'); await page.waitForTimeout(150);
  await page.fill('#pes-f-comp', 'Pedir feedback em D+1\nRetomar 10 clientes'); await page.fill('#pes-f-foco', 'Visitas'); await page.check('#pes-f-liberar');
  await page.click('[data-act="pes-f-salvar"]'); await page.waitForTimeout(400);
  n = (await T(page, 'pessoas_notas')).find(r => r.id === 'b1').data; const r = (await T(page, 'pessoas_reunioes')).find(x => x.data.corretorId === BRUNO).data;
  ok(n.liberada === true && r.compromissos.length === 2 && /notas liberadas/.test(await toastTxt(page)), '1:1 registrada e notas liberadas juntas');
  await page.screenshot({path: OUT + '/pessoas-ficha.png', fullPage: true});
  // feedback com texto perigoso
  await page.click('[data-act="pes-feedback"]'); await page.fill('#pes-fb-texto', '<img src=x onerror="window.__xss=1">Parabéns'); await page.click('#pes-fb-ok'); await page.waitForTimeout(300);
  ok(!(await page.evaluate(() => window.__xss)) && /Parabéns/.test(await txt(page)), 'feedback enviado; texto não vira código');
  await page.click('[data-act="pes-voltar"]');
  for (const a of ['pdi', 'reunioes', 'pilares']) { await page.click(`[data-act="pes-aba"][data-v="${a}"]`); await page.waitForTimeout(150); await page.screenshot({path: `${OUT}/pessoas-${a}.png`, fullPage: true}); }
  await page.click('[data-act="pes-pilar"]'); ok(/Ações sugeridas/.test(await page.$eval('#modal-root', e => e.innerText)), 'critérios do pilar'); await page.click('[data-act="modal-close"]');
  // ---------- Configurações → Pilares e PDI ----------
  await page.click('[data-act="pes-regras"]'); await page.waitForTimeout(300); v = await txt(page);
  ok(/Pilares e PDI/.test(v) && /17 ativos/.test(v) && /PDIs dos corretores/.test(v) && /Bruno Castro/.test(v), 'configurações: aba com pilares, regras e PDIs');
  await page.screenshot({path: OUT + '/pessoas-config.png', fullPage: true});
  await page.fill('#pes-r-freq11', '14'); await page.selectOption('#pes-r-maxPdi', '4'); await page.click('[data-act="pes-cfg-regras"]'); await page.waitForTimeout(200);
  const cfg = async id => (await T(page, 'config')).find(x => x.id === id)?.data;
  ok((await cfg('pessoas')).freq11 === 14 && (await cfg('pessoas')).maxPdi === 4, 'Master altera as regras');
  await page.click('[data-act="pes-cfg-pilar"][data-id="14"]'); await page.waitForTimeout(200);
  ok(/Quando agendar com/.test(await page.inputValue('#pes-f-crit')) && await page.inputValue('#pes-f-nome') === 'Visitas e feedback', 'editar pilar abre com o texto atual');
  await page.screenshot({path: OUT + '/pessoas-pilar.png', fullPage: true});
  await page.fill('#pes-f-nome', ''); await page.click('[data-act="pes-f-salvar"]'); ok(/Dê um nome ao pilar/.test(await toastTxt(page)), 'pilar sem nome não salva');
  await page.fill('#pes-f-nome', 'Visitas <b>top</b>'); await page.fill('#pes-f-crit', 'Critério A\n\nCritério B'); await page.fill('#pes-f-acoes', 'Ação nova'); await page.click('[data-act="pes-f-salvar"]'); await page.waitForTimeout(300);
  let pil = (await cfg('pessoas_pilares')).pilares;
  ok(pil.length === 17 && pil[13].nome === 'Visitas <b>top</b>' && pil[13].crit.length === 2 && await page.evaluate(() => state.view) === 'configuracoes', 'salva só o pilar editado e volta para Configurações');
  ok(/Visitas <b>top<\/b>/.test(await txt(page)), 'nome do pilar aparece como texto, sem virar código');
  await page.click('[data-act="pes-cfg-pilar"][data-id=""]'); await page.waitForTimeout(200);
  await page.fill('#pes-f-nome', 'Locação'); await page.selectOption('#pes-f-bloco', '1'); await page.fill('#pes-f-crit', 'Quando vistoriar o imóvel'); await page.click('[data-act="pes-f-salvar"]'); await page.waitForTimeout(300);
  await page.click('[data-act="pes-cfg-ativo"][data-id="2"]'); await page.click('#cf-ok'); await page.waitForTimeout(300);
  pil = (await cfg('pessoas_pilares')).pilares;
  ok(pil.length === 18 && pil[17].n === 18 && pil[17].bloco === 1 && pil[1].ativo === false, 'cria o pilar 18 e desativa o 02');
  await page.fill('#pes-bl-0', 'Base pessoal'); await page.click('[data-act="pes-cfg-blocos"]'); await page.waitForTimeout(200);
  ok((await cfg('pessoas_pilares')).blocos[0] === 'Base pessoal', 'renomeia o bloco');
  await page.click('[data-act="pes-cfg-pilar"][data-id="14"]'); await page.waitForTimeout(150); await page.click('[data-act="pes-f-original"]'); await page.waitForTimeout(150);
  ok(await page.inputValue('#pes-f-nome') === 'Visitas e feedback', 'dá para voltar ao texto original'); await page.click('[data-act="pes-f-salvar"]'); await page.waitForTimeout(300);
  // PDI editado a partir de Configurações
  const pid = (await T(page, 'pessoas_pdi')).find(x => x.data.corretorId === BRUNO).id;
  await page.click(`[data-act="pes-pdi-editar"][data-id="${pid}"]`); await page.waitForTimeout(200); await page.fill('#pes-f-m0', 'Meta revista'); await page.click('[data-act="pes-f-salvar"]'); await page.waitForTimeout(300);
  ok((await T(page, 'pessoas_pdi')).find(x => x.id === pid).data.itens[0].meta === 'Meta revista' && await page.evaluate(() => state.view) === 'configuracoes', 'edita o PDI por Configurações e volta para lá');
  // efeito nas avaliações
  await ir(page, 'pessoas'); await page.click('[data-act="pes-aba"][data-v="painel"]'); v = await page.$eval('.pes-mapa', e => e.innerText);
  ok(/Base pessoal|BASE PESSOAL/.test(v) && await page.$$eval('.pes-mapa thead [data-act="pes-pilar"]', b => b.map(x => x.dataset.id).join()) === '1,3,4,5,6,7,8,9,18,10,11,12,13,14,15,16,17', 'mapa segue os pilares ativos, cada um no seu bloco');
  await page.click(`.pes-mapa [data-act="pes-ficha"][data-id="${BRUNO}"]`); await page.waitForTimeout(150);
  ok(await page.$$eval('.pes-tab tbody tr', x => x.length) === 17 && /02\. Metas/.test(await txt(page)), 'avaliação antiga continua com os 17 pilares de quando foi feita');
  await page.click('[data-act="pes-pedir"]'); await page.waitForTimeout(250); await page.click('[data-act="pes-notas"]'); await page.waitForTimeout(200);
  ok(!!(await page.$('[name="pes-n18"]')) && !(await page.$('[name="pes-n2"]')), 'avaliação nova traz o pilar criado e não traz o desativado');
  await page.click('[data-act="pes-f-sair"]'); await page.waitForTimeout(150);
  ok(!erros.length, 'gestor: sem erros ' + JSON.stringify(erros)); await browser.close();
}
{ // ---------- Corretor ----------
  const {browser, page, erros} = await abrir({escala: 1, usuario: BRUNO}); const d = base(); d.pessoas_avaliacoes[1].data.enviada = false; d.pessoas_avaliacoes[1].data.auto = {}; d.pessoas_notas.push(row('b1', {corretorId: BRUNO, notas: notas(() => 1), liberada: false, parecer: 'SEGREDO'})); d.pessoas_pdi.push(row('p2', {corretorId: BRUNO, avaliacaoId: 'b1', inicio: '2026-11-10', revisao: '2026-12-10', status: 'ativo', liberado: false, itens: [{pilar: 4, nota: 1, acoes: [{t: 'PLANO OCULTO', ok: false}]}]}));
  await preparar(page, d); await ir(page, 'pessoas'); let v = await txt(page);
  ok(!/SEGREDO|PLANO OCULTO|Ana Ribeiro/.test(v) && !(await page.$('.pes-mapa')) && !(await page.$('[data-act="pes-notas"]')), 'corretor: não vê notas, PDI não liberado nem colegas');
  await page.click('[data-act="pes-auto"]'); await page.waitForTimeout(200);
  await marca(page, 1, 4); await page.click('[data-act="pes-f-enviar"]'); await page.waitForTimeout(200);
  ok(/Falta a nota do pilar 02/.test(await toastTxt(page)), 'não envia incompleta e diz qual falta');
  for (let i = 2; i <= 17; i++) await marca(page, i, `3`);
  await page.click('[data-act="pes-f-enviar"]'); await page.waitForTimeout(300);
  const a = (await T(page, 'pessoas_avaliacoes')).find(x => x.id === 'b1').data; v = await txt(page);
  ok(a.enviada === true && a.auto[1] === 4 && /aparecem aqui depois da reunião 1:1/.test(v) && !/SEGREDO/.test(v), 'autoavaliação enviada; notas do gestor seguem ocultas');
  await page.evaluate(async () => { window.__T.pessoas_notas.find(r => r.id === 'b1').data.liberada = true; window.__T.pessoas_pdi.find(r => r.id === 'p2').data.liberado = true; await loadAll(); render(); }); await page.waitForTimeout(200); v = await txt(page);
  ok(/SEGREDO/.test(v) && /PLANO OCULTO/.test(v), 'depois de liberadas, vê as notas, o parecer e o PDI');
  await page.check('[data-pes-chk="pdi"]'); await page.waitForTimeout(200);
  ok((await T(page, 'pessoas_pdi')).find(x => x.id === 'p2').data.itens[0].acoes[0].ok === true, 'marca a ação do próprio PDI');
  ok(!(await page.$('[data-act="pes-del"]')) && !(await page.$('[data-act="pes-pdi-concluir"]')), 'sem botões de gestão');
  ok(!erros.length, 'corretor: sem erros ' + JSON.stringify(erros)); await browser.close();
}
{ // ---------- Coordenador avaliado ----------
  const {browser, page, erros} = await abrir({escala: 1, usuario: CAMILA}); await preparar(page, base()); await ir(page, 'pessoas');
  ok(await page.$$eval('.pes-mapa tbody tr', r => r.length) === 5 && !/Camila/.test(await page.$eval('.pes-mapa', e => e.innerText)), 'coordenadora gere a equipe, menos a si mesma');
  await page.click('[data-act="pes-aba"][data-v="meu"]'); await page.waitForTimeout(150);
  ok(/aparecem aqui depois da reunião 1:1/.test(await txt(page)) && !(await page.$('[data-act="pes-liberar"]')), 'e não vê nem libera as próprias notas');
  await page.evaluate(() => { state.cfgTab = 'pessoas'; go('configuracoes'); });
  ok(await page.evaluate(() => state.view) === 'inicio' && !(await page.$('[data-act="pes-regras"]')), 'coordenadora não entra nas configurações dos pilares');
  ok(!erros.length, 'coordenadora: sem erros'); await browser.close();
}
for (const layout of ['crm', 'classico']) { // ---------- Celular e banco sem a migração ----------
  const {browser, page, erros} = await abrir({largura: 390, altura: 780, escala: 1, movel: true, layout}); await preparar(page, base()); await ir(page, 'pessoas');
  const larg = async () => page.evaluate(() => document.documentElement.scrollWidth);
  let max = await larg(); await page.screenshot({path: `${OUT}/pessoas-celular-${layout}.png`});
  for (const a of ['pdi', 'reunioes', 'pilares']) { await page.evaluate(x => { state.pes.aba = x; render(); }, a); max = Math.max(max, await larg()); }
  await page.evaluate(id => { state.pes.cor = id; render(); }, ANA); max = Math.max(max, await larg()); await page.screenshot({path: `${OUT}/pessoas-celular-ficha-${layout}.png`, fullPage: true});
  await page.evaluate(() => PES_ACTIONS['pes-notas']({dataset: {id: 'a1'}})); max = Math.max(max, await larg());
  await page.evaluate(() => { state.pes.form = null; window.__semPilares = true; state.cfgTab = 'pessoas'; go('configuracoes'); }); await page.waitForTimeout(300); max = Math.max(max, await larg());
  ok(/20261230100000_pessoas_pilares\.sql/.test(await txt(page)) && !(await page.$('[data-act="pes-cfg-pilar"]')), `sem a migração dos pilares (${layout}): avisa e não deixa editar`);
  await page.screenshot({path: `${OUT}/pessoas-config-celular-${layout}.png`}); 
  await page.evaluate(() => { PES_PIL_OK = true; render(); }); max = Math.max(max, await larg()); await page.screenshot({path: `${OUT}/pessoas-config-celular-ed-${layout}.png`, fullPage: true});
  await page.evaluate(() => pesAbrePilar(14)); await page.waitForTimeout(150); max = Math.max(max, await larg()); await page.evaluate(() => { state.pes.form = null; go('pessoas'); });
  ok(max <= 390, `celular (${layout}): nada passa da largura da tela (${max} px)`);
  await page.evaluate(() => { state.pes.form = null; PESSOAS_OK = false; render(); });
  ok(/20261229100000_pessoas\.sql/.test(await txt(page)), `sem a migração (${layout}): explica o que rodar`);
  ok(!erros.length, `celular (${layout}): sem erros`); await browser.close();
}
console.log(process.exitCode ? 'HÁ FALHAS' : 'TUDO OK');
