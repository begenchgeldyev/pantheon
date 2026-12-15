"""Passive until the separate monitor service is explicitly started."""

import copy
import datetime as dt
import fcntl
import json
import os
import re
import threading
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from html.parser import HTMLParser
from pathlib import Path
from zoneinfo import ZoneInfo

from native import NativeAdapter
from state import atomic_write, protected_dir

SITE = "https://begenchgeldyev.com"
ZONE = ZoneInfo("Asia/Tomsk")
LABEL = {
    "home": "Главная",
    "resume": "Резюме",
    "projects": "Каталог проектов",
    "terminal": "Терминал",
}
REASONS = {"ok", "offline", "empty", "timeout", "resume", "interrupted", "upstream"}
ROOT = Path.home() / ".local/state/pantheon/portfolio"
CONFIG = Path.home() / ".config/pantheon"
OWNER = Path.home() / "bin/remind-impl/owner-chat"


def now():
    return time.time_ns() // 1_000_000


def private(path):
    info = path.lstat()
    if (
        path.is_symlink()
        or not path.is_file()
        or info.st_uid != os.getuid()
        or info.st_mode & 0o077
    ):
        raise ValueError("unsafe configuration")
    return path.read_text().strip()


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def request(path, fragment=False, *, scope=None, timeout=10, post=False):
    headers = {"User-Agent": "PantheonBot/1.0", "Cache-Control": "no-cache"}
    if fragment:
        headers["HX-Request"] = "true"
    if scope:
        secret = private(CONFIG / scope)
        if not re.fullmatch(r"[!-~]{32,1024}", secret):
            raise ValueError("invalid credential")
        headers["Authorization"] = "Bearer " + secret
    req = urllib.request.Request(
        SITE + path, headers=headers, method="POST" if post else "GET"
    )
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect)
    expected = (
        "application/json"
        if scope or (path == "/api/projects" and not fragment)
        else "text/html"
    )
    with opener.open(req, timeout=timeout) as response:
        if response.status != 200 or response.headers.get_content_type() != expected:
            raise ValueError("unexpected response")
        limit = 1048576 if scope else 16 * 1048576
        data = response.read(limit + 1)
        if len(data) > limit:
            raise ValueError("oversized response")
        return data.decode("utf-8")


class CatalogHTML(HTMLParser):
    def __init__(self, source):
        super().__init__()
        self.gallery = self.card = self.link = self.empty = self.document = False
        self.feed(source)

    def handle_starttag(self, tag, attrs):
        values = dict(attrs)
        classes = (values.get("class") or "").split()
        if (
            values.get("id") == "project-gallery"
            and values.get("hx-get") == "/api/projects"
        ):
            self.gallery = True
        if tag == "article" and "project-card" in classes:
            self.card = True
        if (
            tag == "a"
            and self.card
            and "project-card-link" in classes
            and re.fullmatch(r"/projects/\d+", values.get("href") or "")
        ):
            self.link = True
        if "project-empty" in classes:
            self.empty = True
        if tag in ("html", "body"):
            self.document = True

    def handle_endtag(self, tag):
        if tag == "article":
            self.card = False


def catalog(read=request):
    with ThreadPoolExecutor(3) as pool:
        page = pool.submit(read, "/projects")
        listing = pool.submit(read, "/api/projects")
        fragment = pool.submit(read, "/api/projects", True)
        items = json.loads(listing.result()).get("projects")
        doc = CatalogHTML(fragment.result())
        return (
            CatalogHTML(page.result()).gallery
            and isinstance(items, list)
            and not doc.document
            and (doc.link and not doc.empty if items else doc.empty and not doc.link)
        )


