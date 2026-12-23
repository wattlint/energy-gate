# energy-gate

A GitHub Action that measures how much energy and other resources a benchmark uses on a pull
request, compares that with the base commit, and fails if it went up too much. It measures with
[watt-sampler](https://github.com/wattlint/watt-sampler) and never estimates: if there are no energy
counters, the job fails and says so, unless you ask for the other metrics only.

| Runner | Energy | CPU time, memory, disk and more |
|---|---|---|
| Self-hosted, physical Linux machine | yes | yes |
| Self-hosted, Mac with Apple silicon | yes | yes |
| GitHub-hosted, other virtual machines | no | yes, with `domains: none` |

**Status:** tested in CI with a simulated energy counter and on GitHub-hosted runners without one, and
by hand on an Apple M4. It has not been tested on a physical Linux machine yet. If you try it, please
[open an issue](https://github.com/wattlint/energy-gate/issues) with the result, good or bad.

## Usage

On a GitHub-hosted runner, where the CPU time decides:

```yaml
name: Energy
on: pull_request

permissions:
  contents: read
  pull-requests: write # for the comment

jobs:
  energy:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: wattlint/energy-gate@v0.2.1
        with:
          build-command: cargo build --release
          benchmark-command: ./target/release/benchmark
          domains: none
```

To measure energy, leave out `domains` and use your own machine:

```yaml
    # Never run code from forks on your own machine.
    if: github.event.pull_request.head.repo.full_name == github.repository
    runs-on: [self-hosted, linux]
```

The Action checks out the base commit next to the pull request and runs `build-command` in both. Then
it measures the two in turns, in random order, so that a machine that gets warmer or busier affects
both. Things to know:

- Both commands start in the root of a checkout, and `$GITHUB_WORKSPACE` points to it. The checkout of
  the base commit is fresh: files made by earlier steps, such as `node_modules`, and submodules are
  not in it. Create them in `build-command`.
- A regression has to be above the threshold and larger than the noise explains (Mann-Whitney U test,
  5% level). Otherwise the result is `inconclusive`, and the job passes with a warning.

The pull request gets a comment with a table like this, which is also in the job summary:

| Median | Baseline | This PR | Δ | |
|---|---|---|---|---|
| **Energy** | 481.9 mJ | 731.5 mJ | **+51.8%** | 95% CI +42.3% to +61.9% |
| Duration | 230.2 ms | 325.7 ms | +41.5% | 95% CI +39.8% to +46.2% |
| Busy cores | 0.99 | 0.99 | +0.4% | 95% CI +0.4% to +0.5% |
| Instructions | 785.8 M | 1.1 G | +44.5% | 95% CI +44.4% to +44.5% |
| Peak memory | 1.5 MB | 1.5 MB | +0.0% | within noise |

(From an Apple M4, for a test program that does 47% more work. Some rows are left out.)

## Inputs

| Input | Default | |
|-------|---------|---|
| `benchmark-command` | required | Must do the same work every time and run for at least 100 ms, better a few seconds |
| `build-command` | | Runs for both commits and is not measured |
| `threshold-pct` | `10` | Fail if the metric rises by more than this |
| `metric` | | The metric that decides: `energy`, `cpu_time`, `instructions`, `peak_memory` or [another one](https://github.com/wattlint/watt-sampler#what-it-measures). By default energy, or CPU time if energy is not measured |
| `iterations` | `7` | Measured runs of each version, at least 4 |
| `warmup` | `2` | Runs before that, not measured |
| `pause` | `0` | Seconds to wait before each run, so that the CPU cools down |
| `domains` | | Linux: `pkg`, `pp0`, `dram`, `psys`, `gpu` (default `pkg,gpu`). macOS: `process`. `none` measures no energy |
| `pin-cpu` | `true` | Runs the benchmark on one CPU for less noise (Linux). Set it to `false` for multi-threaded benchmarks |
| `fail-on-regression` | `true` | Set it to `false` to only warn |
| `grid-intensity` | | Carbon intensity of your electricity in gCO2eq/kWh. If set, the comment also shows emissions |
| `sampler-path` | | A `watt-sampler` binary to use instead of the released one |
| `github-token` | the job's token | Used for the comment |

## Outputs

`metric`, `delta-pct`, `verdict` (`regression`, `inconclusive`, `within_threshold` or `improvement`)
and `regression-detected`. If energy was measured, also `energy-delta-pct`, `baseline-joules` and
`current-joules`, and with `grid-intensity` `baseline-gco2eq` and `current-gco2eq`.

The emissions cover the measured electricity only. For a full
[SCI](https://sci.greensoftware.foundation/) score, which includes the emissions of making the
machine, use `watt-sampler carbon`.

## Preparing a Linux runner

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
runs of one version differ by more than 15%, the comment contains a warning.

A Mac needs no preparation.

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

CI runs the whole Action, with a simulated energy counter and without one.

## License

MIT
