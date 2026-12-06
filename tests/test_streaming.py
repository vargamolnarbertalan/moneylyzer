"""Streamed answers (M-18): progress steps and text as the model writes, for every model kind, and the
SSE endpoint that carries them past the proxy's 120 s read timeout."""
import json
import tempfile
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

from analyzer import advisor, db, llm, research, secrets_store


def ev(obj: dict) -> str:
    return json.dumps(obj) + "\n"


def se(event: dict) -> str:
    return ev({"type": "stream_event", "event": event})


# What Claude Code 2.1.331 printed for a web-search question with --include-partial-messages (probed 2026-12-06).
CLI_LINES = [
    ev({"type": "system", "subtype": "init", "tools": ["WebFetch", "WebSearch"]}),
    se({"type": "message_start"}),
    se({"type": "content_block_start", "index": 0, "content_block": {"type": "thinking", "thinking": ""}}),
    se({"type": "content_block_delta", "index": 0, "delta": {"type": "thinking_delta", "thinking": "SECRET-THOUGHT"}}),
    se({"type": "content_block_start", "index": 1, "content_block": {"type": "tool_use", "name": "WebSearch", "input": {}}}),
    se({"type": "content_block_delta", "index": 1, "delta": {"type": "input_json_delta", "partial_json": "{\"query\": \"VWCE"}}),
    ev({"type": "assistant", "message": {"content": [{"type": "tool_use", "name": "WebSearch", "input": {"query": "VWCE Xetra ticker"}}]}}),
    ev({"type": "user", "message": {"content": [{"type": "tool_result", "content": "Web search results ..."}]}}),
    ev({"type": "assistant", "message": {"content": [{"type": "tool_use", "name": "WebFetch",
                                                      "input": {"url": "https://www.justetf.com/en/etf-profile.html?isin=IE00BK5BQT80&token=x",
                                                                "prompt": "holdings"}}]}}),
    se({"type": "content_block_start", "index": 0, "content_block": {"type": "text", "text": ""}}),
    se({"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": "The ticker is **VWCE**, "}}),
    se({"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": "see medium.com/＠x"}}),
    "not json at all\n",
    ev({"type": "assistant", "message": {"content": [{"type": "text", "text": "The ticker is **VWCE**, see medium.com/＠x"}]}}),
    ev({"type": "result", "subtype": "success", "is_error": False, "result": "The ticker is **VWCE**, see medium.com/＠x"}),
]


class FakeStdin:
    def __init__(self):
        self.text, self.closed = "", False

    def write(self, s):
        self.text += s

    def close(self):
        self.closed = True


class FakeProc:
    """Popen stand-in: prints `lines`, or with hang=True keeps the pipe open until killed."""

    def __init__(self, lines, returncode=0, stderr="", hang=False):
        self.stdin, self.returncode, self.killed = FakeStdin(), None, False
        self._lines, self._code, self._hang, self._dead = lines, returncode, hang, threading.Event()
        self.stderr = SimpleNamespace(read=lambda: stderr)
        self.stdout = self._out()

    def _out(self):
        yield from self._lines
        if self._hang:
            self._dead.wait(10)

    def kill(self):
        self.killed = True
        self._dead.set()

    def wait(self, timeout=None):
        self.returncode = -9 if self.killed else self._code
        return self.returncode


