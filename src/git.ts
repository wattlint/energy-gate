import * as exec from '@actions/exec'

async function git(...args: string[]): Promise<string> {
  const { stdout } = await exec.getExecOutput('git', args, { silent: true })
  return stdout.trim()
}

/** Make a commit SHA or a branch of origin available locally and return its SHA. */
export async function resolveCommit(ref: string): Promise<string> {
  const isSha = /^[0-9a-f]{40}$/.test(ref)
  if (isSha) {
    const found = await exec.exec('git', ['cat-file', '-e', `${ref}^{commit}`], {
      ignoreReturnCode: true,
      silent: true
    })
    if (found === 0) return ref
  }
  // Fetching with a depth would cut the history of a full clone.
  const shallow = (await git('rev-parse', '--is-shallow-repository')) === 'true'
  await git('fetch', '--no-tags', ...(shallow ? ['--depth=1'] : []), 'origin', ref)
  return git('rev-parse', 'FETCH_HEAD')
}

/** Run `action` with a second checkout of the repository, at the given commit. */
export async function withCheckout<T>(
  sha: string,
  dir: string,
  action: () => Promise<T>
): Promise<T> {
  await git('worktree', 'add', '--force', '--detach', dir, sha)
  try {
    return await action()
  } finally {
    await git('worktree', 'remove', '--force', dir)
  }
}
