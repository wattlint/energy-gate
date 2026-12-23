import { MeasurementResult } from './baseline'
import { emissions, median, percentChange } from './compare'

export const MARKER = '<!-- wattlint-report -->'

export interface ReporterConfig {
  baseName: string
  thresholdPct: number
  deltaPct: number
  /** gCO2eq/kWh, or null to leave emissions out. */
  gridIntensity: number | null
}

type Measurement = MeasurementResult['measurements'][number]

export function buildPRComment(
  baseline: MeasurementResult,
  current: MeasurementResult,
  config: ReporterConfig
): string {
  const { deltaPct, thresholdPct } = config
  const rows: string[] = []
  const addRow = (
    name: string,
    unit: string,
    digits: number,
    value: (m: Measurement) => number | null
  ): number | null => {
    const before = medianOf(baseline, value)
    const after = medianOf(current, value)
    if (!before || after === null) return null
    const delta = percentChange(before, after)
    rows.push(
      `| ${name} | ${before.toFixed(digits)} ${unit} | ${after.toFixed(digits)} ${unit} | ${formatDelta(delta, thresholdPct)} |`
    )
    return delta
  }

  const deltaPkg = addRow('CPU package', 'J', 1, (m) => m.energy.pkg_joules)
  const deltaDram = addRow('DRAM', 'J', 1, (m) => m.energy.dram_joules)
  const deltaGpu = addRow('GPU', 'J', 1, (m) => m.energy.gpu_joules)
  rows.push(
    `| **Total** | **${baseline.summary.median_total_joules.toFixed(1)} J** | **${current.summary.median_total_joules.toFixed(1)} J** | **${formatDelta(deltaPct, thresholdPct)}** |`
  )
  addRow('Average CPU power', 'W', 1, (m) => m.power.pkg_avg_watts)
  const deltaDuration = addRow('Duration', 's', 2, (m) => m.duration_s) ?? 0

  const status =
    deltaPct > thresholdPct
      ? '🔴 REGRESSION DETECTED'
      : deltaPct < -2
        ? '🟢 IMPROVEMENT'
        : '✅ WITHIN THRESHOLD'

  let body = `${MARKER}
## ⚡ WattLint Energy Report

| Median | Baseline (${config.baseName}) | This PR | Δ |
|--------|------|---------|---|
${rows.join('\n')}

**Threshold:** ${thresholdPct}% · **Status:** ${status}
`

  const { gridIntensity } = config
  if (gridIntensity !== null) {
    const [before, after] = [baseline, current].map((r) =>
      (emissions(r.summary.median_total_joules, gridIntensity) * 1000).toFixed(3)
    )
    body += `\n**Emissions of the measured electricity:** ${before} mg → ${after} mg CO2eq per run at ${gridIntensity} gCO2eq/kWh\n`
  }

  if (!baseline.summary.valid || !current.summary.valid) {
    body += `\n> ⚠️ This result is not reliable: noise was ${baseline.summary.noise_pct.toFixed(1)}% for the baseline and ${current.summary.noise_pct.toFixed(1)}% for this PR (limit: 15%).\n`
  }

  const advisory = generateAdvisory(deltaPkg, deltaDram, deltaGpu, deltaDuration)
  if (advisory) {
    body += `\n> 💡 ${advisory}\n`
  }

  body += `
<details>
<summary>All ${current.benchmark.iterations_requested} iterations</summary>

| Iter | Baseline (J) | Current (J) |
|------|-------------|-------------|
`

  for (let i = 0; i < Math.max(baseline.measurements.length, current.measurements.length); i++) {
    const bJ = baseline.measurements[i]?.energy.total_joules.toFixed(1) ?? 'N/A'
    const cJ = current.measurements[i]?.energy.total_joules.toFixed(1) ?? 'N/A'
    body += `| ${i + 1} | ${bJ} | ${cJ} |\n`
  }

  body += `</details>

<details>
<summary>Environment</summary>

CPU: ${current.host.cpu_model} · TDP: ${current.host.cpu_tdp_watts ?? 'N/A'} W · GPU: ${current.host.gpu.map((g) => g.name).join(', ') || 'None'} · Counters: ${current.host.rapl_method} · Iterations: ${current.benchmark.iterations_requested} (warmup: ${current.benchmark.warmup_iters}) · Noise: ${current.summary.noise_pct.toFixed(1)}%
</details>`

  return body
}

function medianOf(
  result: MeasurementResult,
  value: (m: Measurement) => number | null
): number | null {
  return median(
    result.measurements.map(value).filter((v): v is number => v !== null)
  )
}

function formatDelta(delta: number, thresholdPct: number): string {
  const sign = delta >= 0 ? '+' : ''
  const emoji = delta > thresholdPct ? '🔴' : delta < -2 ? '🟢' : '✅'
  return `${emoji} ${sign}${delta.toFixed(1)}%`
}

function generateAdvisory(
  deltaPkg: number | null,
  deltaDram: number | null,
  deltaGpu: number | null,
  deltaDuration: number
): string | null {
  if (
    deltaPkg !== null &&
    deltaPkg > 15 &&
    (deltaGpu === null || Math.abs(deltaGpu) < 5) &&
    Math.abs(deltaDuration) < 3
  ) {
    return 'CPU energy rose significantly without proportional runtime increase. Likely causes: cache misses, branch mispredictions, or vectorisation regression. Try: `perf stat -e cache-misses,branch-misses ./benchmark`'
  }

  if (deltaDram !== null && deltaDram > 15 && (deltaPkg === null || Math.abs(deltaPkg) < 5)) {
    return 'Memory bandwidth increased significantly. Likely causes: more allocations, worse cache locality, or data layout change. Try: `valgrind --tool=massif` or `heaptrack`.'
  }

  if (deltaGpu !== null && deltaGpu > 10 && (deltaPkg === null || Math.abs(deltaPkg) < 5)) {
    return 'GPU workload increased. Check for: changed batch sizes, reduced kernel fusion, or extra data copies.'
  }

  if (
    deltaPkg !== null &&
    deltaPkg > 10 &&
    Math.abs(deltaPkg - deltaDuration) < 5
  ) {
    return 'Energy rose in line with run time, so the code got slower rather than less power-efficient.'
  }

  return null
}
