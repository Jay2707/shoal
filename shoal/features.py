"""Point-in-time features. Training and live scoring both run through FeatureStore, so they cannot drift apart."""
import math
from collections import defaultdict, deque
from copy import deepcopy

import numpy as np

from .world import CAT_IDX, tz_hours

HOUR, DAY = 3600, 86400

# name -> (label, unit)
FEATURES = {
    "amount": ("Amount", "$"),
    "amount_vs_avg": ("Amount vs card average", "×"),
    "amount_z": ("Amount deviation", "σ"),
    "count_10m": ("Transactions in 10 min", ""),
    "count_1h": ("Transactions in 1 h", ""),
    "count_24h": ("Transactions in 24 h", ""),
    "spend_24h_of_limit": ("24 h spend vs limit", "%"),
    "small_1h": ("Charges under $5 in 1 h", ""),
    "cvv_fail": ("CVV mismatch", "bool"),
    "cvv_fails_1h": ("CVV mismatches in 1 h", ""),
    "mins_since_last": ("Minutes since last use", "min"),
    "km_from_home": ("Distance from home", "km"),
    "speed_kmh": ("Implied travel speed", "km/h"),
    "online": ("Card not present", "bool"),
    "swipe": ("Magnetic stripe", "bool"),
    "device_age_h": ("Device age on this card", "h"),
    "device_cards": ("Other cards on this device", ""),
    "ip_cards": ("Other cards on this IP", ""),
    "ip_foreign": ("IP outside home country", "bool"),
    "new_merchant": ("First time at merchant", "bool"),
    "category_share": ("Share of card's history in category", "%"),
    "hour_share": ("Share of card's history near this hour", "%"),
    "local_hour": ("Local hour", ""),
    "category": ("Merchant category", "cat"),
}
NAMES = list(FEATURES)
IDX = {n: i for i, n in enumerate(NAMES)}
DEVICE_AGE_CAP = 720.0  # 30 days


def km_between(lat1, lon1, lat2, lon2):
    p1, p2 = math.radians(lat1), math.radians(lat2)
    a = math.sin((p2 - p1) / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(math.radians(lon2 - lon1) / 2) ** 2
    return 12742 * math.asin(min(1.0, math.sqrt(a)))


class CardState:
    __slots__ = ("n", "mean", "m2", "recent", "last_ts", "last_pos", "devices", "merchants", "cats", "hours")

    def __init__(self):
        self.n, self.mean, self.m2 = 0, 0.0, 0.0  # running log-amount mean and variance (Welford)
        self.recent = deque()  # (ts, amount, cvv_ok) in the last 24 h
        self.last_ts, self.last_pos = None, None
        self.devices, self.merchants = {}, set()
        self.cats, self.hours = [0] * len(CAT_IDX), [0] * 24


class FeatureStore:
    # shortcut: in-process memory, so one server process; move to Redis before running several workers
    def __init__(self, cards):
        self.cards = cards
        self.state = defaultdict(CardState)
        self.device_cards = defaultdict(dict)  # device -> {card: last seen}
        self.ip_cards = defaultdict(dict)

    def fork(self, card_ids):
        """A scratch copy for what-if scoring: writes to it never reach the live state."""
        copy = FeatureStore(self.cards)
        copy.state.update({c: deepcopy(self.state[c]) for c in card_ids if c in self.state})
        copy.device_cards.update({k: dict(v) for k, v in self.device_cards.items()})
        copy.ip_cards.update({k: dict(v) for k, v in self.ip_cards.items()})
        return copy

    def _others(self, index, key, card_id, ts):
        return sum(1 for c, seen in index.get(key, {}).items() if c != card_id and ts - seen < 30 * DAY) if key else 0

    def compute(self, t):
        """Feature vector for transaction t as known just before it happens. Does not change any state."""
        s, card = self.state.get(t["card_id"]) or CardState(), self.cards[t["card_id"]]
        ts, amount, online = t["ts"], t["amount"], t["channel"] == "online"
        c10 = c1 = c24 = small = fails = 0
        spend = 0.0
        for when, amt, ok in s.recent:
            age = ts - when
            if age < DAY:
                c24 += 1
                spend += amt
                if age < HOUR:
                    c1 += 1
                    small += amt < 5
                    fails += not ok
                    c10 += age < 600
        log_amount = math.log(amount)
        std = max(math.sqrt(s.m2 / s.n) if s.n > 1 else 0, .5)
        speed = 0.0
        if s.last_pos and not online:
            km = km_between(s.last_pos[1], s.last_pos[2], t["lat"], t["lon"])
            if km > 50:
                speed = min(km / max((ts - s.last_pos[0]) / HOUR, .1), 20000)
        hour = int(ts / HOUR + tz_hours(t["lon"])) % 24
        if online:
            first = s.devices.get(t["device"])
            device_age = min((ts - first) / HOUR, DEVICE_AGE_CAP) if first is not None else 0.0
        else:
            device_age = -1.0  # card present: no device to age
        return np.array([
            amount,
            math.exp(log_amount - s.mean) if s.n else 1.0,
            (log_amount - s.mean) / std if s.n else 0.0,
            c10, c1, c24,
            100 * (spend + amount) / card["limit"],
            small, not t["cvv_ok"], fails,
            min((ts - s.last_ts) / 60, 43200) if s.last_ts else 43200,
            km_between(card["lat"], card["lon"], t["lat"], t["lon"]),
            speed, online, t["channel"] == "swipe", device_age,
            self._others(self.device_cards, t["device"], t["card_id"], ts),
            self._others(self.ip_cards, t["ip"], t["card_id"], ts),
            online and t["country"] != card["country"],
            t["merchant_id"] not in s.merchants,
            100 * s.cats[CAT_IDX[t["category"]]] / s.n if s.n else 0.0,
            100 * sum(s.hours[(hour + d) % 24] for d in (-1, 0, 1)) / s.n if s.n else 0.0,
            hour,
            CAT_IDX[t["category"]],
        ], dtype=np.float32)

    def update(self, t):
        """Fold a transaction that has now happened into the card, device and IP state."""
        s, ts = self.state[t["card_id"]], t["ts"]
        s.n += 1
        delta = math.log(t["amount"]) - s.mean
        s.mean += delta / s.n
        s.m2 += delta * (math.log(t["amount"]) - s.mean)
        while s.recent and ts - s.recent[0][0] >= DAY:
            s.recent.popleft()
        s.recent.append((ts, t["amount"], t["cvv_ok"]))
        s.last_ts = ts
        if t["channel"] != "online":
            s.last_pos = (ts, t["lat"], t["lon"])
        if t["device"]:
            s.devices.setdefault(t["device"], ts)
            self.device_cards[t["device"]][t["card_id"]] = ts
        if t["ip"]:
            self.ip_cards[t["ip"]][t["card_id"]] = ts
        s.merchants.add(t["merchant_id"])
        s.cats[CAT_IDX[t["category"]]] += 1
        s.hours[int(ts / HOUR + tz_hours(t["lon"])) % 24] += 1
