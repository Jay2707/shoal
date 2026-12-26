"""Check the modelling recipe on real card transactions (ULB, 284,807 rows, 492 frauds, two days in 2013).

    python -m benchmarks.ulb creditcard.csv

The file is Kaggle's mlg-ulb/creditcardfraud. Results land in benchmarks/ulb.json, which the Model page shows.
"""
import json
import pathlib
import sys

import numpy as np

from shoal.model import compare


def main(path):
    data = np.genfromtxt(path, delimiter=",", skip_header=1, converters={30: lambda v: float(v.strip('"'))})
    data = data[np.argsort(data[:, 0], kind="stable")]
    X, y = data[:, 1:30].astype(np.float32), data[:, 30].astype(int)
    n = len(y)
    train, valid = slice(0, int(n * .6)), slice(int(n * .6), int(n * .7))
    test = slice(int(n * .7), n)
    out = {"rows": n, "frauds": int(y.sum()), "test_rows": n - int(n * .7), "test_frauds": int(y[test].sum()),
           "models": compare(X, y, train, valid, test, categorical=[])}
    pathlib.Path(__file__).with_suffix(".json").write_text(json.dumps(out, indent=1))
    print(json.dumps(out, indent=1))


if __name__ == "__main__":
    main(sys.argv[1])
