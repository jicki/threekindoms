// 只接受项目的正式版本号。接口返回的链接不进入 shell 或游戏页面。
const REPOSITORY = 'jicki/threekindoms';
const RELEASES = `https://github.com/${REPOSITORY}/releases`;
const RELEASE_API = `https://api.github.com/repos/${REPOSITORY}/releases?per_page=25`;
const versionParts = (value) => /^v?(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/.exec(value ?? '')?.slice(1).map(Number);
const formal = (release) => release?.draft === false && release.prerelease === false && versionParts(release.tag_name);

function checkRelease(current, release) {
  const a = versionParts(current), b = formal(release);
  if (!a || !b) throw new Error('正式版本信息无效');
  const index = b.findIndex((n, i) => n !== a[i]);
  return { current: a.join('.'), latest: b.join('.'), newer: index >= 0 && b[index] > a[index] };
}

function latestDesktopRelease(current, releases) {
  if (!Array.isArray(releases)) throw new Error('正式版本列表无效');
  // 素材包单独发布。即使素材包排在首位，也继续找最新的桌面版本。
  const latest = releases.filter(formal).reduce((best, release) =>
    !best || checkRelease(best.tag_name, release).newer ? release : best, null);
  return checkRelease(current, latest);
}

module.exports = { checkRelease, latestDesktopRelease, RELEASE_API, RELEASES };
