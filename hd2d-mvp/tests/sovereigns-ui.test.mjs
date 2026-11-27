import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startGame, skipIntro, closeMessages } from './game.mjs';

const token = `test-token-${'s'.repeat(40)}`;
const previous = { token: process.env.GAME_ADMIN_TOKEN, directory: process.env.GAME_VERSION_DIR };
let game, directory;
before(async () => {
  directory = mkdtempSync(join(tmpdir(), 'threekindoms-sovereigns-test-'));
  process.env.GAME_ADMIN_TOKEN = token; process.env.GAME_VERSION_DIR = directory;
  game = await startGame();
});
after(async () => {
  await game?.close();
  if (previous.token === undefined) delete process.env.GAME_ADMIN_TOKEN; else process.env.GAME_ADMIN_TOKEN = previous.token;
  if (previous.directory === undefined) delete process.env.GAME_VERSION_DIR; else process.env.GAME_VERSION_DIR = previous.directory;
  if (directory) rmSync(directory, { recursive: true, force: true });
});

async function chooseRuler(page, name) {
  await page.evaluate(async () => { (await import('./src/pace.js')).setPace(4); (await import('./src/vignette.js')).setVignettes(false); });
  await skipIntro(page); await page.getByText('新的征程').click();
  await page.locator('.level', { hasText: 'LEVEL 1' }).click();
  const card = page.locator('.ruler', { hasText: name }); await card.click();
  return card;
}
async function waitPlayer(page) {
  await page.waitForFunction(() => document.body.dataset.screen === 'strategy', null, { timeout: 60000 });
  const stop = closeMessages(page, { aiTurns: true });
  try { await page.waitForFunction(() => { const g = window.__game.g; return g?.current === g.player && !document.querySelector('.aiturn,.panel.msg'); }, null, { timeout: 90000 }); }
  finally { stop(); }
}

test('标题可选择君主列传，技能说明与人物资料显示实际生效的被动', { timeout: 180000 }, async () => {
  const page = await game.open('&flat');
  try {
    await skipIntro(page); await page.locator('.sysmenu-btn').click();
    await page.locator('.sysmenu-list button', { hasText: '游戏版本' }).click();
    await page.getByRole('dialog', { name: '选择游戏版本' }).getByRole('button', { name: /群英新篇·君主列传/ }).click();
    await page.waitForFunction(() => window.__game?.G.currentScenario() === 'builtin-sovereigns-expanded-map');
    const card = await chooseRuler(page, '公孙瓒');
    assert.equal(await page.locator('.ruler').count(), 10);
    assert.match(await page.locator('.setup-passive').textContent(), /白马义从.*机动力.*专属/);
    await card.click(); await waitPlayer(page);
    const start = await page.evaluate(() => {
      const { g, G } = window.__game;
      return { owner: g.cities[0].faction, gold: g.cities[0].gold, reserve: g.cities[0].reserve, passive: G.rulerPassive(g, 7).name };
    });
    assert.deepEqual(start, { owner: 7, gold: 900, reserve: 100, passive: '白马义从' });
    await page.evaluate(() => { delete window.__game.g.enhancedRulerPassives; });
    await page.locator('.sysmenu-btn').click();
    const passive = page.locator('.sysmenu-list button', { hasText: '君主被动' });
    assert.match(await passive.textContent(), /原有/); await passive.click();
    assert.match(await passive.textContent(), /增强/);
    assert.equal(await page.evaluate(() => window.__game.G.rulerPassive(window.__game.g, 7).combat.mobility), 1);
    const revision = page.locator('.sysmenu-list button', { hasText: '被动方案' });
    await revision.click(); assert.match(await revision.textContent(), /旧版/);
    assert.equal(await page.evaluate(() => window.__game.G.rulerPassive(window.__game.g, 7).effects[0].value), 44);
    await revision.click(); assert.match(await revision.textContent(), /战场/);
    await passive.click(); assert.match(await passive.textContent(), /原有/);
    assert.deepEqual(await page.evaluate(() => [window.__game.g.cities[0].gold, window.__game.g.cities[0].reserve]), [900, 100], '同月切换不能重复领取');
    await passive.click(); await page.locator('.sysmenu-btn').click();
    await page.keyboard.press('r'); await page.locator('tr[data-id="246"]').click();
    assert.match(await page.locator('.ocard-info').textContent(), /君主被动：白马义从.*机动力.*专属/);
    assert.doesNotMatch(await page.locator('.ocard-info').textContent(), /白马掩袭|白马冲阵/);
    assert.deepEqual(page.errors, []);
  } finally { await page.context().close(); }
});

