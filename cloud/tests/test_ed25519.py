"""T-004 纯标准库 Ed25519 单元测试：RFC 8032 官方测试向量 + 篡改失败（R-16）。

向量取自 RFC 8032 §7.1（TEST 1 / TEST 2 / TEST 3），hex 值逐字节抄录。
"""
from __future__ import annotations

import unittest

from cloud.ed25519 import publickey, sign, verify

VECTORS = [
    {
        "seed": "9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60",
        "pub": "d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a",
        "msg": "",
        "sig": (
            "e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e06522490155"
            "5fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b"
        ),
    },
    {
        "seed": "4ccd089b28ff96da9db6c346ec114e0f5b8a319f35aba624da8cf6ed4fb8a6fb",
        "pub": "3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c",
        "msg": "72",
        "sig": (
            "92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da"
            "085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00"
        ),
    },
    {
        "seed": "c5aa8df43f9f837bedb7442f31dcb7b166d38535076f094b85ce3a2e0b4458f7",
        "pub": "fc51cd8e6218a1a38da47ed00230f0580816ed13ba3303ac5deb911548908025",
        "msg": "af82",
        "sig": (
            "6291d657deec24024827e69c3abe01a30ce548a284743a445e3680d7db5ac3ac"
            "18ff9b538d16f290ae67f760984dc6594a7c15e9716ed28dc027beceea1ec40a"
        ),
    },
]


class Ed25519Vectors(unittest.TestCase):
    def test_rfc8032_official_vectors(self):
        """RFC 8032 三组官方测试向量签名验签"""
        for i, v in enumerate(VECTORS, 1):
            seed = bytes.fromhex(v["seed"])
            msg = bytes.fromhex(v["msg"]) if v["msg"] else b""
            pub = publickey(seed)
            self.assertEqual(pub.hex(), v["pub"], f"TEST {i} 公钥推导不符")
            sig = sign(seed, msg)
            self.assertEqual(sig.hex(), v["sig"], f"TEST {i} 签名与官方向量不符")
            self.assertTrue(verify(pub, msg, sig), f"TEST {i} 自签自验失败")
            # 官方公钥 + 官方签名直接验签（与 @noble/ed25519 跨实现一致）
            self.assertTrue(
                verify(bytes.fromhex(v["pub"]), msg, bytes.fromhex(v["sig"])),
                f"TEST {i} 官方签名验签失败",
            )

    def test_tampered_signature_fails(self):
        """篡改 1 字节签名必失败"""
        seed = bytes.fromhex(VECTORS[2]["seed"])
        pub = publickey(seed)
        msg = b"adapter-payload-digest"
        sig = bytearray(sign(seed, msg))
        self.assertEqual(len(sig), 64)
        self.assertTrue(verify(pub, msg, bytes(sig)))
        # R 段与 S 段各位置翻转 1 字节均拒绝
        for pos in (0, 17, 31, 32, 48, 63):
            bad = bytearray(sig)
            bad[pos] ^= 0x01
            self.assertFalse(verify(pub, msg, bytes(bad)), f"篡改字节 {pos} 未被拒绝")
        # 篡改消息 / 长度不足 / 非曲线点公钥 一律拒绝
        self.assertFalse(verify(pub, msg + b"x", bytes(sig)))
        self.assertFalse(verify(pub, msg, bytes(sig[:63])))
        self.assertFalse(verify(b"\x01" * 32, msg, bytes(sig)))

    def test_deterministic_signature(self):
        """同 seed 同消息签名确定性一致（rollback-adapters 重签依赖该性质）"""
        seed = bytes.fromhex(VECTORS[1]["seed"])
        msg = b"same-message"
        self.assertEqual(sign(seed, msg), sign(seed, msg))


if __name__ == "__main__":
    unittest.main()