class TempDb(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        d = Path(tmp.name)
        for p in (mock.patch.object(db, "DATA_DIR", d), mock.patch.object(db, "DB_PATH", d / "t.sqlite3"),
                  mock.patch("analyzer.llm.WORK_DIR", d / "claude-cwd"),
                  mock.patch("analyzer.claude_install.update_if_needed"),
                  mock.patch("analyzer.llm.find_claude_cli", return_value="claude")):
            p.start()
            self.addCleanup(p.stop)
        db.initialize()
        research.init_tables()
        advisor.init_tables()
        self.events: list[dict] = []


CLAUDE = llm.Provider(id="claude-login", name="c", kind="claude_code", model="opus", web_research=True)


class ClaudeCodeStreamTests(TempDb):
    def run_cli(self, proc, provider=CLAUDE):
        with mock.patch("analyzer.llm.subprocess.Popen", return_value=proc) as popen:
            out = llm.complete(provider, "SYS", [{"role": "user", "content": "q @home"}], on_event=self.events.append)
        return out, popen.call_args.args[0]

    def test_steps_and_text_arrive_as_the_cli_prints_them(self):
        out, cmd = self.run_cli(FakeProc(CLI_LINES))
        self.assertEqual(out["text"], "The ticker is **VWCE**, see medium.com/@x")
        self.assertEqual(cmd[cmd.index("--output-format") + 1], "stream-json")
        self.assertIn("--include-partial-messages", cmd)
        self.assertIn("--verbose", cmd)
        steps = [(e["kind"], e.get("detail")) for e in self.events if e["type"] == "step"]
        self.assertEqual(steps, [("thinking", None), ("search", "VWCE Xetra ticker"), ("read", "www.justetf.com")])
        text = "".join(e["delta"] for e in self.events if e["type"] == "text")
        self.assertEqual(text, "The ticker is **VWCE**, see medium.com/@x")  # "@" restored in the stream too
        self.assertNotIn("SECRET-THOUGHT", json.dumps(self.events))  # thinking text never leaves the server

    def test_the_prompt_still_goes_through_stdin_with_the_mention_guard(self):
        proc = FakeProc(CLI_LINES)
        self.run_cli(proc)
        self.assertTrue(proc.stdin.closed)
        self.assertIn("q ＠home", proc.stdin.text)

    def test_a_fetched_page_shows_its_host_only(self):
        for url, shown in (("https://user:pw@example.com:8443/a?b=c", "example.com"), ("file:///etc/passwd", None),
                           ("javascript:alert(1)", None), ("not a url", None), (42, None)):
            self.events.clear()
            line = ev({"type": "assistant", "message": {"content": [{"type": "tool_use", "name": "WebFetch", "input": {"url": url}}]}})
            self.run_cli(FakeProc([line, CLI_LINES[-1]]))
            with self.subTest(url):
                self.assertEqual([e.get("detail") for e in self.events if e["type"] == "step"], [shown])

    def test_a_long_search_query_is_cut(self):
        line = ev({"type": "assistant", "message": {"content": [{"type": "tool_use", "name": "WebSearch", "input": {"query": "q" * 900}}]}})
        self.run_cli(FakeProc([line, CLI_LINES[-1]]))
        (step,) = [e for e in self.events if e["type"] == "step"]
        self.assertLessEqual(len(step["detail"]), 161)

    def test_repeated_steps_are_sent_once(self):
        think = se({"type": "content_block_start", "index": 0, "content_block": {"type": "thinking", "thinking": ""}})
        self.run_cli(FakeProc([think, think, CLI_LINES[-1]]))
        self.assertEqual([e["kind"] for e in self.events if e["type"] == "step"], ["thinking"])

    def test_a_cli_error_is_an_llm_error(self):
        err = ev({"type": "result", "subtype": "error", "is_error": True, "result": "Not logged in"})
        with self.assertRaisesRegex(llm.LLMError, "Not logged in"):
            self.run_cli(FakeProc([err], returncode=1))
        with self.assertRaisesRegex(llm.LLMError, "exited with code 2: boom"):
            self.run_cli(FakeProc([], returncode=2, stderr="boom"))

    def test_a_hung_cli_is_killed_at_the_limit(self):
        proc = FakeProc(CLI_LINES[:3], hang=True)
        with mock.patch("analyzer.llm.ANSWER_TIMEOUT_SECONDS", 0.3), self.assertRaisesRegex(llm.LLMError, "longer than"):
            self.run_cli(proc)
        self.assertTrue(proc.killed)

    def test_a_broken_listener_never_costs_the_answer(self):
        def explode(_event):
            raise RuntimeError("listener gone")
        with mock.patch("analyzer.llm.subprocess.Popen", return_value=FakeProc(CLI_LINES)):
            out = llm.complete(CLAUDE, "SYS", [{"role": "user", "content": "q"}], on_event=explode)
        self.assertEqual(out["text"], "The ticker is **VWCE**, see medium.com/@x")

    def test_without_a_listener_the_plain_route_is_unchanged(self):
        done = SimpleNamespace(returncode=0, stdout=json.dumps({"result": "ok", "is_error": False}), stderr="")
        with mock.patch("analyzer.llm.subprocess.run", return_value=done) as run, \
                mock.patch("analyzer.llm.subprocess.Popen") as popen:
            llm.complete(CLAUDE, "SYS", [{"role": "user", "content": "q"}])
        popen.assert_not_called()
        self.assertNotIn("--include-partial-messages", run.call_args.args[0])


class FakeStream:
    def __init__(self, events, final):
        self._events, self._final = events, final

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def __iter__(self):
        return iter(self._events)

    def get_final_message(self):
        return self._final


class AnthropicStreamTests(TempDb):
    def test_thinking_search_and_text_are_forwarded(self):
        p = llm.Provider(id="api", name="API", kind="anthropic", model="claude-opus-5-5", web_research=True)
        secrets_store.put(p.secret_name, "sk-ant-test")
        events = [
            SimpleNamespace(type="content_block_start", index=0, content_block=SimpleNamespace(type="thinking")),
            SimpleNamespace(type="thinking", thinking="SECRET-THOUGHT"),
            SimpleNamespace(type="content_block_start", index=1, content_block=SimpleNamespace(type="server_tool_use", name="web_search")),
            SimpleNamespace(type="content_block_stop", index=1,
                            content_block=SimpleNamespace(type="server_tool_use", name="web_search", input={"query": "MSCI World sectors"})),
            SimpleNamespace(type="text", text="Tech is "),
            SimpleNamespace(type="text", text="25%."),
        ]
        final = SimpleNamespace(stop_reason="end_turn", model="claude-opus-5-5",
                                content=[SimpleNamespace(type="text", text="Tech is 25%.", citations=[])])
        client = mock.Mock()
        client.beta.messages.stream.return_value = FakeStream(events, final)
        with mock.patch("anthropic.Anthropic", return_value=client):
            out = llm.complete(p, "SYS", [{"role": "user", "content": "q"}], on_event=self.events.append)
        self.assertEqual(out["text"], "Tech is 25%.")
        client.beta.messages.create.assert_not_called()
        self.assertEqual([(e["kind"], e.get("detail")) for e in self.events if e["type"] == "step"],
                         [("thinking", None), ("search", "MSCI World sectors")])
        self.assertEqual("".join(e["delta"] for e in self.events if e["type"] == "text"), "Tech is 25%.")
        self.assertNotIn("SECRET-THOUGHT", json.dumps(self.events))

    def test_a_paused_turn_continues_streaming(self):
        p = llm.Provider(id="api", name="API", kind="anthropic", model="claude-opus-5-5", web_research=True)
        secrets_store.put(p.secret_name, "sk-ant-test")
        paused = SimpleNamespace(stop_reason="pause_turn", model="m", content=[SimpleNamespace(type="text", text="Part one. ", citations=[])])
        final = SimpleNamespace(stop_reason="end_turn", model="m", content=[SimpleNamespace(type="text", text="Part two.", citations=[])])
        client = mock.Mock()
        client.beta.messages.stream.side_effect = [FakeStream([], paused), FakeStream([], final)]
        with mock.patch("anthropic.Anthropic", return_value=client):
            out = llm.complete(p, "SYS", [{"role": "user", "content": "q"}], on_event=self.events.append)
        self.assertEqual(out["text"], "Part two.")
        self.assertEqual(client.beta.messages.stream.call_count, 2)


class _Chat(BaseHTTPRequestHandler):
    """An OpenAI-compatible server that streams when asked (or not, like some local servers)."""
    mode = "sse"
    seen: dict = {}

    def do_POST(self):
        type(self).seen = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        if self.mode == "json":
            body = json.dumps({"model": "m-json", "choices": [{"message": {"content": "whole answer"}}]}).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.end_headers()
        chunks = [{"model": "m-sse", "choices": [{"delta": {"role": "assistant"}}]},
                  {"choices": [{"delta": {"reasoning_content": "SECRET-THOUGHT"}}]},
                  {"choices": [{"delta": {"content": "Bonds "}}]},
                  {"choices": [{"delta": {"content": "hedge."}}]}]
        if self.mode == "error":
            chunks.append({"error": {"message": "overloaded"}})
        try:
            for c in chunks:
                self.wfile.write(b": comment\n" + f"data: {json.dumps(c)}\n\n".encode())
                self.wfile.flush()
            self.wfile.write(b"data: [DONE]\n\n")
        except ConnectionError:
            pass  # the client stopped reading (the size cap)

    def log_message(self, *args):
        pass


class OpenAIStreamTests(TempDb):
    def setUp(self):
        super().setUp()
        self.server = HTTPServer(("127.0.0.1", 0), _Chat)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)
        self.p = llm.Provider(id="local", name="l", kind="openai_compat", model="m",
                              base_url=f"http://127.0.0.1:{self.server.server_port}/v1")

    def ask(self):
        return llm.complete(self.p, "SYS", [{"role": "user", "content": "q"}], on_event=self.events.append)

    def test_deltas_are_forwarded_and_joined(self):
        _Chat.mode = "sse"
        out = self.ask()
        self.assertTrue(_Chat.seen["stream"])
        self.assertEqual((out["text"], out["model"]), ("Bonds hedge.", "m-sse"))
        self.assertEqual([e["kind"] for e in self.events if e["type"] == "step"], ["thinking"])
        self.assertEqual("".join(e["delta"] for e in self.events if e["type"] == "text"), "Bonds hedge.")
        self.assertNotIn("SECRET-THOUGHT", json.dumps(self.events))

    def test_a_server_that_ignores_stream_still_answers(self):
        _Chat.mode = "json"
        out = self.ask()
        self.assertEqual((out["text"], out["model"]), ("whole answer", "m-json"))

    def test_an_error_inside_the_stream_is_an_llm_error(self):
        _Chat.mode = "error"
        with self.assertRaisesRegex(llm.LLMError, "overloaded"):
            self.ask()

    def test_an_oversized_stream_is_cut_off(self):
        _Chat.mode = "sse"
        with mock.patch("analyzer.llm.MAX_ANSWER_BYTES", 120), self.assertRaisesRegex(llm.LLMError, "larger than"):
            self.ask()


class AdvisorPassThroughTests(TempDb):
    def test_ask_hands_the_listener_to_the_model(self):
        seen = {}

        def fake_complete(provider, system, messages, attachments=None, on_event=None):
            seen["listener"] = on_event
            on_event({"type": "text", "delta": "hi"})
            return {"text": "hi", "model": "m", "sources": []}

        with mock.patch("analyzer.advisor.complete", fake_complete):
            advisor.ask(None, "q", [], {"rows": [], "totals": {}}, on_event=self.events.append)
        self.assertEqual(seen["listener"], self.events.append)
        self.assertEqual(self.events, [{"type": "text", "delta": "hi"}])


if __name__ == "__main__":
    unittest.main()
