import * as core from '@actions/core'
import * as github from '@actions/github'
import * as exec from '@actions/exec'
import * as path from 'path'
import { installWattSampler } from './installer'
import { resolveCommit, withCheckout } from './git'
import { buildPRComment, emissions, MARKER, parseNumber } from './reporter'
import { compare, markdown, SamplerConfig, shell } from './sampler'

export async function run(): Promise<void> {
  try {
    await gate()
  } catch (error) {
    core.setFailed(error instanceof Error ? error.message : String(error))
  }
}

async function gate(): Promise<void> {
  const buildCommand = core.getInput('build-command')
  const threshold = core.getInput('threshold-pct') || '10'
  parseNumber('threshold-pct', threshold)
  const gridInput = core.getInput('grid-intensity')
  const gridIntensity = gridInput
    ? parseNumber('grid-intensity', gridInput)
    : null
  const failOnRegression =
    (core.getInput('fail-on-regression') || 'true') === 'true'

  const { payload } = github.context
  const pullRequest = payload.pull_request
  const baseName: string =
    pullRequest?.base.ref ?? payload.repository?.default_branch ?? 'main'
  const baseSha = await resolveCommit(pullRequest?.base.sha ?? baseName)

  const config: SamplerConfig = {
    binaryPath: core.getInput('sampler-path') || (await installWattSampler()),
    benchmarkCommand: core.getInput('benchmark-command', { required: true }),
    baselineDir: path.join(
      process.env.RUNNER_TEMP ?? '/tmp',
      `energy-gate-baseline-${process.pid}`
    ),
    currentDir: process.cwd(),
    iterations: core.getInput('iterations') || '7',
    warmup: core.getInput('warmup') || '2',
    pause: core.getInput('pause') || '0',
    domains: core.getInput('domains'),
    pinCpu: (core.getInput('pin-cpu') || 'true') === 'true',
    threshold,
    metric: core.getInput('metric')
  }

  const result = await withCheckout(baseSha, config.baselineDir, async () => {
    if (buildCommand) {
      const [bash, ...args] = shell(buildCommand)
      for (const cwd of [config.baselineDir, config.currentDir]) {
        await exec.exec(bash, args, {
          cwd,
          env: { ...process.env, GITHUB_WORKSPACE: cwd } as Record<string, string>
        })
      }
    }
    core.info(`Measuring ${baseName} (${baseSha}) and the current commit in turns`)
    return compare(config)
  })
  const { diff } = result

  const body = buildPRComment(
    await markdown(result, config),
    result,
    baseName,
    gridIntensity
  )
  await core.summary.addRaw(body).write()
  if (pullRequest) {
    await commentOnPR(core.getInput('github-token'), pullRequest.number, body)
  }

  const deltaPct = diff.delta_pct ?? 0
  core.setOutput('metric', diff.metric)
  core.setOutput('delta-pct', deltaPct.toFixed(2))
  core.setOutput('verdict', diff.verdict)
  core.setOutput('regression-detected', diff.regression.toString())
  for (const name of ['baseline', 'current'] as const) {
    const joules = diff[`${name}_joules`]
    if (joules === null) continue
    core.setOutput(`${name}-joules`, joules.toPrecision(6))
    if (gridIntensity !== null) {
      core.setOutput(`${name}-gco2eq`, emissions(joules, gridIntensity).toFixed(9))
    }
  }
  const energyDelta = diff.metrics.energy?.delta_pct
  if (energyDelta != null) core.setOutput('energy-delta-pct', energyDelta.toFixed(2))

  const change = `${diff.metric} rose by ${deltaPct.toFixed(1)}% compared to ${baseName} (threshold: ${threshold}%)`
  if (diff.regression) {
    if (failOnRegression) core.setFailed(change)
    else core.warning(change)
  } else if (diff.verdict === 'inconclusive') {
    core.warning(`${change}, but the runs differ too much to be sure. Use more iterations.`)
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
