// 扩展势力可为普通兵队选用现有素材。专属兵种的动作、属性和标记仍由本兵种决定。
export const TROOP_LOOKS = {
  soldier: {
    spear: ['枪阵', 'unit-soldier-spear'], heavyspear: ['重甲枪阵', 'unit-soldier-heavyspear'],
    hillman: ['山岳蛮兵', 'regional-soldier-hillman'], ashigaru: ['日本足轻', 'regional-soldier-ashigaru'],
  },
  cavalry: {
    lightcav: ['轻甲骑队', 'special-cavalry'], heavycav: ['重甲骑队', 'unit-cavalry-heavy'],
    steppe: ['匈奴铁骑', 'regional-cavalry-steppe'], elephant: ['南蛮战象', 'regional-cavalry-elephant'],
  },
};

export const isRegionalTroop = (key) => key?.startsWith('regional-');
export const regionalTroopScale = (key) => key?.includes('-elephant') ? 1.26 : key?.includes('-hillman') ? 0.87 : 1;

export function visualTroop(battle, unit, look) {
  if (unit.special) return unit.special;
  const prefs = battle.side[unit.side]?.troopLooks;
  const kind = { inf: 'soldier', cav: 'cavalry' }[unit.kind];
  const key = TROOP_LOOKS[kind]?.[prefs?.[kind]]?.[1] ?? null;
  return isRegionalTroop(key) && look === 'defender' ? `${key}-red` : key;
}
