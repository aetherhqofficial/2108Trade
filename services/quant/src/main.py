"""
2108Trade Quant Service — FastAPI application.

Quantitative strategy framework: data pipeline, indicator library,
signal generation, and backtesting engine.
"""

from __future__ import annotations

import asyncio
import hmac
import logging
import os
from contextlib import asynccontextmanager, suppress
from datetime import datetime, timezone
from typing import Literal, Optional

from fastapi import Depends, FastAPI, Header, HTTPException, Query, Response
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from .strategies.trend.dual_ma_cross import DualMACrossover
from .data.ibkr_history import BAR_SECONDS, MAX_BARS, HistoricalBar
from .data.ibkr_quotes import ForexPair, PaperGateway, QuoteFeed
from .data.provider import Signal

# ── Logging ─────────────────────────────────────────────────────────────

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(name)s] %(levelname)s: %(message)s",
)
logger = logging.getLogger("quant-service")

# ── Strategy Registry ────────────────────────────────────────────────────

# Phase 1: single strategy. Phase 2+ loads from config/plugin discovery.
_strategies: dict[str, DualMACrossover] = {}


def _init_strategies():
    """Initialize the strategy registry."""
    strat = DualMACrossover(fast_period=20, slow_period=50, volume_confirm=True)
    _strategies[strat.metadata.strategy_id] = strat
    logger.info(f"Registered strategy: {strat.metadata.strategy_id}")


_init_strategies()

# ── In-memory signal store ───────────────────────────────────────────────

_signal_store: list[Signal] = []
_quotes = QuoteFeed()


# ── Lifespan ────────────────────────────────────────────────────────────

@asynccontextmanager
async def lifespan(app: FastAPI):
    """Startup and shutdown events."""
    logger.info("2108Trade Quant Service starting up...")
    logger.info(f"{len(_strategies)} strategies registered")
    try:
        paper = PaperGateway.from_environment()
    except ValueError:
        logger.error("IBKR paper quote configuration rejected")
        paper = None
    task = asyncio.create_task(_quotes.run(paper)) if paper else None
    try:
        yield
    finally:
        if task:
            task.cancel()
            with suppress(asyncio.CancelledError):
                await task
        logger.info("Quant Service shut down.")


# ── App ─────────────────────────────────────────────────────────────────

