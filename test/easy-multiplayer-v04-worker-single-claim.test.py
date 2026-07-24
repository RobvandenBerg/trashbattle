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


def main():
    server, page_url = SHARED.start_server()
    try:
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(headless=True)
            page = browser.new_page()
            try:
                page.goto(page_url, wait_until="domcontentloaded")
                page.wait_for_function(
                    "globalThis.loaded === true "
                    "&& !!globalThis.trashBattleMultiplayerSession",
                    timeout=60_000,
                )
                page.locator("#loadingScreen").click()
                page.wait_for_function("game?.state === 'lobby'")

                SHARED.click_canvas_world(page, 1578, 1024)
                claimed_slot = page.evaluate("() => trashBattleGetLocalClaimSlot()")
                assert claimed_slot == 2

                deadline = time.monotonic() + 10
                while time.monotonic() < deadline:
                    result = page.evaluate(
                        """() => {
                          const session = trashBattleMultiplayerSession;
                          const status = session.getRuntimeStatus();
                          const mirror = session.getMirror();
                          const state = mirror?.state ?? mirror;
                          return {
                            runtimeMode: status.runtimeMode,
                            localId: status.localId,
                            participantCount: status.participantCount,
                            claims: state?.slotClaims ?? {},
                            players: Object.keys(state?.players ?? {}),
                          };
                        }"""
                    )
                    if (
                        result["participantCount"] == 1
                        and result["claims"].get("2") == result["localId"]
                        and result["players"] == [result["localId"]]
                    ):
                        break
                    time.sleep(0.25)

                assert result["runtimeMode"] == "worker-multi-bus"
                assert (
                    result["participantCount"] == 1
                    and result["claims"].get("2") == result["localId"]
                    and result["players"] == [result["localId"]]
                ), "v0.4 worker ignored a valid local discoverable claim:\n" + json.dumps(
                    {"claimedSlot": claimed_slot, "runtime": result},
                    indent=2,
                    sort_keys=True,
                )

                SHARED.click_canvas_world(page, 1578, 1024)
                page.wait_for_function(
                    """() => {
                      const session = trashBattleMultiplayerSession;
                      const status = session.getRuntimeStatus();
                      const mirror = session.getMirror();
                      const state = mirror?.state ?? mirror;
                      return status.participantCount === 0
                        && Object.keys(state?.slotClaims ?? {}).length === 0
                        && Object.keys(state?.players ?? {}).length === 0;
                    }""",
                    timeout=10_000,
                )
            finally:
                browser.close()
    finally:
        server.shutdown()
        server.server_close()


if __name__ == "__main__":
    main()
