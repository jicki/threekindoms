import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newCampaign, startGame } from './game.mjs';

const scenario = 'builtin-sovereigns-expanded-map';
const keys = ['regional-soldier-hillman', 'regional-cavalry-elephant', 'regional-soldier-ashigaru', 'regional-cavalry-steppe'];

test('手机白兵主辅队加载四套地区外观和正背动作，缺图时轻骑主队回到原动作', { timeout: 90000 }, async () => {
  const game = await startGame({ width: 844, height: 390, touch: true, scenario });
  try {
    for (const [human, broken] of [['a', false], ['d', false], ['a', true]]) {
      const page = await game.open('&flat', { setup: async (ctx) => {
        if (broken) {
          await ctx.route('**/regional-cavalry-elephant.png', (route) => route.abort('failed'));
          await ctx.route('**/regional-soldier-hillman-turn.png', (route) => route.abort('failed'));
        }
      } });
      try {
        await newCampaign(page);
        const seen = await page.evaluate(async (human) => {
          const { G, debug, tview } = window.__game;
          const { Tactical } = await import('./src/core/tactical.js');
          const { SPECIAL_TROOPS } = await import('./src/core/troop-specialties.js');
          const { interfaceScale } = await import('./src/ui-scale.js');
          const g = G.newGame(7, 1, 9), data = G.data(), a = g.factions[7].ruler, d = g.factions[8].ruler;
          g.eliteTroops = true;
          data.officers[a].troopType = 'lightcav';
          data.officers[d].troopType = 'infantry';
          for (const id of [a, d]) Object.assign(g.officers[id], { soldiers: 1000, level: 6, war: 90 });
          const make = () => {
            const b = new Tactical(g, a, d, 2, () => 0, { human, factions: { a: 7, d: 8 } });
            b.deploy();
            return b;
          };
          const snapshot = units => units.map(u => [u.side, u.kind, u.idx, u.x, u.y, u.hp, u.special, u.primary]);
          const baseline = snapshot(make().units);
          data.factions[7].troops = { soldier: 'hillman', cavalry: 'elephant' };
          data.factions[8].troops = { soldier: 'ashigaru', cavalry: 'steppe' };
          const battle = make(), looks = human === 'a' ? { a: 'attacker', d: 'defender' } : { a: 'defender', d: 'attacker' };
          const actual = snapshot(battle.units);
          battle.side[human].fx.morale = 2;
          tview.setPlace({ month: 2, city: 12 }); await tview.ready(); tview.setSpeed(4);
          document.body.dataset.screen = 'war'; debug.show('tview');
          await debug.loadOfficerSprites([a, d], g, battle, looks);
          tview.build(battle, looks);
          const textures = new Set();
          tview.scene.traverse(o => {
            const tex = o.material?.map;
            if (tex) textures.add(tex.name || tex.image?.src);
          });
          const turns = [], selected = [];
          for (const side of ['a', 'd']) {
            for (const kind of ['inf', 'cav']) {
              const u = battle.units.find(u => u.side === side && u.kind === kind);
              selected.push(u.special ?? null);
              const step = u.y > 0 ? -1 : 1;
              await tview.play({ type: 'move', u, from: [u.x, u.y], to: [u.x, u.y + step] }, {});
              await tview.settle();
              const names = [];
              tview.scene.traverse(o => { if (o.visible && o.material?.map?.name?.endsWith('-turn')) names.push(o.material.map.name); });
              turns.push([...new Set(names)]);
            }
          }
          document.body.classList.add('tq-detail');
          const tag = document.querySelector('.tk.attacker.inf'), bar = tag.querySelector('.sb'), badge = tag.querySelector('.fxs b');
          const metric = () => {
            const { x, y, width, height } = tag.getBoundingClientRect();
            return {
              anchor: [x + width / 2, y + height / 2], strength: bar.getBoundingClientRect().width,
              kind: getComputedStyle(bar, '::before').content, men: bar.dataset.n, badge: badge.getBoundingClientRect().width,
            };
          };
          const sizes = [metric()];
          interfaceScale.cycleLabels(); sizes.push(metric());
          interfaceScale.cycleLabels(); sizes.push(metric());
          return { baseline, actual, textures: [...textures].filter(Boolean), turns, sizes, selected,
            sourceSprites: [SPECIAL_TROOPS.lightcav.sprite, SPECIAL_TROOPS.infantry.sprite] };
        }, human);
        assert.deepEqual(seen.actual, seen.baseline);
        assert.deepEqual(seen.selected, [null, seen.sourceSprites[0], seen.sourceSprites[1], null]);
        for (const [i, base] of keys.entries()) {
          const key = (i < 2) === (human === 'a') ? base : `${base}-red`;
          assert.equal(seen.textures.includes(key), !broken || i !== 1, key);
          const hasTurn = seen.turns[i].includes(`${key}-turn`);
          assert.equal(hasTurn, !broken || i > 1, `转向 ${key}`);
        }
        const loadedFallback = seen.textures.some(url => url.endsWith(`/${seen.sourceSprites[0]}.png`));
        assert.equal(loadedFallback, broken, '只在地区侧面图缺失时使用轻骑原动作');
        assert.deepEqual(seen.sizes.map(s => Math.round(100 * s.strength / seen.sizes[0].strength)), [100, 118, 85]);
        for (const s of seen.sizes) assert.ok(s.anchor.every((v, i) => Math.abs(v - seen.sizes[0].anchor[i]) < 0.5),
          `兵种标签偏离原锚点：${seen.sizes[0].anchor} → ${s.anchor}`);
        assert.ok(seen.sizes[1].badge > seen.sizes[0].badge && seen.sizes[0].badge > seen.sizes[2].badge);
        assert.ok(seen.sizes.every(s => s.kind === '"步"' && s.men === '100'));
        assert.deepEqual(page.errors, []);
      } finally { await page.context().close(); }
    }
  } finally { await game.close(); }
});
