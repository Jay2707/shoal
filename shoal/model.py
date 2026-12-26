"""Training, evaluation, explanations and drift. LightGBM scores; the other models are only yardsticks."""
import lightgbm as lgb
import numpy as np
from sklearn.ensemble import IsolationForest
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import average_precision_score, precision_recall_curve, roc_auc_score, roc_curve
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

from .features import FEATURES, IDX, NAMES
from .world import CAT_NAMES

# chosen on validation days only; the search surface was flat, so there is little left to tune
PARAMS = dict(objective="binary", metric="average_precision", learning_rate=.04, num_leaves=15, min_child_samples=20,
              feature_fraction=.7, bagging_fraction=.8, bagging_freq=1, lambda_l2=20, cat_smooth=30, verbose=-1, seed=1)
DEFAULT_COSTS = {"review": 4.0, "false_decline": 25.0, "review_catch": .9}

# Risk score = log-odds stretched to 0-100, so each SHAP reason is worth a fixed number of points and they add up.
# On this scale 25 is about 1% likely to be fraud, 62 is even odds and 97 is about 99%.
SHIFT, SPAN = 8.0, 13.0


def risk(booster, X, **kw):
    return np.clip((booster.predict(X, raw_score=True, **kw) + SHIFT) * 100 / SPAN, 0, 100)


def probability(score):
    return 1 / (1 + np.exp(SHIFT - np.asarray(score) * SPAN / 100))


def fit(X, y, train, valid, categorical):
    return lgb.train(PARAMS, lgb.Dataset(X[train], y[train], categorical_feature=categorical), 800,
                     [lgb.Dataset(X[valid], y[valid])], callbacks=[lgb.early_stopping(60, verbose=False)])


def trees(booster):
    """The scorer as plain lists, so the browser can run the same model. A node is [feature, threshold or categories, left, right, rows]; a leaf is [value, rows]."""
    def pack(node, out):
        i = len(out)
        out.append(None)
        if "leaf_value" in node:
            out[i] = [node["leaf_value"], node.get("leaf_count", 0)]
        else:
            split = [int(v) for v in node["threshold"].split("||")] if node["decision_type"] == "==" else node["threshold"]
            left, right = pack(node["left_child"], out), pack(node["right_child"], out)
            out[i] = [node["split_feature"], split, left, right, node["internal_count"]]
        return i

    def tree(t):
        out = []
        pack(t["tree_structure"], out)
        return out
    return [tree(t) for t in booster.dump_model(num_iteration=booster.best_iteration)["tree_info"]]


def headline(y, p, seed=0):
    """PR-AUC with a bootstrap 95% interval, ROC-AUC, and recall when 1 honest payment in 1,000 is flagged."""
    rng, boots = np.random.default_rng(seed), []
    fraud, legit = np.flatnonzero(y == 1), np.flatnonzero(y == 0)
    for _ in range(100):
        i = np.concatenate([rng.choice(fraud, len(fraud)), rng.choice(legit, len(legit))])
        boots.append(average_precision_score(y[i], p[i]))
    fpr, tpr, _ = roc_curve(y, p)
    return {"pr_auc": round(float(average_precision_score(y, p)), 4),
            "pr_auc_ci": [round(float(v), 4) for v in np.percentile(boots, (2.5, 97.5))],
            "roc_auc": round(float(roc_auc_score(y, p)), 4),
            "recall_at_fpr_0.1%": round(float(tpr[fpr <= .001].max()), 4)}


def curve(y, p, points=120):
    precision, recall, _ = precision_recall_curve(y, p)
    keep = np.unique(np.searchsorted(-recall, -np.linspace(1, 0, points)).clip(0, len(recall) - 1))
    return [[round(float(recall[i]), 4), round(float(precision[i]), 4)] for i in keep]


def compare(X, y, train, valid, test, categorical, booster=None):
    """The scorer against two simpler models, on the same held-out rows."""
    squash = np.sign(X) * np.log1p(np.abs(X))
    linear = make_pipeline(StandardScaler(), LogisticRegression(max_iter=2000)).fit(squash[train], y[train])
    outliers = IsolationForest(n_estimators=200, max_samples=1024, random_state=1, n_jobs=-1).fit(X[train][y[train] == 0])
    booster = booster or fit(X, y, train, valid, categorical)
    scores = {"LightGBM": booster.predict(X[test]), "Logistic regression": linear.predict_proba(squash[test])[:, 1],
              "Isolation forest": -outliers.score_samples(X[test])}
    return [{"name": n, **headline(y[test], p), "pr_curve": curve(y[test], p)} for n, p in scores.items()]


