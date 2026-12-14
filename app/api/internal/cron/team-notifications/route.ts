import { isInternalRequestAuthorized } from '@/lib/internal-request-auth'
import { recoverTeamNotifications } from '@/lib/team-notification-server'

export async function GET(request: Request) {
  if (!isInternalRequestAuthorized(request)) return Response.json({ error: 'Unauthorized' }, { status: 401 })
  try {
    const result = await recoverTeamNotifications()
    return Response.json(result, { status: result.failed || result.truncated ? 503 : 200 })
  } catch {
    return Response.json({ error: 'Team notification recovery unavailable' }, { status: 503 })
  }
}