app = FastAPI(
    title="2108Trade Quant Service",
    version="0.1.0",
    description="Quantitative strategy framework for 2108Trade — data pipeline, indicator library, and strategy engine.",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ── Pydantic models ─────────────────────────────────────────────────────

class HealthResponse(BaseModel):
    status: str
    version: str
    strategies_registered: int
    data_source: str


class StrategySummary(BaseModel):
    strategy_id: str
    name: str
    version: str
    status: str
    description: str
    risk_level: str
    asset_classes: list[str]
    timeframes: list[str]
    parameters: dict


class StrategyDetail(StrategySummary):
    rationale: str
    backtest_summary: Optional[dict] = None


class BacktestRequest(BaseModel):
    strategy_id: str = "dual_ma_cross"
    symbol: Literal["EUR/JPY", "USD/JPY"]
    timeframe: str = "1d"
    fast_period: int = 20
    slow_period: int = 50
    volume_confirm: bool = True
    limit: int = 500


class BacktestResult(BaseModel):
    strategy_id: str
    symbol: str
    timeframe: str
    total_candles: int
    buy_signals: int
    sell_signals: int
    signals: list[dict]


class SignalResponse(BaseModel):
    signals: list[dict]
    count: int


class DataFetchRequest(BaseModel):
    symbol: ForexPair
    timeframe: Literal["5m"] = "5m"
    limit: int = Field(default=MAX_BARS, ge=1, le=MAX_BARS)


class DataFetchResponse(BaseModel):
    symbol: ForexPair
    timeframe: Literal["5m"]
    source: Literal["IBKR"]
    environment: Literal["paper"]
    basis: Literal["MIDPOINT"]
    window_end: datetime
    gaps_between_returned_bars: int
    candles: list[HistoricalBar]


# ── Health ──────────────────────────────────────────────────────────────

@app.get("/api/quant/health", response_model=HealthResponse)
async def health():
    """Service health check."""
    streaming = all(q["status"] == "live" for q in _quotes.snapshot()["quotes"])
    return HealthResponse(
        status="healthy" if streaming else "degraded",
        version="0.1.0",
        strategies_registered=len(_strategies),
        data_source="IBKR paper quote stream" if streaming else "IBKR unavailable",
    )


# ── Strategies ──────────────────────────────────────────────────────────

@app.get("/api/quant/strategies", response_model=list[StrategySummary])
async def list_strategies():
    """List all registered strategies with metadata."""
    return [
        StrategySummary(**s.metadata.to_dict())
        for s in _strategies.values()
    ]


@app.get("/api/quant/strategies/{strategy_id}", response_model=StrategyDetail)
async def get_strategy(strategy_id: str):
    """Get detailed information about a specific strategy."""
    strategy = _strategies.get(strategy_id)
    if strategy is None:
        raise HTTPException(
            status_code=404,
            detail=f"Strategy '{strategy_id}' not found. Available: {list(_strategies.keys())}",
        )
    return StrategyDetail(**strategy.metadata.to_dict())


# ── Backtest ────────────────────────────────────────────────────────────

@app.post("/api/quant/backtest", response_model=BacktestResult)
async def run_backtest(request: BacktestRequest):
    raise HTTPException(status_code=503, detail="Verified IBKR historical data is unavailable.")


# ── Signals ─────────────────────────────────────────────────────────────

@app.get("/api/quant/signals", response_model=SignalResponse)
async def get_signals(
    strategy_id: Optional[str] = Query(None),
    symbol: Optional[str] = Query(None),
    limit: int = Query(50, ge=1, le=500),
):
    """Retrieve recent signals, optionally filtered by strategy and symbol."""
    signals = _signal_store

    if strategy_id:
        signals = [s for s in signals if s.strategy_id == strategy_id]
    if symbol:
        signals = [s for s in signals if s.symbol == symbol]

    # Return most recent first
    signals = sorted(signals, key=lambda s: s.timestamp, reverse=True)[:limit]

    return SignalResponse(
        signals=[s.to_dict() for s in signals],
        count=len(signals),
    )


# ── Data ────────────────────────────────────────────────────────────────

async def require_market_data_token(authorization: str = Header(default="")) -> None:
    token = os.getenv("QUANT_QUOTES_TOKEN", "")
    if len(token) < 32 or not hmac.compare_digest(
        authorization.encode(), f"Bearer {token}".encode(),
    ):
        raise HTTPException(status_code=401, detail="Market data service authentication required")


@app.get("/api/quant/data/quotes", dependencies=[Depends(require_market_data_token)])
async def current_quotes(response: Response):
    response.headers["Cache-Control"] = "no-store"
    return _quotes.snapshot()


@app.post(
    "/api/quant/data/fetch",
    response_model=DataFetchResponse,
    dependencies=[Depends(require_market_data_token)],
)
async def fetch_data(request: DataFetchRequest, response: Response):
    session = _quotes.session
    if session is None or session.closed.is_set():
        raise HTTPException(status_code=503, detail="IBKR paper history is unavailable")

    try:
        async with asyncio.timeout(10):
            end, bars = await session.historical_bars(request.symbol)
    except OSError as error:
        raise HTTPException(status_code=503, detail="IBKR paper history is unavailable") from error

    if not bars or session.closed.is_set() or session is not _quotes.session:
        raise HTTPException(status_code=503, detail="No completed bars from the current paper session")
    bars = bars[-request.limit:]
    gaps = sum(
        (right.time - left.time).total_seconds() > BAR_SECONDS
        for left, right in zip(bars, bars[1:])
    )
    response.headers["Cache-Control"] = "no-store"
    return DataFetchResponse(
        symbol=request.symbol,
        timeframe=request.timeframe,
        source="IBKR",
        environment="paper",
        basis="MIDPOINT",
        window_end=datetime.fromtimestamp(end, timezone.utc),
        gaps_between_returned_bars=gaps,
        candles=bars,
    )


# ── Root ────────────────────────────────────────────────────────────────

@app.get("/")
async def root():
    return {
        "service": "2108Trade Quant",
        "version": "0.1.0",
        "docs": "/docs",
        "endpoints": {
            "health": "/api/quant/health",
            "strategies": "/api/quant/strategies",
            "backtest": "/api/quant/backtest",
            "signals": "/api/quant/signals",
            "data_fetch": "/api/quant/data/fetch",
            "quotes": "/api/quant/data/quotes",
        },
    }
