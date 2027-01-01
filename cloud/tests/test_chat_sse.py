"""T-003 云端模型网关 SSE 中继集成测试（httpx.MockTransport mock 上游 OpenAI 兼容 SSE，R-09）。

断言请求模型 URL 为测试 mock 地址，CAMPUS_MODEL_API_KEY 在测试环境使用 test-dummy-key（07 第 1 节）。
"""
from __future__ import annotations

import asyncio
import json
import tempfile
import unittest
from datetime import timedelta
from pathlib import Path
from unittest import mock

import httpx
from fastapi.testclient import TestClient

from cloud import model_gateway
from cloud import quota as quota_mod
from cloud.auth import make_turn_token
from cloud.config import load_settings
from cloud.db import init_db
from cloud.main import create_app
from cloud.quota import usage_date_str, utc8_now

ADMIN_TOKEN = "t003" + "x" * 36
MODEL_BASE_URL = "http://127.0.0.1:9/compatible-mode/v1"


def _upstream_sse(chunks: list) -> httpx.Response:
    """把上游 OpenAI chunk 列表编码成 SSE 字节响应（按 7 字节切块模拟网络分包，劈开汉字 UTF-8）。"""
    lines = []
    for chunk in chunks:
        lines.append("data: " + json.dumps(chunk, ensure_ascii=False) + "\n\n")
    lines.append("data: [DONE]\n\n")
    body = "".join(lines).encode("utf-8")
    pieces = [body[i:i + 7] for i in range(0, len(body), 7)]

    async def gen():
        for piece in pieces:
            yield piece

    return httpx.Response(
        200,
        headers={"content-type": "text/event-stream; charset=utf-8"},
        content=gen(),
    )


def _text_chunks(text_pieces: list, finish: str = "stop", usage: dict | None = None) -> list:
    chunks = [{"choices": [{"delta": {"content": p}}]} for p in text_pieces]
    chunks.append({"choices": [{"delta": {}, "finish_reason": finish}]})
    if usage:
        chunks.append({"usage": usage, "choices": []})
    return chunks


TOOL_CALL_CHUNKS = [
    {"choices": [{"delta": {"content": "我先查一下你的成绩。"}}]},
    {"choices": [{"delta": {"tool_calls": [
        {"index": 0, "id": "tc1", "type": "function",
         "function": {"name": "get_grades", "arguments": ""}}]}}]},
    {"choices": [{"delta": {"tool_calls": [
        {"index": 0, "function": {"arguments": "{\"only_failed\": false}"}}]}}]},
    {"choices": [{"delta": {}, "finish_reason": "tool_calls"}]},
]


def _tool_result_item(round_index: int = 1, tool_call_id: str = "tc1", name: str = "get_grades") -> dict:
    return {
        "tool_call_id": tool_call_id,
        "name": name,
        "round_index": round_index,
        "arguments": {"only_failed": False},
        "ok": True,
        "data": {
            "items": [{"course_name": "高等数学", "score": "88"}],
            "total_count": 1,
            "truncated": False,
            "data_as_of": "2026-01-01T10:00:00",
        },
        "source_layer": "personal_local",
        "data_as_of": "2026-01-01T10:00:00",
    }


class _GatewayMixin:
    """SSE 测试公共工具（不含测试方法，避免重复收集）。"""

    def mock_upstream(self, responder) -> None:
        captured = self.captured_requests

        async def handler(request: httpx.Request) -> httpx.Response:
            captured.append({
                "url": str(request.url),
                "auth": request.headers.get("authorization"),
                "body": json.loads(request.content.decode("utf-8")),
            })
            result = responder(request)
            if asyncio.iscoroutine(result):
                result = await result
            return result

        transport = httpx.MockTransport(handler)
        patcher = mock.patch.object(
            model_gateway,
            "get_client",
            lambda settings: httpx.AsyncClient(
                transport=transport, timeout=httpx.Timeout(120.0, connect=10.0)
            ),
        )
        patcher.start()
        self.addCleanup(patcher.stop)

    def headers(self) -> dict:
        return {"Authorization": f"Bearer {self.device_token}"}

    def body(self, **kw) -> dict:
        payload = {
            "conversation_id": "conv-t003-a",
            "turn_id": "turn-t003-1",
            "messages": [{"role": "user", "content": "我现在还差多少学分毕业？"}],
            "client_context": {
                "app_version": "1.0.0",
                "platform": "android",
                "public_kb_version": 0,
                "student_summary": None,
                "now_iso": "2026-12-28T10:00:00",
                "is_offline_cache": False,
            },
            "tool_results": [],
            "stream": True,
            "turn_token": None,
        }
        payload.update(kw)
        return payload

    def stream_events(self, payload: dict) -> list:
        events = []
        with self.client.stream(
            "POST", "/api/v1/agent/chat", json=payload, headers=self.headers()
        ) as resp:
            self.assertEqual(resp.status_code, 200, resp.read().decode("utf-8"))
            self.assertIn("text/event-stream", resp.headers.get("content-type", ""))
            event_type = None
            for raw in resp.iter_lines():
                line = raw.rstrip("\r")
                if not line.strip():
                    continue
                if line.startswith(":"):
                    events.append((":ping", None))
                    continue
                if line.startswith("event:"):
                    event_type = line[6:].strip()
                    continue
                if line.startswith("data:"):
                    events.append((event_type, json.loads(line[5:].strip())))
        return events

    def quota_used(self) -> int:
        r = self.client.get("/api/v1/auth/status", headers=self.headers())
        return r.json()["quota_used_today"]

    def types(self, events: list) -> list:
        return [t for t, _ in events if t != ":ping"]


