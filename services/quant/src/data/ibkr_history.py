"""Normalize historical midpoint bars without filling gaps or inventing volume."""

from datetime import datetime, timezone
from math import isfinite

from ib_async.objects import BarData
from pydantic import BaseModel

BAR_SECONDS = 300
WINDOW_SECONDS = 24 * 60 * 60
MAX_BARS = WINDOW_SECONDS // BAR_SECONDS


class HistoricalBar(BaseModel):
    time: datetime
    open: float
    high: float
    low: float
    close: float


def completed_window_end() -> int:
    now = int(datetime.now(timezone.utc).timestamp())
    return now - now % BAR_SECONDS


def normalize_bars(raw_bars: list[BarData], end: int) -> list[HistoricalBar]:
    bars: dict[int, HistoricalBar] = {}
    for raw in raw_bars:
        try:
            opened = int(raw.date)
        except (TypeError, ValueError) as error:
            raise ConnectionError("IBKR returned a non-epoch bar timestamp") from error

        if opened < end - WINDOW_SECONDS or opened + BAR_SECONDS > end:
            continue
        if opened % BAR_SECONDS:
            raise ConnectionError("IBKR returned an off-grid five-minute bar")
        prices = (raw.open, raw.high, raw.low, raw.close)
        if (
            any(not isfinite(price) or price <= 0 for price in prices)
            or raw.low > min(raw.open, raw.close)
            or raw.high < max(raw.open, raw.close)
        ):
            raise ConnectionError("IBKR returned invalid midpoint prices")

        bar = HistoricalBar(
            time=datetime.fromtimestamp(opened, timezone.utc),
            open=raw.open, high=raw.high, low=raw.low, close=raw.close,
        )
        if opened in bars and bars[opened] != bar:
            raise ConnectionError("IBKR returned conflicting bars for one timestamp")
        bars[opened] = bar
    return [bars[opened] for opened in sorted(bars)]