test('手机横屏选择君主时能查看被动并进入游戏', { timeout: 180000 }, async () => {
  const page = await game.open('&flat&phone', { setup: (context) => context.addInitScript(() => sessionStorage.setItem('haou-hd2d-scenario', 'builtin-sovereigns')) });
  try {
    await page.setViewportSize({ width: 812, height: 375 });
    const card = await chooseRuler(page, '袁术');
    assert.match(await page.locator('.setup-passive').textContent(), /淮南军势.*武力＋3.*专属/);
    await card.click(); await waitPlayer(page);
    assert.equal(await page.evaluate(() => window.__game.G.rulerPassive(window.__game.g, 8).name), '淮南军势');
    assert.deepEqual(page.errors, []);
  } finally { await page.context().close(); }
});

test('手机白兵在旧素材索引下加载十四类特色动作并能播放攻击', { timeout: 180000 }, async () => {
  const specialRequests = [];
  const page = await game.open('&flat&phone', { setup: async (context) => {
    await context.addInitScript(() => sessionStorage.setItem('haou-hd2d-scenario', 'builtin-sovereigns'));
    await context.route('**/assets/ai/sprites/troops/index.json', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
    context.on('request', (request) => {
      if (/\/troops\/(?:special|unit)-/.test(request.url())) specialRequests.push(request.url());
    });
  } });
  try {
    await page.setViewportSize({ width: 812, height: 375 });
    assert.equal(specialRequests.length, 0, '标题不预加载特色兵队');
    const seen = await page.evaluate(async () => {
      const { G, debug, tview } = window.__game, { Tactical } = await import('./src/core/tactical.js');
      const { SPECIAL_TROOPS } = await import('./src/core/troop-specialties.js');
      const game = G.newGame(7, 1, 9), data = G.data(), result = [];
      tview.setPlace({ month: 2, city: 12 }); await tview.ready(); tview.setSpeed(4); debug.show('tview');
      for (const [type, troop] of Object.entries(SPECIAL_TROOPS)) {
        const hero = data.officers.find((o) => o.name === '韦康').id, foe = data.officers.find((o) => o.name === '伊籍').id;
        data.officers[hero].troopType = type; data.officers[hero].troopLimit = 3;
        Object.assign(game.officers[hero], { soldiers: 1000, level: 6, war: 75 }); game.officers[foe].soldiers = 1000;
        await debug.loadOfficerSprites([hero], game);
        const battle = new Tactical(game, hero, foe, 2, G.rng(game), { human: 'a' }); battle.deploy();
        tview.build(battle, { a: 'attacker', d: 'defender' });
        const unit = battle.units.find((u) => u.side === 'a' && u.special), target = battle.units.find((u) => u.side === 'd' && u.kind !== 'gen');
        const images = new Set(); tview.scene.traverse((mesh) => { const src = mesh.material?.map?.image?.src; if (src) images.add(src); });
        await tview.play({ type: 'move', u: unit, from: [unit.x, unit.y], to: [unit.x, unit.y + 1] }, {}); await tview.settle();
        let turned = false; tview.scene.traverse((mesh) => { if (mesh.visible && mesh.material?.map?.image?.src?.endsWith(`/troops/${unit.special}-turn.png`)) turned = true; });
        const attack = battle.attack(unit, target, unit.kind === 'arc' || type === 'horsebow'); await tview.play(attack, {}); await tview.settle();
        result.push({ expected: troop.sprite, special: unit.special, loaded: [...images].some((src) => src.endsWith(`/troops/${unit.special}.png`)), turned });
      }
      return result;
    });
    assert.equal(seen.length, 14);
    assert.ok(seen.every((item) => item.expected === item.special && item.loaded && item.turned), JSON.stringify(seen));
    assert.equal(specialRequests.filter((url) => /\.png$/.test(url)).length, 28);
    assert.equal(specialRequests.filter((url) => /\.json$/.test(url)).length, 28);
    await page.setViewportSize({ width: 568, height: 320 });
    await page.waitForTimeout(200);
    const canvas = await page.locator('#stage canvas').first().boundingBox();
    assert.ok(canvas && canvas.x >= 0 && canvas.y >= 0 && canvas.width <= 568 && canvas.height <= 320, `小屏战场画布须适配视口：${JSON.stringify(canvas)}`);
    assert.deepEqual(page.errors, []);
  } finally { await page.context().close(); }
});

test('手机版人物资料和白兵布阵标记主兵种与实际队数', { timeout: 180000 }, async () => {
  const page = await game.open('&flat&phone');
  try {
    await page.setViewportSize({ width: 812, height: 375 });
    await (await chooseRuler(page, '刘备')).click(); await waitPlayer(page);
    const [hero, regular, spear] = await page.evaluate(() => {
      const { g, G, debug } = window.__game;
      const [hero, regular, spear] = ['关羽', '吕范', '苏飞'].map(name => G.data().officers.find(o => o.name === name).id);
      Object.assign(g.officers[hero], { level: 6, soldiers: 1000 });
      const home = g.cities[g.factions[g.player].city];
      for (const city of g.cities) city.officers = city.officers.filter(id => id !== regular && id !== spear);
      home.officers.push(regular, spear);
      g.officers[regular].soldiers = g.officers[spear].soldiers = 0;
      debug.hud(); return [hero, regular, spear];
    });
    const row = id => page.locator(`.roster .off[data-id="${id}"]`);
    await page.locator('.citypanel header h2').click();
    assert.match(await row(regular).innerText(), /步兵/);
    assert.match(await row(spear).innerText(), /枪兵/);
    await row(regular).click();
    assert.equal(await page.locator('.ocard .main-troop').innerText(), '主兵种 · 步兵');
    assert.match(await page.locator('.ocard').innerText(), /可编入普通步兵/);
    await page.locator('.shade').getByRole('button', { name: '关闭', exact: true }).click();
    assert.match(await row(hero).innerText(), /枪兵/);
    await row(hero).click();
    assert.equal(await page.locator('.ocard .main-troop').innerText(), '主兵种 · 枪兵');
    await page.locator('.shade').getByRole('button', { name: '关闭', exact: true }).click();
    await page.evaluate(id => { void window.__game.debug.quickTactical(id, 1, 2); }, hero);
    await page.locator('.tq-main-troop').waitFor({ timeout: 60000 });
    assert.equal(await page.locator('.tq-main-troop').innerText(), '主兵种 枪兵 ×6');
    assert.match(await page.locator('.tq-kinds').innerText(), /重甲枪兵 ×3/);
    assert.match(await page.locator('.tq-kinds').innerText(), /普通枪兵 ×3/);
    for (const [width, height] of [[812, 375], [568, 320]]) {
      await page.setViewportSize({ width, height });
      for (const locator of [page.locator('.tq-main-troop'), page.locator('.tq-deploy')]) {
        const box = await locator.boundingBox();
        assert.ok(box && box.x >= 0 && box.y >= 0 && box.x + box.width <= width && box.y + box.height <= height, JSON.stringify(box));
      }
    }
    assert.deepEqual(page.errors, []);
  } finally { await page.context().close(); }
});

test('特色兵队布阵可辨识，转向素材缺失时仍能部署', { timeout: 180000 }, async () => {
  const missing = [];
  const page = await game.open('&flat&phone', { setup: async (context) => {
    await context.addInitScript(() => sessionStorage.setItem('haou-hd2d-scenario', 'builtin-sovereigns'));
    await context.route('**/troops/special-soldier-turn.png', (route) => {
      missing.push(route.request().url()); return missing.length === 1 ? route.abort() : route.continue();
    });
  } });
  try {
    await page.setViewportSize({ width: 812, height: 375 });
    await page.evaluate(() => {
      const { G, debug } = window.__game, hero = G.data().officers.find((o) => o.name === '高顺');
      Object.assign(hero, { level: 3, soldiers: 1000 });
      void debug.quickTactical(hero.id, 1, 2);
    });
    await page.locator('.tq-formation').waitFor({ timeout: 60000 });
    assert.match(await page.locator('.tq-kinds').innerText(), /重甲重盾兵 ×2/);
    assert.ok(missing.length > 0);
    assert.ok(await page.locator('.tk.special .sb[data-kind="盾"]').count() > 0);
    await page.evaluate(() => window.__game.debug.loadOfficerSprites([243]));
    assert.equal(missing.length, 2, '下一次需要该兵种时重新尝试加载转向素材');
    for (const [width, height] of [[812, 375], [568, 320]]) {
      await page.setViewportSize({ width, height });
      const layout = await page.evaluate(() => [...document.querySelectorAll('.tq-kinds span, .tq-deploy')].map((el) => {
        const r = el.getBoundingClientRect(); return { text: el.textContent, left: r.left, right: r.right, top: r.top, bottom: r.bottom };
      }));
      assert.ok(layout.every((r) => r.left >= 0 && r.right <= width && r.top >= 0 && r.bottom <= height), JSON.stringify(layout));
    }
    await page.setViewportSize({ width: 812, height: 375 });
    await page.waitForTimeout(450); // 等待布阵确认的防误触保护结束。
    await page.locator('.tq-deploy').click();
    await page.locator('.tq-start').waitFor({ timeout: 30000 });
    assert.deepEqual(page.errors, []);
  } finally { await page.context().close(); }
});

test('特色兵队侧面素材缺失时使用普通动作，稍后可重试', { timeout: 180000 }, async () => {
  const requests = [];
  const page = await game.open('&flat&phone', { setup: async (context) => {
    await context.addInitScript(() => sessionStorage.setItem('haou-hd2d-scenario', 'builtin-sovereigns'));
    await context.route('**/troops/unit-soldier-lightshield.png', (route) => {
      requests.push(route.request().url()); return requests.length === 1 ? route.abort() : route.continue();
    });
  } });
  try {
    await page.setViewportSize({ width: 812, height: 375 });
    await page.evaluate(() => {
      const { G, debug } = window.__game, hero = G.data().officers.find((o) => o.name === '高顺');
      Object.assign(hero, { level: 1, soldiers: 1000 });
      void debug.quickTactical(hero.id, 1, 2);
    });
    await page.locator('.tq-formation').waitFor({ timeout: 60000 });
    assert.match(await page.locator('.tq-kinds').innerText(), /普通盾兵 ×6/);
    const fallback = await page.evaluate(() => {
      let found = false;
      window.__game.tview.scene.traverse((mesh) => { if (/\/troops\/attacker-soldier(?:-v2)?\.png$/.test(mesh.material?.map?.image?.src ?? '')) found = true; });
      return found;
    });
    assert.equal(fallback, true);
    await page.evaluate(() => window.__game.debug.loadOfficerSprites([243]));
    assert.equal(requests.length, 2);
    assert.deepEqual(page.errors, []);
  } finally { await page.context().close(); }
});

test('手机版本编辑器可折叠管理区并保持编辑及状态可见', { timeout: 180000 }, async () => {
  const page = await game.open();
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(new URL('admin.html?mute', game.url).href); await page.waitForFunction(() => window.__admin);
    assert.equal(await page.locator('#version-settings').evaluate((node) => node.open), false);
    const box = await page.getByLabel('搜索武将').boundingBox();
    assert.ok(box && box.y + box.height <= 844, `手机首屏应可到达武将搜索：${JSON.stringify(box)}`);
    await page.getByText('版本管理与发布').click();
    assert.equal(await page.getByLabel('版本名称').isVisible(), true);
    await page.locator('#published').selectOption('builtin-sovereigns');
    await page.getByRole('button', { name: '载入为新草稿' }).click();
    await page.getByText('已载入新草稿').waitFor();
    await page.getByText('版本管理与发布').click();
    assert.equal(await page.getByText('已载入新草稿').isVisible(), true);
    assert.deepEqual(page.errors, []);
  } finally { await page.context().close(); }
});

