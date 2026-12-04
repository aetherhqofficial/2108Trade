"""Exercise the installed IB client against a synthetic loopback gateway."""

import asyncio
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from struct import pack, unpack

import pytest

from src.data.check_ibkr_quotes import verify_paper_quotes
from src.data.ibkr_quotes import PaperGateway, QuoteSession


async def read_frame(reader):
    size, = unpack(">I", await reader.readexactly(4))
    return (await reader.readexactly(size)).decode()


def send_frame(writer, *fields):
    wire = ("\0".join(map(str, fields)) + "\0").encode()
    writer.write(pack(">I", len(wire)) + wire)


def send_contract(writer, request_id, currency, con_id):
    send_frame(
        writer, 10, request_id, currency, "CASH", "", 0, "", "IDEALPRO", "JPY",
        f"{currency}.JPY", "IDEALPRO", "FX", con_id, 0.001,
        "", "LMT", "IDEALPRO", 1, 0, "", "", "", "", "", "", "UTC", "", "",
        "", 0, 0, 0, "", "", "", "", "", 1, 1, 1,
    )
    send_frame(writer, 52, 1, request_id)


@asynccontextmanager
async def paper_socket(monkeypatch, account, data_mode, history=False):
    operations = []
    gateway_done = asyncio.get_running_loop().create_future()

    async def handle(reader, writer):
        try:
            assert await reader.readexactly(4) == b"API\0"
            assert (await read_frame(reader)).startswith("v157..")
            send_frame(writer, 178, "20261204 14:00:00 UTC")
            await writer.drain()
            start = (await read_frame(reader)).split("\0")
            assert start[:3] == ["71", "2", "21"]
            operations.append(start[0])
            send_frame(writer, 9, 1, 200)
            send_frame(writer, 15, 1, account)
            await writer.drain()

            if account != "DU100":
                assert await reader.read(1) == b""
                return

            for symbol, con_id in [("EUR", 1001), ("USD", 1002)]:
                lookup = (await read_frame(reader)).split("\0")
                assert lookup[:2] == ["9", "8"]
                assert lookup[4:6] == [symbol, "CASH"]
                assert lookup[10:13] == ["IDEALPRO", "", "JPY"]
                operations.append(lookup[0])
                send_contract(writer, lookup[2], symbol, con_id)
                await writer.drain()

            mode = (await read_frame(reader)).split("\0")
            assert mode[:3] == ["59", "1", "1"]
            operations.append(mode[0])
            for symbol, con_id in [("EUR", 1001), ("USD", 1002)]:
                stream = (await read_frame(reader)).split("\0")
                assert stream[:2] == ["1", "11"]
                assert stream[3:6] == [str(con_id), symbol, "CASH"]
                assert stream[-4:-2] == ["0", "0"]
                operations.append(stream[0])
                request_id = stream[2]
                send_frame(writer, 58, 1, request_id, data_mode)
                send_frame(writer, 1, 6, request_id, 1, 158.10, 4, 0)
                send_frame(writer, 1, 6, request_id, 2, 158.12, 4, 0)
                await writer.drain()

            if history:
                historical = (await read_frame(reader)).split("\0")[:-1]
                assert historical[0] == "20"
                assert historical[2:5] == ["1001", "EUR", "CASH"]
                assert historical[-7:] == ["5 mins", "1 D", "0", "MIDPOINT", "2", "0", ""]
                cutoff = int(datetime.strptime(historical[-8], "%Y%m%d-%H:%M:%S")
                             .replace(tzinfo=timezone.utc).timestamp())
                operations.append(historical[0])
                send_frame(
                    writer, 17, historical[1], "", "", 3,
                    cutoff - 300, 158.1, 158.4, 158.0, 158.2, -1, -1, -1,
                    cutoff - 900, 158.0, 158.4, 157.9, 158.1, -1, -1, -1,
                    cutoff, 159.0, 159.2, 158.9, 159.1, -1, -1, -1,
                )
                await writer.drain()

            assert await reader.read(1) == b""
        except BaseException as exc:
            gateway_done.set_exception(exc)
        finally:
            writer.close()
            await writer.wait_closed()
            if not gateway_done.done():
                gateway_done.set_result(None)

    server = await asyncio.start_server(handle, "127.0.0.1", 0)
    async with server:
        port = server.sockets[0].getsockname()[1]
        monkeypatch.setattr("src.data.ibkr_quotes.PAPER_GATEWAY_PORT", port)
        yield operations
        await asyncio.wait_for(gateway_done, 2)


@pytest.mark.parametrize(
    ("account", "data_mode", "expected"),
    [("DU100", 1, "passed"), ("DU100", 3, "failed"), ("U100", 1, "failed")],
)
async def test_paper_acceptance_through_real_client(monkeypatch, account, data_mode, expected):
    async with paper_socket(monkeypatch, account, data_mode) as operations:
        result = await verify_paper_quotes(PaperGateway("127.0.0.1", "DU100", 21), timeout=1)
        assert result["status"] == expected
        if expected == "passed":
            assert result["pairs"] == [
                {"pair": "EUR/JPY", "status": "live", "contract_id": 1001},
                {"pair": "USD/JPY", "status": "live", "contract_id": 1002},
            ]
        elif account == "DU100":
            assert result["reason"] == "fresh_quotes_timeout"
        else:
            assert result["reason"] == "gateway_setup_failed"
    if account == "DU100":
        assert operations == ["71", "9", "9", "59", "1", "1"]
    else:
        assert operations == ["71"]


async def test_completed_history_uses_qualified_contract_and_single_request(monkeypatch):
    async with paper_socket(monkeypatch, "DU100", 1, history=True) as operations:
        session = QuoteSession(PaperGateway("127.0.0.1", "DU100", 21))
        try:
            await session.start()
            first, second = await asyncio.gather(
                session.historical_bars("EUR/JPY"),
                session.historical_bars("EUR/JPY"),
            )
            assert first == second
            cutoff, bars = first
            assert [int(bar.time.timestamp()) for bar in bars] == [cutoff - 900, cutoff - 300]
            assert [bar.close for bar in bars] == [158.1, 158.2]
            assert "volume" not in bars[0].model_dump()
        finally:
            session.client.disconnect()
    assert operations == ["71", "9", "9", "59", "1", "1", "20"]
