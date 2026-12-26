"""Synthetic cardholders, merchants and transactions. No real people, cards or shops."""
import math
import random

DAY = 86400

# name, country, lat, lon, weight
CITIES = [
    ("New York", "US", 40.71, -74.01, 9), ("Los Angeles", "US", 34.05, -118.24, 7), ("Chicago", "US", 41.88, -87.63, 5),
    ("Houston", "US", 29.76, -95.37, 4), ("Seattle", "US", 47.61, -122.33, 3), ("Miami", "US", 25.76, -80.19, 3),
    ("Denver", "US", 39.74, -104.99, 2), ("Atlanta", "US", 33.75, -84.39, 3), ("Boston", "US", 42.36, -71.06, 3),
    ("Toronto", "CA", 43.65, -79.38, 4), ("Vancouver", "CA", 49.28, -123.12, 2), ("Mexico City", "MX", 19.43, -99.13, 3),
    ("São Paulo", "BR", -23.55, -46.63, 4), ("Buenos Aires", "AR", -34.60, -58.38, 2), ("Bogotá", "CO", 4.71, -74.07, 1),
    ("Lima", "PE", -12.05, -77.04, 1), ("London", "GB", 51.51, -0.13, 8), ("Manchester", "GB", 53.48, -2.24, 3),
    ("Edinburgh", "GB", 55.95, -3.19, 1), ("Dublin", "IE", 53.35, -6.26, 2), ("Paris", "FR", 48.86, 2.35, 5),
    ("Lyon", "FR", 45.76, 4.84, 1), ("Madrid", "ES", 40.42, -3.70, 3), ("Barcelona", "ES", 41.39, 2.17, 2),
    ("Lisbon", "PT", 38.72, -9.14, 1), ("Berlin", "DE", 52.52, 13.41, 4), ("Munich", "DE", 48.14, 11.58, 2),
    ("Amsterdam", "NL", 52.37, 4.90, 2), ("Stockholm", "SE", 59.33, 18.07, 1), ("Warsaw", "PL", 52.23, 21.01, 2),
    ("Rome", "IT", 41.90, 12.50, 2), ("Milan", "IT", 45.46, 9.19, 2), ("Bucharest", "RO", 44.43, 26.10, 1),
    ("Istanbul", "TR", 41.01, 28.98, 2), ("Lagos", "NG", 6.52, 3.38, 2), ("Nairobi", "KE", -1.29, 36.82, 1),
    ("Johannesburg", "ZA", -26.20, 28.05, 2), ("Cairo", "EG", 30.04, 31.24, 1), ("Dubai", "AE", 25.20, 55.27, 2),
    ("Mumbai", "IN", 19.08, 72.88, 6), ("Delhi", "IN", 28.61, 77.21, 5), ("Bengaluru", "IN", 12.97, 77.59, 4),
    ("Singapore", "SG", 1.35, 103.82, 3), ("Bangkok", "TH", 13.76, 100.50, 2), ("Jakarta", "ID", -6.21, 106.85, 2),
    ("Manila", "PH", 14.60, 120.98, 1), ("Hong Kong", "HK", 22.32, 114.17, 2), ("Seoul", "KR", 37.57, 126.98, 2),
    ("Tokyo", "JP", 35.68, 139.69, 4), ("Osaka", "JP", 34.69, 135.50, 2), ("Sydney", "AU", -33.87, 151.21, 4),
    ("Melbourne", "AU", -37.81, 144.96, 2), ("Auckland", "NZ", -36.85, 174.76, 1),
]
CITY = {c[0]: c for c in CITIES}

# name, median amount, log-sigma, share bought online, frequency weight, shop nouns
CATEGORIES = [
    ("Groceries", 38, .6, .10, 20, ("Grocers", "Market", "Foods")),
    ("Dining", 27, .6, .15, 16, ("Kitchen", "Bistro", "Canteen")),
    ("Coffee", 6, .35, .02, 14, ("Coffee", "Roasters", "Espresso")),
    ("Transport", 9, .7, .35, 12, ("Transit", "Cabs", "Rail")),
    ("Fuel", 44, .35, 0, 7, ("Fuel", "Service Station")),
    ("Fashion", 58, .7, .5, 6, ("Clothing", "Footwear")),
    ("Health", 24, .7, .2, 5, ("Pharmacy", "Clinic")),
    ("Entertainment", 19, .6, .6, 6, ("Cinema", "Tickets")),
    ("Digital goods", 11, .7, 1, 6, ("Games", "Apps", "Streaming")),
    ("Utilities", 72, .5, .95, 3, ("Energy", "Telecom")),
    ("Electronics", 140, .9, .6, 2.2, ("Electronics", "Computers")),
    ("Travel", 230, .8, .85, 1.2, ("Airways", "Hotels", "Travel")),
    ("Gift cards", 50, .6, .8, .7, ("Gift Cards", "Vouchers")),
    ("Jewellery", 180, .8, .3, .4, ("Jewellers", "Watches")),
    ("Cash withdrawal", 90, .6, 0, 3, ("ATM",)),
]
CAT_NAMES = [c[0] for c in CATEGORIES]
CAT_IDX = {n: i for i, n in enumerate(CAT_NAMES)}
CHANNELS = ("chip", "contactless", "swipe", "online")

