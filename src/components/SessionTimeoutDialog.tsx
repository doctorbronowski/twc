import { useEffect, useRef } from 'react'

interface SessionTimeoutDialogProps {
  remainingMs: number
  isContinuing: boolean
  isSigningOut: boolean
  error: string | null
  signOutError: string | null
  onContinue: () => void
  onSignOut: () => void
}

function formatRemainingTime(remainingMs: number): string {
  const totalSeconds = Math.ceil(remainingMs / 1000)
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

export default function SessionTimeoutDialog({
  remainingMs,
  isContinuing,
  isSigningOut,
  error,
  signOutError,
  onContinue,
  onSignOut,
}: SessionTimeoutDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const continueButtonRef = useRef<HTMLButtonElement>(null)
  const formattedRemainingTime = formatRemainingTime(remainingMs)

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return

    if (!dialog.open) {
      dialog.showModal()
      continueButtonRef.current?.focus()
    }

    return () => {
      if (dialog.open) dialog.close()
    }
  }, [])

  return (
    <dialog
      ref={dialogRef}
      className="session-timeout-dialog"
      aria-labelledby="session-timeout-title"
      aria-describedby="session-timeout-description"
      onCancel={(event) => event.preventDefault()}
    >
      <div className="session-timeout-content">
        <h2 id="session-timeout-title">Stay signed in?</h2>
        <p id="session-timeout-description">
          You’ll be signed out in{' '}
          <span
            className="session-timeout-countdown"
            role="timer"
            aria-live="off"
          >
            {formattedRemainingTime}
          </span>{' '}
          due to inactivity. Continue your session to keep working.
        </p>
        {(error || signOutError) && (
          <p className="session-timeout-error" role="alert">
            {error ?? signOutError}
          </p>
        )}
        <div className="session-timeout-actions">
          <button
            ref={continueButtonRef}
            className="button button-primary"
            type="button"
            disabled={isContinuing || isSigningOut}
            onClick={onContinue}
          >
            {isContinuing ? 'Checking session…' : 'Continue session'}
          </button>
          <button
            className="button button-secondary"
            type="button"
            disabled={isContinuing || isSigningOut}
            onClick={onSignOut}
          >
            {isSigningOut ? 'Signing out…' : 'Sign out'}
          </button>
        </div>
      </div>
    </dialog>
  )
}
