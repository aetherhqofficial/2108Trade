import asyncio
from contextlib import suppress
from dataclasses import replace
from time import monotonic
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from ib_async import Contract

from src.data.ibkr_quotes import (
    PAIRS,
    QUOTE_MAX_AGE,
    PaperGateway,
    QuoteFeed,
    QuoteSession,
)


class FakeClient:
    def __init__(self, callbacks):
        self.callbacks = callbacks
        self.accounts = ["DU100"]
        self.req_id = 0
        self.requested_mode = None
        self.streams = []
        self.contracts = []

    async def connectAsync(self, host, port, client_id, timeout):
        assert (host, port, client_id) == ("paper-gateway", 4002, 21)

    def disconnect(self):
        self.callbacks.connectionClosed()

    def getAccounts(self):
        return self.accounts

    def getReqId(self):
        self.req_id += 1
        return self.req_id

    def reqContractDetails(self, req_id, contract):
        self.contracts.append(contract)
        resolved = Contract(
            conId=req_id + 100, secType=contract.secType, symbol=contract.symbol,
            currency=contract.currency, exchange=contract.exchange,
        )
        self.callbacks.contractDetails(req_id, SimpleNamespace(contract=resolved))
        self.callbacks.contractDetailsEnd(req_id)

    def reqMarketDataType(self, mode):
        self.requested_mode = mode

    def reqMktData(self, req_id, contract, generic_ticks, snapshot, regulatory, options):
        assert not snapshot and not regulatory
        assert contract.conId > 0
        self.streams.append(req_id)


@pytest.fixture
def session(monkeypatch):
    monkeypatch.setattr("src.data.ibkr_quotes.Client", FakeClient)
    return QuoteSession(PaperGateway("paper-gateway", "DU100", 21))


@pytest.mark.parametrize("accounts", [["U100"], ["DU101"], ["DU100", "U100"]])
async def test_account_must_match_before_any_market_request(session, accounts):
    session.client.accounts = accounts
    with pytest.raises(ConnectionError):
        await session.start()
    assert session.client.streams == []
    assert session.client.contracts == []


async def test_live_quotes_require_confirmed_mode_and_two_fresh_sides(session):
    await session.start()
    assert session.client.requested_mode == 1
    assert [
        (c.symbol, c.currency, c.exchange, c.secType) for c in session.client.contracts
    ] == [("EUR", "JPY", "IDEALPRO", "CASH"), ("USD", "JPY", "IDEALPRO", "CASH")]

    feed = QuoteFeed()
    feed.session = session
    for pair, req_id in zip(PAIRS, session.client.streams, strict=True):
        book = session.books[pair]
        session.priceSizeTick(req_id, 1, 158.1, 2)
        session.priceSizeTick(req_id, 2, 158.2, 2)
        assert book.snapshot(pair, monotonic()) == {"pair": pair, "status": "unavailable"}

        session.marketDataType(req_id, 1)
        session.priceSizeTick(req_id, 66, 140.0, 2)
        session.priceSizeTick(req_id, 2, 158.2, 2)
        assert book.snapshot(pair, monotonic())["status"] == "unavailable"
        session.priceSizeTick(req_id, 1, 158.1, 2)
        quote = book.snapshot(pair, monotonic())
        assert (quote["status"], quote["bid"], quote["ask"]) == ("live", 158.1, 158.2)

        book.bid = replace(book.bid, received_monotonic=monotonic() - QUOTE_MAX_AGE)
        assert book.snapshot(pair, monotonic()) == {"pair": pair, "status": "stale"}
        session.priceSizeTick(req_id, 1, 159.1, 2)
        assert book.snapshot(pair, monotonic())["status"] == "unavailable"

        session.marketDataType(req_id, 3)
        session.priceSizeTick(req_id, 1, 157.9, 2)
        session.marketDataType(req_id, 1)
        session.priceSizeTick(req_id, 2, 158.2, 2)
        assert book.snapshot(pair, monotonic())["status"] == "unavailable"

    first_req = session.client.streams[0]
    session.priceSizeTick(first_req, 1, 158.1, 2)
    assert feed.snapshot()["quotes"][0]["status"] == "live"
    session.tickSize(first_req, 0, 0)
    assert feed.snapshot()["quotes"][0]["status"] == "unavailable"
    session.priceSizeTick(first_req, 1, 158.1, 2)
    session.error(first_req, 354)
    assert feed.snapshot()["quotes"][0]["status"] == "unavailable"
    session.error(-1, 1100)
    assert session.closed.is_set()
    assert all(row["status"] == "unavailable" for row in feed.snapshot()["quotes"])


async def test_reconnect_never_reuses_previous_quotes(session, monkeypatch):
    monkeypatch.setattr("src.data.ibkr_quotes.RECONNECT_DELAY", 0)
    feed = QuoteFeed()
    task = asyncio.create_task(feed.run(session.settings))

    async def wait_for_session(previous):
        while feed.session is None or feed.session is previous:
            await asyncio.sleep(0)
        return feed.session

    try:
        first = await asyncio.wait_for(wait_for_session(None), 1)
        request = first.client.streams[0]
        first.marketDataType(request, 1)
        first.priceSizeTick(request, 1, 158.1, 2)
        first.priceSizeTick(request, 2, 158.2, 2)
        assert feed.snapshot()["quotes"][0]["status"] == "live"

        first.connectionClosed()
        assert feed.snapshot()["quotes"][0]["status"] == "unavailable"
        second = await asyncio.wait_for(wait_for_session(first), 1)
        assert all(row["status"] == "unavailable" for row in feed.snapshot()["quotes"])
        request = second.client.streams[0]
        second.marketDataType(request, 1)
        second.priceSizeTick(request, 1, 158.3, 2)
        second.priceSizeTick(request, 2, 158.4, 2)
        assert feed.snapshot()["quotes"][0]["bid"] == 158.3
    finally:
        task.cancel()
        with suppress(asyncio.CancelledError):
            await task


def test_disabled_by_default_and_rejects_invalid_settings(monkeypatch):
    monkeypatch.delenv("IBKR_PAPER_QUOTES_ENABLED", raising=False)
    assert PaperGateway.from_environment() is None
    monkeypatch.setenv("IBKR_PAPER_QUOTES_ENABLED", "true")
    monkeypatch.setenv("IBKR_PAPER_GATEWAY_HOST", "paper-gateway")
    monkeypatch.setenv("IBKR_PAPER_ACCOUNT", "U100")
    monkeypatch.setenv("QUANT_QUOTES_TOKEN", "a" * 64)
    with pytest.raises(ValueError):
        PaperGateway.from_environment()


def test_quotes_require_service_auth_and_never_cache(monkeypatch):
    from src.main import app

    monkeypatch.setenv("QUANT_QUOTES_TOKEN", "a" * 64)
    monkeypatch.setenv("IBKR_PAPER_QUOTES_ENABLED", "false")
    route = "/api/quant/data/quotes"
    with TestClient(app) as client:
        assert client.get(route).status_code == 401
        assert client.get(route, headers={"Authorization": "Bearer wrong"}).status_code == 401
        result = client.get(route, headers={"Authorization": f"Bearer {'a' * 64}"})
        assert result.status_code == 200
        assert result.headers["cache-control"] == "no-store"
        assert result.json()["quotes"] == [
            {"pair": pair, "status": "unavailable"} for pair in PAIRS
        ]
