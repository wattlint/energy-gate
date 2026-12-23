"""Creates a fake sysfs tree with a CPU energy counter that advances at a constant 10 W."""

import os
import sys
import time

zone = os.path.join(sys.argv[1], "class/powercap/intel-rapl:0")
os.makedirs(zone, exist_ok=True)


def write(name, value):
    # Rename so that a reader never sees a half-written value.
    with open(f"{zone}/tmp", "w") as f:
        f.write(str(value))
    os.rename(f"{zone}/tmp", f"{zone}/{name}")


write("max_energy_range_uj", 262143328850)
write("energy_uj", 0)
write("name", "package-0")
start = time.monotonic()
while True:
    write("energy_uj", int((time.monotonic() - start) * 10_000_000))
    time.sleep(0.001)
