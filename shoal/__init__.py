import os

# Training threads sleep while they wait instead of spinning: on a busy machine that is seconds instead of minutes.
os.environ.setdefault("OMP_WAIT_POLICY", "passive")