def histogram(y, score, amount):
    """Counts and dollars per whole score point: enough to price any pair of thresholds exactly."""
    b = score.astype(int)
    count = lambda mask, w=None: np.bincount(b[mask], w[mask] if w is not None else None, 101).round(2).tolist()
    return {"legit": count(y == 0), "fraud": count(y == 1), "fraud_amount": count(y == 1, amount)}


def threshold_cost(h, review, decline, costs):
    legit, fraud, lost = (np.asarray(h[k]) for k in ("legit", "fraud", "fraud_amount"))
    return float(lost[:review].sum() + (1 - costs["review_catch"]) * lost[review:decline].sum()
                 + costs["review"] * (legit + fraud)[review:decline].sum() + costs["false_decline"] * legit[decline:].sum())


def best_thresholds(h, costs):
    return min(((threshold_cost(h, r, d, costs), r, d) for r in range(1, 100) for d in range(r + 1, 101)))[1:]


def evaluate(X, y, scenario, train, valid, test, booster):
    score, yt = risk(booster, X[test]), y[test]
    p = probability(score)
    valid_hist = histogram(y[valid], risk(booster, X[valid]), X[valid][:, IDX["amount"]])
    review, decline = best_thresholds(valid_hist, DEFAULT_COSTS)
    shap = np.abs(booster.predict(X[test][:4000], pred_contrib=True)[:, :-1]).mean(0)
    calibration = []
    for lo, hi in zip((0, .01, .05, .1, .2, .4, .6, .8, .95), (.01, .05, .1, .2, .4, .6, .8, .95, 1.01)):
        m = (p >= lo) & (p < hi)
        if m.sum() >= 5:
            calibration.append([round(float(p[m].mean()), 4), round(float(yt[m].mean()), 4), int(m.sum())])
    kinds = scenario[test]
    return {
        "trees": booster.best_iteration or booster.num_trees(),
        "rows": {k: [int(m.sum()), int(y[m].sum())] for k, m in (("train", train), ("valid", valid), ("test", test))},
        "headline": headline(yt, p),
        "models": compare(X, y, train, valid, test, [IDX["category"]], booster),
        "hist": histogram(yt, score, X[test][:, IDX["amount"]]),
        "valid_hist": valid_hist, "suggested": {"review": review, "decline": decline},
        "calibration": calibration,
        "importance": sorted(([n, round(float(v), 4)] for n, v in zip(NAMES, shap)), key=lambda r: -r[1]),
        "scenarios": [[k, int((kinds == k).sum()), int((score[kinds == k] >= review).sum())]
                      for k in np.unique(kinds) if k],
        "drift_base": [drift_bins(X[train][:, i]) for i in range(len(NAMES))],
    }


def drift_bins(col):
    edges = np.unique(np.quantile(col, np.linspace(0, 1, 11)[1:-1]))
    return {"edges": edges.tolist(), "share": shares(col, edges)}


def shares(col, edges):
    return (np.bincount(np.searchsorted(edges, col, side="right"), minlength=len(edges) + 1) / len(col)).tolist()


def psi(base, col):
    """Population stability index. Under 0.1 is steady, 0.1 to 0.25 is worth a look, above that the input has moved."""
    a = np.clip(base["share"], 1e-4, None)
    b = np.clip(shares(col, np.asarray(base["edges"])), 1e-4, None)
    return float(((b - a) * np.log(b / a)).sum())


def show(name, v):
    """A feature value the way a person would write it."""
    unit = FEATURES[name][1]
    if unit == "bool":
        return "yes" if v else "no"
    if unit == "cat":
        return CAT_NAMES[int(v)]
    if name == "device_age_h":
        return "none, paid in person" if v < 0 else "30 days or more" if v >= 720 else "new" if v == 0 else "under 1 h" if v < 1 else f"{v:,.0f} h"
    if name == "mins_since_last":
        return "first use" if v >= 43200 else f"{v:,.0f} min" if v < 120 else f"{v / 60:,.0f} h"
    if name == "local_hour":
        return f"{int(v):02d}:00"
    if unit == "$":
        return f"${v:,.2f}"
    number = f"{v:,.1f}" if unit in ("×", "σ", "%") else f"{v:,.0f}"
    return f"{number}{unit if unit in ('×', '%') else f' {unit}' if unit else ''}"


def explain(booster, X):
    """Exact TreeSHAP contributions in score points, largest first, for each row. Base plus all impacts is the score."""
    out = []
    for row, contrib in zip(X, booster.predict(X, pred_contrib=True)):
        out.append({"base": round((float(contrib[-1]) + SHIFT) * 100 / SPAN, 2), "features": [
            {"name": NAMES[i], "label": FEATURES[NAMES[i]][0], "value": show(NAMES[i], float(row[i])), "impact": round(float(contrib[i]) * 100 / SPAN, 2)}
            for i in np.argsort(-np.abs(contrib[:-1]))]})
    return out
