/**
 * Does this user actually have write access to the repository Studio publishes to?
 *
 * OAuth answers "who are you", never "may you edit this project". Without this
 * check any account on the provider can sign in to Studio, browse the content
 * and start drafting — their publish would ultimately be refused by the Git
 * provider, but they should not have been let in at all.
 *
 * The question is asked with the user's *own* token, so the answer is their real
 * permission, and everything fails closed: a provider error, a repository they
 * cannot see, or a response we do not recognise all read as "no access".
 */

/** https://docs.gitlab.com/ee/api/members.html#roles */
export const GITLAB_ACCESS_LEVEL = {
  NO_ACCESS: 0,
  GUEST: 10,
  REPORTER: 20,
  /** Lowest role that can push to the repository — what publishing requires. */
  DEVELOPER: 30,
  MAINTAINER: 40,
  OWNER: 50,
} as const

export interface GitLabProjectPermissions {
  project_access?: { access_level?: number } | null
  group_access?: { access_level?: number } | null
}

/**
 * The stronger of the direct project role and the role inherited from the
 * parent group — a group member with no direct membership still has access.
 */
export function effectiveGitLabAccessLevel(
  permissions: GitLabProjectPermissions | null | undefined,
): number {
  if (!permissions || typeof permissions !== 'object') return GITLAB_ACCESS_LEVEL.NO_ACCESS

  const levels = [permissions.project_access?.access_level, permissions.group_access?.access_level]
    .filter((level): level is number => typeof level === 'number' && Number.isFinite(level))

  return levels.length ? Math.max(...levels) : GITLAB_ACCESS_LEVEL.NO_ACCESS
}

/**
 * True when the token's owner may push to `owner/repo`.
 *
 * `apiUrl` is the provider's API root (e.g. `https://gitlab.com/api/v4`), which
 * the caller already resolves for the instance in use.
 */
export async function hasGitLabRepositoryWriteAccess(options: {
  apiUrl: string
  owner: string
  repo: string
  accessToken: string
  minimumAccessLevel?: number
}): Promise<boolean> {
  const {
    apiUrl,
    owner,
    repo,
    accessToken,
    minimumAccessLevel = GITLAB_ACCESS_LEVEL.DEVELOPER,
  } = options

  if (!apiUrl || !owner || !repo || !accessToken) return false

  const projectPath = encodeURIComponent(`${owner}/${repo}`)

  try {
    const project = await $fetch<{ permissions?: GitLabProjectPermissions }>(
      `${apiUrl.replace(/\/+$/, '')}/projects/${projectPath}`,
      {
        headers: { Authorization: `Bearer ${accessToken}` },
        // A hung provider must not hold the sign-in open indefinitely.
        timeout: 10_000,
        retry: 0,
      },
    )

    return effectiveGitLabAccessLevel(project?.permissions) >= minimumAccessLevel
  }
  catch {
    // 401/403/404, network failure, unexpected body — all mean "not allowed".
    return false
  }
}
