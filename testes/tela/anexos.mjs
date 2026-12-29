// Teste dos anexos no card do Kanban
import {abrir, ir} from './capturar.mjs';
import fs from 'fs'; import os from 'os'; import path from 'path';
const OUT = process.argv[2];
const ok = (c, m) => { console.log((c ? 'OK   ' : 'FALHA') + ' ' + m); if (!c) process.exitCode = 1; };
const espera = ms => new Promise(r => setTimeout(r, ms));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'anexos-'));
fs.mkdirSync(TMP, {recursive: true});
fs.copyFileSync('pdf-ficticio/autorizacao-venda.pdf', TMP + '/Contrato assinado.pdf');
fs.copyFileSync('foto-exemplo.png', TMP + '/foto-fachada.png');
fs.writeFileSync(TMP + '/notas.txt', 'Cliente pediu vaga extra.\nRetornar até sexta.');
fs.writeFileSync(TMP + '/planilha.xlsx', 'PK fake');
fs.writeFileSync(TMP + '/virus.exe', 'MZ');
let {browser, page, erros} = await abrir({escala: 1});
await page.evaluate(() => {
  window.__arquivos = {};
  window.__fake.storage = {from: b => ({
    upload: async (path, f) => { window.__log.push(['upload', b, path, f.type]); window.__arquivos[path] = f; return {error: null}; },
    download: async path => window.__arquivos[path] ? {data: window.__arquivos[path], error: null} : {data: null, error: {message: 'nao'}},
    remove: async ps => { window.__log.push(['remove', b, ps]); ps.forEach(p => delete window.__arquivos[p]); return {error: null}; },
    createSignedUrl: async () => ({data: {signedUrl: ''}})})};
  window.__rpc = async (n, a) => {
    const r = (window.__T.kanban_cards || []).find(x => x.id === a.p_id);
    if (n === 'kanban_anexo_registrar') { const an = {id: 'a' + Math.random().toString(36).slice(2), nome: a.p_anexo.nome, path: a.p_anexo.path, tipo: a.p_anexo.tipo, tamanho: a.p_anexo.tamanho, porId: ME.id, porNome: ME.nome, ts: Date.now()};
      if (r) r.data = {...r.data, anexos: [...(r.data.anexos || []), an]}; return {data: an, error: null}; }
    if (n === 'kanban_anexo_remover') { const an = r.data.anexos.find(x => x.id === a.p_anexo); r.data = {...r.data, anexos: r.data.anexos.filter(x => x.id !== a.p_anexo)}; return {data: an, error: null}; }
    return {data: null, error: null}; };
});
const toastTxt = () => page.$$eval('#toasts .toast', t => t.map(x => x.textContent).join(' | '));
await ir(page, 'kanban');
// card existente
await page.click('[data-kid="k1"]'); await espera(300);
ok(/Nenhum arquivo anexado/.test(await page.$eval('#kb-anx', e => e.innerText)), 'card mostra a seção Anexos');
await page.setInputFiles('#kb-anx-in', [TMP + '/Contrato assinado.pdf', TMP + '/foto-fachada.png', TMP + '/notas.txt', TMP + '/planilha.xlsx', TMP + '/virus.exe']); await espera(800);
const ups = await page.evaluate(() => window.__log.filter(x => x[0] === 'upload'));
ok(ups.length === 4 && ups.every(u => u[1] === 'kanban' && u[2].startsWith('k1/')) && ups[0][2].endsWith('-contrato-assinado.pdf'), 'envia 4 arquivos para kanban/k1/… → ' + ups.map(u => u[2].split('/')[1].slice(-24)).join(', '));
ok(/tipo de arquivo não aceito/.test(await toastTxt()), '.exe recusado com aviso');
let lista = await page.$eval('#kb-anx', e => e.innerText);
ok(/Contrato assinado\.pdf/.test(lista) && /foto-fachada\.png/.test(lista) && /notas\.txt/.test(lista) && /Ricardo Almeida/.test(lista), 'lista com nome, tamanho, quem anexou e quando');
ok(/arquivos anexados/.test(await toastTxt()), 'aviso de sucesso');
await page.screenshot({path: OUT + '/anexos-card.png'});
// visualizar PDF
await page.click('#kb-anx .anx-it:has-text("Contrato assinado.pdf") [data-act="kan-anx-ver"]'); await espera(2500);
ok(await page.$$eval('#anx-ver .anx-pg', i => i.length) >= 1, 'visualizar PDF: páginas na tela (o card continua aberto embaixo)');
await page.screenshot({path: OUT + '/anexos-pdf.png'});
await page.keyboard.press('Escape'); await espera(200);
ok(!(await page.$('#anx-ver')) && !!(await page.$('#kb-form')), 'Esc fecha só o visualizador');
await page.click('#kb-anx .anx-it:has-text("foto-fachada.png") [data-act="kan-anx-ver"]'); await espera(600);
ok(await page.$eval('#anx-ver .anx-img', e => e.naturalWidth > 0), 'visualizar imagem');
await page.click('[data-anx="fechar"]'); await espera(100);
await page.click('#kb-anx .anx-it:has-text("notas.txt") [data-act="kan-anx-ver"]'); await espera(500);
ok(/Retornar até sexta/.test(await page.$eval('#anx-ver .anx-txt', e => e.textContent)), 'visualizar texto');
await page.click('[data-anx="fechar"]');
await page.click('#kb-anx .anx-it:has-text("planilha.xlsx") [data-act="kan-anx-ver"]'); await espera(300);
ok(/Pré-visualização indisponível/.test(await page.$eval('#anx-ver', e => e.innerText)), 'Excel: explica e oferece baixar');
const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#anx-ver .anx-corpo [data-anx="baixar"]')]);
ok(dl.suggestedFilename() === 'planilha.xlsx', 'baixar com o nome original');
await page.click('[data-anx="fechar"]');
// remover
page.once('dialog', d => d.accept());
await page.click('#kb-anx .anx-it:has-text("notas.txt") [data-act="kan-anx-del"]'); await espera(400);
ok(!/notas\.txt/.test(await page.$eval('#kb-anx', e => e.innerText)) && (await page.evaluate(() => window.__log.some(x => x[0] === 'remove' && x[2][0].endsWith('notas.txt')))), 'remover: tira da lista e apaga o arquivo');
await page.keyboard.press('Escape'); await espera(300);
ok(/3/.test(await page.$eval('[data-kid="k1"] [title="Anexos"]', e => e.textContent)), 'card no quadro mostra o clipe com 3 anexos');
// card novo: fila
await page.click('#top-actions [data-act="kan-novo"]'); await espera(300);
await page.fill('#kb-tit', 'Card com anexo');
await page.setInputFiles('#kb-anx-in', [TMP + '/foto-fachada.png']); await espera(300);
ok(/será enviado ao salvar/.test(await page.$eval('#kb-anx', e => e.innerText)), 'card novo: arquivo fica na fila até salvar');
await page.evaluate(() => window.__log.splice(0));
await page.click('#kb-salvar'); await espera(1000);
const l2 = await page.evaluate(() => window.__log.map(x => x[0] + ':' + x[1]));
ok(l2.indexOf('insert:kanban_cards') >= 0 && l2.indexOf('upload:kanban') > l2.indexOf('insert:kanban_cards'), 'ao salvar: cria o card e depois envia o anexo → ' + l2.join(', '));
// excluir card apaga arquivos
await page.click('[data-kid="k1"]'); await espera(300);
await page.evaluate(() => window.__log.splice(0));
await page.click('.modal [data-act="kan-del"]'); await espera(200); await page.click('#cf-ok'); await espera(500);
const rm = await page.evaluate(() => window.__log.find(x => x[0] === 'remove'));
ok(rm && rm[2].length === 3, 'excluir o card apaga os 3 arquivos');
ok(!erros.length, 'sem erros de JavaScript ' + JSON.stringify(erros));
await browser.close();
// celular
({browser, page, erros} = await abrir({escala: 2, largura: 390, altura: 844, movel: true}));
await page.evaluate(() => { const r = window.__T.kanban_cards.find(x => x.id === 'k1'); r.data.anexos = [{id: 'z', nome: 'Proposta assinada pelo proprietário.pdf', tipo: 'application/pdf', tamanho: 2400000, path: 'k1/z.pdf', porId: ME.id, ts: Date.now()}]; return loadTable('kanban'); });
await ir(page, 'kanban'); await page.click('[data-kid="k1"]'); await espera(300);
await page.$eval('#kb-anx', e => e.scrollIntoView());
ok(await page.evaluate(() => document.querySelector('.modal').scrollWidth <= document.querySelector('.modal').clientWidth + 1), 'celular: anexos cabem no card');
await page.screenshot({path: OUT + '/anexos-celular.png'});
await browser.close();
console.log(process.exitCode ? 'HÁ FALHAS' : 'TUDO OK');
