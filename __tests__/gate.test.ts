import { describe, expect, it } from 'vitest'
import { BaselineConfig, cacheKey, MeasurementResult } from '../src/baseline'
import { compare, emissions, median, parseNumber } from '../src/compare'
import { buildPRComment } from '../src/reporter'
import { samplerArgs } from '../src/runner'

function result(pkg: number[], options: { gpu?: number; valid?: boolean } = {}): MeasurementResult {
  const { gpu = null, valid = true } = options
  const measurements = pkg.map((joules, i) => ({
    iteration: i + 1,
    duration_s: i + 1,
    energy: {
      pkg_joules: joules,
      pp0_joules: null,
      dram_joules: null,
      psys_joules: null,
      gpu_joules: gpu,
      total_joules: joules + (gpu ?? 0)
    },
    power: { pkg_avg_watts: 10, gpu_avg_watts: null }
  }))
  return {
    schema_version: '1',
    timestamp_utc: '2026-01-01T00:00:00Z',
    host: {
      cpu_vendor: 'GenuineIntel',
      cpu_model: 'Test CPU',
      cpu_tdp_watts: 100,
      cpu_sockets: 1,
      rapl_method: 'powercap',
      gpu: []
    },
    benchmark: {
      command: 'bench',
      iterations_requested: pkg.length,
      warmup_iters: 2,
      domains_measured: gpu === null ? ['pkg'] : ['pkg', 'gpu']
    },
    measurements,
    summary: {
      median_total_joules: median(measurements.map((m) => m.energy.total_joules)) ?? 0,
      p5_total_joules: 0,
      p95_total_joules: 0,
      median_pkg_watts: 10,
      ees: null,
      noise_pct: valid ? 1 : 40,
      valid,
      warnings: []
    }
  }
}

describe('parseNumber', () => {
  it('rejects values that would make the gate always pass', () => {
    expect(parseNumber('threshold-pct', '7.5')).toBe(7.5)
    for (const bad of ['10%', 'abc', '', '-1']) {
      expect(() => parseNumber('threshold-pct', bad)).toThrow('threshold-pct')
    }
  })
})

describe('compare', () => {
  it('returns the change of the median in percent', () => {
    expect(compare(result([100, 100, 100]), result([125, 125, 125]))).toBe(25)
  })

  it('refuses runs without energy or with different domains', () => {
    expect(() => compare(result([0]), result([0]))).toThrow('no energy reading')
    expect(() => compare(result([1]), result([1], { gpu: 5 }))).toThrow('cannot be compared')
  })

  it('averages the middle values of an even count', () => {
    expect(median([4, 1, 3, 2])).toBe(2.5)
  })
})

describe('cacheKey', () => {
  const config: BaselineConfig = {
    repoFullName: 'o/r',
    baseSha: 'a',
    benchmarkCommand: 'bench',
    buildCommand: 'make',
    iterations: '7',
    warmup: '2',
    domains: 'pkg',
    pinCpu: true
  }

  it('changes with the base commit, the settings and the CPU', () => {
    const key = cacheKey(config, 'cpu')
    expect(cacheKey({ ...config }, 'cpu')).toBe(key)
    expect(cacheKey({ ...config, baseSha: 'b' }, 'cpu')).not.toBe(key)
    expect(cacheKey({ ...config, domains: 'pkg,gpu' }, 'cpu')).not.toBe(key)
    expect(cacheKey({ ...config, buildCommand: '' }, 'cpu')).not.toBe(key)
    expect(cacheKey(config, 'other')).not.toBe(key)
  })
})

describe('samplerArgs', () => {
  const config = {
    binaryPath: 'watt-sampler',
    benchmarkCommand: `./bench --name "two words" | cat`,
    iterations: '5',
    warmup: '2',
    domains: 'pkg',
    pinCpu: true
  }

  it('hands the command to a shell unchanged', () => {
    expect(samplerArgs(config).slice(-2)).toEqual(['-c', config.benchmarkCommand])
    expect(samplerArgs(config)).not.toContain('--no-affinity')
    expect(samplerArgs({ ...config, pinCpu: false })).toContain('--no-affinity')
  })
})

describe('buildPRComment', () => {
  const comment = (
    before: MeasurementResult,
    after: MeasurementResult,
    gridIntensity: number | null = null
  ) =>
    buildPRComment(before, after, {
      baseName: 'main',
      thresholdPct: 10,
      deltaPct: compare(before, after),
      gridIntensity
    })

  it('shows CPU, GPU and total energy separately', () => {
    const body = comment(result([100], { gpu: 50 }), result([130], { gpu: 50 }))
    expect(body).toContain('| CPU package | 100.0 J | 130.0 J | 🔴 +30.0% |')
    expect(body).toContain('| GPU | 50.0 J | 50.0 J | ✅ +0.0% |')
    expect(body).toContain('| **Total** | **150.0 J** | **180.0 J** | **🔴 +20.0%** |')
    expect(body).toContain('REGRESSION DETECTED')
  })

  it('uses the median duration and omits domains that were not measured', () => {
    const body = comment(result([1, 1, 1]), result([1, 1, 1]))
    expect(body).toContain('| Duration | 2.00 s | 2.00 s |')
    expect(body).not.toContain('| GPU |')
    expect(body).toContain('WITHIN THRESHOLD')
    expect(body).not.toContain('not reliable')
  })

  it('shows emissions only if the grid intensity is known', () => {
    // 36 J are 0.00001 kWh
    expect(emissions(36, 400)).toBeCloseTo(0.004, 12)
    expect(comment(result([36]), result([72]), 400)).toContain(
      '4.000 mg → 8.000 mg CO2eq per run at 400 gCO2eq/kWh'
    )
    expect(comment(result([36]), result([72]))).not.toContain('CO2eq')
  })

  it('says when a measurement was too noisy', () => {
    expect(comment(result([1]), result([1], { valid: false }))).toContain('not reliable')
  })
})
