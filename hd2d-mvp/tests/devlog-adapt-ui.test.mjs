import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startGame, newCampaign, cmd, skipIntro } from './game.mjs';

const scenario = 'builtin-sovereigns-expanded-map';

test('桌面界面缩放、外交键盘选人、人物志新立绘和更新提示可用', { timeout: 90000 }, async () => {
  const game = await startGame({ width: 1920, height: 1080, scenario });
  try {
    const page = await game.open('', { setup: context => context.addInitScript(() => {
      window.__updateChecks = 0; window.__releasesOpened = 0;
      window.desktopControls = {
        checkUpdate: async () => {
          if (++window.__updateChecks > 1) throw new Error('offline');
          return { current: '0.3.13', latest: '0.3.14', newer: true };
        },
        openReleases: async () => { window.__releasesOpened++; },
      };
    }) });
    await skipIntro(page);
    assert.equal(await page.evaluate(() => window.__updateChecks), 0);
    await page.locator('.sysmenu-btn').click();
    const menu = page.locator('.sysmenu-list');
    const size = menu.getByRole('menuitem', { name: /界面大小/ });
    assert.match(await size.innerText(), /标准 125%/);
    await size.click(); assert.match(await size.innerText(), /中 135%/);
    await size.click(); assert.match(await size.innerText(), /大 145%/);
    await size.click(); assert.match(await size.innerText(), /小 100%/);
    await menu.getByRole('menuitem', { name: /地图标签/ }).click();
    assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--map-label-scale').trim()), '1.18');
    await menu.getByRole('menuitem', { name: '检查更新' }).click();
    const update = page.getByRole('dialog', { name: '检查更新' });
    await update.getByText('已有新版本 0.3.14，当前为 0.3.13。').waitFor();
    await update.getByRole('button', { name: '打开发布页' }).click();
    assert.equal(await page.evaluate(() => window.__releasesOpened), 1);
    await update.getByRole('checkbox', { name: '启动时检查更新' }).check();
    assert.equal(await page.evaluate(() => localStorage.getItem('hd2d-check-update-at-start')), '1');
    await update.getByRole('button', { name: '关闭' }).click();
    await page.locator('.sysmenu-btn').click();
    await menu.getByRole('menuitem', { name: '检查更新' }).click();
    await update.getByText('未能读取最新正式版。请检查网络后重试。').waitFor();
    await page.keyboard.press('Escape');

    await newCampaign(page);
    await page.locator('.sysmenu-btn').click();
    await size.click(); await size.click(); await size.click();
    await page.locator('.sysmenu-btn').click();
    const dock = await page.locator('.dock').boundingBox();
    assert.ok(Math.abs(dock.x + dock.width / 2 - 960) < 2, '放大后命令栏仍居中');
    const roadsVisible = () => page.evaluate(() =>
      window.__game.strategy.scene.getObjectByName('strategy-base-roads')?.visible);
    assert.equal(await roadsVisible(), false);
    await page.locator('.roadsbtn').click(); assert.equal(await roadsVisible(), true);
    await page.locator('.roadsbtn').click(); assert.equal(await roadsVisible(), false);
    await cmd(page, '谋', '离间');
    const dialog = page.getByRole('dialog', { name: '离间：选择对象' });
    const cities = dialog.locator('.tc');
    assert.equal(await cities.locator('table').count(), 0, '未展开的城市不渲染名册');
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.tagName), 'SUMMARY');
    await page.keyboard.press('Tab'); await page.keyboard.press('Enter');
    await cities.locator('table').first().waitFor();
    await cities.nth(1).locator('summary').click();
    await page.waitForFunction(() => document.querySelectorAll('.otree .tc[open]').length === 1);
    const choice = dialog.locator('.tc[open] tr[data-id][tabindex="0"]').first();
    const id = await choice.getAttribute('data-id');
    await choice.click();
    await page.getByRole('dialog', { name: '派谁执行？' }).waitFor();
    await page.keyboard.press('Escape');
    await cmd(page, '谋', '离间');
    await dialog.locator(`.tc[open] tr[data-id="${id}"].on`).getByText(/上次/).waitFor();
    await page.keyboard.press('Escape');

    await page.locator('.wikibtn').click();
    const roster = page.getByRole('dialog', { name: '人物志' });
    await roster.getByRole('button', { name: '体力上限', exact: true }).click();
    const caps = await roster.locator('.wikitable tbody tr td:nth-child(5)').allTextContents();
    assert.ok(caps.length > 2 && caps.every((value, i) => i === 0 || Number(caps[i - 1]) >= Number(value)));
    const artwork = await page.evaluate(async () => {
      const { face } = await import('./src/ui.js');
      return Promise.all([55, 75, 179, 180].map(async id => {
        const img = face(id); await img.decode();
        return [img.getAttribute('src'), img.naturalWidth, img.naturalHeight];
      }));
    });
    assert.deepEqual(artwork, ['55', '75-v2', '179', '180'].map(file => [`assets/portrait-refresh/${file}.webp`, 768, 1152]));
    await page.keyboard.press('Escape');
    await page.evaluate(() => {
      window.__game.debug.quickTactical(38, 51, 5, { month: 0, city: 12 }).catch(e => { window.__tacticalError = String(e); });
    });
    await page.waitForFunction(() => {
      if (window.__tacticalError) throw new Error(window.__tacticalError);
      return window.__game.tview.scene.children.some(parent => parent.children.some(mesh => mesh.userData.part === 'castle-terraces'));
    });
    const platforms = await page.evaluate(() => {
      const group = window.__game.tview.scene.children.flatMap(parent => parent.children).find(o => o.userData.part === 'castle-terraces');
      return group.children.filter(o => o.geometry.parameters.width === 3).map(o => ({ z: o.position.z, height: o.geometry.parameters.height, bare: o.userData.noSeason }));
    });
    assert.equal(platforms.length, 2);
    assert.ok(platforms[0].z < platforms[1].z && platforms.every(p => p.height > 0 && p.bare));
    assert.deepEqual(page.errors, []);
  } finally { await game.close(); }
});

