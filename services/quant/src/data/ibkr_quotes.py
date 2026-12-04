"""Market-data-only IB Gateway session for the two supported paper FX contracts."""

import asyncio
import logging
import math
import os
import re
from dataclasses import dataclass, field
from datetime import datetime, timezone
from time import monotonic
from typing import Literal

from ib_async import Contract
from ib_async.client import Client
from ib_async.objects import BarData

from .ibkr_history import HistoricalBar, completed_window_end, normalize_bars

ForexPair = Literal["EUR/JPY", "USD/JPY"]
PAIRS: tuple[ForexPair, ...] = ("EUR/JPY", "USD/JPY")
PAPER_GATEWAY_PORT = 4002
CONNECT_TIMEOUT = 8
QUOTE_MAX_AGE = 5
RECONNECT_DELAY = 5
HISTORY_TIMEOUT = 8
HISTORY_RETRY_DELAY = 15

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class PaperGateway:
    host: str
    account: str
    client_id: int

    @classmethod
    def from_environment(cls) -> "PaperGateway | None":
        if os.getenv("IBKR_PAPER_QUOTES_ENABLED") != "true":
            return None

        host = os.getenv("IBKR_PAPER_GATEWAY_HOST", "").strip()
        account = os.getenv("IBKR_PAPER_ACCOUNT", "").strip()
        client_id = os.getenv("IBKR_PAPER_CLIENT_ID", "21")
        token = os.getenv("QUANT_QUOTES_TOKEN", "")
        if (
            not host
            or re.fullmatch(r"DU[0-9]+", account) is None
            or not client_id.isascii()
            or not client_id.isdecimal()
            or len(client_id) > 9
            or int(client_id) < 1
            or len(token) < 32
            or not token.isascii()
            or not token.isalnum()
        ):
            raise ValueError("Invalid paper quote settings")
        return cls(host, account, int(client_id))


@dataclass(frozen=True)
class Price:
    value: float
    received_at: datetime = field(default_factory=lambda: datetime.now(timezone.utc))
    received_monotonic: float = field(default_factory=monotonic)


@dataclass
class TopOfBook:
    contract_id: int
    mode: int | None = None
    bid: Price | None = None
    ask: Price | None = None

    def reset(self, mode: int | None = None) -> None:
        self.mode = mode
        self.bid = self.ask = None

    def snapshot(self, pair: ForexPair, now: float) -> dict:
        if self.mode != 1 or self.bid is None or self.ask is None:
            return {"pair": pair, "status": "unavailable"}

        age = now - min(self.bid.received_monotonic, self.ask.received_monotonic)
        if age >= QUOTE_MAX_AGE:
            return {"pair": pair, "status": "stale"}
        if self.ask.value < self.bid.value:
            return {"pair": pair, "status": "unavailable"}

        return {
            "pair": pair,
            "status": "live",
            "contract_id": self.contract_id,
            "bid": self.bid.value,
            "ask": self.ask.value,
            "bid_received_at": self.bid.received_at,
            "ask_received_at": self.ask.received_at,
        }


@dataclass
class HistoryRequest:
    request_id: int
    result: asyncio.Future[list[BarData]]
    bars: list[BarData] = field(default_factory=list)


