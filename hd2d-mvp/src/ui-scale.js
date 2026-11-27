import { TOUCH_BATTLE } from './phone.js';

const SIZES = { standard: '标准', medium: '中', large: '大', small: '小' };
const LABELS = { standard: 1, large: 1.18, small: 0.85 };
const NAMES = { standard: '标准', large: '大', small: '小' };
const read = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
const write = (key, value) => { try { localStorage.setItem(key, value); } catch { /* 界面设置仍可在当前页面使用 */ } };
const next = (obj, current) => { const keys = Object.keys(obj); return keys[(keys.indexOf(current) + 1) % keys.length]; };
const saved = (key, choices) => { const value = read(key); return Object.hasOwn(choices, value) ? value : 'standard'; };
let ui = saved('hd2d-ui-size', SIZES), labels = saved('hd2d-map-label-size', LABELS);

function wanted(width, height) {
  const standard = Math.max(1, Math.min(1.3, Math.floor(Math.min(width / 1450, height / 850) * 20) / 20));
  return { small: 1, standard, medium: Math.max(1.15, standard + 0.1), large: Math.max(1.25, standard + 0.2) }[ui];
}
function sizeFor(width, height) {
  const cap = Math.max(1, Math.floor(Math.min(width / 1180, height / 710) * 20) / 20);
  return TOUCH_BATTLE ? 1 : Math.min(cap, wanted(width, height));
}
const percent = (scale) => `${Math.round(scale * 100)}%`;
export const interfaceScale = {
  get value() { return sizeFor(innerWidth, innerHeight); },
  refresh() {
    document.documentElement.style.setProperty('--interface-scale', this.value);
    document.documentElement.style.setProperty('--map-label-scale', LABELS[labels]);
  },
  get title() {
    const actual = percent(this.value);
    const full = percent(sizeFor(Math.max(innerWidth, screen.availWidth), Math.max(innerHeight, screen.availHeight)));
    return `界面大小 ${SIZES[ui]} ${actual}${full === actual ? '' : `（全屏 ${full}）`}`;
  },
  get labels() { return `地图标签 ${NAMES[labels]}`; },
  cycle() { ui = next(SIZES, ui); write('hd2d-ui-size', ui); this.refresh(); },
  cycleLabels() { labels = next(LABELS, labels); write('hd2d-map-label-size', labels); this.refresh(); },
};
export const mapLabelScale = () => LABELS[labels];
