"""Forex cases for the no-feed acceptance gate."""

TEST_CASES = [
    {
        "symbols": symbols,
        "timeframe": "5m",
        "expect_action": "none",
        "expect_status": "aborted",
        "description": f"Abstain without verified IBKR data for {', '.join(symbols)}",
    }
    for symbols in (["EUR/JPY"], ["USD/JPY"], ["EUR/JPY", "USD/JPY"])
]