test('手机横屏真实洪灾显示资源损失，并保留原规则事件提示', { timeout: 180000 }, async () => {
  const page = await game.open('&flat&phone', { setup: (context) => context.addInitScript(() => sessionStorage.setItem('haou-hd2d-scenario', 'builtin-sovereigns')) });
  try {
    await page.setViewportSize({ width: 812, height: 375 });
    const card = await chooseRuler(page, '公孙瓒'); await card.click(); await waitPlayer(page);
    const fire = (enhanced, defense, zero = false) => page.evaluate(({ enhanced, defense, zero }) => {
      const { g, G, io } = window.__game, city = g.cities[0];
      Object.assign(city, { disaster: defense, gold: 1000, rice: 1000, land: 1000, industry: 1000, pop: 1000 });
      if (zero) { Object.assign(city, { gold: 0, rice: 0, land: 0, industry: 0, pop: 0 }); for (const id of city.officers) g.officers[id].soldiers = 0; }
      g.enhancedDisasters = enhanced; g.seed = 7;
      const list = G.disaster(g, 'flood'); window.__disasterEvent = io.event({ type: 'disaster', kind: 'flood', list });
      return { entry: list.find(([id]) => id === 0), gold: city.gold, rice: city.rice, land: city.land, industry: city.industry, disaster: city.disaster };
    }, { enhanced, defense, zero });
    const show = async () => {
      const panel = page.locator('.panel.msg'); await panel.waitFor({ timeout: 30000 });
      await page.evaluate(() => { const m = document.querySelector('.panel.msg'); if (m.querySelector('.more')?.hidden) m.click(); });
      return panel;
    };
    const damaged = await fire(true, 0);
    assert.deepEqual([damaged.gold, damaged.rice, damaged.land, damaged.industry], [930, 430, 930, 680]);
    assert.deepEqual([damaged.entry[2].gold, damaged.entry[2].rice, damaged.entry[2].land, damaged.entry[2].industry], [70, 570, 70, 320]);
    let panel = await show(); assert.match(await panel.textContent(), /辽东.*金−70.*米−570.*土地−70.*产业−320/s);
    await panel.evaluate(async (el) => { for (const animation of el.getAnimations()) await animation.finished; });
    const checkLayout = async (width, height) => {
      await page.setViewportSize({ width, height });
      const box = await panel.boundingBox(); assert.ok(box && box.x >= 0 && box.y >= 0 && box.x + box.width <= width && box.y + box.height <= height, `灾害信息须完整显示：${JSON.stringify(box)}`);
      const details = await panel.evaluate((el) => {
        const p = el.querySelector('p'), range = document.createRange(); range.selectNodeContents(p.lastChild);
        const lines = [...range.getClientRects()], last = lines.at(-1), more = el.querySelector('.more').getBoundingClientRect();
        return { last: { right: last.right, bottom: last.bottom }, more: { left: more.left, top: more.top } };
      });
      assert.ok(details.last.right <= details.more.left || details.last.bottom <= details.more.top, `损失文字与继续提示不能重叠：${JSON.stringify(details)}`);
    };
    await checkLayout(812, 375); await checkLayout(568, 320);
    await panel.click(); await page.evaluate(() => window.__disasterEvent);
    const legacy = await fire(false, 99); assert.equal(legacy.entry[1], 0);
    assert.deepEqual([legacy.gold, legacy.rice, legacy.land, legacy.industry], [1000, 1000, 1000, 1000]);
    assert.ok(legacy.disaster < 99);
    panel = await show(); assert.match(await panel.textContent(), /辽东遭受洪水/);
    await panel.click(); await page.evaluate(() => window.__disasterEvent);
    const empty = await fire(true, 0, true); assert.ok(Object.values(empty.entry[2]).every((value) => value === 0));
    panel = await show(); assert.match(await panel.textContent(), /辽东遭受洪水，没有造成损失/);
    assert.doesNotMatch(await panel.textContent(), /防灾完备/);
    await panel.click(); await page.evaluate(() => window.__disasterEvent);
    await page.evaluate(() => {
      const { g, G, io } = window.__game, ids = G.data().rules.flood_cities;
      for (const id of ids) g.cities[id].faction = g.player;
      const losses = { gold: 699, rice: 5700, land: 699, industry: 319, pop: 2500, soldiers: 0, disaster: 15 };
      window.__disasterEvent = io.event({ type: 'disaster', kind: 'flood', list: ids.map((id) => [id, 0, losses]) });
    });
    panel = await show(); await panel.evaluate(async (el) => { for (const animation of el.getAnimations()) await animation.finished; });
    assert.match(await panel.textContent(), /辽东.*涪陵.*合计/s); await checkLayout(568, 320);
    await panel.click(); await page.evaluate(() => window.__disasterEvent);
    assert.deepEqual(page.errors, []);
  } finally { await page.context().close(); }
});

