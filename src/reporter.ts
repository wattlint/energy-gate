import { Comparison, Measurement } from './sampler'

export const MARKER = '<!-- wattlint-report -->'

/** Emissions of the electricity in gCO2eq, for a grid intensity in gCO2eq/kWh. */
export function emissions(joules: number, gridIntensity: number): number {
  return (joules / 3_600_000) * gridIntensity
}

/** Parse an input that must be a number of 0 or more. */
export function parseNumber(name: string, input: string): number {
  const value = Number(input)
  if (input.trim() === '' || !Number.isFinite(value) || value < 0) {
    throw new Error(`${name} must be a number of 0 or more, got "${input}"`)
  }
  return value
}

/** Complete the table of `watt-sampler` with what only the Action knows. */
export function buildPRComment(
  table: string,
  result: Comparison,
  baseName: string,
  /** gCO2eq/kWh, or null to leave emissions out. */
  gridIntensity: number | null
): string {
  const { baseline, current, diff } = result
  let body = table

  if (gridIntensity !== null && diff.baseline_joules !== null && diff.current_joules !== null) {
    const [before, after] = [diff.baseline_joules, diff.current_joules].map((j) =>
      (emissions(j, gridIntensity) * 1000).toFixed(3)
    )
    body += `\n**Emissions of the measured electricity:** ${before} mg → ${after} mg CO2eq per run at ${gridIntensity} gCO2eq/kWh\n`
  }

  const explanation = diff.regression ? explain(result) : null
  if (explanation) body += `\n> ${explanation}\n`

  const warnings = new Set([...baseline.summary.warnings, ...current.summary.warnings])
  if (warnings.size > 0) {
    const list = [...warnings].map((w) => `- ${w}`).join('\n')
    body += `\n<details>\n<summary>⚠️ ${warnings.size} warning${warnings.size > 1 ? 's' : ''}</summary>\n\n${list}\n</details>\n`
  }

  const measuresEnergy = diff.baseline_joules !== null
  const value = (m: Measurement['measurements'][number] | undefined): string => {
    if (!m) return 'n/a'
    return measuresEnergy
      ? `${m.energy.total_joules?.toFixed(3)} J`
      : `${(m.resources.user_s + m.resources.system_s).toFixed(3)} s`
  }
  const rows = current.measurements.map(
    (m, i) => `| ${i + 1} | ${value(baseline.measurements[i])} | ${value(m)} |`
  )
  const { host, benchmark } = current
  return `${body}
<details>
<summary>All ${benchmark.iterations_requested} runs (${measuresEnergy ? 'energy' : 'CPU time'})</summary>

| Run | ${baseName} | This PR |
|---|---|---|
${rows.join('\n')}
</details>

<details>
<summary>Environment</summary>

CPU: ${host.cpu_model} · GPU: ${host.gpu.map((g) => g.name).join(', ') || 'none'} · Energy domains: ${benchmark.domains_measured.join(', ') || 'none'} · Warmup runs: ${benchmark.warmup_iters} · Noise: ${baseline.summary.noise_pct.toFixed(1)}% and ${current.summary.noise_pct.toFixed(1)}%
</details>
`
}

/** Say which part of the resource use a regression comes with. */
function explain({ diff }: Comparison): string | null {
  const rise = (metric: string): number | null => {
    const change = diff.metrics[metric]
    if (!change || change.delta_pct === null) return null
    const isNoise = change.p_value !== null && change.p_value >= 0.05
    return isNoise ? 0 : change.delta_pct
  }
  const instructions = rise('instructions')
  const cores = rise('busy_cores') ?? 0
  const duration = rise('duration') ?? 0
  if (instructions !== null && instructions > 5) {
    return `The benchmark executes ${instructions.toFixed(0)}% more instructions, so it does more work than before.`
  }
  if (cores > 5) {
    return `The benchmark keeps ${cores.toFixed(0)}% more CPU cores busy than before.`
  }
  if (instructions !== null && duration > 5) {
    return `The benchmark takes ${duration.toFixed(0)}% longer without executing more instructions. It may be waiting for memory, the disk or a lock.`
  }
  return null
}
