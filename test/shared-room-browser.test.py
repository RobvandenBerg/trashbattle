#!/usr/bin/env python3

import functools
import http.server
import pathlib
import os
import threading
import time
import urllib.request
from urllib.parse import parse_qs, urlparse

from playwright.sync_api import sync_playwright


ROOT = pathlib.Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "public"


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, _format, *_args):
        pass


def start_server():
    handler = functools.partial(QuietHandler, directory=str(PUBLIC))
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    server.daemon_threads = True
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server, f"http://127.0.0.1:{server.server_port}/client/game.html"


def mirror_ready(page):
    return page.evaluate(
        """() => {
          const session = globalThis.trashBattleMultiplayerSession;
          if (!session) return null;
          const status = session.getRuntimeStatus?.();
          const mirror = session.getMirror?.();
          const state = mirror?.state ?? mirror;
          return {
            connected: status?.connected === true,
            runtimeMode: status?.runtimeMode,
            runtimeFallback: status?.runtimeFallback ?? null,
            localId: status?.localId,
            participantCount: status?.participantCount,
            livePeerIds: status?.livePeerIds ?? [],
            tick: status?.tick,
            phase: state?.phase,
            phaseTick: state?.phaseTick,
            round: state?.round,
            slots: state?.roundStart?.startedSlots ?? [],
            claims: state?.slotClaims ?? {},
            players: Object.keys(state?.players ?? {}).sort(),
          };
        }"""
    )


def click_canvas_world(page, x, y):
    canvas = page.locator("#game")
    canvas.wait_for(state="visible")
    box = canvas.bounding_box()
    dimensions = canvas.evaluate(
        "(element) => ({ width: element.width, height: element.height })"
    )
    if not box or not dimensions["width"] or not dimensions["height"]:
        raise AssertionError(
            f"canvas has no clickable dimensions: box={box}, dimensions={dimensions}"
        )
    client_x = box["x"] + x * box["width"] / 2730
    client_y = box["y"] + y * box["height"] / 2048
    target = page.evaluate(
        """({ x, y }) => {
          const element = document.elementFromPoint(x, y);
          return {
            id: element?.id,
            tagName: element?.tagName,
            canvasState: game?.state,
          };
        }""",
        {"x": client_x, "y": client_y},
    )
    if target["id"] != "game":
        raise AssertionError(f"canvas click intercepted at ({client_x}, {client_y}): {target}")
    page.mouse.click(client_x, client_y)


