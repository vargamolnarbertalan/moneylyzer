"""Answers on their way: each streamed AI question runs here on its own, not inside the browser's request.

A phone that switches apps loses its connection, so the browser may leave and come back: it follows the run by
the id it gave this attempt (`run_id`), gets everything from the start again, and then the rest live. "Try
again" is a new attempt (a new run_id) at the same question (`turn_id`). A finished run is kept for KEEP_SECONDS, for a browser that comes back after the end; the saved conversation
(Recent) is what lasts. Everything here runs on the server's event loop, in memory: a restart forgets it.
"""
from __future__ import annotations

import asyncio
import time

from analyzer.llm import StopSignal

KEEP_SECONDS = 15 * 60
MAX_FINISHED = 20
EARLY_STOP_SECONDS = 5 * 60  # a stop that overtook its question (still uploading) waits this long for it
MAX_EARLY_STOPS = 50


class Run:
    def __init__(self, turn_id: str):
        self.turn_id = turn_id
        self.stop = StopSignal()
        self.at_model = False  # False while its prices and files are being prepared
        self.started = time.monotonic()
        self.finished: float | None = None
        self.outcome: tuple[str, dict] | None = None  # ("done" | "error" | "stopped", data)
        self.events: list[tuple[str, dict]] = []  # ("step" | "text", data), in order
        self.changed = asyncio.Event()

    def _wake(self) -> None:
        woken, self.changed = self.changed, asyncio.Event()
        woken.set()

    def add(self, kind: str, data: dict) -> None:
        if self.outcome is None:
            self.events.append((kind, data))
            self._wake()

    def finish(self, kind: str, data: dict) -> None:
        """The first outcome stands: a model that ends after the run was given up changes nothing."""
        if self.outcome is None:
            self.outcome, self.finished = (kind, data), time.monotonic()
            self.events = []  # whoever is following keeps its own reference; a newcomer only needs the outcome
            self._wake()

    async def follow(self, keepalive: float, limit: float):
        """Everything so far, then the rest as it happens: lists of (kind, data), the outcome last. An empty
        list means nothing happened for `keepalive` seconds; None that the run is past `limit` seconds."""
        events, seen = self.events, 0
        while True:
            changed = self.changed  # taken before looking, so nothing that comes in between is missed
            batch: list[tuple[str, dict]] = []
            for kind, data in events[seen:]:
                if kind == "text" and batch and batch[-1][0] == "text":  # deltas that arrived together go as one
                    batch[-1] = ("text", {"delta": batch[-1][1]["delta"] + data["delta"]})
                else:
                    batch.append((kind, data))
            seen = len(events)
            if self.outcome is not None:
                yield [*batch, self.outcome]
                return
            if batch:
                yield batch
                continue
            try:
                await asyncio.wait_for(changed.wait(), timeout=keepalive)
            except asyncio.TimeoutError:
                if time.monotonic() - self.started > limit:
                    yield None
                    return
                yield []


class Runs:
    def __init__(self):
        self._runs: dict[tuple[str, str], Run] = {}
        self._early_stops: dict[tuple[str, str], float] = {}

    def _sweep(self) -> None:
        now = time.monotonic()
        finished = sorted((k for k, r in self._runs.items() if r.finished is not None), key=lambda k: self._runs[k].finished)
        for i, key in enumerate(finished):
            if now - self._runs[key].finished > KEEP_SECONDS or i < len(finished) - MAX_FINISHED:
                del self._runs[key]
        self._early_stops = {k: at for k, at in list(self._early_stops.items())[-MAX_EARLY_STOPS:] if now - at <= EARLY_STOP_SECONDS}

    def get(self, user: str, run_id: str) -> Run | None:
        self._sweep()
        return self._runs.get((user, run_id))

    def add(self, user: str, run_id: str, turn_id: str) -> tuple[Run, bool, bool]:
        """(the run for this attempt, whether it is new, whether its stop came first). An attempt that comes again,
        or another one at a question that is being answered or was answered, joins the run there is: nothing is
        asked twice."""
        run = self.get(user, run_id)
        if run is not None:
            return run, False, False
        run = next((r for (u, _), r in self._runs.items() if u == user and r.turn_id == turn_id and not r.stop.stopped
                    and (r.outcome is None or r.outcome[0] == "done")), None)
        new = run is None
        run = self._runs[(user, run_id)] = run or Run(turn_id)
        return run, new, self._early_stops.pop((user, run_id), None) is not None

    def stop(self, user: str, run_id: str) -> Run | None:
        """The run to stop; without one, the stop is kept for an attempt still on its way here."""
        run = self.get(user, run_id)
        if run is None:
            self._early_stops[(user, run_id)] = time.monotonic()
        return run
