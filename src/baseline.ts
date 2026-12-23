import * as cache from '@actions/cache'
import * as core from '@actions/core'
import * as crypto from 'crypto'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'

export interface MeasurementResult {
  schema_version: string
  timestamp_utc: string
  host: {
    cpu_vendor: string
    cpu_model: string
    cpu_tdp_watts: number | null
    cpu_sockets: number
    rapl_method: string
    gpu: Array<{ index: number; name: string; tdp_watts: number | null }>
  }
  benchmark: {
    command: string
    iterations_requested: number
    warmup_iters: number
    domains_measured: string[]
  }
  measurements: Array<{
    iteration: number
    duration_s: number
    energy: {
      pkg_joules: number | null
      pp0_joules: number | null
      dram_joules: number | null
      psys_joules: number | null
      gpu_joules: number | null
      total_joules: number
    }
    power: {
      pkg_avg_watts: number | null
      gpu_avg_watts: number | null
    }
  }>
  summary: {
    median_total_joules: number
    p5_total_joules: number
    p95_total_joules: number
    median_pkg_watts: number | null
    ees: number | null
    noise_pct: number
    valid: boolean
    warnings: string[]
  }
}

/** Everything that makes a stored baseline valid for a later run. */
export interface BaselineConfig {
  repoFullName: string
  baseSha: string
  benchmarkCommand: string
  buildCommand: string
  iterations: string
  warmup: string
  domains: string
  pinCpu: boolean
}

export function cacheKey(
  config: BaselineConfig,
  cpuModel = os.cpus()[0]?.model ?? ''
): string {
  // Caches cannot be overwritten, so the key has to change whenever the baseline would.
  const raw = JSON.stringify([
    config.repoFullName,
    config.baseSha,
    config.benchmarkCommand,
    config.buildCommand,
    config.iterations,
    config.warmup,
    config.domains,
    config.pinCpu,
    cpuModel
  ])
  return `wattlint-baseline-${crypto.createHash('sha256').update(raw).digest('hex')}`
}

export async function loadBaseline(
  config: BaselineConfig
): Promise<MeasurementResult | null> {
  const key = cacheKey(config)
  const dir = path.join('/tmp', key)
  try {
    if (!(await cache.restoreCache([dir], key))) return null
    core.info(`Using the cached baseline of ${config.baseSha}`)
    return JSON.parse(fs.readFileSync(path.join(dir, 'baseline.json'), 'utf8'))
  } catch (err) {
    core.warning(`Could not load the cached baseline: ${err}`)
    return null
  }
}

export async function saveBaseline(
  baseline: MeasurementResult,
  config: BaselineConfig
): Promise<void> {
  // A noisy baseline would affect every later run on this commit.
  if (!baseline.summary.valid) return
  const key = cacheKey(config)
  const dir = path.join('/tmp', key)
  try {
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'baseline.json'), JSON.stringify(baseline))
    await cache.saveCache([dir], key)
  } catch (err) {
    core.warning(`Could not cache the baseline: ${err}`)
  }
}
