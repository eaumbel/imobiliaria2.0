import {abrir, ir} from './capturar.mjs';
import {CAMILA} from './dados-ficticios.mjs';
const OUT = process.argv[2];
const ok = (c, m) => { console.log((c ? 'OK   ' : 'FALHA') + ' ' + m); if (!c) process.exitCode = 1; };
let {browser, page, erros} = await abrir({escala: 1});
await ir(page, 'usuarios'); await page.waitForTimeout(300);
const ops = await page.$$eval('select.role-sel', s => s.length ? [...s[0].options].map(o => o.textContent) : []);
ok(ops.includes('Diretor'), 'tipo de acesso: opção Diretor → ' + ops.join(', '));
await page.evaluate(() => { const b = [...document.querySelectorAll('[data-act]')].find(x => /Permiss/.test(x.textContent)); b && b.click(); }); await page.waitForTimeout(300);
const cab = await page.$$eval('#view table thead th', t => t.map(x => x.textContent));
ok(cab.includes('Diretor'), 'tabela de permissões com a coluna Diretor → ' + cab.join(' | '));
await page.screenshot({path: OUT + '/diretor-permissoes.png', fullPage: true});
const iguais = await page.evaluate(() => PERM_DEFS.every(d => perfilPode('diretor', d.k) === perfilPode('coordenador', d.k)));
ok(iguais, 'Diretor marcado igual ao Coordenador em todas as permissões');
// muda a coluna do Coordenador: Diretor acompanha
await page.evaluate(() => { S.config.set('permissoes', {id: 'permissoes', coordenador: {metasEdit: true}}); });
ok(await page.evaluate(() => perfilPode('diretor', 'metasEdit')) === true, 'Diretor acompanha a mudança na coluna do Coordenador');
await page.evaluate(() => { S.config.set('permissoes', {id: 'permissoes', coordenador: {metasEdit: true}, diretor: {metasEdit: false}}); });
ok(await page.evaluate(() => perfilPode('diretor', 'metasEdit')) === false, 'coluna própria do Diretor quando alterada');
await page.evaluate(() => S.config.delete('permissoes'));
// usuário Diretor: mesmos menus do Coordenador
const menus = async perfil => page.evaluate(p => { const c = S.corretores.get(Object.keys(Object.fromEntries(S.corretores)).find(id => S.corretores.get(id).perfil === 'coordenador')); ME = {...c, perfil: p}; return NAV.filter(n => canView(n.id)).map(n => n.id).join(','); }, perfil);
const mc = await menus('coordenador'), md = await menus('diretor');
ok(mc === md, 'usuário Diretor vê os mesmos menus do Coordenador → ' + md);
await page.evaluate(() => { const c = S.corretores.get(ME.id); S.corretores.set(ME.id, {...c, perfil: 'diretor'}); render(); });
ok(/Diretor/.test(await page.$eval('#me-box', e => e.innerText)), 'nome do tipo aparece para o usuário');
ok(!erros.length, 'sem erros ' + JSON.stringify(erros));
await browser.close();
console.log(process.exitCode ? 'HÁ FALHAS' : 'TUDO OK');
