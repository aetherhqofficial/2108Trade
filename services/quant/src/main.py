"""
2108Trade Quant Service — FastAPI application.

Quantitative strategy framework: data pipeline, indicator library,
signal generation, and backtesting engine.
"""

from __future__ import annotations

import logging
from contextlib import asynccontextmanager
from typing import Literal, Optional

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from .strategies.trend.dual_ma_cross import DualMACrossover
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


# ── Lifespan ────────────────────────────────────────────────────────────

@asynccontextmanager
async def lifespan(app: FastAPI):
    """Startup and shutdown events."""
    logger.info("2108Trade Quant Service starting up...")
    logger.info(f"{len(_strategies)} strategies registered")
    logger.info("Quant Service ready.")
    yield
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
    symbol: Literal["EUR/JPY", "USD/JPY"]
    timeframe: str = "1d"
    limit: int = 500


class DataFetchResponse(BaseModel):
    symbol: str
    timeframe: str
    candles: int
    quality_score: float
    issues: list[str]
    latest_close: Optional[float] = None
    latest_timestamp: Optional[str] = None


# ── Health ──────────────────────────────────────────────────────────────

@app.get("/api/quant/health", response_model=HealthResponse)
async def health():
    """Service health check."""
    return HealthResponse(
        status="degraded",
        version="0.1.0",
        strategies_registered=len(_strategies),
        data_source="IBKR unavailable",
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

@app.post("/api/quant/data/fetch", response_model=DataFetchResponse)
async def fetch_data(request: DataFetchRequest):
    raise HTTPException(status_code=503, detail="Verified IBKR historical data is unavailable.")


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
        },
    }