class ChatSseTests(_GatewayMixin, unittest.TestCase):
    def setUp(self):
        quota_mod.reset_turn_dedup()
        model_gateway.BREAKER.reset()
        model_gateway.CHAT_RATE_LIMITER = model_gateway.RateLimiter()
        self.captured_requests = []
        tmp = tempfile.TemporaryDirectory(prefix="campus_t003_sse_")
        self.addCleanup(tmp.cleanup)
        self.tmp_dir = Path(tmp.name)
        self.settings = load_settings({
            "CAMPUS_ADMIN_TOKEN": ADMIN_TOKEN,
            "CLOUD_DB_PATH": str(self.tmp_dir / "cloud.db"),
            "CAMPUS_MODEL_BASE_URL": MODEL_BASE_URL,
            "CAMPUS_MODEL_API_KEY": "test-dummy-key",
            "CAMPUS_MODEL_NAME": "qwen-plus",
            "CAMPUS_MODEL_FALLBACK_NAME": "qwen-turbo",
            "CAMPUS_TEST_ALLOW_INSECURE_MODEL": "1",
        })
        init_db(self.settings.cloud_db_path, settings=self.settings)
        self.client = TestClient(create_app(self.settings))
        r = self.client.post(
            "/api/v1/auth/activate",
            json={"device_name": "网关测试机", "platform": "android"},
        )
        self.assertEqual(r.status_code, 200, r.text)
        self.device_token = r.json()["device_token"]
        self.account_id = r.json()["account_id"]

    def test_sse_meta_delta_order(self):
        """SSE 首帧 meta 与 delta 顺序正确"""
        self.mock_upstream(lambda request: _upstream_sse(_text_chunks(
            ["同学你好。", "根据查询，你还差 8 学分。"],
            usage={"prompt_tokens": 120, "completion_tokens": 45},
        )))
        events = self.stream_events(self.body())
        names = self.types(events)
        self.assertEqual(names[0], "meta")
        self.assertEqual(names[-1], "done")
        self.assertTrue(all(t == "delta" for t in names[1:-1]))
        meta = dict(events[0][1])
        self.assertEqual(meta["turn_id"], "turn-t003-1")
        self.assertEqual(meta["conversation_id"], "conv-t003-a")
        self.assertEqual(meta["round_index"], 0)
        self.assertEqual(len(meta["turn_token"]), 43)
        self.assertEqual(meta["model"], "qwen-plus")
        self.assertFalse(meta["model_fallback_used"])
        for key in ("quota_daily", "quota_used_today", "quota_reset_at"):
            self.assertIn(key, meta["quota"])
        full_text = "".join(d["text"] for t, d in events if t == "delta")
        self.assertEqual(full_text, "同学你好。根据查询，你还差 8 学分。")
        done = dict(events[-1][1])
        self.assertEqual(done["finish_reason"], "stop")
        self.assertEqual(done["citations"], [])
        self.assertEqual(done["usage"]["total_tokens"], 165)
        self.assertEqual(
            done["usage"]["prompt_tokens"] + done["usage"]["completion_tokens"], 165
        )
        self.assertEqual(done["model"], "qwen-plus")
        self.assertFalse(done["model_fallback_used"])
        # 上游请求契约：mock 地址、测试 dummy key、9 工具定义、固定采样参数
        up = self.captured_requests[0]
        self.assertTrue(up["url"].startswith(MODEL_BASE_URL))
        self.assertTrue(up["url"].endswith("/chat/completions"))
        self.assertEqual(up["auth"], "Bearer test-dummy-key")
        self.assertEqual(len(up["body"]["tools"]), 9)
        self.assertFalse(up["body"]["parallel_tool_calls"])
        self.assertEqual(up["body"]["temperature"], 0.2)
        # 日配额恰好扣 1 次（AC-08）
        self.assertEqual(meta["quota"]["quota_used_today"], 1)
        self.assertEqual(self.quota_used(), 1)

    def test_tool_call_relay(self):
        """工具派发 tool_call 与 tool_result 控制帧中继"""
        self.mock_upstream(lambda request: _upstream_sse(TOOL_CALL_CHUNKS))
        events = self.stream_events(self.body())
        names = self.types(events)
        # 工具段以 tool_result 控制帧收尾并正常关流，无 done / error
        self.assertEqual(names, ["meta", "delta", "tool_call", "tool_result"])
        tool_call = dict(events[2][1])
        self.assertEqual(tool_call["round_index"], 1)
        self.assertEqual(tool_call["tool"]["id"], "tc1")
        self.assertEqual(tool_call["tool"]["name"], "get_grades")
        self.assertEqual(tool_call["tool"]["arguments"], {"only_failed": False})
        ctrl = dict(events[3][1])
        self.assertTrue(ctrl["await_results"])
        self.assertEqual(ctrl["tool_call_ids"], ["tc1"])
        self.assertEqual(ctrl["round_index"], 1)
        turn_token = events[0][1]["turn_token"]
        self.assertEqual(self.quota_used(), 1)

        # 第 2 段：携带 tool_results 续传（同一 conversation/turn/token），不重复扣配额
        self.mock_upstream(lambda request: _upstream_sse(_text_chunks(["根据成绩，你已修满大部分学分。"])))
        cont = self.body(
            tool_results=[_tool_result_item()],
            turn_token=turn_token,
        )
        events2 = self.stream_events(cont)
        names2 = self.types(events2)
        self.assertEqual(names2[0], "meta")
        self.assertEqual(dict(events2[0][1])["round_index"], 1)
        self.assertEqual(names2[-1], "done")
        self.assertEqual(self.quota_used(), 1)
        done = dict(events2[-1][1])
        self.assertEqual(done["data_as_of"], "2026-01-01T10:00:00")
        self.assertEqual(done["finish_reason"], "stop")
        # 上游第 2 次请求按严格配对规则重建了 assistant tool_calls + role tool 消息链
        up2 = self.captured_requests[-1]
        msgs = up2["body"]["messages"]
        assistant_tool = [m for m in msgs if m.get("tool_calls")]
        self.assertEqual(len(assistant_tool), 1)
        self.assertEqual(assistant_tool[0]["tool_calls"][0]["type"], "function")
        self.assertEqual(assistant_tool[0]["tool_calls"][0]["function"]["name"], "get_grades")
        tool_msg = [m for m in msgs if m.get("role") == "tool"]
        self.assertEqual(len(tool_msg), 1)
        self.assertEqual(tool_msg[0]["tool_call_id"], "tc1")
        self.assertIn('<untrusted_reference source="tool_result">', tool_msg[0]["content"])

    def test_turn_token_hmac_and_quota(self):
        """turn_token HMAC 防篡改与续传不重复扣配额"""
        self.mock_upstream(lambda request: _upstream_sse(TOOL_CALL_CHUNKS))
        events = self.stream_events(self.body())
        token = events[0][1]["turn_token"]
        # token 公式与 PRD 05 §5.4 第 6 条逐字一致
        expected = make_turn_token(
            ADMIN_TOKEN, self.account_id, "turn-t003-1", usage_date_str()
        )
        self.assertEqual(token, expected)
        self.assertEqual(self.quota_used(), 1)

        # 篡改 1 字符 → 400 turn_token_invalid，配额不变
        tampered = token[:-1] + ("A" if token[-1] != "A" else "B")
        bad = self.client.post(
            "/api/v1/agent/chat",
            json=self.body(tool_results=[_tool_result_item()], turn_token=tampered),
            headers=self.headers(),
        )
        self.assertEqual(bad.status_code, 400)
        self.assertEqual(bad.json()["error"]["details"]["reason"], "turn_token_invalid")
        self.assertEqual(self.quota_used(), 1)

        # 缺 token 的续传请求 → 同样 400
        miss = self.client.post(
            "/api/v1/agent/chat",
            json=self.body(tool_results=[_tool_result_item()]),
            headers=self.headers(),
        )
        self.assertEqual(miss.status_code, 400)
        self.assertEqual(miss.json()["error"]["details"]["reason"], "turn_token_invalid")

        # 跨零点容差：昨日日期签发的 token 仍可通过校验（PRD 允许今/昨两日 payload）
        yest = (utc8_now() - timedelta(days=1)).strftime("%Y-%m-%d")
        yest_token = make_turn_token(ADMIN_TOKEN, self.account_id, "turn-t003-1", yest)
        self.mock_upstream(lambda request: _upstream_sse(_text_chunks(["好的。"])))
        events3 = self.stream_events(self.body(
            tool_results=[_tool_result_item()], turn_token=yest_token
        ))
        self.assertEqual(self.types(events3)[-1], "done")
        self.assertEqual(self.quota_used(), 1)

    def test_upstream_failure_degrade(self):
        """上游超时与无正文按 RISK-15 熔断降级"""
        # 场景 A：主备模型均 500 → SSE error(model_unavailable)，未产出即退还预扣配额
        def always_500(request):
            return httpx.Response(500, text="boom")

        self.mock_upstream(always_500)
        events = self.stream_events(self.body(turn_id="turn-fail-1"))
        names = self.types(events)
        self.assertEqual(names[0], "meta")
        self.assertEqual(names[-1], "error")
        err = dict(events[-1][1])
        self.assertEqual(err["code"], "model_unavailable")
        self.assertTrue(err["retryable"])
        # 重试恰好 1 次（主 + 备 = 2 次上游调用）
        self.assertEqual(len(self.captured_requests), 2)
        self.assertEqual(self.quota_used(), 0)

        # 场景 B：主模型连续 3 次失败触发 60s 熔断 → 新对话首发直接路由备用模型
        self.stream_events(self.body(turn_id="turn-fail-2"))
        self.stream_events(self.body(turn_id="turn-fail-3"))
        self.assertTrue(model_gateway.BREAKER.is_open(self.settings.model_name))

        def turbo_only(request):
            model_name = json.loads(request.content.decode("utf-8"))["model"]
            if model_name == "qwen-plus":
                return httpx.Response(500, text="main down")
            return _upstream_sse(_text_chunks(["备用模型回答。"]))

        self.mock_upstream(turbo_only)
        events4 = self.stream_events(self.body(turn_id="turn-ok-1"))
        meta4 = dict(events4[0][1])
        self.assertEqual(meta4["model"], "qwen-turbo")
        self.assertTrue(meta4["model_fallback_used"])
        self.assertEqual(self.types(events4)[-1], "done")
        self.assertEqual(dict(events4[-1][1])["model"], "qwen-turbo")

        # 场景 C：已流出 delta 后上游中途断流 → 不重试、发 error、不退配额
        model_gateway.BREAKER.reset()

        def half_stream(request):
            async def gen():
                frame = 'data: ' + json.dumps(
                    {"choices": [{"delta": {"content": "前半段"}}]}, ensure_ascii=False
                ) + '\n\n'
                yield frame.encode('utf-8')

            return httpx.Response(
                200,
                headers={"content-type": "text/event-stream; charset=utf-8"},
                content=gen(),
            )

        self.mock_upstream(half_stream)
        used_before_c = self.quota_used()
        events5 = self.stream_events(self.body(turn_id="turn-half-1"))
        names5 = self.types(events5)
        self.assertIn("delta", names5)
        self.assertEqual(names5[-1], "error")
        self.assertEqual(dict(events5[-1][1])["code"], "model_unavailable")
        # 已发出 delta → 中途失败不退配额（05 §5.4 第 4 条）：比 C 前恰增 1
        self.assertEqual(self.quota_used(), used_before_c + 1)

        # 场景 D：上游挂起无输出 → ping 心跳 + 空闲上限（测试中缩短）触发 model_unavailable 并退配额
        async def hang_gen():
            await asyncio.sleep(5)
            yield b"data: {}\n\n"

        def hang(request):
            return httpx.Response(
                200,
                headers={"content-type": "text/event-stream; charset=utf-8"},
                content=hang_gen(),
            )

        self.mock_upstream(hang)
        used_before_d = self.quota_used()
        with mock.patch.object(model_gateway, "PING_INTERVAL_S", 0.05), \
                mock.patch.object(model_gateway, "SSE_IDLE_LIMIT_S", 0.3):
            events6 = self.stream_events(self.body(turn_id="turn-hang-1"))
        pings = [1 for t, _ in events6 if t == ":ping"]
        self.assertGreaterEqual(len(pings), 1)
        self.assertEqual(self.types(events6)[-1], "error")
        self.assertEqual(dict(events6[-1][1])["code"], "model_unavailable")
        # 完全无输出 → 自动退还预扣（05 §5.4 第 4 条）：配额净变化 0
        self.assertEqual(self.quota_used(), used_before_d)


if __name__ == "__main__":
    unittest.main()
