#!/usr/bin/env python3

import importlib.util
import json
import pathlib
import time

from playwright.sync_api import sync_playwright


SHARED_TEST = pathlib.Path(__file__).with_name("shared-room-browser.test.py")
SPEC = importlib.util.spec_from_file_location("shared_room_browser_test", SHARED_TEST)
SHARED = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(SHARED)


def probe(page):
    return page.evaluate(
        """() => {
          const session = globalThis.trashBattleMultiplayerSession;
          const status = session.getRuntimeStatus();
          const mirror = session.getMirror();
          const state = mirror?.state ?? mirror;
          const engine = session.advanced?.engine;
          const reconstructedIds = engine?.reconstructedIds?.() ?? [];
          return {
            localId: status.localId,
            livePeerIds: status.livePeerIds ?? [],
            participantCount: status.participantCount,
            runtimeMode: status.runtimeMode,
            sessionKeys: Object.getOwnPropertyNames(session),
            sessionPrototypeKeys: Object.getOwnPropertyNames(Object.getPrototypeOf(session)),
            runtimeStatus: status,
            diagnostics: session.diagnostics?.(),
            coordinatorTick: engine?.tick,
            coordinatorParticipants: engine?.participants?.() ?? [],
            coordinatorInputs: Object.fromEntries(reconstructedIds.map((id) => [
              id,
              engine.inputChanges?.(id) ?? [],
            ])),
            phase: state?.phase,
            claims: state?.slotClaims ?? {},
            players: Object.keys(state?.players ?? {}).sort(),
          };
        }"""
    )


def main():
    server, page_without_room = SHARED.start_server()
    try:
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(headless=True)
            contexts = [browser.new_context(), browser.new_context()]
            pages = [context.new_page() for context in contexts]
            try:
                pages[0].goto(page_without_room, wait_until="domcontentloaded")
                pages[0].wait_for_function(
                    "new URL(location.href).searchParams.has('room')"
                )
                pages[1].goto(pages[0].url, wait_until="domcontentloaded")

                for page in pages:
                    page.wait_for_function(
                        "globalThis.loaded === true "
                        "&& !!globalThis.trashBattleMultiplayerSession",
                        timeout=60_000,
                    )
                    page.locator("#loadingScreen").click()
                    page.wait_for_function(
                        "trashBattleMultiplayerSession"
                        ".getRuntimeStatus().livePeerIds?.length === 1",
                        timeout=60_000,
                    )

                first_before, second_before = [probe(page) for page in pages]
                assert first_before["runtimeMode"] == "worker-multi-bus"
                assert second_before["runtimeMode"] == "worker-multi-bus"
                assert first_before["livePeerIds"] == [second_before["localId"]]
                assert second_before["livePeerIds"] == [first_before["localId"]]

                SHARED.click_canvas_world(pages[0], 213, 1024)
                SHARED.click_canvas_world(pages[1], 895.5, 1024)
                sampled_claims = [
                    page.evaluate("() => trashBattleGetLocalClaimSlot()")
                    for page in pages
                ]
                assert sampled_claims == [0, 1]

                deadline = time.monotonic() + 20
                while time.monotonic() < deadline:
                    states = [probe(page) for page in pages]
                    if all(
                        state["participantCount"] == 2
                        and sorted(map(int, state["claims"].keys())) == [0, 1]
                        and len(state["players"]) == 2
                        for state in states
                    ):
                        break
                    time.sleep(0.25)

                assert all(
                    state["participantCount"] == 2
                    and sorted(map(int, state["claims"].keys())) == [0, 1]
                    and len(state["players"]) == 2
                    for state in states
                ), "v0.4 worker peers did not converge:\n" + json.dumps(
                    states, indent=2, sort_keys=True
                )
            finally:
                for context in contexts:
                    context.close()
                browser.close()
    finally:
        server.shutdown()
        server.server_close()


if __name__ == "__main__":
    main()
