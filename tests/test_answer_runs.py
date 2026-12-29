"""Answers on their way (server/runs.py) and stopping them: coming back to a run after a lost connection, and a
stop that really cuts the model off (the CLI process, the open API connection), so no more tokens are used."""
import asyncio
import json
import os
import sys
import tempfile
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest import mock

from analyzer import advisor, llm, secrets_store
from tests import test_server, test_streaming  # the modules: imported test classes would run here again
from tests.test_server import H
from tests.test_streaming import CLAUDE, FakeProc, se

TEXT = se({"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": "Half an ans"}})
ASK = [{"role": "user", "content": "q"}]


def until(check, seconds=5.0):
    end = time.monotonic() + seconds
    while not check():
        if time.monotonic() > end:
            raise AssertionError("timed out waiting")
        time.sleep(0.01)


class _Hanging(BaseHTTPRequestHandler):
    """Starts an answer (OpenAI-compatible or Claude API), then goes quiet with the connection open; with
    `silent` it is quiet from the start, as a local model reading a long prompt is."""

    def watch(self):
        self.connection.settimeout(8)
        try:
            self.server.hung_up = self.connection.recv(1) == b""  # the client's end of the connection
        except OSError as exc:
            self.server.hung_up = not isinstance(exc, TimeoutError)

    def do_POST(self):
        self.rfile.read(int(self.headers["Content-Length"]))
        self.server.asked += 1
        if self.server.silent == "after-refusal" and self.server.asked == 1:  # refuses to stream: asked again without
            body = b'{"error": {"message": "must be verified to stream"}}'
            self.send_response(400)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if self.server.silent:
            return self.watch()
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.end_headers()
        if self.path.startswith("/v1/chat"):
            out = 'data: {"model": "m", "choices": [{"delta": {"content": "Half"}}]}\n\n'
        else:
            start = {"type": "message_start", "message": {"id": "m1", "type": "message", "role": "assistant", "model": "claude-x", "content": [],
                                                          "stop_reason": None, "stop_sequence": None, "usage": {"input_tokens": 1, "output_tokens": 1}}}
            block = {"type": "content_block_start", "index": 0, "content_block": {"type": "text", "text": ""}}
            delta = {"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": "Half"}}
            out = "".join(f"event: {e['type']}\ndata: {json.dumps(e)}\n\n" for e in (start, block, delta))
        self.wfile.write(out.encode())
        self.wfile.flush()
        self.watch()

    def log_message(self, *args):
        pass


