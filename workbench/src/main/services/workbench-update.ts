import type { ReleaseCheck } from '../../shared/types'

const repository = 'nickyangnk/ai-flow'
export const releasesPage = 'https://github.com/' + repository + '/releases'

function parseVersion(tag: string): number[] {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:\+[\w.-]+)?$/.exec(tag)
  const parts = match?.slice(1).map(Number)
  if (!parts?.every(Number.isSafeInteger)) throw new Error('无法识别版本号，请在发布页核对。')
  return parts
}

export async function checkWorkbenchUpdate(current: string, request = fetch): Promise<ReleaseCheck> {
  try {
    const response = await request('https://api.github.com/repos/' + repository + '/releases/latest', {
      signal: AbortSignal.timeout(10000),
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'OrcaFlow-Workbench' }
    })
    if (!response.ok) {
      return {
        status: 'unavailable',
        message: response.status === 404
          ? '未找到公开的正式版本。仓库可能尚未发布，或需要登录后访问。'
          : '发布服务暂不可用（HTTP ' + response.status + '），请稍后重试。'
      }
    }
    const release = await response.json() as { tag_name?: string; body?: string; draft?: boolean; prerelease?: boolean }
    if (release.draft || release.prerelease || typeof release.tag_name !== 'string') {
      return { status: 'unavailable', message: '暂无可识别的正式版本。' }
    }
    const installed = parseVersion(current)
    const latest = parseVersion(release.tag_name)
    const diff = latest.findIndex((n, i) => n !== installed[i])
    return {
      status: diff >= 0 && latest[diff] > installed[diff] ? 'available' : 'current',
      version: latest.join('.'),
      notes: typeof release.body === 'string' ? release.body.trim().slice(0, 3000) : ''
    }
  } catch (error) {
    return {
      status: 'unavailable',
      message: error instanceof Error && error.message.startsWith('无法识别')
        ? error.message : '无法连接 GitHub Releases，请检查网络后重试。'
    }
  }
}