def main():
    live_url = os.environ.get("TRASH_BATTLE_BROWSER_URL")
    server = None
    if live_url:
        page_without_room = live_url
    else:
        server, page_without_room = start_server()
    try:
        trystero_bundle = None
        if not live_url:
            trystero_request = urllib.request.Request(
                "https://client.webspacebrowser.com/js/Networking/trystero-torrent.min.js",
                headers={"User-Agent": "Mozilla/5.0 Trash-Battle-integration-test"},
            )
            with urllib.request.urlopen(trystero_request, timeout=30) as response:
                trystero_bundle = response.read()
        with sync_playwright() as playwright:
            first_browser = playwright.chromium.launch(headless=True)
            second_browser_type = os.environ.get("TRASH_BATTLE_SECOND_BROWSER", "chromium")
            second_browser = (
                first_browser
                if second_browser_type == "chromium"
                else getattr(playwright, second_browser_type).launch(headless=True)
            )
            first_context = first_browser.new_context()
            second_context = second_browser.new_context()
            try:
                first = first_context.new_page()
                second = second_context.new_page()
                errors = []
                for label, page in (("first", first), ("second", second)):
                    page.on("pageerror", lambda error, peer=label: errors.append(f"{peer}: {error}"))
                    if trystero_bundle is not None:
                        page.route(
                            "**/js/Networking/trystero-torrent.min.js",
                            lambda route: route.fulfill(
                                status=200,
                                content_type="text/javascript",
                                headers={"Access-Control-Allow-Origin": "*"},
                                body=trystero_bundle,
                            ),
                        )

                first.goto(page_without_room, wait_until="domcontentloaded", timeout=60_000)
                first.wait_for_function(
                    "new URL(location.href).searchParams.has('room')",
                    timeout=30_000,
                )
                shared_url = first.url
                print(f"generated shared URL: {shared_url}", flush=True)
                room_values = parse_qs(urlparse(shared_url).query).get("room", [])
                if len(room_values) != 1 or not room_values[0]:
                    raise AssertionError(f"first peer did not generate one room id: {shared_url}")

                second.goto(shared_url, wait_until="domcontentloaded", timeout=60_000)
                if second.url != shared_url:
                    raise AssertionError(f"second peer changed shared URL: {second.url} != {shared_url}")

                for page in (first, second):
                    page.wait_for_function(
                        "!!globalThis.trashBattleMultiplayerSession",
                        timeout=60_000,
                    )
                    page.wait_for_function("globalThis.loaded === true", timeout=60_000)
                    page.locator("#loadingScreen").click()
                    page.wait_for_function("globalThis.game?.state === 'lobby'", timeout=30_000)
                print("both production sessions created", flush=True)

                click_canvas_world(first, 213, 1024)
                click_canvas_world(second, 895.5, 1024)
                sampled_claims = [
                    page.evaluate("() => trashBattleGetLocalClaimSlot()")
                    for page in (first, second)
                ]
                if sampled_claims != [0, 1]:
                    raise AssertionError(f"slot UI did not reach production samplers: {sampled_claims}")

                claim_deadline = time.monotonic() + 30
                while time.monotonic() < claim_deadline:
                    claimed_states = [mirror_ready(first), mirror_ready(second)]
                    if all(
                        state
                        and state["participantCount"] == 2
                        and sorted(map(int, state["claims"].keys())) == [0, 1]
                        for state in claimed_states
                    ):
                        break
                    time.sleep(0.25)
                else:
                    raise AssertionError(
                        f"shared room claims did not converge: {claimed_states}"
                    )

                click_canvas_world(first, 1365, 1800)

                deadline = time.monotonic() + 90
                next_diagnostic = time.monotonic() + 10
                characters_selected = False
                while time.monotonic() < deadline:
                    first_probe = mirror_ready(first)
                    second_probe = mirror_ready(second)
                    if (
                        not characters_selected
                        and first_probe
                        and second_probe
                        and first_probe["phase"] == "playerselection"
                        and second_probe["phase"] == "playerselection"
                    ):
                        click_canvas_world(first, 895.8, 672)
                        click_canvas_world(second, 1578.3, 672)
                        characters_selected = True
                    if all(
                        state
                        and state["phase"] == "game"
                        and state["round"] == 1
                        and state["slots"] == [0, 1]
                        and len(state["players"]) == 2
                        for state in (first_probe, second_probe)
                    ):
                        break
                    if time.monotonic() >= next_diagnostic:
                        print(f"waiting: first={first_probe}, second={second_probe}", flush=True)
                        next_diagnostic = time.monotonic() + 10
                    time.sleep(1)
                else:
                    raise AssertionError(
                        "shared room did not start; "
                        f"first={first_probe}, second={second_probe}, errors={errors}"
                    )

                first_state = mirror_ready(first)
                second_state = mirror_ready(second)
                for label, state in (("first", first_state), ("second", second_state)):
                    if not state["connected"]:
                        raise AssertionError(f"{label} production session is not connected: {state}")
                    if state["runtimeMode"] != "worker-multi-bus" or state["runtimeFallback"] is not None:
                        raise AssertionError(f"{label} did not retain production worker runtime: {state}")
                    if state["phase"] != "game" or state["round"] != 1 or state["slots"] != [0, 1]:
                        raise AssertionError(f"{label} did not reach normal round start: {state}")
                if first_state["claims"] != second_state["claims"]:
                    raise AssertionError(f"peer claims diverged: {first_state} != {second_state}")
                if first_state["players"] != second_state["players"]:
                    raise AssertionError(f"peer players diverged: {first_state} != {second_state}")
                for label, state in (("first", first_state), ("second", second_state)):
                    if not isinstance(state["localId"], str) or not state["localId"]:
                        raise AssertionError(f"{label} has no stable nonempty localId: {state}")
                if first_state["localId"] == second_state["localId"]:
                    raise AssertionError(
                        f"independent peers reported the same localId: {first_state} != {second_state}"
                    )
                if len(first_state["livePeerIds"]) != 1 or len(second_state["livePeerIds"]) != 1:
                    raise AssertionError(
                        f"expected exactly one live peer each: {first_state} != {second_state}"
                    )
                if first_state["livePeerIds"] != [second_state["localId"]]:
                    raise AssertionError(
                        f"first peer is not reciprocally linked to second: {first_state} != {second_state}"
                    )
                if second_state["livePeerIds"] != [first_state["localId"]]:
                    raise AssertionError(
                        f"second peer is not reciprocally linked to first: {first_state} != {second_state}"
                    )
                if errors:
                    raise AssertionError("browser errors:\n" + "\n".join(errors))

                print(f"shared URL: {shared_url}")
                print("two production WebRTC peers: PASS (slots [0,1], round 1, worker-multi-bus)")
            finally:
                first_context.close()
                second_context.close()
                if second_browser is not first_browser:
                    second_browser.close()
                first_browser.close()
    finally:
        if server is not None:
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    main()