class StopTheModelTests(test_streaming.TempDb):
    def stop_midway(self, provider, ready=None):
        """Ask, stop once some text came (or `ready`), and return how the call ended and how long after the stop."""
        stop, ended = llm.StopSignal(), []

        def run():
            try:
                ended.append(llm.complete(provider, "SYS", ASK, on_event=self.events.append, stop=stop))
            except Exception as exc:
                ended.append(exc)

        worker = threading.Thread(target=run, daemon=True)
        worker.start()
        until(ready or (lambda: any(e["type"] == "text" for e in self.events)))
        time.sleep(0.1)  # the model is quiet and the thread is blocked reading
        at = time.monotonic()
        stop.set()
        worker.join(6)
        self.assertTrue(ended, "the call is still running")
        return ended[0], time.monotonic() - at

    def test_the_cli_is_killed(self):
        proc = FakeProc([TEXT], hang=True)
        with mock.patch("analyzer.llm.subprocess.Popen", return_value=proc):
            end, took = self.stop_midway(CLAUDE)
        self.assertIsInstance(end, llm.Stopped)
        self.assertTrue(proc.killed)
        self.assertLess(took, 2)

    def test_open_api_connections_are_cut_while_the_model_is_quiet(self):
        for kind, path, silent in (("openai_compat", "/v1", False), ("anthropic", "", False), ("openai_compat", "/v1", True),
                                   ("anthropic", "", True), ("openai_compat", "/v1", "after-refusal")):
            with self.subTest(kind=kind, silent=silent):
                self.events.clear()
                server = ThreadingHTTPServer(("127.0.0.1", 0), _Hanging)
                server.hung_up, server.silent, server.asked = None, silent, 0
                threading.Thread(target=server.serve_forever, daemon=True).start()
                self.addCleanup(server.server_close)
                self.addCleanup(server.shutdown)
                p = llm.Provider(id="x", name="x", kind=kind, model="m", base_url=f"http://127.0.0.1:{server.server_port}{path}")
                with mock.patch.object(secrets_store, "get", return_value="k"), mock.patch.object(llm, "validate"):
                    asks = 2 if silent == "after-refusal" else 1
                    end, took = self.stop_midway(p, (lambda: server.asked == asks) if silent else None)
                self.assertIsInstance(end, llm.Stopped)
                self.assertLess(took, 4)
                until(lambda: server.hung_up is not None, 1)  # well before the call may have retried: cut at once
                self.assertTrue(server.hung_up)
                self.assertEqual(server.asked, asks)  # the SDK's own retry did not ask again

    def test_a_stop_before_the_model_starts_never_starts_it(self):
        stop = llm.StopSignal()
        stop.set()
        with mock.patch("analyzer.llm.subprocess.Popen") as popen, self.assertRaises(llm.Stopped):
            llm.complete(CLAUDE, "SYS", ASK, on_event=self.events.append, stop=stop)
        popen.assert_not_called()

    def test_a_failure_without_a_stop_stays_a_failure(self):
        with mock.patch("analyzer.llm.subprocess.Popen", return_value=FakeProc([], returncode=1)), self.assertRaises(llm.LLMError):
            llm.complete(CLAUDE, "SYS", ASK, on_event=self.events.append, stop=llm.StopSignal())

    def ask(self, *events, stop=None):
        def cut_off(provider, system, messages, attachments=None, on_event=None, stop=None):
            for e in events:
                on_event(e)
            raise llm.Stopped()

        with mock.patch("analyzer.advisor.complete", cut_off):
            return advisor.ask(None, "q", [], {"rows": [], "totals": {}}, on_event=self.events.append, stop=stop or llm.StopSignal(),
                               conversation_id="conv-stop-1", turn_id="turn-stop-1")

    def test_what_was_written_is_kept_and_marked(self):
        a = self.ask({"type": "text", "delta": "Let me look that up."}, {"type": "step", "kind": "search", "detail": "x"},
                     {"type": "text", "delta": "Bonds hedge.\n\n```moneylyzer-proposal\n{\"type\": \"rules"})
        self.assertEqual((a["text"], a["proposals"], a["stopped"]), ("Bonds hedge.", [], True))
        saved = advisor.get_conversation("conv-stop-1")["messages"][-1]
        self.assertEqual((saved["content"], saved["meta"]["stopped"]), ("Bonds hedge.", True))

    def test_nothing_written_saves_nothing(self):
        with self.assertRaises(llm.Stopped):
            self.ask({"type": "text", "delta": "Let me look that up."}, {"type": "step", "kind": "search", "detail": "x"})
        self.assertEqual(advisor.list_conversations(), [])

    def test_a_run_given_up_is_not_saved_a_second_time(self):
        stop = llm.StopSignal()
        self.assertTrue(stop.claim())
        with self.assertRaises(llm.GivenUp):
            self.ask({"type": "text", "delta": "Late."}, stop=stop)
        self.assertEqual(advisor.list_conversations(), [])

    @unittest.skipUnless(os.name == "nt", "a .cmd wrapper is a Windows thing")
    def test_a_cmd_wrapper_is_killed_with_the_process_it_started(self):
        with tempfile.TemporaryDirectory() as d:
            mark = Path(d) / "alive.txt"
            (Path(d) / "child.py").write_text(f"import time\nfor i in range(60):\n    open({str(mark)!r}, 'w').write(str(i))\n    time.sleep(0.1)\n")
            (Path(d) / "claude.cmd").write_text(f'@"{sys.executable}" "{Path(d) / "child.py"}"\n')
            llm.WORK_DIR.mkdir(parents=True, exist_ok=True)
            stop = llm.StopSignal()
            threading.Timer(1.5, stop.set).start()
            at = time.monotonic()
            with mock.patch("analyzer.llm.find_claude_cli", return_value=str(Path(d) / "claude.cmd")), self.assertRaises(llm.Stopped):
                llm.complete(CLAUDE, "SYS", ASK, on_event=self.events.append, stop=stop)
            self.assertLess(time.monotonic() - at, 4)
            last = mark.read_text()
            time.sleep(0.5)
            self.assertEqual(mark.read_text(), last)


