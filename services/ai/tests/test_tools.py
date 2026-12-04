"""
Tests for tool functions (market_data, indicators shape checks).
"""

from __future__ import annotations


class TestIndicatorReturnShapes:
    """Tests that indicator functions return correct shapes/types."""

    def test_sma_return_type(self):
        """SMA should return a list of floats."""
        from src.tools.indicators import calculate_sma

        prices = [10.0, 20.0, 30.0, 40.0, 50.0]
        result = calculate_sma(prices, 3)
        assert isinstance(result, list)
        assert all(isinstance(x, float) for x in result)
        assert len(result) == len(prices)

    def test_rsi_return_type(self):
        """RSI should return a float."""
        from src.tools.indicators import calculate_rsi

        prices = [float(i) for i in range(1, 17)]
        result = calculate_rsi(prices, period=14)
        assert isinstance(result, float)
        assert 0.0 <= result <= 100.0

    def test_macd_return_type(self):
        """MACD should return a dict with list values."""
        from src.tools.indicators import calculate_macd

        prices = [100.0 + i for i in range(30)]
        result = calculate_macd(prices)
        assert isinstance(result, dict)
        for key in ("macd_line", "signal_line", "histogram"):
            assert key in result
            assert isinstance(result[key], list)
            assert len(result[key]) == len(prices)
