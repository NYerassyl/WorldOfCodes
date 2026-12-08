"""Real browser matchmaking test. Only a fresh localhost test stack is allowed."""
import json
import os
import secrets
import string
import time
from urllib.parse import urlparse
import httpx
from playwright.sync_api import sync_playwright

db = urlparse(os.environ.get("DATABASE_URL", ""))
assert db.hostname in {"127.0.0.1", "localhost"} and db.path == "/worldofcodes_browser_matchmaking_test", "isolated browser test DB required"
BASE = "http://127.0.0.1:4001"
client = httpx.Client(base_url=BASE, timeout=10, trust_env=False)

def account():
    name = "browser" + "".join(secrets.choice(string.ascii_lowercase) for _ in range(12))
    response = client.post("/api/auth/register", json={"email": name + "@example.com", "nickname": name, "password": "TestBrowser123!"})
    assert response.status_code == 201, f"registration HTTP {response.status_code}"
    result = response.json()
    assert len(result["token"].split(".")) == 3, "expected FastAPI JWT"
    return result["token"]

def snapshot(token):
    response = client.get("/api/battle/state", headers={"Authorization": "Bearer " + token})
    assert response.status_code == 200, f"state HTTP {response.status_code}"
    return response.json()

def wait_for(token, predicate, timeout=20):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        state = snapshot(token)
        if predicate(state):
            return state
        time.sleep(0.2)
    raise AssertionError("authoritative state did not reach expected condition")

def measured(state):
    q = state["queue"]
    return q["status"] == "QUEUED" and type(q.get("pingMs")) is int and 0 <= q["pingMs"] <= 250 and q.get("region") == "browser-ci"

with sync_playwright() as playwright:
    browser = playwright.chromium.launch(headless=True)
    a, b = account(), account()
    def open_arena(token):
        context = browser.new_context()
        # Token never printed; isolated browser context is discarded afterward.
        context.add_init_script(script="localStorage.setItem('worldofcodes-session-v1'," + json.dumps(token) + ")")
        page = context.new_page()
        page.goto(BASE + "/#duel")
        page.get_by_role("button", name="Find ranked opponent").wait_for(timeout=25000)
        page.wait_for_function("document.body.textContent.includes('Synced with server')")
        return context, page

    ac, ap = open_arena(a)
    bc, bp = open_arena(b)
    ap.get_by_role("button", name="Find ranked opponent").click()
    first = wait_for(a, measured)["queue"]["ticketId"]
    print("PASS browser ranked join stored server-measured RTT and configured region", flush=True)

    ap.reload()
    ap.get_by_role("button", name="Cancel queue").wait_for(timeout=15000)
    # Wait longer than both disconnect grace and default presence lease. Only
    # a resumed socket with periodic authenticated heartbeat keeps this ticket.
    deadline = time.monotonic() + 34
    while time.monotonic() < deadline:
        assert measured(snapshot(a)) and snapshot(a)["queue"]["ticketId"] == first, "ticket not preserved through reload / heartbeat"
        time.sleep(0.5)
    print("PASS browser reload and heartbeat preserve exact ticket", flush=True)

    ap.get_by_role("button", name="Cancel queue").click()
    wait_for(a, lambda state: state["queue"]["status"] == "NOT_QUEUED")
    ap.get_by_role("button", name="Find ranked opponent").wait_for()
    ap.get_by_role("button", name="Find ranked opponent").click()
    second = wait_for(a, measured)["queue"]["ticketId"]
    assert second != first
    stale = client.delete("/api/battle/ranked/queue", params={"ticketId": first}, headers={"Authorization": "Bearer " + a})
    assert stale.status_code == 200 and stale.json()["removed"] is False
    assert snapshot(a)["queue"]["ticketId"] == second
    print("PASS exact cancellation and stale-ticket fencing", flush=True)

    # Close the actual browser tab; no REST heartbeat may keep it alive.
    ac.close()
    wait_for(a, lambda state: state["queue"]["status"] == "NOT_QUEUED", timeout=35)
    print("PASS disconnected browser automatically leaves queue", flush=True)

    ac, ap = open_arena(a)
    ap.get_by_role("button", name="Find ranked opponent").click()
    wait_for(a, measured)
    bp.get_by_role("button", name="Find ranked opponent").click()
    lobby_a = wait_for(a, lambda state: bool(state["match"] and state["match"]["status"] == "PENDING"), timeout=30)["match"]
    lobby_b = wait_for(b, lambda state: bool(state["match"] and state["match"]["status"] == "PENDING"), timeout=30)["match"]
    assert lobby_a["id"] == lobby_b["id"]
    assert not lobby_a.get("problemId"), "the ready lobby must not expose the problem id"
    ap.get_by_text("READY CHECK", exact=False).first.wait_for(timeout=20000)
    bp.get_by_text("READY CHECK", exact=False).first.wait_for(timeout=20000)
    print("PASS both browsers show the PENDING ready lobby without the problem id", flush=True)
    ap.get_by_role("button", name="I'm ready").click()
    wait_for(a, lambda state: bool(state["match"] and state["match"]["status"] == "PENDING"))
    bp.get_by_role("button", name="I'm ready").click()
    match_a = wait_for(a, lambda state: bool(state["match"] and state["match"]["status"] == "ACTIVE"), timeout=30)["match"]
    match_b = wait_for(b, lambda state: bool(state["match"] and state["match"]["status"] == "ACTIVE"), timeout=30)["match"]
    assert match_a["id"] == match_b["id"] and match_a["problemId"] == match_b["problemId"]
    print("PASS both ready presses start the same PostgreSQL-backed ranked match", flush=True)
    ap.get_by_text("Match ID:", exact=False).first.wait_for(timeout=20000)
    bp.get_by_text("Match ID:", exact=False).first.wait_for(timeout=20000)
    assert match_a["id"] in ap.locator("body").inner_text()
    assert match_b["id"] in bp.locator("body").inner_text()
    print("PASS two browser accounts receive the same PostgreSQL-backed ranked match", flush=True)
    ac.close()
    bc.close()
    browser.close()

# No live user records; this dedicated ephemeral CI database is discarded.
client.close()