class Ledger:
    def __init__(self, path):
        self.path = path
        self.lock = threading.Lock()
        self.state = (
            json.loads(private(path))
            if path.exists()
            else {
                "generation": "",
                "cursor": 0,
                "active": {},
                "notices": [],
                "health": {},
                "slot": -1,
            }
        )
        for notice in self.state["notices"]:
            if notice["status"] == "claimed":
                notice["status"] = "uncertain"
        self.save(self.state)

    def save(self, data):
        atomic_write(self.path, (json.dumps(data, sort_keys=True) + "\n").encode())
        self.state = data

    def change(self, fn):
        with self.lock:
            data = copy.deepcopy(self.state)
            value = fn(data)
            self.save(data)
            return value

    def health(self, name, status):
        self.change(lambda data: data["health"].update({name: [status, now()]}))

    @staticmethod
    def transition(data, target, reason, at, origin, started):
        active = data["active"]
        incident = active.get(target)
        if reason == "ok":
            if not incident or started < incident["latest"]:
                return
            if origin == "probe" and incident["full"]:
                return
            del active[target]
            duration = max(0, at - incident["opened"]) // 1000
        else:
            if incident:
                incident["full"] |= origin == "visitor"
                incident["latest"] = max(incident["latest"], at)
                return
            active[target] = {"full": origin == "visitor", "opened": at, "latest": at}
            duration = None
        notices = data["notices"]
        notices.append(
            dict(
                status="pending",
                target=target,
                at=at,
                reason=reason,
                duration=duration,
                attempts=0,
                due=0,
            )
        )
        if len(notices) > 512:
            for index, item in enumerate(notices):
                if item["status"] in ("sent", "uncertain", "failed"):
                    del notices[index]
                    break

    def observe(self, target, ok, reason="https", started=None):
        at = now()

        def apply(data):
            data["health"][target] = ["ok" if ok else reason, at]
            self.transition(
                data, target, "ok" if ok else reason, at, "probe", started or at
            )

        self.change(apply)

    def consume(self, batch):
        def apply(data):
            generation = batch["generation"]
            if not re.fullmatch(r"[a-zA-Z0-9-]{1,64}", generation):
                raise ValueError("invalid generation")
            if generation != data["generation"]:
                if data["generation"]:
                    data["health"]["last_gap"] = ["generation", now()]
                data.update(generation=generation, cursor=0)
            if data["cursor"] > batch["last"]:
                data["cursor"] = 0
                data["health"]["last_gap"] = ["rewind", now()]
            if batch["gap"] or data["cursor"] < batch["first"] - 1:
                data["health"]["last_gap"] = ["gap", now()]
                data["cursor"] = max(data["cursor"], batch["first"] - 1)
            for event in batch["events"]:
                if event["seq"] <= data["cursor"]:
                    continue
                if (
                    event["seq"] != data["cursor"] + 1
                    or event["origin"] not in ("visitor", "probe")
                    or event["outcome"] not in REASONS
                    or type(event["at"]) is not int
                    or type(event["started"]) is not int
                ):
                    raise ValueError("invalid outcome")
                self.transition(
                    data,
                    "terminal",
                    event["outcome"],
                    event["at"],
                    event["origin"],
                    event["started"],
                )
                data["cursor"] = event["seq"]
            data["health"]["feed"] = ["gap" if batch["gap"] else "ok", now()]

        self.change(apply)

    def claim(self, target=None):
        def take(data):
            for notice in data["notices"]:
                if target and notice["target"] != target:
                    continue
                if notice["status"] == "claimed":
                    return
                if notice["status"] == "pending":
                    if notice["due"] > now():
                        return
                    notice["attempts"] += 1
                    notice["status"] = "claimed"
                    notice["attempted_at"] = now()
                    return notice.copy()

        if any(
            n["status"] == "pending"
            and (not target or n["target"] == target)
            and n["due"] <= now()
            for n in self.state["notices"]
        ):
            return self.change(take)
        return None


