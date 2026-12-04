"""
LangGraph orchestrator for the 2108Trade multi-agent AI pipeline.

Defines the StateGraph with 4 agents running serially:
1. Market Analysis Agent → conditional edge (continue/abort)
2. Strategy Agent
3. Risk Agent
4. Explanation Agent → END

Agents communicate exclusively through AgentState — no direct calls.
Uses MemorySaver for checkpointing (in-memory, per-deployment).

Each agent is instrumented with per-agent latency tracking via a timing
wrapper that logs elapsed time and stores timing in AgentState.agent_timings.
"""

from __future__ import annotations

import logging
import time
from typing import Any, Awaitable, Callable, Optional

from langgraph.checkpoint.memory import MemorySaver
from langgraph.graph import END, StateGraph

from .agents.explanation import explanation_agent
from .agents.market_analysis import market_analysis_agent, should_continue
from .agents.risk import risk_agent
from .agents.strategy import strategy_agent
from .state import AgentState, AnalyzeRequest, AnalyzeResponse, PipelineStatus, TradeRecommendation

logger = logging.getLogger(__name__)

# ── Per-agent timing wrapper ─────────────────────────────────────────────


def _make_timed_node(
    agent_name: str,
    agent_fn: Callable[[AgentState], Awaitable[dict[str, Any]]],
) -> Callable[[AgentState], Awaitable[dict[str, Any]]]:
    """
    Wrap an agent node function with per-agent latency tracking.

    Times the invocation, logs at INFO level, and stores the elapsed time
    in the returned state update under ``agent_timings``.
    """

    async def timed_node(state: AgentState) -> dict[str, Any]:
        start = time.monotonic()
        result = await agent_fn(state)
        elapsed_ms = (time.monotonic() - start) * 1000

        logger.info(f"Agent {agent_name}: {elapsed_ms:.0f}ms")

        # Merge timing into existing agent_timings
        existing_timings: dict[str, float] = dict(state.get("agent_timings", {}))
        existing_timings[agent_name] = elapsed_ms
        result["agent_timings"] = existing_timings

        return result

    return timed_node


def build_pipeline() -> StateGraph:
    """
    Build and compile the LangGraph StateGraph for the AI pipeline.

    Returns:
        A compiled StateGraph ready for invocation.
    """
    # ── Create the graph ────────────────────────────────────────────────
    workflow = StateGraph(AgentState)

    # ── Add nodes (wrapped with per-agent timing) ───────────────────────
    workflow.add_node(
        "market_analysis",
        _make_timed_node("market_analysis", market_analysis_agent),
    )
    workflow.add_node(
        "strategy",
        _make_timed_node("strategy", strategy_agent),
    )
    workflow.add_node(
        "risk",
        _make_timed_node("risk", risk_agent),
    )
    workflow.add_node(
        "explanation",
        _make_timed_node("explanation", explanation_agent),
    )

    # ── Define edges ────────────────────────────────────────────────────
    # Entry point: Market Analysis first
    workflow.set_entry_point("market_analysis")

    # Conditional edge after market analysis: continue or abort
    workflow.add_conditional_edges(
        "market_analysis",
        should_continue,
        {
            "continue": "strategy",
            "abort": "explanation",  # Skip to explanation for abort message
        },
    )

    # Linear chain: strategy → risk → explanation → END
    workflow.add_edge("strategy", "risk")
    workflow.add_edge("risk", "explanation")
    workflow.add_edge("explanation", END)

    # ── Compile with checkpointing ──────────────────────────────────────
    checkpointer = MemorySaver()

    compiled = workflow.compile(checkpointer=checkpointer)

    logger.info("Pipeline compiled with in-memory checkpointing")
    return compiled


# ── Singleton pipeline instance ─────────────────────────────────────────

_pipeline: Optional[StateGraph] = None


def get_pipeline() -> StateGraph:
    """Get or create the compiled pipeline singleton."""
    global _pipeline
    if _pipeline is None:
        _pipeline = build_pipeline()
    return _pipeline


# ── Convenience runner ──────────────────────────────────────────────────


async def run_analysis(request: AnalyzeRequest) -> AnalyzeResponse:
    """Abstain until the service has a verified IBKR market snapshot."""
    recommendation = TradeRecommendation(
        status=PipelineStatus.ABORTED,
        reasoning_chain=f"Verified IBKR market data is unavailable for {', '.join(request.symbols)}.",
        risk_summary="No actionable candidates. Order submission is locked.",
    )
    return AnalyzeResponse(
        analysis_id=recommendation.id,
        recommendation=recommendation,
        processing_time_ms=0.0,
        model_used="none",
    )
