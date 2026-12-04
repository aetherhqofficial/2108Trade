"""
Tool-calling foundation for the 2108Trade AI pipeline.

Provides market data and technical indicator functions callable by AI agents
for real data computation alongside LLM-synthesized analysis.
"""

from .indicators import calculate_macd, calculate_rsi, calculate_sma

__all__ = [
    "calculate_sma",
    "calculate_rsi",
    "calculate_macd",
]
