// Teste do filtro "Data inicial e final" nos Relatórios
import {abrir, ir} from './capturar.mjs';
import {GESTOR, ANA} from './dados-ficticios.mjs';
import fs from 'fs';
const OUT = process.argv[2];
const ok = (c, m) => { console.log((c ? 'OK   ' : 'FALHA') + ' ' + m); if (!c) process.exitCode = 1; };
const toast = page => page.evaluate(() => [...document.querySelectorAll('.toast')].map(t => t.textContent.trim()).pop() || '');
const modelo = page => page.evaluate(() => { const m = relModel(); return {a: m.a, b: m.b, label: m.periodoLabel, resumo: m.resumo, secoes: m.secoes.map(s => ({titulo: s.titulo, head: s.head, body: s.body}))}; });
const datasBR = s => s.body.map(r => String(r[0]).match(/^(\d\d)\/(\d\d)\/(\d{4})/)).filter(Boolean).map(x => `${x[3]}-${x[2]}-${x[1]}`);
{
  const {browser, page, erros} = await abrir({usuario: GESTOR, escala: 1});
  await ir(page, 'relatorios');
  const botoes = await page.$$eval('#rel-per option', bs => bs.map(b => b.textContent.trim()));
  ok(botoes.join('|') === 'Dia|Semana|Mês|Personalizado' && !(await page.$('[data-act="rel-per"]')), 'Período é uma lista: ' + botoes.join(', ') + ' (sem os botões antigos)');
  ok(await page.$eval('#rel-per', e => e.tagName === 'SELECT' && e.value === 'mes'), 'lista começa em Mês');
  await page.click('[data-act="rel-tipo"][data-v="vendas"]'); await page.waitForTimeout(150);
  await page.selectOption('#rel-per', 'intervalo'); await page.waitForTimeout(200);
  ok(await page.$eval('#rel-de', e => e.value) === '2026-11-01' && await page.$eval('#rel-ate', e => e.value) === '2026-11-30', 'ao escolher, começa pelo mês que estava na tela (01/11 a 30/11)');
  ok(!(await page.$('#rel-ref')) && !(await page.$('[data-act="rel-prev"]')), 'no intervalo somem a data única e as setas');
  const todas = (await modelo(page)).secoes.find(s => /Vendas/.test(s.titulo));
  await page.fill('#rel-de', '2026-11-05'); await page.dispatchEvent('#rel-de', 'change'); await page.waitForTimeout(150);
  await page.fill('#rel-ate', '2026-11-10'); await page.dispatchEvent('#rel-ate', 'change'); await page.waitForTimeout(200);
  let m = await modelo(page);
  const sec = m.secoes.find(s => /Vendas/.test(s.titulo)), ds = datasBR(sec);
  const esperadas = datasBR(todas).filter(d => d >= '2026-11-05' && d <= '2026-11-10');
  ok(m.a === '2026-11-05' && m.b === '2026-11-10' && m.label === 'De 05/11/2026 a 10/11/2026', 'período aplicado: ' + m.label);
  ok(ds.length === esperadas.length && ds.length > 0 && ds.length < datasBR(todas).length && ds.every(d => d >= '2026-11-05' && d <= '2026-11-10'),
    `Vendas: só as do intervalo (${ds.length} de ${datasBR(todas).length} do mês: ${ds.join(', ')})`);
  ok((await page.$eval('#view', v => v.textContent)).includes('De 05/11/2026 a 10/11/2026'), 'tela mostra o período escolhido');
  // validação
  await page.fill('#rel-de', '2026-11-20'); await page.dispatchEvent('#rel-de', 'change'); await page.waitForTimeout(150);
  ok(/inicial não pode ser depois/.test(await toast(page)) && await page.$eval('#rel-de', e => e.value) === '2026-11-05', 'data inicial depois da final é recusada');
  await page.fill('#rel-ate', '2026-11-01'); await page.dispatchEvent('#rel-ate', 'change'); await page.waitForTimeout(150);
  ok(/final não pode ser antes/.test(await toast(page)) && await page.$eval('#rel-ate', e => e.value) === '2026-11-10', 'data final antes da inicial é recusada');
  await page.fill('#rel-ate', '2026-11-05'); await page.dispatchEvent('#rel-ate', 'change'); await page.waitForTimeout(150);
  ok((await modelo(page)).label === '05/11/2026', 'mesmo dia nas duas datas funciona (05/11/2026)');
  await page.fill('#rel-ate', '2026-11-10'); await page.dispatchEvent('#rel-ate', 'change'); await page.waitForTimeout(150);
  await page.screenshot({path: OUT + '/rel-intervalo.png', fullPage: true});
  // todos os tipos funcionam no intervalo
  for (const t of ['ponto', 'metas', 'agenda', 'vendas', 'angariacao']) {
    await page.click(`[data-act="rel-tipo"][data-v="${t}"]`); await page.waitForTimeout(150);
    const mm = await modelo(page);
    const fora = mm.secoes.flatMap(datasBR).filter(d => d < '2026-11-05' || d > '2026-11-10');
    ok(mm.a === '2026-11-05' && mm.b === '2026-11-10' && !fora.length, `relatório ${t}: dentro do intervalo (${mm.secoes.reduce((n, s) => n + s.body.length, 0)} linhas)`);
  }
  // Metas cobrindo dois meses: soma as metas
  await page.click('[data-act="rel-tipo"][data-v="metas"]');
  await page.fill('#rel-de', '2026-10-15'); await page.dispatchEvent('#rel-de', 'change'); await page.waitForTimeout(150);
  m = await modelo(page);
  const metaEsperada = await page.evaluate(() => metaOf(['2026-10', '2026-11'], 'all'));
  ok(m.resumo[0][1] === await page.evaluate(v => compact(v), metaEsperada) && m.resumo[2][0] === 'Atingido nos meses' && m.secoes[0].head[1] === 'Meta de outubro de 2026 a novembro de 2026',
    `Metas de 15/10 a 10/11: soma as metas de outubro e novembro (${m.resumo[0][1]}; coluna "${m.secoes[0].head[1]}")`);
  // PDF
  const [dl] = await Promise.all([page.waitForEvent('download', {timeout: 20000}), page.click('[data-act="rel-pdf"]')]);
  const pdf = fs.readFileSync(await dl.path());
  ok(pdf.slice(0, 5).toString() === '%PDF-' && /2026-10-15_a_2026-11-10\.pdf$/.test(dl.suggestedFilename()), 'PDF com o intervalo no nome: ' + dl.suggestedFilename());
  // voltar para Mês
  await page.selectOption('#rel-per', 'mes'); await page.waitForTimeout(150);
  m = await modelo(page);
  ok(m.a === '2026-11-01' && m.b === '2026-11-30' && !!(await page.$('#rel-ref')), 'voltar para Mês continua funcionando');
  ok(!erros.length, 'sem erros de JavaScript ' + (erros.length ? JSON.stringify(erros) : ''));
  await browser.close();
}
{ // filtro Tipo no relatório de Agenda
  const {browser, page, erros} = await abrir({usuario: GESTOR, escala: 1});
  await ir(page, 'relatorios');
  ok(!(await page.$('#rel-agtipo')), 'filtro Tipo não aparece fora do relatório de Agenda');
  await page.click('[data-act="rel-tipo"][data-v="agenda"]'); await page.waitForTimeout(200);
  const ops = await page.$$eval('#rel-agtipo option', os => os.map(o => o.textContent.trim()));
  ok(ops[0] === 'Todos os tipos' && ops.includes('Compromissos') && ops.includes('Visitas (todos os tipos)') && ops.includes('Visita · Venda') && ops.includes('Visita · Captação'), 'filtro Tipo no relatório de Agenda: ' + ops.join(' | '));
  const secao = () => page.evaluate(() => { const m = relModel(); const s = m.secoes[0]; return {sub: m.subtitulo, resumo: m.resumo, tipos: s.body.map(r => r[2])}; });
  const todos = await secao();
  ok(todos.tipos.includes('Compromisso') && todos.tipos.some(t => t.startsWith('Visita · ')), `todos os tipos: ${todos.tipos.length} linhas (compromissos e visitas)`);
  await page.selectOption('#rel-agtipo', 'visita'); await page.waitForTimeout(200);
  let r = await secao();
  ok(r.tipos.length > 0 && r.tipos.every(t => t.startsWith('Visita · ')) && r.resumo[0][1] === 0 && /Tipo: Visitas$/.test(r.sub), `Visitas: só visitas (${r.tipos.length}), compromissos = 0, subtítulo "${r.sub}"`);
  await page.selectOption('#rel-agtipo', 'visita:Venda'); await page.waitForTimeout(200);
  r = await secao();
  const nVenda = todos.tipos.filter(t => t === 'Visita · Venda').length;
  ok(r.tipos.length === nVenda && nVenda > 0 && r.tipos.every(t => t === 'Visita · Venda') && r.resumo[1][1] === nVenda, `Visita · Venda: ${nVenda} linhas, todas de venda; resumo "Visitas" = ${r.resumo[1][1]}`);
  ok((await page.$eval('#view', v => v.textContent)).includes('Tipo: Visita · Venda'), 'tela mostra o tipo escolhido no cabeçalho do relatório');
  await page.selectOption('#rel-agtipo', 'compromisso'); await page.waitForTimeout(200);
  r = await secao();
  ok(r.tipos.length === todos.tipos.filter(t => t === 'Compromisso').length && r.tipos.every(t => t === 'Compromisso') && r.resumo[1][1] === 0, `Compromissos: só compromissos (${r.tipos.length}), visitas = 0`);
  await page.selectOption('#rel-agtipo', 'visita:Venda'); await page.waitForTimeout(150);
  await page.selectOption('#rel-per', 'intervalo'); await page.waitForTimeout(150);
  await page.fill('#rel-de', '2026-11-10'); await page.dispatchEvent('#rel-de', 'change'); await page.waitForTimeout(150);
  r = await page.evaluate(() => { const m = relModel(); return m.secoes[0].body.map(x => x[0]); });
  ok(r.every(d => d >= '10/11/2026'.slice(0, 0) && /^(1\d|2\d|30)\/11\/2026/.test(d)), 'Tipo combina com Data inicial e final (só visitas de venda a partir de 10/11)');
  const [dl] = await Promise.all([page.waitForEvent('download', {timeout: 20000}), page.click('[data-act="rel-pdf"]')]);
  ok(/^relatorio-agenda-visita-venda-/.test(dl.suggestedFilename()), 'PDF leva o tipo no nome: ' + dl.suggestedFilename());
  const wa = await page.$eval('a.wa', a => decodeURIComponent(a.href));
  ok(/Tipo: Visita · Venda/.test(wa), 'resumo do WhatsApp informa o tipo');
  await page.click('[data-act="rel-tipo"][data-v="vendas"]'); await page.waitForTimeout(150);
  ok(!(await page.$('#rel-agtipo')) && !(await page.evaluate(() => relModel().subtitulo)).includes('Tipo:'), 'outros relatórios não são afetados pelo filtro');
  await page.click('[data-act="rel-tipo"][data-v="agenda"]'); await page.waitForTimeout(150);
  ok(await page.$eval('#rel-agtipo', e => e.value) === 'visita:Venda', 'ao voltar para Agenda o filtro escolhido é mantido');
  await page.screenshot({path: OUT + '/rel-agenda-tipo.png'});
  ok(!erros.length, 'filtro Tipo: sem erros de JavaScript ' + (erros.length ? JSON.stringify(erros) : ''));
  await browser.close();
}
{ // corretor e celular
  const {browser, page, erros} = await abrir({usuario: ANA, largura: 390, altura: 844, escala: 2, movel: true});
  await ir(page, 'relatorios');
  await page.selectOption('#rel-per', 'intervalo'); await page.waitForTimeout(200);
  const dentro = await page.evaluate(() => { const card = document.querySelector('#rel-de').closest('.card, section').getBoundingClientRect(); return ['#rel-de', '#rel-ate'].every(q => document.querySelector(q).getBoundingClientRect().right <= card.right + 0.5); });
  ok(!!(await page.$('#rel-de')) && dentro && !(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)), 'celular (corretor): as duas datas cabem dentro do cartão');
  const segOk = await page.evaluate(() => { const card = document.querySelector('.rel-filters').getBoundingClientRect(); return [...document.querySelectorAll('.rel-filters .seg')].every(e => e.getBoundingClientRect().right <= card.right + 0.5); });
  ok(segOk, 'celular: as fileiras de botões (tipo de relatório e período) ficam dentro do cartão, roláveis');
  await page.$eval('.rel-filters .seg', e => e.scrollLeft = 999); await page.click('[data-act="rel-tipo"][data-v="angariacao"]'); await page.waitForTimeout(200);
  ok((await page.evaluate(() => state.rel.tipo)) === 'angariacao', 'celular: dá para rolar e escolher "Angariação"');
  await page.$eval('.rel-filters .seg', e => e.scrollLeft = 0);
  await page.screenshot({path: OUT + '/rel-intervalo-celular.png'});
  ok(!erros.length, 'celular: sem erros de JavaScript');
  await browser.close();
}
console.log(process.exitCode ? 'HÁ FALHAS' : 'TUDO OK');
