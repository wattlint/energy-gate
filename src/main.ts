import * as core from '@actions/core'
import * as github from '@actions/github'
import { installWattSampler } from './installer'
import {
  BaselineConfig,
  loadBaseline,
  MeasurementResult,
  saveBaseline
} from './baseline'
import { compare, emissions, parseNumber } from './compare'
import { atCommit, resolveCommit } from './git'
import { runBuild, runWattSampler } from './runner'
import { buildPRComment, MARKER } from './reporter'

export async function run(): Promise<void> {
  try {
    await gate()
  } catch (error) {
    core.setFailed(error instanceof Error ? error.message : String(error))
  }
}

async function gate(): Promise<void> {
  const benchmarkCommand = core.getInput('benchmark-command', { required: true })
  const buildCommand = core.getInput('build-command')
  const thresholdPct = parseNumber(
    'threshold-pct',
    core.getInput('threshold-pct') || '10'
  )
  const gridInput = core.getInput('grid-intensity')
  const gridIntensity = gridInput
    ? parseNumber('grid-intensity', gridInput)
    : null
  const iterations = core.getInput('iterations') || '7'
  const warmup = core.getInput('warmup') || '2'
  const domains = core.getInput('domains') || 'pkg,gpu'
  const pinCpu = (core.getInput('pin-cpu') || 'true') === 'true'
  const githubToken = core.getInput('github-token')
  const failOnRegression =
    (core.getInput('fail-on-regression') || 'true') === 'true'

  const binaryPath =
    core.getInput('sampler-path') || (await installWattSampler())

  const { payload, repo } = github.context
  const pullRequest = payload.pull_request
  const baseName: string =
    pullRequest?.base.ref ?? payload.repository?.default_branch ?? 'main'
  const baseSha = await resolveCommit(pullRequest?.base.sha ?? baseName)

  const measure = async (): Promise<MeasurementResult> => {
    await runBuild(buildCommand)
    return runWattSampler({
      binaryPath,
      benchmarkCommand,
      iterations,
      warmup,
      domains,
      pinCpu
    })
  }

  const baselineConfig: BaselineConfig = {
    repoFullName: `${repo.owner}/${repo.repo}`,
    baseSha,
    benchmarkCommand,
    buildCommand,
    iterations,
    warmup,
    domains,
    pinCpu
  }
  let baseline = await loadBaseline(baselineConfig)
  if (!baseline) {
    core.info(`Measuring the baseline at ${baseName} (${baseSha})`)
    baseline = await atCommit(baseSha, measure)
    await saveBaseline(baseline, baselineConfig)
  }

  core.info('Measuring the current commit')
  const current = await measure()

  const deltaPct = compare(baseline, current)
  const regressionDetected = deltaPct > thresholdPct

  if (pullRequest) {
    const body = buildPRComment(baseline, current, {
      baseName,
      thresholdPct,
      deltaPct,
      gridIntensity
    })
    await commentOnPR(githubToken, pullRequest.number, body)
  }

  core.setOutput('energy-delta-pct', deltaPct.toFixed(2))
  core.setOutput('regression-detected', regressionDetected.toString())
  core.setOutput(
    'baseline-joules',
    baseline.summary.median_total_joules.toFixed(2)
  )
  core.setOutput(
    'current-joules',
    current.summary.median_total_joules.toFixed(2)
  )
  if (gridIntensity !== null) {
    for (const [name, result] of [['baseline', baseline], ['current', current]] as const) {
      const grams = emissions(result.summary.median_total_joules, gridIntensity)
      core.setOutput(`${name}-gco2eq`, grams.toFixed(9))
    }
  }

  if (regressionDetected) {
    const message = `Energy use rose by ${deltaPct.toFixed(1)}% compared to ${baseName} (threshold: ${thresholdPct}%)`
    if (failOnRegression) core.setFailed(message)
    else core.warning(message)
  }
}

/** Failing to comment must not hide the result: tokens of fork PRs are read-only. */
async function commentOnPR(
  token: string,
  prNumber: number,
  body: string
): Promise<void> {
  try {
    const issues = github.getOctokit(token)
    const target = { ...github.context.repo, issue_number: prNumber }
    const comments = await issues.paginate(issues.rest.issues.listComments, {
      ...target,
      per_page: 100
    })
    const existing = comments.find((c) => c.body?.includes(MARKER))
    if (existing) {
      await issues.rest.issues.updateComment({
        ...github.context.repo,
        comment_id: existing.id,
        body
      })
    } else {
      await issues.rest.issues.createComment({ ...target, body })
    }
  } catch (err) {
    core.warning(
      `Could not comment on the pull request: ${err}. The job needs the "pull-requests: write" permission.`
    )
    core.info(body)
  }
}
