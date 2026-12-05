import { useState } from 'react'
import type { RouteOutput } from '@origin/shared'
import { OriginApiError } from '@origin/api-client'
import {
  AlertBanner,
  Button,
  CheckCircleIcon,
  Countdown,
  ErrorDisplay,
  StatusBadge,
  UserCheckIcon,
  XCircleIcon,
  formatUnixTime,
} from '@origin/ui'
import { api } from '../api.js'

type Enrollment = RouteOutput<'resolveEnrollment'>
type RosterItem = RouteOutput<'roster'>['items'][number]

export function EnrollmentDecisionPanel({
  enrollment,
  token,
  roster,
  rosterLoading,
  onCompleted,
  onEnterFreshCode,
  onCancel,
}: {
  enrollment: Enrollment
  token: string
  roster: RosterItem[]
  rosterLoading: boolean
  onCompleted: (outcome: { decision: 'approve' | 'reject'; enrollmentId: string; passId: string | null; seatCode?: string }) => void
  onEnterFreshCode: () => void
  onCancel: () => void
}) {
  const [selectedSeat, setSelectedSeat] = useState('')
  const [presenceConfirmed, setPresenceConfirmed] = useState(false)
  const [rejectMode, setRejectMode] = useState(false)
  const [rejectReason, setRejectReason] = useState<'not_present' | 'not_on_roster' | 'other'>('not_present')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<unknown>(null)

  const isStaleError =
    error instanceof OriginApiError &&
    (error.code === 'ENROLLMENT_EXPIRED' ||
      error.code === 'ENROLLMENT_CLOSED' ||
      error.code === 'ENROLLMENT_TOKEN_INVALID')

  const isDuplicateSeat = error instanceof OriginApiError && error.code === 'DUPLICATE_ENROLLMENT'

  const availableSeats = roster.filter(seat => !seat.issued)

  async function handleApprove() {
    if (!selectedSeat || !presenceConfirmed) return
    setError(null)
    setSubmitting(true)
    try {
      const response = await api.request('decideEnrollment', {
        params: { enrollmentId: enrollment.id },
        body: {
          token,
          decision: 'approve',
          seatCode: selectedSeat,
          presenceConfirmed: true,
        },
      })
      onCompleted({
        decision: 'approve',
        enrollmentId: response.enrollment.id,
        passId: response.passId,
        seatCode: selectedSeat,
      })
    } catch (err) {
      setError(err)
    } finally {
      setSubmitting(false)
    }
  }

  async function handleReject() {
    setError(null)
    setSubmitting(true)
    try {
      const response = await api.request('decideEnrollment', {
        params: { enrollmentId: enrollment.id },
        body: {
          token,
          decision: 'reject',
          reason: rejectReason,
        },
      })
      onCompleted({
        decision: 'reject',
        enrollmentId: response.enrollment.id,
        passId: null,
      })
    } catch (err) {
      setError(err)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="rounded-xl border border-origin-teal/45 bg-origin-surface p-5 shadow-lg">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-origin-border pb-4">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h3 className="text-base font-semibold text-origin-text">Enrollment decision</h3>
            <StatusBadge tone={enrollment.status === 'pending' ? 'pending' : enrollment.status === 'approved' ? 'success' : 'danger'}>
              {enrollment.status}
            </StatusBadge>
          </div>
          <p className="mt-1 font-mono text-xs text-origin-muted">
            Request ID: {enrollment.id} · Created {formatUnixTime(enrollment.createdAt)}
          </p>
        </div>
        <Countdown expiresAt={enrollment.expiresAt} />
      </div>

      {error ? (
        <div className="mt-4 space-y-3">
          <ErrorDisplay error={error} title="Decision could not be recorded" />
          {isStaleError && (
            <Button variant="primary" size="sm" onClick={onEnterFreshCode}>
              Enter a fresh code
            </Button>
          )}
          {isDuplicateSeat && (
            <AlertBanner tone="warning" title="Enrollment remains pending">
              Select a different unused roster seat, or reject this enrollment deliberately if the participant already holds a Human Pass.
            </AlertBanner>
          )}
        </div>
      ) : null}

      {!rejectMode ? (
        <div className="mt-5 space-y-5">
          <div>
            <label htmlFor="authority-roster-seat" className="block text-sm font-medium text-origin-text">
              Assign preassigned demo roster seat
            </label>
            <p className="mt-0.5 text-xs text-origin-muted">
              Each roster seat can be issued at most one Human Pass. {availableSeats.length} of {roster.length} seats available.
            </p>
            <select
              id="authority-roster-seat"
              value={selectedSeat}
              disabled={rosterLoading || submitting}
              onChange={event => setSelectedSeat(event.target.value)}
              className="mt-2 w-full rounded-lg border border-origin-border-strong bg-origin-panel px-3.5 py-2.5 text-sm text-origin-text focus:border-origin-cyan"
            >
              <option value="">{rosterLoading ? 'Loading roster…' : 'Select a participant roster seat…'}</option>
              {roster.map(seat => (
                <option key={seat.seatCode} value={seat.seatCode} disabled={seat.issued}>
                  {seat.seatCode} — {seat.label}{seat.issued ? ' (already issued)' : ''}
                </option>
              ))}
            </select>
          </div>

          <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-origin-border bg-origin-panel/70 p-3.5 hover:border-origin-cyan/50">
            <input
              type="checkbox"
              checked={presenceConfirmed}
              disabled={submitting}
              onChange={event => setPresenceConfirmed(event.target.checked)}
              className="mt-0.5 h-4 w-4 rounded accent-origin-teal"
            />
            <span className="text-sm text-origin-text">
              <strong className="font-semibold">Confirm physical presence.</strong> I have verified in person that this biological participant matches the assigned roster seat.
            </span>
          </label>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <Button
                variant="teal"
                disabled={!selectedSeat || !presenceConfirmed}
                loading={submitting}
                onClick={handleApprove}
              >
                <UserCheckIcon size={16} />
                Approve &amp; issue Human Pass
              </Button>
              <Button variant="danger" disabled={submitting} onClick={() => setRejectMode(true)}>
                <XCircleIcon size={16} />
                Reject enrollment
              </Button>
            </div>
            <Button variant="ghost" size="sm" disabled={submitting} onClick={onCancel}>
              Close
            </Button>
          </div>
        </div>
      ) : (
        <div className="mt-5 space-y-4">
          <fieldset>
            <legend className="text-sm font-medium text-origin-text">Select allowlisted rejection reason</legend>
            <div className="mt-2.5 space-y-2">
              {[
                { value: 'not_present', label: 'Participant not physically present' },
                { value: 'not_on_roster', label: 'Not matched on the authorized demo roster' },
                { value: 'other', label: 'Other verification issue' },
              ].map(option => (
                <label
                  key={option.value}
                  className={`flex cursor-pointer items-center gap-3 rounded-lg border px-3.5 py-2.5 text-sm transition-colors ${
                    rejectReason === option.value
                      ? 'border-origin-pink/70 bg-origin-pink/12 text-origin-text'
                      : 'border-origin-border bg-origin-panel/70 text-origin-muted hover:text-origin-text'
                  }`}
                >
                  <input
                    type="radio"
                    name="rejection-reason"
                    value={option.value}
                    checked={rejectReason === option.value}
                    onChange={() => setRejectReason(option.value as 'not_present' | 'not_on_roster' | 'other')}
                    className="accent-origin-pink"
                  />
                  <span>{option.label}</span>
                </label>
              ))}
            </div>
          </fieldset>

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <Button variant="danger" loading={submitting} onClick={handleReject}>
              <XCircleIcon size={16} />
              Confirm rejection
            </Button>
            <Button variant="secondary" disabled={submitting} onClick={() => setRejectMode(false)}>
              <CheckCircleIcon size={16} />
              Back to approval
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
