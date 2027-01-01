// The letter a Chinese character begins with when it is typed: 会议纪要 is hyjy. The system knows how to sort by pinyin; between
// which two of these a character comes says its letter. No character begins with i, u or v.
const FIRST = '阿八嚓哒妸发旮哈讥咔垃妈拏噢妑七呥仨他哇夕丫匝', LETTERS = 'abcdefghjklmnopqrstwxyz';
/** Characters with more than one reading, where the other begins with another letter: both find it. */
const ALSO: Record<string, string> = {
  会: 'k', 行: 'h', 重: 'zc', 长: 'cz', 乐: 'ly', 单: 'ds', 曾: 'cz', 调: 'td', 参: 'cs', 藏: 'cz', 传: 'cz', 弹: 'dt', 给: 'gj', 率: 'ls', 强: 'qj', 省: 'sx', 石: 'sd', 宿: 'sx', 提: 'td', 系: 'xj', 校: 'xj', 种: 'zc', 解: 'jx', 车: 'cj',
  否: 'fp', 降: 'jx', 区: 'qo', 厦: 'sx', 尾: 'wy', 吓: 'xh', 恶: 'ew', 盛: 'sc', 奇: 'qj', 识: 'sz', 折: 'zs', 朝: 'cz', 便: 'bp', 秘: 'mb', 南: 'n', 粘: 'zn', 扁: 'bp', 泊: 'bp', 暴: 'bp', 差: 'c', 臭: 'cx', 畜: 'cx', 度: 'd', 沓: 'td', 缉: 'jq', 贾: 'jg', 见: 'jx', 殷: 'y', 卡: 'kq', 咖: 'kg', 壳: 'kq', 轧: 'yzg', 俞: 'ys', 查: 'cz', 翟: 'zd', 仇: 'cq', 叶: 'yx',
};
const collator = new Intl.Collator('zh-u-co-pinyin'), known = new Map<string, string>();
const HAN = /\p{Script=Han}/u;
export const isHan = (c: string) => HAN.test(c);
/** All letters it may be typed by, the usual one first; '' for what is no such character. */
export function letters(c: string): string {
  const had = known.get(c);
  if (had !== undefined) return had;
  let found = '';
  if (isHan(c)) {
    let low = 0, high = FIRST.length - 1;
    while (low < high) { const mid = (low + high + 1) >> 1; if (collator.compare(FIRST[mid], c) <= 0) low = mid; else high = mid - 1; }
    found = [...new Set(LETTERS[low] + (ALSO[c] ?? ''))].join('');
  }
  if (known.size > 8000) known.clear();
  known.set(c, found);
  return found;
}