PLACES = ("Quayside Northgate Marlow Bluebird Copperline Foxglove Juniper Kestrel Lantern Oldmill Pinecrest Redwood "
          "Saltmarsh Tamarind Vesper Willow Yarrow Harbourside Larkspur Maple Osprey Granite Clover Beacon").split()
FIRST = ("Aisha Mateo Ingrid Kofi Priya Liam Noor Sofia Tomas Yuki Amara Dmitri Leila Oscar Mei Rohan Elena Samuel Zara "
         "Hugo Ananya Marcus Freya Diego Hana Isaac Nadia Felix Chiara Omar Ruth Viktor Thandi Jonas Carmen Arjun").split()
LAST = ("Okafor Lindqvist Moreau Tanaka Rao Novak Santos Whitlock Haddad Keller Mbeki Rossi Duarte Fraser Iyer Petrov "
        "Nakamura Olsen Vargas Brandt Achebe Castell Doyle Eriksen Farouk Greco Hollis Ivers Jansen Kapoor Lowry Menon").split()

SCENARIOS = {
    "card_testing": "Card testing",
    "account_takeover": "Account takeover",
    "cloned_card": "Cloned card",
    "stolen_card": "Stolen card",
    "stealth_cnp": "Low-and-slow online",
    "ring": "Fraud ring",
    "friendly": "First-party dispute",
}
SCENARIO_WEIGHTS = (20, 21, 17, 16, 17, 4, 5)


def poisson(rng, lam):
    limit, k, p = math.exp(-lam), 0, rng.random()
    while p > limit:
        k += 1
        p *= rng.random()
    return k


def tz_hours(lon):
    # shortcut: solar time zones, off by up to ~2 h from civil time; use zoneinfo if real hours matter
    return round(lon / 15)


