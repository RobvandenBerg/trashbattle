#!/usr/bin/env python3

import functools
import http.server
import pathlib
import threading

from playwright.sync_api import sync_playwright


ROOT = pathlib.Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "public"
EASY_MULTIPLAYER_STUB = """
export const EasyMultiplayer = {
  performanceMode: {
    createSession(config) {
      globalThis.__trashBattleProductionConfig = config;
      return {
        connect() { globalThis.__trashBattleSessionConnected = true; },
        disconnect() {},
        getMirror() {
          return {
            tick: 0,
            state: {
              phase: 'waiting', phaseTick: 0, scoreStartedTick: null, round: 0,
              winnerSlot: null, players: {}, enemies: {}, items: {},
              trashcans: {}, floorEffects: {}, presentationEvents: [], slotClaims: {},
              level: { width: 2730, height: 2048, floors: {}, playerSpawns: {} },
              settings: {}, goalTicks: 0, goalStartedTick: null,
            },
          };
        },
        getRuntimeStatus() { return { finalizedFloor: 0 }; },
      };
    },
  },
};
"""


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, _format, *_args):
        pass


def start_server():
    handler = functools.partial(QuietHandler, directory=str(PUBLIC))
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server, f"http://127.0.0.1:{server.server_port}/client/game.html"


def assert_equal(actual, expected, label):
    if actual != expected:
        raise AssertionError(f"{label}: expected {expected!r}, got {actual!r}")


def run_browser(browser_type, page_url):
    browser = browser_type.launch(headless=True)
    try:
        page = browser.new_page()
        page.route(
            "**/easy_multiplayer/releases/0.4/EasyMultiplayer.js",
            lambda route: route.fulfill(
                status=200,
                content_type="text/javascript",
                headers={"Access-Control-Allow-Origin": "*"},
                body=EASY_MULTIPLAYER_STUB,
            ),
        )
        page.goto(page_url, wait_until="domcontentloaded")
        page.wait_for_function(
            "globalThis.__trashBattleSessionConnected === true "
            "&& !!globalThis.__trashBattleProductionConfig "
            "&& !!globalThis.trashBattleLocalInputController"
        )
        page.wait_for_function("globalThis.loaded === true")
        page.locator("#loadingScreen").click()

        canvas = page.locator("#game")
        canvas.wait_for(state="visible")
        box = canvas.bounding_box()
        if box is None:
            raise AssertionError("legacy game canvas has no clickable bounds")
        page.mouse.click(
            box["x"] + box["width"] * (341.25 / 2730),
            box["y"] + box["height"] * 0.5,
        )
        initial = page.evaluate("globalThis.__trashBattleProductionConfig.getLocalInputs()")
        assert_equal(initial["input"]["claimSlot"], 0, "slot claim")

        page.keyboard.down("ArrowRight")
        page.keyboard.down("ArrowRight")  # Browser repeat must not create another edge.
        page.keyboard.down("w")
        page.keyboard.down("Space")
        pressed = page.evaluate(
            """async () => {
              const config = globalThis.__trashBattleProductionConfig;
              const sampled = config.getLocalInputs();
              const mod = await import(config.game.module);
              const game = mod[config.game.export]();
              return {
                sampled,
                moveAxis: game.queries.moveAxis([sampled.input], Object.freeze({})),
                jumpHeld: game.queries.jumpHeld([sampled.input], Object.freeze({})),
                jumpPress: game.queries.jumpPress(
                  [sampled.input], Object.freeze({ lastConsumed: 0 })
                ),
                holdHeld: game.queries.holdHeld([sampled.input], Object.freeze({})),
              };
            }"""
        )
        assert_equal(pressed["sampled"]["input"]["right"], True, "right held")
        assert_equal(pressed["sampled"]["input"]["jump"], True, "jump held")
        assert_equal(pressed["sampled"]["input"]["hold"], True, "hold held")
        assert_equal(pressed["sampled"]["input"]["presses"]["right"], 1, "right edge")
        assert_equal(pressed["sampled"]["input"]["presses"]["jump"], 1, "jump edge")
        assert_equal(pressed["sampled"]["input"]["presses"]["hold"], 1, "hold edge")
        assert_equal(pressed["moveAxis"], 1, "moveAxis predicate")
        assert_equal(pressed["jumpHeld"], True, "jumpHeld predicate")
        assert_equal(pressed["jumpPress"], 1, "jumpPress predicate")
        assert_equal(pressed["holdHeld"], True, "holdHeld predicate")

        page.keyboard.up("ArrowRight")
        page.keyboard.up("w")
        page.keyboard.up("Space")
        released = page.evaluate("globalThis.__trashBattleProductionConfig.getLocalInputs()")
        assert_equal(released["input"]["right"], False, "right released")
        assert_equal(released["input"]["jump"], False, "jump released")
        assert_equal(released["input"]["hold"], False, "hold released")
        assert_equal(released["input"]["presses"]["jump"], 1, "release preserves counter")

        page.keyboard.press("ArrowUp")
        second_jump = page.evaluate(
            """async () => {
              const config = globalThis.__trashBattleProductionConfig;
              const sampled = config.getLocalInputs();
              const mod = await import(config.game.module);
              return {
                counter: sampled.input.presses.jump,
                edge: mod[config.game.export]().queries.jumpPress(
                  [sampled.input], Object.freeze({ lastConsumed: 1 })
                ),
              };
            }"""
        )
        assert_equal(second_jump, {"counter": 2, "edge": 2}, "second jump edge")

    finally:
        browser.close()


def main():
    server, page_url = start_server()
    try:
        with sync_playwright() as playwright:
            for name in ("chromium", "firefox"):
                run_browser(getattr(playwright, name), page_url)
                print(f"{name}: PASS (keyboard press/release and predicates)")
    finally:
        server.shutdown()
        server.server_close()


if __name__ == "__main__":
    main()
