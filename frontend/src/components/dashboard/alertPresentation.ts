import type { Alert } from '../../../../shared/src/contracts'

export function mergeSessionAlerts(previous: Alert[], incoming: Alert[]): Alert[] {
  return [...new Map([...previous, ...incoming].map(alert => [alert.alertId, alert])).values()]
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
}