test('手机用点将栏选择部将，机动力耗尽先等弹窗再交给电脑', { timeout: 90000 }, async () => {
  const game = await startGame({ width: 844, height: 390, touch: true, scenario });
  try {
    const page = await game.open('&flat'); await newCampaign(page);
    await page.evaluate(async () => { (await import('./src/vignette.js')).setVignettes(false); });
    await cmd(page, '军', '侦察');
    await page.locator('.modal[aria-label="侦察"] .btn.primary').tap();
    const scout = page.getByRole('dialog', { name: '侦察哪座城？' });
    const targets = scout.locator('.mp-candidates .btn');
    const city = (await targets.first().innerText()).trim();
    await targets.first().tap();
    await page.locator('.citypanel header').getByText(city, { exact: true }).waitFor();
    const stats = await page.locator('.citypanel .stats').boundingBox(), panel = await page.locator('.citypanel').boundingBox();
    assert.ok(stats && panel && stats.y + 12 < panel.y + panel.height, '战役侧栏统计在手机上可见');
    await scout.getByRole('button', { name: /结束侦察/ }).tap();
    await page.evaluate(() => {
      const { g, debug } = window.__game;
      const w = { city: 12, from: 13, attacker: g.player, defender: 0, day: 1,
        att: { ids: [40, 41, 42], gold: 200, rice: 900 }, def: { ids: [43, 44], gold: 200, rice: 900 } };
      for (const id of [...w.att.ids, ...w.def.ids]) g.officers[id].soldiers = 700;
      debug.fieldWar(w, 'att').catch(e => { window.__battleError = String(e); });
    });
    await page.waitForFunction(() => {
      if (window.__battleError) throw new Error(window.__battleError);
      return window.__game.war?.st.deploying && document.querySelector('.deploybtn');
    });
    const rail = page.getByRole('group', { name: '我军点将' });
    assert.deepEqual(await rail.getByRole('button').evaluateAll(buttons => buttons.map(b => +b.dataset.id).sort((a, b) => a - b)), [40, 41, 42]);
    await rail.locator('button[data-id="41"]').tap();
    await page.waitForFunction(() => window.__game.war.st.sel?.id === 41);
    await page.locator('.deploybtn .btn', { hasText: '布阵完成' }).tap();
    await page.waitForFunction(() => {
      const { war } = window.__game; return !war.st.deploying && !war.st.busy && war.field.turn === 'att' && !document.querySelector('.shade, .panel.msg');
    });
    await page.evaluate(async () => {
      const { modal, h } = await import('./src/ui.js');
      void modal('机动力结束前确认', close => h('button', { onclick: close }, '完成'));
      window.__game.war.field.pool.att = 0;
    });
    await page.waitForFunction(() => document.querySelector('.shade'), null);
    assert.equal(await page.evaluate(() => window.__game.war.field.turn), 'att');
    await page.getByRole('button', { name: '完成', exact: true }).tap();
    await page.waitForFunction(() => {
      const { field } = window.__game.war; return field.turn === 'def' || field.day > 1;
    });
    assert.deepEqual(page.errors, []);
  } finally { await game.close(); }
});