test('编辑器可启用或关闭君主被动，发布后玩家按所选设置运行', { timeout: 180000 }, async () => {
  const admin = await game.open();
  try {
    await admin.goto(new URL('admin.html?mute', game.url).href); await admin.waitForFunction(() => window.__admin);
    await admin.locator('#published').selectOption('builtin-sovereigns');
    await admin.getByRole('button', { name: '载入为新草稿' }).click(); await admin.getByText('已载入新草稿').waitFor();
    await admin.getByLabel('版本名称').fill('君主被动发布验证');
    const content = admin.locator('#content');
    assert.equal(await content.getByLabel('启用名将特色兵队').isChecked(), true);
    await content.getByLabel('启用名将特色兵队').uncheck();
    assert.equal(await admin.evaluate(() => window.__admin.draft.eliteTroops), undefined);
    await content.getByLabel('启用名将特色兵队').check();
    assert.equal(await content.getByLabel('平衡低级特色骑兵').isChecked(), true);
    await content.getByLabel('平衡低级特色骑兵').uncheck();
    assert.equal(await admin.evaluate(() => window.__admin.draft.balancedTroops), undefined);
    await content.getByLabel('平衡低级特色骑兵').check();
    await content.getByLabel('搜索武将').fill('田豫'); await content.getByRole('button', { name: /No\.254\s+田豫/ }).click();
    assert.equal(await content.getByRole('checkbox', { name: '北疆守御' }).isChecked(), true);
    assert.equal(await content.getByLabel('特色兵队', { exact: true }).inputValue(), 'lightcav');
    await content.getByLabel('特色兵队', { exact: true }).selectOption('shield');
    await content.getByLabel('特色队个人上限').fill('3');
    await content.getByRole('button', { name: '应用修改' }).click();
    assert.equal(await admin.evaluate(() => window.__admin.draft.specialTroops.find((entry) => entry.officer === 254).type), 'shield');
    assert.equal(await admin.evaluate(() => window.__admin.draft.specialTroops.find((entry) => entry.officer === 254).maxSquads), 3);
    await content.getByLabel('搜索武将').fill('公孙瓒');
    await content.getByRole('button', { name: /No\.\d+\s+公孙瓒/ }).click();
    await content.getByLabel('特色兵队', { exact: true }).selectOption('lightcav');
    await content.getByRole('button', { name: '应用修改' }).click();
    await content.getByLabel('搜索武将').fill('黄夫人'); await content.getByRole('button', { name: /No\.260\s+黄夫人/ }).click();
    assert.equal(await content.getByRole('checkbox', { name: '黄氏巧思' }).isChecked(), true);
    await content.getByAltText('立绘素材预览').evaluate((img) => img.decode());
    await content.getByLabel('搜索武将').fill('祝融夫人'); await content.getByRole('button', { name: /No\.261\s+祝融夫人/ }).click();
    assert.equal(await content.getByLabel('专属单挑技').inputValue(), 'zhurong');
    await content.getByAltText('立绘素材预览').evaluate((img) => img.decode());
    await content.getByAltText('动作素材预览').evaluate((img) => img.decode());
    await admin.getByRole('tab', { name: '新技能' }).click();
    await content.getByRole('button', { name: '北疆守御', exact: true }).click();
    assert.equal(await content.getByLabel('技能演出').inputValue(), 'tianyu');
    await content.getByLabel('技能演出').selectOption('qianzhao');
    await content.getByRole('button', { name: '应用修改' }).click();
    assert.equal(await admin.evaluate(() => window.__admin.draft.skills.find((s) => s.name === '北疆守御').visualEffect), 'qianzhao');
    await content.getByLabel('技能演出').selectOption('tianyu');
    await content.getByRole('button', { name: '应用修改' }).click();
    await admin.getByRole('tab', { name: '人物关系' }).click();
    assert.equal(await content.getByLabel('启用人物关系效果').isChecked(), true);
    await content.getByLabel('启用人物关系效果').uncheck();
    assert.equal(await admin.evaluate(() => window.__admin.draft.relationshipEffects), undefined);
    await content.getByLabel('启用人物关系效果').check();
    assert.equal(await admin.evaluate(() => window.__admin.draft.relationshipEffects), true);
    await admin.getByRole('tab', { name: '君主候选' }).click();
    await content.getByLabel('地图', { exact: true }).selectOption('expanded');
    await content.getByLabel('启用新版战场').check();
    const toggle = content.getByLabel('启用君主被动技能'); assert.equal(await toggle.isChecked(), true);
    await toggle.uncheck(); assert.equal(await admin.evaluate(() => window.__admin.draft.rulerPassives), undefined);
    await content.getByLabel('启用君主被动技能').check(); assert.equal(await admin.evaluate(() => window.__admin.draft.rulerPassives), true);
    await content.getByLabel('增强君主被动').check(); assert.equal(await admin.evaluate(() => window.__admin.draft.enhancedRulerPassives), true);
    assert.equal(await content.getByLabel('修正电脑补兵').isChecked(), true);
    await content.getByLabel('修正电脑补兵').uncheck(); assert.equal(await admin.evaluate(() => window.__admin.draft.fixedAiRecruitment), undefined);
    await content.getByLabel('修正电脑补兵').check(); assert.equal(await admin.evaluate(() => window.__admin.draft.fixedAiRecruitment), true);
    assert.equal(await content.getByLabel('增强灾害影响').isChecked(), true);
    await content.getByLabel('增强灾害影响').uncheck(); assert.equal(await admin.evaluate(() => window.__admin.draft.enhancedDisasters), undefined);
    await content.getByLabel('增强灾害影响').check(); assert.equal(await admin.evaluate(() => window.__admin.draft.enhancedDisasters), true);
    for (const [label, key] of [['优化电脑补兵优先级', 'smartAiReinforcement'], ['启用山贼海贼守城', 'cityRaids'], ['修正电脑诱纳概率', 'safeAiLure']]) {
      assert.equal(await content.getByLabel(label).isChecked(), true);
      await content.getByLabel(label).uncheck(); assert.equal(await admin.evaluate((k) => window.__admin.draft[k], key), undefined);
      await content.getByLabel(label).check(); assert.equal(await admin.evaluate((k) => window.__admin.draft[k], key), true);
    }
    assert.equal(await content.getByLabel('电脑战斗计入专属技能').isChecked(), true);
    await content.getByLabel('电脑战斗计入专属技能').uncheck();
    assert.equal(await admin.evaluate(() => window.__admin.draft.autoBattleSkills), undefined);
    await content.getByLabel('电脑战斗计入专属技能').check();
    assert.equal(await admin.evaluate(() => window.__admin.draft.autoBattleSkills), true);
    const opening = content.getByLabel('公孙瓒开局金币').locator('xpath=ancestor::form');
    await opening.getByLabel('公孙瓒开局金币').fill('800');
    await opening.getByLabel('步兵外观').selectOption('hillman');
    await opening.getByLabel('骑兵外观').selectOption('elephant');
    await opening.getByRole('button', { name: '应用开局资源' }).click();
    assert.equal(await admin.evaluate(() => window.__admin.draft.factions[0].opening.gold), 800);
    assert.deepEqual(await admin.evaluate(() => window.__admin.draft.factions[0].troops), { soldier: 'hillman', cavalry: 'elephant' });
    await admin.getByLabel('管理员令牌').fill(token); await admin.getByRole('button', { name: '发布新版本' }).click();
    await admin.getByText(/已发布“君主被动发布验证”/).waitFor();
    const id = await admin.evaluate(() => window.__admin.lastPublished);
    const player = await game.open('&flat', { setup: (context) => context.addInitScript((version) => sessionStorage.setItem('haou-hd2d-scenario', version), id) });
    try {
      const result = await player.evaluate(() => {
        const { G } = window.__game, g = G.newGame(7, 1, 2);
        return [G.data().rulerPassives, G.data().officers[254].name, G.rulerPassive(g, 7).name, G.data().fixedAiRecruitment, g.cities[0].gold, g.enhancedDisasters, g.smartAiReinforcement, g.cityRaids, g.relationshipEffects, g.autoBattleSkills, g.eliteTroops, g.safeAiLure, g.balancedTroops, G.data().officers[254].troopType, G.data().officers[254].troopLimit];
      });
      assert.deepEqual(result, [true, '田豫', '白马备战', true, 800, true, true, true, true, true, true, true, true, 'shield', 3]); assert.deepEqual(player.errors, []);
      assert.deepEqual(await player.evaluate(() => window.__game.G.data().factions[7].troops), { soldier: 'hillman', cavalry: 'elephant' });
      const mainSprites = await player.evaluate(async () => {
        const { G } = window.__game, g = G.newGame(7, 1, 2);
        const { Tactical } = await import('./src/core/tactical.js');
        const { visualTroop } = await import('./src/core/troop-looks.js');
        const { SPECIAL_TROOPS } = await import('./src/core/troop-specialties.js');
        const ruler = g.factions[7].ruler, picked = [ruler, 254];
        return picked.map(id => {
          Object.assign(g.officers[id], { level: 6, soldiers: 1000 });
          const b = new Tactical(g, id, g.factions[4].ruler, 2, () => 0, { human: 'a', factions: { a: 7, d: 4 } });
          b.deploy();
          const main = b.units.filter(u => u.side === 'a' && u.primary);
          return {
            count: main.length,
            looks: [...new Set(main.map(u => visualTroop(b, u, 'attacker')))],
            source: [...new Set(main.map(u => Object.keys(SPECIAL_TROOPS).find(type => SPECIAL_TROOPS[type].sprite === u.special)))],
          };
        });
      });
      assert.equal(mainSprites[0].count, 6);
      assert.deepEqual(mainSprites[0].source, ['lightcav']);
      assert.deepEqual(mainSprites[0].looks, ['regional-cavalry-elephant']);
      assert.equal(mainSprites[1].count, 6);
      assert.deepEqual(mainSprites[1].source, ['shield', 'lightshield']);
      assert.deepEqual(mainSprites[1].looks, ['special-soldier', 'unit-soldier-lightshield']);
    } finally { await player.context().close(); }
    await admin.getByRole('tab', { name: '人物关系' }).click();
    await content.getByLabel('启用人物关系效果').uncheck();
    await admin.getByRole('tab', { name: '君主候选' }).click();
    await content.getByLabel('电脑战斗计入专属技能').uncheck();
    await admin.getByRole('tab', { name: '人物与登场' }).click();
    await content.getByLabel('启用名将特色兵队').uncheck();
    await admin.getByLabel('版本名称').fill('关闭新玩法验证');
    await admin.getByLabel('管理员令牌').fill(token); await admin.getByRole('button', { name: '发布新版本' }).click();
    await admin.getByText(/已发布“关闭新玩法验证”/).waitFor();
    const disabledId = await admin.evaluate(() => window.__admin.lastPublished);
    const disabledPlayer = await game.open('&flat', { setup: (context) => context.addInitScript((version) => sessionStorage.setItem('haou-hd2d-scenario', version), disabledId) });
    try {
      assert.deepEqual(await disabledPlayer.evaluate(() => {
        const { G } = window.__game, g = G.newGame(7, 1, 2);
        return [G.data().relationshipEffects, G.data().autoBattleSkills, G.data().eliteTroops, g.relationshipEffects, g.autoBattleSkills, g.eliteTroops];
      }), [false, false, false, undefined, undefined, undefined]);
      assert.deepEqual(disabledPlayer.errors, []);
    } finally { await disabledPlayer.context().close(); }
    assert.deepEqual(admin.errors, []);
  } finally { await admin.context().close(); }
});
