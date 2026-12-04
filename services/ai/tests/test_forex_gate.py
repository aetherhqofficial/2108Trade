import pytest
from pydantic import ValidationError

from src.evaluation.runner import run_evaluation
from src.evaluation.test_cases import TEST_CASES
from src.orchestrator import run_analysis
from src.state import AnalyzeRequest


async def test_forex_gate_abstains_without_verified_data():
    result = await run_evaluation(run_analysis, TEST_CASES)
    assert result["passed"] == 3
    assert result["failed"] == 0


@pytest.mark.parametrize("symbol", ["BTC/USDT", "EUR/USD", "JPY/USD"])
def test_analysis_rejects_unsupported_symbols(symbol):
    with pytest.raises(ValidationError):
        AnalyzeRequest(symbols=[symbol])
