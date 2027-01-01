"""UTC+8 当日配额核算与扣减（T-002 / R-08，RISK-08）。

配额按账号维度记入 cloud_quota_usage（UTC+8 当日），跨零点自动重置；
同 turn_id 工具续传在应用进程内去重，不重复扣减。
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import sqlite3
import threading

from cloud.protocol import CloudError

UTC8 = timezone(timedelta(hours=8))

# 进程内已扣减 turn_id 去重集合（工具续传多轮 POST 同一 turn_id 只扣一次）
_CONSUMED_TURNS: set[str] = set()
_TURNS_LOCK = threading.Lock()


def utc8_now() -> datetime:
    return datetime.now(UTC8)


def usage_date_str(moment: datetime | None = None) -> str:
    """UTC+8 当日日期串 YYYY-MM-DD（cloud_quota_usage.usage_date）。"""
    dt = moment or utc8_now()
    return dt.strftime("%Y-%m-%d")


def quota_reset_at_iso(moment: datetime | None = None) -> str:
    """下一 UTC+8 零点 ISO 时间（配额重置点）。"""
    dt = moment or utc8_now()
    next_midnight = (dt + timedelta(days=1)).replace(
        hour=0, minute=0, second=0, microsecond=0
    )
    return next_midnight.isoformat()


def seconds_until_reset(moment: datetime | None = None) -> int:
    """距 UTC+8 次日零点的秒数（quota_exceeded 的 retry_after_seconds）。"""
    dt = moment or utc8_now()
    next_midnight = (dt + timedelta(days=1)).replace(
        hour=0, minute=0, second=0, microsecond=0
    )
    return max(int((next_midnight - dt).total_seconds()), 1)


def get_used_today(conn: sqlite3.Connection, account_id: str) -> int:
    """查询账号 UTC+8 当日已用对话轮次（无记录为 0）。"""
    row = conn.execute(
        "SELECT chat_turns FROM cloud_quota_usage "
        "WHERE account_id = ? AND usage_date = ?",
        (account_id, usage_date_str()),
    ).fetchone()
    return int(row["chat_turns"]) if row is not None else 0


def consume_chat_turn(
    conn: sqlite3.Connection,
    account_id: str,
    quota_daily: int,
    turn_id: str,
) -> int:
    """扣减一轮对话配额并返回扣减后的已用轮次。

    同一 turn_id 的工具续传（tool_results 非空的后续 POST）不重复扣减。
    超出 quota_daily 抛 CloudError(429, quota_exceeded)，
    retry_after_seconds 为距 UTC+8 次日零点的秒数。
    """
    with _TURNS_LOCK:
        if turn_id in _CONSUMED_TURNS:
            return get_used_today(conn, account_id)

        used = get_used_today(conn, account_id)
        if used >= quota_daily:
            raise CloudError(
                status_code=429,
                code="quota_exceeded",
                message="今日 AI 对话额度已用完，明天零点自动恢复",
                retry_after_seconds=seconds_until_reset(),
            )

        today = usage_date_str()
        from cloud.db import write_transaction

        with write_transaction(conn):
            conn.execute(
                "INSERT INTO cloud_quota_usage "
                "(account_id, usage_date, chat_turns, prompt_tokens, "
                " completion_tokens, updated_at) "
                "VALUES (?, ?, 1, 0, 0, ?) "
                "ON CONFLICT(account_id, usage_date) DO UPDATE SET "
                "chat_turns = chat_turns + 1, updated_at = excluded.updated_at",
                (account_id, today, datetime.now(UTC8).isoformat()),
            )
        _CONSUMED_TURNS.add(turn_id)
        return used + 1


def add_token_usage(
    conn: sqlite3.Connection,
    account_id: str,
    prompt_tokens: int,
    completion_tokens: int,
) -> None:
    """累计当日 token 统计（管理端 usage 只读，不影响配额轮次）。"""
    from cloud.db import write_transaction

    with write_transaction(conn):
        conn.execute(
            "INSERT INTO cloud_quota_usage "
            "(account_id, usage_date, chat_turns, prompt_tokens, "
            " completion_tokens, updated_at) "
            "VALUES (?, ?, 0, ?, ?, ?) "
            "ON CONFLICT(account_id, usage_date) DO UPDATE SET "
            "prompt_tokens = prompt_tokens + excluded.prompt_tokens, "
            "completion_tokens = completion_tokens + excluded.completion_tokens, "
            "updated_at = excluded.updated_at",
            (
                account_id,
                usage_date_str(),
                int(prompt_tokens),
                int(completion_tokens),
                datetime.now(UTC8).isoformat(),
            ),
        )


def reset_turn_dedup() -> None:
    """仅测试用：清空进程内 turn_id 去重集合。"""
    with _TURNS_LOCK:
        _CONSUMED_TURNS.clear()


def discard_turn(turn_id: str) -> None:
    """配额退还时同步清除进程内去重标记（T-003 退款路径使用）。"""
    with _TURNS_LOCK:
        _CONSUMED_TURNS.discard(turn_id)
