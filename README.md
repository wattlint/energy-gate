# energy-gate

A GitHub Action that measures how much energy a benchmark uses on a pull request, compares it with
the base commit, and fails if it went up too much. It reads the CPU's and GPU's own energy counters
with [watt-sampler](https://github.com/wattlint/watt-sampler). It never estimates: if there is
nothing to measure, the job fails and says so.

**It needs a self-hosted runner on a physical Linux machine.** GitHub-hosted runners are virtual
machines, and virtual machines usually have no access to the energy counters.

**Status:** tested in CI with a simulated counter, not yet on real hardware. If you try it on a real
machine, please [open an issue](https://github.com/wattlint/energy-gate/issues) with the result,
good or bad.

## Usage

```yaml
name: Energy
on: pull_request

permissions:
  contents: read
  pull-requests: write # for the comment

jobs:
  energy:
    # Never run code from forks on your own machine.
    if: github.event.pull_request.head.repo.full_name == github.repository
    runs-on: [self-hosted, linux]
    steps:
      - uses: actions/checkout@v4
      - uses: wattlint/energy-gate@v0.1.0
        with:
          build-command: cargo build --release
          benchmark-command: ./target/release/benchmark
          threshold-pct: 10
```

The Action checks out the base commit, builds and measures it, then does the same for the pull
request. The baseline is cached. Build with `build-command` and not in an earlier step, because
otherwise both measurements use the same build.

The pull request gets a comment like this:

| Median | Baseline (main) | This PR | Δ |
|--------|-----------------|---------|---|
| CPU package | 412.3 J | 507.1 J | 🔴 +23.0% |
| **Total** | **412.3 J** | **507.1 J** | **🔴 +23.0%** |
| Average CPU power | 80.1 W | 98.7 W | 🔴 +23.2% |
| Duration | 5.15 s | 5.14 s | ✅ -0.2% |

(Made-up numbers.)

## Inputs

| Input | Default | |
|-------|---------|---|
| `benchmark-command` | required | Must do the same work every time and run for at least 100 ms, better a few seconds |
| `build-command` | | Runs for both commits and is not measured |
| `threshold-pct` | `10` | Fail if energy rises by more than this |
| `iterations` | `7` | Measured runs; the median is used |
| `warmup` | `2` | Runs before that, not measured |
| `domains` | `pkg,gpu` | `pkg`, `pp0`, `dram`, `psys`, `gpu` |
| `pin-cpu` | `true` | Runs the benchmark on one CPU for less noise. Set it to `false` for multi-threaded benchmarks |
| `fail-on-regression` | `true` | Set it to `false` to only warn |
| `grid-intensity` | | Carbon intensity of your electricity in gCO2eq/kWh. If set, the comment also shows emissions |
| `sampler-path` | | A `watt-sampler` binary to use instead of the released one |
| `github-token` | the job's token | Used for the comment |

## Outputs

`energy-delta-pct`, `regression-detected`, `baseline-joules`, `current-joules`, and with
`grid-intensity` also `baseline-gco2eq`, `current-gco2eq`.

The emissions cover the measured electricity only. For a full
[SCI](https://sci.greensoftware.foundation/) score, which includes the emissions of making the
machine, use `watt-sampler carbon`.

## Preparing the runner

Any Intel CPU since Sandy Bridge works, and AMD Zen with Linux 5.11 or later. The counters are
readable only by root, because precise readings can leak secrets from other processes
(CVE-2020-8694). On a machine you do not share with untrusted users, make them readable at every
boot:

```bash
echo 'z /sys/class/powercap/intel-rapl:*/energy_uj 0444 root root -' | sudo tee /etc/tmpfiles.d/rapl.conf
sudo systemd-tmpfiles --create /etc/tmpfiles.d/rapl.conf
```

The counters cover the whole CPU, so everything else running on the machine is counted too. For
steady results keep it idle, set the CPU governor to `performance`, and turn off turbo boost. If the
runs differ by more than 15%, the comment says the result is not reliable.

## Why not just measure time?

Often time is enough. For the same number of active cores, energy is proportional to run time
([van Kempen et al., 2025](https://arxiv.org/abs/2410.05460)). The two differ when a change affects
how many cores are busy, or how memory and storage are used:

- One build of an iOS game ran 9% faster and used 34% more energy
  ([Aragón-Jurado et al., 2025](https://doi.org/10.1016/j.suscom.2025.101166)).
- Database configurations with the same run time differed by up to 25% in energy (Weber et al., cited
  in [this survey](https://arxiv.org/abs/2608.30527)).

So this Action is most useful for multi-threaded and memory-heavy code, with `pin-cpu: false`. The
comment shows the duration next to the energy, so you can see which of the two changed.

## Development

```bash
pnpm install
pnpm lint && pnpm test && pnpm build   # commit dist/ too
```

CI runs the whole Action against a simulated counter.

## License

MIT