def deliver(ledger, send, target=None):
    item = ledger.claim(target)
    if not item:
        return
    stamp = dt.datetime.fromtimestamp(item["at"] / 1000, ZONE).strftime(
        "%d.%m %H:%M:%S"
    )
    status = (
        "сбой (" + item["reason"] + ")"
        if item["duration"] is None
        else f"работает снова, простой {item['duration']} с"
    )
    text = f"{LABEL[item['target']]} — {status}. {stamp} Томск."
    outcome = "uncertain"
    try:
        receipt = send(text)
        if receipt.outcome == "sent":
            outcome = "sent"
        elif receipt.retry_safe:
            outcome = "pending" if item["attempts"] < 3 else "failed"
    finally:

        def finish(data):
            record = next(n for n in data["notices"] if n == item)
            record.update(
                status=outcome, updated_at=now(), due=now() + 60000 * item["attempts"]
            )

        ledger.change(finish)


def public_check(ledger, target, check, sleep=time.sleep):
    def valid():
        try:
            return check()
        except Exception:
            return False

    if not valid():
        sleep(30)
        ledger.observe(target, valid())
    else:
        ledger.observe(target, True)


def feed(ledger):
    state = ledger.state
    params = urllib.parse.urlencode(
        dict(generation=state["generation"], after=state["cursor"])
    )
    batch = json.loads(
        request(
            "/api/pantheon/terminal-events?" + params,
            scope="portfolio-events",
            timeout=22,
        )
    )
    if batch.get("version") != 1:
        raise ValueError("incompatible event feed")
    ledger.consume(batch)
    if not batch["events"]:
        time.sleep(0.5)


def probe(ledger):
    started = now()
    slot = started // 10800000
    if slot <= ledger.state["slot"]:
        return
    ledger.change(lambda data: data.update(slot=slot))
    try:
        result = json.loads(
            request(
                "/api/pantheon/model-check",
                scope="portfolio-check",
                post=True,
                timeout=40,
            )
        )
        if result.get("version") != 1 or result["outcome"] not in REASONS:
            raise ValueError()
        ledger.health("probe", result["outcome"])
    except urllib.error.HTTPError as error:
        if error.code == 409:
            ledger.health("probe", "reserved")
        else:
            ledger.observe("terminal", False, "probe-endpoint", started)
    except Exception:
        ledger.observe("terminal", False, "probe-endpoint", started)


def native_sender():
    return NativeAdapter(os.environ.get("PANTHEON_NATIVE_EXECUTABLE", "openclaw"))


def run():
    protected_dir(ROOT)
    with (ROOT / "lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        ledger = Ledger(ROOT / "monitor.json")
        owner = private(OWNER)
        if not re.fullmatch("[1-9][0-9]{0,18}", owner):
            raise ValueError("invalid owner")
        native = native_sender()

        def send(message):
            if private(OWNER) != owner:
                raise ValueError("owner changed")
            return native.send_owner(owner, message)

        def repeat(name, action, delay):
            while True:
                started = time.monotonic()
                try:
                    action()
                except Exception:
                    ledger.health(name, "unavailable")
                    time.sleep(2)
                time.sleep(max(0, delay - (time.monotonic() - started)))

        jobs = [
            (
                "home",
                lambda: public_check(
                    ledger, "home", lambda: 'id="terminal-body"' in request("/")
                ),
                300,
            ),
            (
                "resume",
                lambda: public_check(
                    ledger, "resume", lambda: "data-cv-left" in request("/resume")
                ),
                300,
            ),
            ("projects", lambda: public_check(ledger, "projects", catalog), 300),
        ]
        if (CONFIG / "portfolio-events").exists():
            jobs.append(("feed", lambda: feed(ledger), 0))
            if (CONFIG / "portfolio-check").exists():
                jobs.append(("probe", lambda: probe(ledger), 30))
        jobs.extend(
            ("sender-" + key, lambda key=key: deliver(ledger, send, key), 0.2)
            for key in LABEL
        )
        workers = [
            threading.Thread(target=repeat, args=job, daemon=True) for job in jobs
        ]
        for worker in workers:
            worker.start()
        while all(worker.is_alive() for worker in workers):
            time.sleep(1)
        raise RuntimeError("monitor worker stopped")


if __name__ == "__main__":
    run()
