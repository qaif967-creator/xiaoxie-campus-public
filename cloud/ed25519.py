"""纯标准库 RFC 8032 Ed25519（T-004 / R-16，零第三方依赖）。

只用 hashlib.sha512 实现 sign / verify / publickey，供云端适配包入库验签与
管理员工具离线签名共用（PRD 05 §4.3.2：绝不 pip 安装加密包、不改根 requirements.txt）。
签名/验签消息均为 32 字节原始摘要（bytes.fromhex(sha256)），签名输出 64 字节。
"""

from __future__ import annotations

import hashlib

_P = 2**255 - 19
_L = 2**252 + 27742317777372353535851937790883648493
_D = -121665 * pow(121666, _P - 2, _P) % _P
_I = pow(2, (_P - 1) // 4, _P)
_IDENT = (0, 1, 1, 0)


def _inv(x: int) -> int:
    return pow(x, _P - 2, _P)


def _xrecover(y: int) -> int:
    xx = (y * y - 1) * _inv(_D * y * y + 1)
    x = pow(xx, (_P + 3) // 8, _P)
    if (x * x - xx) % _P != 0:
        x = x * _I % _P
    if (x * x - xx) % _P != 0:
        raise ValueError("point not on curve")
    if x % 2 != 0:
        x = _P - x
    return x


_By = 4 * _inv(5) % _P
_Bx = _xrecover(_By)
_B = (_Bx % _P, _By % _P, 1, (_Bx * _By) % _P)


def _add(p1: tuple, p2: tuple) -> tuple:
    x1, y1, z1, t1 = p1
    x2, y2, z2, t2 = p2
    a = (y1 - x1) * (y2 - x2) % _P
    b = (y1 + x1) * (y2 + x2) % _P
    c = 2 * _D * t1 * t2 % _P
    dd = 2 * z1 * z2 % _P
    e = b - a
    f = dd - c
    g = dd + c
    h = b + a
    return (e * f % _P, g * h % _P, f * g % _P, e * h % _P)


def _mult(p: tuple, e: int) -> tuple:
    q = _IDENT
    while e > 0:
        if e & 1:
            q = _add(q, p)
        p = _add(p, p)
        e >>= 1
    return q


def _compress(p: tuple) -> bytes:
    x, y, z, _t = p
    zi = _inv(z)
    x = x * zi % _P
    y = y * zi % _P
    return int.to_bytes(y | ((x & 1) << 255), 32, "little")


def _decompress(s: bytes) -> tuple | None:
    if len(s) != 32:
        return None
    y = int.from_bytes(s, "little")
    sign = y >> 255
    y &= (1 << 255) - 1
    if y >= _P:
        return None
    x = _xrecover(y)
    if x & 1 != sign:
        x = _P - x
    p = (x, y, 1, x * y % _P)
    if not _on_curve(p):
        return None
    return p


def _on_curve(p: tuple) -> bool:
    x, y, z, t = p
    return (
        z % _P != 0
        and (y * y - x * x - z * z - _D * t * t) % _P == 0
        and x * y % _P == z * t % _P
    )


def _equal(p1: tuple, p2: tuple) -> bool:
    x1, y1, z1, _t1 = p1
    x2, y2, z2, _t2 = p2
    return (x1 * z2 - x2 * z1) % _P == 0 and (y1 * z2 - y2 * z1) % _P == 0


def _secret_expand(seed: bytes) -> tuple[int, bytes]:
    if len(seed) != 32:
        raise ValueError("seed 必须为 32 字节")
    h = hashlib.sha512(seed).digest()
    a = int.from_bytes(h[:32], "little")
    a &= (1 << 254) - 8
    a |= 1 << 254
    return a, h[32:]


def publickey(seed: bytes) -> bytes:
    """由 32 字节种子推导 32 字节公钥。"""
    a, _prefix = _secret_expand(seed)
    return _compress(_mult(_B, a))


def sign(seed: bytes, msg: bytes) -> bytes:
    """Ed25519 签名：返回 64 字节签名（R + S）。"""
    a, prefix = _secret_expand(seed)
    a_pub = _compress(_mult(_B, a))
    r = int.from_bytes(hashlib.sha512(prefix + msg).digest(), "little") % _L
    r_enc = _compress(_mult(_B, r))
    h = int.from_bytes(
        hashlib.sha512(r_enc + a_pub + msg).digest(), "little"
    ) % _L
    s = (r + h * a) % _L
    return r_enc + int.to_bytes(s, 32, "little")


def verify(pub: bytes, msg: bytes, sig: bytes) -> bool:
    """Ed25519 验签：公钥/签名长度或曲线点非法、S 超界、等式不成立均返回 False。"""
    if len(pub) != 32 or len(sig) != 64:
        return False
    a_point = _decompress(pub)
    if a_point is None:
        return False
    r_point = _decompress(sig[:32])
    if r_point is None:
        return False
    s = int.from_bytes(sig[32:], "little")
    if s >= _L:
        return False
    h = int.from_bytes(
        hashlib.sha512(sig[:32] + pub + msg).digest(), "little"
    ) % _L
    left = _mult(_B, s)
    right = _add(r_point, _mult(a_point, h))
    return _equal(left, right)
