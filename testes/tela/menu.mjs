import {abrir, ir} from './capturar.mjs';
import {GESTOR, ANA} from './dados-ficticios.mjs';
const OUT = process.argv[2];
const ok = (c, m) => { console.log((c ? 'OK   ' : 'FALHA') + ' ' + m); if (!c) process.exitCode = 1; };
const medir = page => page.evaluate(() => { const n = document.querySelector('#nav'), me = document.querySelector('#me-box').getBoundingClientRect(), foot = document.querySelector('.side-foot').getBoundingClientRect();
  return {rola: n.scrollHeight > n.clientHeight + 1, overflow: getComputedStyle(n).overflowY, meVisivel: me.top >= 0 && me.bottom <= innerHeight + 0.5, footVisivel: foot.bottom <= innerHeight + 0.5, navFim: n.getBoundingClientRect().bottom, meTop: me.top}; });
for (const [larg, alt, usuario, nome] of [[1440, 900, GESTOR, 'master 1440×900'], [1366, 640, GESTOR, 'master 1366×640'], [1280, 560, ANA, 'corretor 1280×560']]) {
  const {browser, page, erros} = await abrir({largura: larg, altura: alt, escala: 1, usuario, layout: 'classico'});
  const m = await medir(page);
  ok(m.meVisivel && m.footVisivel, `${nome}: bloco do usuário e status do servidor sempre visíveis`);
  ok(m.navFim <= m.meTop + 0.5, `${nome}: menu não passa por baixo do bloco do usuário`);
  if (m.rola) {
    ok(await page.$eval('#nav', n => n.classList.contains('tem-mais')), `${nome}: base do menu esmaecida indicando mais opções`);
    await page.hover('#nav a'); await page.mouse.wheel(0, 2000); await page.waitForTimeout(200);
    ok(!(await page.$eval('#nav', n => n.classList.contains('tem-mais'))), `${nome}: no fim da lista o esmaecimento some`);
    const ultimo = await page.evaluate(() => { const n = document.querySelector('#nav'), a = [...n.querySelectorAll('a')].pop(), r = a.getBoundingClientRect(), nr = n.getBoundingClientRect(); return {txt: a.textContent.trim(), visivel: r.bottom <= nr.bottom + 1 && r.top >= nr.top - 1}; });
    ok(ultimo.visivel, `${nome}: com a rolagem, a última opção ("${ultimo.txt}") aparece`);
    await page.click('#nav a[href="#meusdados"]'); await page.waitForTimeout(300);
    ok(await page.$eval('#page-title', e => e.textContent) === 'Meus dados', `${nome}: clicar na última opção funciona`);
    const cur = await page.evaluate(() => { const n = document.querySelector('#nav'), a = n.querySelector('a[aria-current="page"]').getBoundingClientRect(), nr = n.getBoundingClientRect(); return a.bottom <= nr.bottom + 1 && a.top >= nr.top - 1; });
    ok(cur, `${nome}: opção atual continua visível depois de abrir a tela`);
    await page.mouse.wheel(0, -2000); await page.waitForTimeout(200);
    await page.screenshot({path: `${OUT}/menu-${larg}x${alt}.png`});
  } else ok(m.overflow === 'auto' && !(await page.$eval('#nav', n => n.classList.contains('tem-mais'))), `${nome}: tudo cabe; rolagem ativa só se faltar espaço (overflow ${m.overflow})`);
  ok(!erros.length, `${nome}: sem erros de JavaScript`);
  await browser.close();
}
{ // celular: menu aberto pelo botão
  const {browser, page} = await abrir({largura: 390, altura: 640, escala: 2, movel: true, usuario: GESTOR, layout: 'classico'});
  await page.evaluate(() => document.body.classList.add('nav-open')); await page.waitForTimeout(400);
  const m = await medir(page);
  ok(m.rola && m.meVisivel, `celular 390×640: menu rola e o bloco do usuário fica visível`);
  await page.screenshot({path: `${OUT}/menu-celular.png`});
  await browser.close();
}
console.log(process.exitCode ? 'HÁ FALHAS' : 'TUDO OK');
