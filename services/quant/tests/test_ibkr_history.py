import asyncio
from datetime import datetime, timezone

import pytest
from fastapi.testclient import TestClient
from ib_async.objects import BarData

from src.data.ibkr_history import HistoricalBar, normalize_bars

END = 1_798_999_800
AUTH = {"Authorization": f"Bearer {'a' * 64}"}


@pytest.mark.parametrize("price", [float("nan"), 0, -10])
def test_rejects_invalid_midpoint_prices(price):
    raw = BarData(date=str(END - 300), open=158, high=159, low=157, close=price)
    with pytest.raises(ConnectionError):
        normalize_bars([raw], END)


def test_rejects_conflicting_bars():
    first = BarData(date=str(END - 300), open=158, high=159, low=157, close=158)
    second = BarData(date=first.date, open=158, high=159, low=157, close=159)
    with pytest.raises(ConnectionError, match="conflicting"):
        normalize_bars([first, second], END)


def test_history_endpoint_is_private_and_rejects_unsupported_inputs(monkeypatch):
    from src.main import app

    monkeypatch.setenv("QUANT_QUOTES_TOKEN", "a" * 64)
    monkeypatch.setenv("IBKR_PAPER_QUOTES_ENABLED", "false")
    route = "/api/quant/data/fetch"
    with TestClient(app) as client:
        assert client.post(route, json={"symbol": "EUR/JPY"}).status_code == 401
        for payload in ({"symbol": "EUR/USD"}, {"symbol": "USD/JPY", "limit": 289},
                        {"symbol": "EUR/JPY", "timeframe": "1m"}):
            assert client.post(route, headers=AUTH, json=payload).status_code == 422
        assert client.post(route, headers=AUTH, json={"symbol": "USD/JPY"}).status_code == 503
        assert client.post("/api/quant/backtest", json={"symbol": "USD/JPY"}).status_code == 503


def test_history_response_preserves_real_gaps_and_identifies_source(monkeypatch):
    from src.main import app, _quotes

    class Session:
        closed = asyncio.Event()

        async def historical_bars(self, pair):
            assert pair == "EUR/JPY"
            bars = [
                HistoricalBar(time=datetime.fromtimestamp(END - offset, timezone.utc),
                              open=158, high=159, low=157, close=158)
                for offset in (1200, 900, 300)
            ]
            return END, bars

    monkeypatch.setattr(_quotes, "session", Session())
    monkeypatch.setenv("QUANT_QUOTES_TOKEN", "a" * 64)
    monkeypatch.setenv("IBKR_PAPER_QUOTES_ENABLED", "false")
    with TestClient(app) as client:
        response = client.post("/api/quant/data/fetch", headers=AUTH,
                               json={"symbol": "EUR/JPY", "limit": 2})
    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    data = response.json()
    assert (data["source"], data["environment"], data["basis"]) == ("IBKR", "paper", "MIDPOINT")
    assert data["gaps_between_returned_bars"] == 1
    assert len(data["candles"]) == 2
    assert "volume" not in data["candles"][0]
