from datetime import datetime, timedelta, timezone
import json

import pytest
import requests

from src import buzz

NOW = datetime(2026, 12, 31, 12, tzinfo=timezone.utc)
NAMES = ["Brock Purdy", "Josh Allen", "Jaxon Smith-Njigba", "Jordan Love"]


def _payload(*titles, age=0):
    published = (NOW - timedelta(days=age)).isoformat(timespec="seconds")
    return {"pulled_at_utc": NOW.isoformat(timespec="seconds"),
            "headlines": [{"title": t, "outlet": "ESPN", "url": "https://x", "published": published} for t in titles]}


def _feed(*titles):
    items = "".join(
        f"<item><title>{t} - ESPN</title><link>https://x/{i}</link>"
        f"<pubDate>Thu, 31 Dec 2026 0{i}:00:00 GMT</pubDate><source url='https://espn.com'>ESPN</source></item>"
        for i, t in enumerate(titles))

    class Response:
        content = f"<rss><channel>{items}</channel></rss>".encode()

        def raise_for_status(self):
            pass
    return lambda *args, **kwargs: Response()


def test_share_counts_names_and_ignores_wording():
    result = buzz.score(_payload("Purdy leads MVP race", "Can JSN, first WR MVP ever, hit 2,000?",
                                 "Purdy or Allen for MVP?", "MVP odds update"), NAMES)
    assert result["Brock Purdy"] == {"share": pytest.approx(2 / 3), "headlines": 2}
    assert result["Josh Allen"]["share"] == result["Jaxon Smith-Njigba"]["share"] == pytest.approx(1 / 3)


def test_every_player_is_treated_the_same():
    template = "{} makes his MVP case as the first WR to do it"
    shares = {buzz.score(_payload(template.format(n), "Josh Allen wins"), [n, "Josh Allen"])[n]["share"]
              for n in NAMES if n != "Josh Allen"}
    assert shares == {0.5}


def test_common_words_need_a_full_name():
    assert not buzz.name_pattern("Jordan Love").search("Why voters love this MVP race")
    assert buzz.name_pattern("Jordan Love").search("Jordan Love for MVP")
    assert buzz.name_pattern("Jaxon Smith-Njigba").search("JSN’s MVP push")
    assert not buzz.name_pattern("Josh Allen").search("Fallen star wins MVP")


def test_newer_headlines_count_more():
    payload = _payload("Purdy MVP")
    payload["headlines"] += _payload("Allen MVP", age=3)["headlines"]
    result = buzz.score(payload, NAMES)
    assert result["Brock Purdy"]["share"] == pytest.approx(2 / 3)


def test_refresh_merges_dedupes_and_expires(tmp_path):
    path = tmp_path / "headlines.json"
    old = _payload("Purdy is MVP", age=2)
    old["headlines"] += _payload("Ancient MVP story", age=9)["headlines"]
    path.write_text(json.dumps(old), encoding="utf-8")
    result = buzz.refresh_headlines(path=path, now=NOW, get=_feed("Purdy is MVP", "Allen is MVP"))
    assert [r["title"] for r in result["headlines"]] == ["Allen is MVP", "Purdy is MVP"]
    assert json.loads(path.read_text(encoding="utf-8")) == result


def test_a_blocked_feed_keeps_yesterday(tmp_path):
    path = tmp_path / "headlines.json"
    path.write_text(json.dumps(_payload("Purdy is MVP")), encoding="utf-8")

    def blocked(*args, **kwargs):
        raise requests.HTTPError("429")
    with pytest.warns(UserWarning, match="keeping stored"):
        assert buzz.refresh_headlines(path=path, now=NOW, get=blocked)["headlines"][0]["title"] == "Purdy is MVP"


def test_same_limit_for_every_player():
    takes = [{"player": "Jaxon Smith-Njigba", "date": "2026-12-30", "text": str(i)} for i in range(5)]
    takes += [{"player": "Josh Allen", "date": "2026-12-30", "text": "a"}, {"player": "Josh Allen", "date": "2026-12-01", "text": "old"}]
    kept = buzz.recent_takes(takes, "2026-12-31")
    assert [t["player"] for t in kept] == ["Jaxon Smith-Njigba"] * 2 + ["Josh Allen"]
    picks = buzz.pick_headlines(_payload("Purdy MVP", "Purdy again MVP", "Allen over Purdy for MVP"), NAMES)
    assert [p["player"] for p in picks] == ["Brock Purdy", "Josh Allen"]


def test_mix_with_buzz():
    model = {"A": 0.6, "B": 0.4}
    poll = {"published": "2027-01-01", "votes": {"B": 25}}
    fresh = buzz.with_buzz(model, {"A": 0.5, "B": 0.5}, poll, "2027-01-05")
    assert fresh["A"] == pytest.approx((0.6 + (0.5 + 0) / 2) / 2)
    assert sum(fresh.values()) == pytest.approx(1)
    # An old poll stops counting, and with no talk at all the model stands alone.
    stale = buzz.with_buzz(model, {"A": 0.5, "B": 0.5}, poll, "2027-01-20")
    assert stale["A"] == pytest.approx(0.55)
    assert buzz.with_buzz(model, {}, poll, "2027-01-20") == model