class World:
    def __init__(self, seed=7, n_cards=1500):
        self.seed = seed
        rng = self.rng = random.Random(seed)
        self.merchants, self.shops, self.web = {}, {}, {}
        for i, (cat, *_, online, _w, nouns) in enumerate(CATEGORIES):
            if online:
                self.web[i] = [self._merchant(rng, i, None, nouns) for _ in range(5)]
            if online < 1:
                for city in CITIES:
                    self.shops[city[0], i] = [self._merchant(rng, i, city[0], nouns) for _ in range(4)]
        self.cards = {}
        for i in range(n_cards):
            city = rng.choices(CITIES, [c[4] for c in CITIES])[0]
            mult = rng.lognormvariate(0, .45)
            self.cards[f"crd_{i:05d}"] = {
                "id": f"crd_{i:05d}", "holder": f"{rng.choice(FIRST)} {rng.choice(LAST)}",
                "last4": f"{rng.randrange(10000):04d}", "city": city[0], "country": city[1], "lat": city[2], "lon": city[3],
                "limit": round(2000 * mult * rng.uniform(1, 4), -2), "age_days": rng.randint(30, 3000),
                "mult": mult, "rate": rng.gammavariate(3, .43), "peak": rng.gauss(14.5, 2.2), "online": rng.uniform(.4, 1.8),
                "weights": [c[4] * rng.gammavariate(2, .5) for c in CATEGORIES],
                "devices": [self._device(rng) for _ in range(rng.choice((1, 1, 2, 3)))], "ip": self._ip(rng),
                "favs": {}, "trip": None,
            }
        ids = list(self.cards)
        for a in rng.sample(ids, n_cards // 20):  # households share a device and an address
            b = self.cards[rng.choice(ids)]
            b["devices"].append(self.cards[a]["devices"][0])
            b["ip"] = self.cards[a]["ip"]
        self.nat = [self._ip(rng) for _ in range(60)]  # mobile-carrier addresses shared by strangers
        self.crook_devices = [(self._device(rng), self._ip(rng), rng.choice(CITIES)) for _ in range(40)]

    @staticmethod
    def _device(rng):
        return f"dev_{rng.getrandbits(32):08x}"

    @staticmethod
    def _ip(rng):
        return f"10.{rng.randrange(256)}.{rng.randrange(256)}.{rng.randrange(1, 255)}"

    def _merchant(self, rng, cat, city, nouns):
        mid = f"mer_{len(self.merchants):04d}"
        noun = rng.choice(nouns)
        self.merchants[mid] = {"id": mid, "name": f"{rng.choice(PLACES)} {noun}", "category": CAT_NAMES[cat], "city": city}
        return mid

    def _txn(self, card, ts, cat, amount, channel, city, *, merchant=None, device=None, ip=None, cvv_ok=True, scenario=None):
        rng = self.rng
        if merchant is None:
            merchant = rng.choice(self.web[cat] if channel == "online" else self.shops[city[0], cat])
        return {
            "ts": int(ts), "card_id": card["id"], "amount": round(max(amount, .5), 2), "merchant_id": merchant,
            "merchant": self.merchants[merchant]["name"], "category": CAT_NAMES[cat], "channel": channel,
            "city": city[0], "country": city[1], "lat": city[2], "lon": city[3], "device": device, "ip": ip,
            "cvv_ok": cvv_ok, "truth": int(scenario is not None), "scenario": scenario,
        }

    def _legit(self, card, day):
        rng, out = self.rng, []
        home = CITY[card["city"]]
        if card["trip"] and card["trip"][1] < day:
            card["trip"] = None
        if card["trip"] is None and rng.random() < .008:
            card["trip"] = (rng.choices(CITIES, [c[4] for c in CITIES])[0], day + rng.randint(2, 8) * DAY)
            out.append(self._online(card, day + rng.uniform(0, 4) * 3600, CAT_IDX["Travel"], home, 1.6))
        city = card["trip"][0] if card["trip"] else home
        lon = city[3]
        n = poisson(rng, card["rate"] * (1.8 if card["trip"] else 1))
        for _ in range(n):
            ts = day + ((rng.gauss(card["peak"], 3.6) - tz_hours(lon)) % 24) * 3600
            cat = rng.choices(range(len(CATEGORIES)), card["weights"])[0]
            if rng.random() < CATEGORIES[cat][3] * card["online"]:
                out.append(self._online(card, ts, cat, city))
            else:
                if CATEGORIES[cat][3] == 1:
                    continue
                shops = self.shops[city[0], cat]
                fav = card["favs"].setdefault((city[0], cat), rng.choice(shops))
                swipe = .08 if city[1] == "US" else .02
                channel = rng.choices(CHANNELS[:3], (.45, .55 - swipe, swipe))[0]
                out.append(self._txn(card, ts, cat, self._amount(card, cat), channel, city,
                                     merchant=fav if rng.random() < .7 else None))
        if rng.random() < .004:  # an honest shopping spree: looks like a burst, is not fraud
            ts = day + ((19 - tz_hours(lon)) % 24) * 3600
            for _ in range(rng.randint(3, 7)):
                ts += rng.uniform(60, 900)
                out.append(self._online(card, ts, CAT_IDX[rng.choice(("Fashion", "Electronics", "Gift cards"))], city))
        if rng.random() < .005:  # in-app purchases: tiny, rapid and honest
            ts = day + ((20 - tz_hours(lon)) % 24) * 3600
            for _ in range(rng.randint(3, 9)):
                ts += rng.uniform(20, 400)
                out.append(self._txn(card, ts, CAT_IDX["Digital goods"], rng.uniform(.99, 7), "online", city,
                                     device=card["devices"][-1], ip=rng.choice(self.nat), cvv_ok=rng.random() > .05))
        return out

    def _amount(self, card, cat, mult=1.0):
        _, median, sigma, *_ = CATEGORIES[cat]
        if self.rng.random() < .008:
            mult *= self.rng.uniform(3, 9)  # the occasional big, honest purchase
        return self.rng.lognormvariate(math.log(median * card["mult"] * mult), sigma)

    def _online(self, card, ts, cat, city, mult=1.0):
        rng = self.rng
        if rng.random() < .03:
            card["devices"].append(self._device(rng))  # new phone or laptop
        device = card["devices"][-1] if rng.random() < .7 else rng.choice(card["devices"])
        ip, where = card["ip"], city
        if city[0] != card["city"]:
            ip = self._ip(rng)
        elif rng.random() < .25:
            ip = rng.choice(self.nat)
        elif rng.random() < .03:
            ip, where = self._ip(rng), rng.choice(CITIES)  # VPN exit
        return self._txn(card, ts, cat, self._amount(card, cat, mult), "online", where, device=device, ip=ip,
                         cvv_ok=rng.random() > .015)

    def fraud(self, kind, ts, card=None):
        """One fraud episode as a list of transactions."""
        rng = self.rng
        card = card or self.cards[rng.choice(list(self.cards))]
        home, m = CITY[card["city"]], card["mult"]
        if rng.random() < .15:  # crooks rotate hardware
            self.crook_devices[rng.randrange(40)] = (self._device(rng), self._ip(rng), rng.choice(CITIES))
        device, ip, base = rng.choice(self.crook_devices)
        if rng.random() < .45:
            base = home  # residential proxy near the victim
        if rng.random() < .3:
            ip = rng.choice(self.nat)
        if kind in ("account_takeover", "stealth_cnp") and rng.random() < .25:
            device, ip, base = card["devices"][0], card["ip"], home  # malware on the holder's own machine
        out = []

        def online(cat, amount, cvv_ok=True, c=card, merchant=None):
            out.append(self._txn(c, ts, CAT_IDX[cat], amount, "online", base, device=device, ip=ip, cvv_ok=cvv_ok,
                                 merchant=merchant, scenario=kind))

        if kind == "card_testing":
            for _ in range(rng.randint(3, 10)):
                online("Digital goods", rng.uniform(.5, 7), rng.random() > .25)
                ts += rng.uniform(8, 300)
            for _ in range(rng.choice((0, 1, 1, 2))):
                ts += rng.uniform(300, 2400)
                online(rng.choice(("Electronics", "Gift cards")), rng.uniform(80, 700) * m)
        elif kind == "account_takeover":
            if rng.random() < .4:
                ts += ((rng.uniform(0, 5) - tz_hours(home[3]) - ts / 3600) % 24) * 3600
            for _ in range(rng.randint(1, 4)):
                online(rng.choice(("Electronics", "Gift cards", "Jewellery", "Travel", "Fashion")),
                       rng.lognormvariate(math.log(150 * m), .8), rng.random() > .1)
                ts += rng.uniform(240, 9000)
        elif kind == "cloned_card":
            near = [c for c in CITIES if c[1] == home[1] and c is not home]
            far = rng.choice(near if near and rng.random() < .4 else [c for c in CITIES if c[1] != home[1]])
            for _ in range(rng.randint(2, 4)):
                cat = CAT_IDX[rng.choice(("Cash withdrawal", "Electronics", "Fuel", "Groceries", "Jewellery"))]
                out.append(self._txn(card, ts, cat, rng.lognormvariate(math.log(85 * m), .7),
                                     rng.choice(("swipe", "swipe", "contactless")), far, scenario=kind))
                ts += rng.uniform(300, 3600)
        elif kind == "stolen_card":
            for i in range(rng.randint(2, 7)):
                cat = CAT_IDX[rng.choice(("Groceries", "Fuel", "Fashion", "Electronics", "Dining", "Health"))]
                out.append(self._txn(card, ts, cat, rng.uniform(12, 99) * max(m, .6), "contactless" if i < 6 else "swipe",
                                     home, scenario=kind))
                ts += rng.uniform(150, 2700)
        elif kind == "stealth_cnp":
            base = home
            for _ in range(rng.randint(1, 3)):
                online(rng.choice(("Fashion", "Electronics", "Digital goods", "Entertainment", "Travel")),
                       rng.lognormvariate(math.log(65 * m), .6))
                ts += rng.uniform(4, 40) * 3600
        elif kind == "ring":
            shop = rng.choice(self.web[CAT_IDX["Gift cards"]] + self.web[CAT_IDX["Electronics"]])
            cat = self.merchants[shop]["category"]
            for cid in rng.sample(list(self.cards), rng.randint(4, 8)):
                for _ in range(rng.choice((1, 1, 2))):
                    online(cat, rng.randrange(40, 320, 20), c=self.cards[cid], merchant=shop)
                    ts += rng.uniform(120, 1500)
        else:  # friendly: the real holder buys, then disputes; nothing in the data gives it away
            t = self._online(card, ts, CAT_IDX[rng.choice(("Fashion", "Electronics", "Entertainment"))], home, 1.5)
            out.append(t | {"truth": 1, "scenario": kind})
        return out

    def day(self, day_ts, fraud_per_day=4.0):
        """Every transaction that starts on this day, unsorted; an episode can run past midnight."""
        self.rng.seed(f"{self.seed}-{day_ts}")  # the same day always plays out the same way, even after a restart
        out = []
        for card in self.cards.values():
            out += self._legit(card, day_ts)
        for _ in range(poisson(self.rng, fraud_per_day)):
            kind = self.rng.choices(list(SCENARIOS), SCENARIO_WEIGHTS)[0]
            out += self.fraud(kind, day_ts + self.rng.random() * DAY)
        return out