class QuoteSession:
    """Minimal Client callbacks. The session only requests contracts and market data."""

    def __init__(self, settings: PaperGateway):
        self.settings = settings
        self.closed = asyncio.Event()
        self.client = Client(self)
        self.books: dict[ForexPair, TopOfBook] = {}
        self.streams: dict[int, TopOfBook] = {}
        self.contract_requests: dict[int, asyncio.Future] = {}
        self.contract_results: dict[int, list[Contract]] = {}
        self.contracts: dict[ForexPair, Contract] = {}
        self.history_request: HistoryRequest | None = None
        self.history_lock = asyncio.Lock()
        self.history_cache: dict[ForexPair, tuple[int, list[HistoricalBar]]] = {}
        self.history_retry_after: dict[ForexPair, float] = {}

    async def start(self) -> None:
        await self.client.connectAsync(
            self.settings.host, PAPER_GATEWAY_PORT, self.settings.client_id,
            timeout=CONNECT_TIMEOUT,
        )
        if self.closed.is_set() or self.client.getAccounts() != [self.settings.account]:
            raise ConnectionError("Paper gateway account did not match the configured account")

        contracts = [await self.resolve(pair) for pair in PAIRS]
        if len({contract.conId for contract in contracts}) != len(PAIRS):
            raise ConnectionError("Paper gateway returned duplicate FX contracts")

        if self.closed.is_set():
            raise ConnectionError("Paper gateway disconnected during setup")
        self.client.reqMarketDataType(1)
        for pair, contract in zip(PAIRS, contracts, strict=True):
            req_id = self.client.getReqId()
            book = TopOfBook(contract.conId)
            self.contracts[pair] = contract
            self.books[pair] = self.streams[req_id] = book
            self.client.reqMktData(req_id, contract, "", False, False, [])

    async def resolve(self, pair: ForexPair) -> Contract:
        base, quote = pair.split("/")
        req_id = self.client.getReqId()
        future = asyncio.get_running_loop().create_future()
        self.contract_requests[req_id] = future
        self.contract_results[req_id] = []
        try:
            self.client.reqContractDetails(
                req_id, Contract(secType="CASH", symbol=base, currency=quote, exchange="IDEALPRO"),
            )
            results = await asyncio.wait_for(future, CONNECT_TIMEOUT)
        finally:
            self.contract_requests.pop(req_id)
            self.contract_results.pop(req_id)

        matched = [
            c for c in results
            if c.conId > 0 and (c.secType, c.symbol, c.currency, c.exchange)
            == ("CASH", base, quote, "IDEALPRO")
        ]
        if len(matched) != 1:
            raise ConnectionError("Paper gateway did not resolve a unique FX contract")
        return matched[0]

    async def historical_bars(self, pair: ForexPair) -> tuple[int, list[HistoricalBar]]:
        async with self.history_lock:
            if self.closed.is_set() or pair not in self.contracts:
                raise ConnectionError("IBKR paper session is unavailable")

            end = completed_window_end()
            cached = self.history_cache.get(pair)
            if cached and cached[0] == end:
                return cached
            if monotonic() < self.history_retry_after.get(pair, 0):
                raise ConnectionError("Historical request is cooling down after an error")

            req_id = self.client.getReqId()
            pending = HistoryRequest(req_id, asyncio.get_running_loop().create_future())
            self.history_request = pending
            end_utc = datetime.fromtimestamp(end, timezone.utc).strftime("%Y%m%d-%H:%M:%S")
            try:
                self.client.reqHistoricalData(
                    req_id, self.contracts[pair], end_utc, "1 D",
                    "5 mins", "MIDPOINT", False, 2, False, [],
                )
                raw_bars = await asyncio.wait_for(pending.result, HISTORY_TIMEOUT)
                if self.closed.is_set():
                    raise ConnectionError("IBKR paper session disconnected")
                bars = normalize_bars(raw_bars, end)
            except (OSError, asyncio.CancelledError):
                self.history_retry_after[pair] = monotonic() + HISTORY_RETRY_DELAY
                if pending.result.cancelled() and self.client.isReady():
                    self.client.cancelHistoricalData(req_id)
                raise
            finally:
                self.history_request = None

            self.history_cache[pair] = (end, bars)
            return end, bars

    def historicalData(self, req_id: int, bar: BarData) -> None:
        pending = self.history_request
        if pending and req_id == pending.request_id and not pending.result.done():
            pending.bars.append(bar)

    def historicalDataEnd(self, req_id: int, *_date_range) -> None:
        pending = self.history_request
        if pending and req_id == pending.request_id and not pending.result.done():
            pending.result.set_result(pending.bars)

    def connectAck(self) -> None:
        pass

    def connectionClosed(self) -> None:
        self.closed.set()
        self.history_cache.clear()
        if self.history_request and not self.history_request.result.done():
            self.history_request.result.set_exception(ConnectionError("Paper gateway disconnected"))
        for book in self.streams.values():
            book.reset()
        for future in self.contract_requests.values():
            if not future.done():
                future.set_exception(ConnectionError("Paper gateway disconnected"))

    def contractDetails(self, req_id, details) -> None:
        if req_id in self.contract_results:
            self.contract_results[req_id].append(details.contract)

    def contractDetailsEnd(self, req_id) -> None:
        future = self.contract_requests.get(req_id)
        if future and not future.done():
            future.set_result(self.contract_results[req_id])

    def marketDataType(self, req_id, data_type) -> None:
        book = self.streams.get(req_id)
        if book and book.mode != data_type:
            book.reset(data_type)

    def priceSizeTick(self, req_id, tick_type, price, size) -> None:
        book = self.streams.get(req_id)
        if book is None or book.mode != 1 or tick_type not in (1, 2):
            return
        side = Price(price) if math.isfinite(price) and price > 0 and math.isfinite(size) and size > 0 else None
        if tick_type == 1:
            book.bid = side
        else:
            book.ask = side

    def tickSize(self, req_id, tick_type, size) -> None:
        book = self.streams.get(req_id)
        if book is None or (math.isfinite(size) and size > 0):
            return
        if tick_type == 0:
            book.bid = None
        elif tick_type == 3:
            book.ask = None

    def error(self, req_id, code, *_details) -> None:
        if code in {502, 504, 1100, 1101, 1102, 1300, 2103, 2110}:
            self.connectionClosed()
            return

        if code in {2104, 2106, 2107, 2108, 2158}:
            return

        book = self.streams.get(req_id)
        if book:
            book.reset()
        future = self.contract_requests.get(req_id)
        if future and not future.done():
            future.set_exception(ConnectionError(f"IBKR contract request failed ({code})"))
        pending = self.history_request
        if pending and req_id == pending.request_id and not pending.result.done():
            pending.result.set_exception(ConnectionError(f"IBKR historical request failed ({code})"))



class QuoteFeed:
    """Owns the current session and discards its prices before reconnecting."""

    def __init__(self):
        self.session: QuoteSession | None = None

    async def run(self, settings: PaperGateway) -> None:
        while True:
            session = QuoteSession(settings)
            try:
                await session.start()
                self.session = session
                await session.closed.wait()
            except Exception as error:
                logger.warning("IBKR paper quote session unavailable (%s)", type(error).__name__)
            finally:
                self.session = None
                session.client.disconnect()
            await asyncio.sleep(RECONNECT_DELAY)

    def snapshot(self) -> dict:
        now = monotonic()
        session = self.session
        books = session.books if session and not session.closed.is_set() else {}
        rows = [
            books[pair].snapshot(pair, now) if pair in books else {"pair": pair, "status": "unavailable"}
            for pair in PAIRS
        ]
        return {"source": "IBKR", "environment": "paper", "max_age_ms": QUOTE_MAX_AGE * 1000, "quotes": rows}