class RunApiTests(unittest.TestCase):
    setUp = test_server.ApiTests.setUp
    tearDown = test_server.ApiTests.tearDown
    setup_account = test_server.ApiTests.setup_account
    sse = staticmethod(test_server.ApiTests.sse)

    TURN = "turn-run-0001"

    def start(self, model):
        """Send the question from its own thread, as a browser that then loses the connection."""
        from server import main
        main._runs.__init__()
        self.setup_account()
        patched = mock.patch("analyzer.advisor.complete", model)
        patched.start()
        self.addCleanup(patched.stop)
        self.first: list = []
        body = {"question": "q", "conversation_id": "conv-run-0001", "turn_id": self.TURN, "run_id": self.TURN}
        self.body = body
        self.worker = threading.Thread(target=lambda: self.first.append(
            self.client.post("/api/advisor/ask/stream", headers=H, json=body)), daemon=True)
        self.worker.start()

    def follow(self):
        return self.sse(self.client.get(f"/api/advisor/runs/{self.TURN}/stream").text)

    def stop(self):
        return self.client.post(f"/api/advisor/runs/{self.TURN}/stop", headers=H)

    def model(self, *deltas):
        """Writes `deltas`, then waits for `self.go` (finishes) or a stop (raises Stopped, as llm.complete does)."""
        self.go, self.writing, self.calls = threading.Event(), threading.Event(), 0

        def complete(provider, system, messages, attachments=None, on_event=None, stop=None):
            self.calls += 1
            on_event({"type": "step", "kind": "thinking", "detail": None})
            for d in deltas:
                on_event({"type": "text", "delta": d})
            self.writing.set()
            end = time.monotonic() + 5
            while not self.go.is_set() and time.monotonic() < end:
                stop.check()
                time.sleep(0.01)
            return {"text": "".join(deltas) + "!", "model": "m", "sources": []}

        return complete

    def test_coming_back_replays_everything_and_never_asks_twice(self):
        self.start(self.model("Bonds ", "hedge"))
        self.assertTrue(self.writing.wait(5))
        threading.Timer(0.3, self.go.set).start()
        back = self.follow()  # while it is still running
        self.assertEqual(back[0], ("step", {"kind": "thinking", "detail": None}))
        self.assertEqual("".join(d["delta"] for n, d in back if n == "text"), "Bonds hedge")
        self.assertEqual((back[-1][0], back[-1][1]["text"]), ("done", "Bonds hedge!"))
        self.worker.join(5)
        self.assertEqual(self.sse(self.first[0].text)[-1], back[-1])  # the first connection got the same end
        self.assertEqual([n for n, _ in self.follow()], ["done"])  # after the end: only the answer
        again = self.client.post("/api/advisor/ask/stream", headers=H, json=self.body)
        self.assertEqual(self.sse(again.text), [back[-1]])
        self.assertEqual(self.calls, 1)

    def test_an_unknown_run_and_a_signed_out_browser_are_refused(self):
        self.setup_account()
        self.assertEqual(self.client.get("/api/advisor/runs/turn-nowhere/stream").status_code, 404)
        self.assertEqual(self.client.post(f"/api/advisor/runs/{self.TURN}/stop").status_code, 403)  # CSRF header
        self.client.cookies.clear()
        self.assertEqual(self.client.get("/api/advisor/runs/turn-nowhere/stream").status_code, 401)
        self.assertEqual(self.stop().status_code, 401)

    def test_a_stop_before_any_text_ends_with_nothing_saved(self):
        self.start(self.model())
        self.assertTrue(self.writing.wait(5))
        self.assertEqual(self.stop().status_code, 200)
        self.worker.join(5)
        self.assertEqual(self.sse(self.first[0].text)[-1], ("stopped", {}))
        self.assertEqual(self.client.get("/api/advisor/conversations").json(), [])

    def test_a_stop_midway_keeps_what_was_written(self):
        self.start(self.model("Half"))
        self.assertTrue(self.writing.wait(5))
        self.stop()
        self.worker.join(5)
        name, answer = self.sse(self.first[0].text)[-1]
        self.assertEqual((name, answer["text"], answer["stopped"]), ("done", "Half", True))

    def test_a_stop_that_overtakes_its_question_still_counts(self):
        from server import main
        main._runs.__init__()
        self.setup_account()
        self.assertEqual(self.stop().status_code, 200)
        with mock.patch("analyzer.advisor.complete") as sent:
            r = self.client.post("/api/advisor/ask/stream", headers=H, json={"question": "q", "run_id": self.TURN})
        sent.assert_not_called()
        self.assertEqual(self.sse(r.text), [("stopped", {})])

    def test_a_model_that_cannot_be_cut_off_is_given_up(self):
        release = threading.Event()

        def deaf(provider, system, messages, attachments=None, on_event=None, stop=None):
            release.wait(5)
            return {"text": "too late", "model": "m", "sources": []}

        with mock.patch("server.main.STOP_GRACE_SECONDS", 0.1):
            self.start(deaf)
            from server import main
            until(lambda: any(r.at_model for r in main._runs._runs.values()))
            self.stop()
            self.worker.join(5)
        self.assertEqual(self.sse(self.first[0].text)[-1], ("stopped", {}))
        release.set()
        until(lambda: main._running_answers == 0)
        self.assertEqual(self.client.get("/api/advisor/conversations").json(), [])

    def test_text_already_shown_is_kept_when_the_model_is_given_up(self):
        release = threading.Event()

        def deaf(provider, system, messages, attachments=None, on_event=None, stop=None):
            on_event({"type": "text", "delta": "Half"})
            release.wait(5)
            return {"text": "too late", "model": "m", "sources": []}

        from server import main
        with mock.patch("server.main.STOP_GRACE_SECONDS", 0.1):
            self.start(deaf)
            until(lambda: any(r.events for r in main._runs._runs.values()))
            self.stop()
            self.worker.join(5)
        release.set()
        until(lambda: main._running_answers == 0)
        name, answer = self.sse(self.first[0].text)[-1]
        self.assertEqual((name, answer["text"], answer["stopped"]), ("done", "Half", True))
        saved = self.client.get("/api/advisor/conversations/conv-run-0001").json()["messages"]
        self.assertEqual([m["content"] for m in saved], ["q", "Half"])

    def again(self, run_id, **complete):
        with mock.patch("analyzer.advisor.complete", **complete) as asked:
            r = self.client.post("/api/advisor/ask/stream", headers=H, json={**self.body, "run_id": run_id})
        return self.sse(r.text)[-1], asked.call_count

    def test_a_failed_question_may_be_asked_again_and_stopped_again(self):
        self.start(mock.Mock(side_effect=llm.LLMError("overloaded")))
        self.worker.join(5)
        self.assertEqual(self.sse(self.first[0].text)[-1][0], "error")
        ok = {"return_value": {"text": "ok", "model": "m", "sources": []}}
        self.client.post("/api/advisor/runs/attempt-2/stop", headers=H)  # Stop while the second try is uploading
        self.assertEqual(self.again("attempt-2", **ok), (("stopped", {}), 0))
        (name, answer), calls = self.again("attempt-3", **ok)  # that stop was for the second try only
        self.assertEqual((name, answer["text"], calls), ("done", "ok", 1))

    def test_a_tab_from_before_run_ids_can_try_again(self):
        self.start(mock.Mock(side_effect=llm.LLMError("overloaded")))
        self.worker.join(5)
        del self.body["run_id"]
        for first in (True, False):  # each try without a run_id is a new attempt; an answered question is not asked again
            with mock.patch("analyzer.advisor.complete", return_value={"text": "ok", "model": "m", "sources": []}) as asked:
                r = self.client.post("/api/advisor/ask/stream", headers=H, json=self.body)
            self.assertEqual((self.sse(r.text)[-1][1]["text"], asked.call_count), ("ok", int(first)))

    def test_an_answer_the_browser_missed_is_not_asked_for_again(self):
        from server import main
        self.start(mock.Mock(return_value={"text": "ok", "model": "m", "sources": []}))
        self.worker.join(5)
        self.assertEqual(self.again("attempt-2", return_value={})[1], 0)  # its run is still known
        main._runs.__init__()  # long after, or after a restart: only the saved conversation has it
        (name, answer), calls = self.again("attempt-3", return_value={})
        self.assertEqual((name, answer["text"], answer["model"], calls), ("done", "ok", "m", 0))

    def test_a_run_can_be_followed_and_stopped_while_prices_are_loading(self):
        from server import main
        entered = threading.Event()

        async def slow_inputs(body):
            entered.set()
            await asyncio.sleep(0.5)
            return {"rows": [], "totals": {}}, []

        asked = mock.Mock(return_value={"text": "ok", "model": "m", "sources": []})
        with mock.patch("server.main._ask_inputs", slow_inputs):
            self.start(asked)
            self.assertTrue(entered.wait(5))
            self.assertEqual(self.client.post(f"/api/advisor/runs/{self.TURN}/stop", headers=H).status_code, 200)
            self.assertEqual(self.follow(), [("stopped", {})])
            self.worker.join(5)
            until(lambda: not main._answering)
        asked.assert_not_called()

    def test_send_preferences_are_accepted(self):
        self.setup_account()
        r = self.client.patch("/api/prefs", json={"send_key": "ctrl_enter", "send_hold": "on"}, headers=H)
        self.assertEqual((r.json()["send_key"], r.json()["send_hold"]), ("ctrl_enter", "on"))
        self.assertEqual(self.client.patch("/api/prefs", json={"send_hold": "maybe"}, headers=H).status_code, 422)


if __name__ == "__main__":
    unittest.main()
