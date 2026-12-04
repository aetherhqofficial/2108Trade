"""Verify both quote streams against an authorized read-only paper gateway."""

import asyncio
import json
from datetime import datetime, timezone
from time import monotonic

from .ibkr_quotes import PAIRS, PaperGateway, QuoteSession


async def verify_paper_quotes(settings: PaperGateway, timeout: float = 30) -> dict:
    session = QuoteSession(settings)
    rows = [{"pair": pair, "status": "unavailable"} for pair in PAIRS]
    connected = False
    try:
        async with asyncio.timeout(timeout):
            await session.start()
            connected = True
            while not session.closed.is_set():
                now = monotonic()
                rows = [session.books[pair].snapshot(pair, now) for pair in PAIRS]
                if all(row["status"] == "live" for row in rows):
                    return {
                        "status": "passed",
                        "checked_at": datetime.now(timezone.utc).isoformat(),
                        "source": "IBKR",
                        "environment": "paper",
                        "pairs": [
                            {"pair": row["pair"], "status": "live", "contract_id": row["contract_id"]}
                            for row in rows
                        ],
                    }
                await asyncio.sleep(0.1)
    except TimeoutError:
        reason = "fresh_quotes_timeout" if connected else "gateway_setup_timeout"
    except (ConnectionError, OSError):
        reason = "gateway_setup_failed"
    else:
        reason = "gateway_disconnected"
    finally:
        session.client.disconnect()

    return {
        "status": "failed",
        "reason": reason,
        "pairs": [{"pair": row["pair"], "status": "unverified"} for row in rows],
    }


def main() -> int:
    try:
        settings = PaperGateway.from_environment()
    except ValueError:
        print(json.dumps({"status": "blocked", "reason": "invalid_paper_gateway_configuration"}))
        return 2

    if settings is None:
        print(json.dumps({"status": "blocked", "reason": "paper_gateway_disabled"}))
        return 2

    result = asyncio.run(verify_paper_quotes(settings))
    print(json.dumps(result))
    return 0 if result["status"] == "passed" else 1


if __name__ == "__main__":
    raise SystemExit(main())
