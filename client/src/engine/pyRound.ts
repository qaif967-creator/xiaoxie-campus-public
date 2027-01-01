/**
 * Python round 半偶舍入精确复刻（T-012 / R-24，PRD 05 §7.2.1）。
 *
 * 用 DataView 取 IEEE754 二进制位 + BigInt 整数运算实现 round-half-to-even，
 * 绝不靠 Math.round(x*100)/100（那是半上舍入且浮点乘法有误差）。
 * 与 Python round(x, n) 对有限浮点逐值一致（黄金基准 rounding_cases 严格比对）。
 */

/** 取 double 的精确有理数表示 sign * mantissa * 2^exp。 */
function decompose(x: number): { sign: bigint; mant: bigint; exp: number } {
  const buf = new DataView(new ArrayBuffer(8));
  buf.setFloat64(0, x);
  const hi = buf.getUint32(0);
  const lo = buf.getUint32(4);
  const sign = hi >>> 31 ? -1n : 1n;
  const biasedExp = (hi >>> 20) & 0x7ff;
  let mant = (BigInt(hi & 0xfffff) << 32n) | BigInt(lo);
  let exp: number;
  if (biasedExp === 0) {
    exp = -1074; // 次正规数
  } else {
    mant |= 1n << 52n; // 隐含前导 1
    exp = biasedExp - 1075;
  }
  return { sign, mant, exp };
}

/** Python round(x, n)：半偶舍入到 n 位小数，返回最接近的 double。 */
export function pyRound(x: number, n = 0): number {
  if (Number.isNaN(x) || !Number.isFinite(x)) return x;
  if (x === 0) return 0;
  const { sign, mant, exp } = decompose(x);
  // value = sign * mant * 2^exp；构造 num/den = |value| * 10^n
  let num = mant;
  let den = 1n;
  if (exp >= 0) num <<= BigInt(exp);
  else den <<= BigInt(-exp);
  const p = BigInt(n);
  if (p >= 0n) num *= 10n ** p;
  else den *= 10n ** -p;
  // num/den 半偶舍入到整数
  const q = num / den;
  const r = num % den;
  const twice = r * 2n;
  let rounded = q;
  if (twice > den || (twice === den && q % 2n === 1n)) rounded = q + 1n;
  // 还原 sign * rounded / 10^n
  const signed = sign * rounded;
  let result: number;
  if (p >= 0n) {
    result = Number(signed) / Number(10n ** p);
  } else {
    result = Number(signed * 10n ** -p);
  }
  return result === 0 ? 0 : result; // 归一 -0
}

export const round1 = (x: number): number => pyRound(x, 1);
export const round2 = (x: number): number => pyRound(x, 2);

/** Python f"{score:g}" 等价：Number(score.toPrecision(12)) 去尾零字符串。 */
export function formatPyScoreG(score: number): string {
  return String(Number(score.toPrecision(12)));
}