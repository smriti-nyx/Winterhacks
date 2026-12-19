import type { DataProvenance } from '../../../../shared/src/contracts'

const timestampFormat = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric', month: 'short', year: 'numeric',
  hour: '2-digit', minute: '2-digit', second: '2-digit',
  hourCycle: 'h23', timeZone: 'Asia/Kolkata',
})

export function formatProvenanceTime(timestamp: string | null | undefined): string {
  if (!timestamp || !Number.isFinite(Date.parse(timestamp))) return 'Unavailable'
  return timestampFormat.format(new Date(timestamp)) + ' IST'
}

/** Age of the source itself, never the fetch time. No invented freshness threshold. */
export function formatSourceAge(sourceTimestamp: string | null | undefined, now: number): string {
  if (!sourceTimestamp) return 'Unavailable'
  const sourceTime = Date.parse(sourceTimestamp)
  if (!Number.isFinite(sourceTime) || !Number.isFinite(now)) return 'Unavailable'
  const elapsed = now - sourceTime
  if (elapsed < 0) return 'Future timestamp — check clocks'
  const minutes = Math.floor(elapsed / 60_000)
  if (minutes === 0) return 'Less than 1 min'
  if (minutes < 60) return `${minutes} min`
  if (minutes < 1440) return `${Math.floor(minutes / 60)} h ${minutes % 60} min`
  return `${Math.floor(minutes / 1440)} d ${Math.floor((minutes % 1440) / 60)} h`
}

export function provenanceLabel(provenance: DataProvenance): string {
  // Preserve a stale or missing status even when data was simulated.
  return provenance.isSimulated && provenance.status !== 'SIMULATED'
    ? `${provenance.status} · SIMULATED`
    : provenance.status
}
