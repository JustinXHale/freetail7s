import {
  useEffect,
  useMemo,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { AdminAddTeamApplication } from '../../components/admin/AdminAddTeamApplication'
import { AdminApplicationDetail } from '../../components/admin/AdminApplicationDetail'
import { Button } from '../../components/ui/Button'
import {
  Field,
  TextInput,
  TextSelect,
  TextTextarea,
} from '../../components/ui/Field'
import { useDemo } from '../../context/useDemo'
import {
  useAdminMatches,
  useAdminMvp,
  useAdminTeams,
  useAdminUsers,
  useApplications,
  useDivisions,
  useEvent,
  useRefereeApplications,
  useTeamName,
  useUpdateEventSettings,
} from '../../hooks/useTournament'
import type {
  ApplicationDoc,
  ApplicationStatus,
  DivisionCode,
  MatchDoc,
  MatchStatus,
  MvpNomineeDoc,
  PaymentStatus,
  RefereeApplicationDoc,
  UserRole,
} from '../../types/models'
import {
  REFEREE_POSITION_LABELS,
  SEVENS_COMPETITION_LABELS,
  SEVENS_OFFICIATING_SCOPE_LABELS,
} from '../../types/models'
import { EVENT_ID } from '../../lib/collections'
import { formatEventDeadline, isEventPhase } from '../../lib/firestoreEvent'

const APPLICATION_STATUSES: ApplicationStatus[] = [
  'submitted',
  'reviewing',
  'accepted',
  'waitlisted',
  'declined',
]

const APPLICATION_STATUS_LABELS: Record<ApplicationStatus, string> = {
  submitted: 'Submitted',
  reviewing: 'Reviewing',
  accepted: 'Accepted',
  waitlisted: 'Waitlisted',
  declined: 'Declined',
}

type ApplicationTab = 'team' | 'referee'

function collectApplicationEmails(
  apps: (ApplicationDoc | RefereeApplicationDoc)[],
): string[] {
  const emails = new Map<string, string>()
  for (const app of apps) {
    const address = 'contactEmail' in app ? app.contactEmail : app.email
    const email = typeof address === 'string' ? address.trim() : ''
    if (email && !emails.has(email.toLowerCase())) {
      emails.set(email.toLowerCase(), email)
    }
  }
  return [...emails.values()]
}

const USER_ROLES: UserRole[] = ['admin', 'teamManager', 'referee', 'fan']

const USER_ROLE_LABELS: Record<UserRole, string> = {
  admin: 'Admin',
  teamManager: 'Team manager',
  referee: 'Referee',
  fan: 'Fan',
}

function AdminHubTabs({
  tabs,
  param = 'tab',
}: {
  tabs: { id: string; label: string; content: ReactNode }[]
  param?: string
}) {
  const [params, setParams] = useSearchParams()
  const active =
    tabs.find((t) => t.id === params.get(param))?.id ?? tabs[0]?.id

  return (
    <>
      <div className="admin-tabs" role="tablist">
        {tabs.map((t) => (
          <Button
            key={t.id}
            size="sm"
            variant={active === t.id ? 'primary' : 'secondary'}
            role="tab"
            aria-selected={active === t.id}
            onClick={() => {
              const next = new URLSearchParams(params)
              next.set(param, t.id)
              setParams(next, { replace: true })
            }}
          >
            {t.label}
          </Button>
        ))}
      </div>
      {tabs.find((t) => t.id === active)?.content}
    </>
  )
}

export function AdminDashboard() {
  const { applications, loading: appsLoading, error: appsError } =
    useApplications()
  const {
    refereeApplications,
    loading: refLoading,
    error: refError,
  } = useRefereeApplications()
  const byStatus = (s: ApplicationStatus) =>
    applications.filter((a) => a.status === s).length

  return (
    <div>
      <h1>Dashboard</h1>
      {appsError || refError ? (
        <p role="alert" style={{ color: 'var(--color-danger, #c62828)' }}>
          {appsError || refError}
        </p>
      ) : null}
      <div className="admin-card-grid">
        <div className="admin-card">
          <strong className="tabular">
            {appsLoading ? '…' : applications.length}
          </strong>
          Team apps
        </div>
        <div className="admin-card">
          <strong className="tabular">
            {refLoading ? '…' : refereeApplications.length}
          </strong>
          Referee apps
        </div>
        <div className="admin-card">
          <strong className="tabular">
            {appsLoading ? '…' : byStatus('accepted')}
          </strong>
          Teams accepted
        </div>
        <div className="admin-card">
          <strong className="tabular">
            {appsLoading ? '…' : byStatus('submitted')}
          </strong>
          Awaiting review
        </div>
      </div>
      <p>
        Application and team data are live from Firestore.{' '}
        <Link to="/admin/applications">Review applications</Link>. Schedule and
        site CMS tools are still demo-only until those features ship.
      </p>
    </div>
  )
}

export function AdminApplicationsPage() {
  const { applications, updateStatus, addApplication, loading, error } =
    useApplications()
  const { teams: tournamentTeams } = useAdminTeams()
  const {
    refereeApplications,
    updateStatus: updateRefereeStatus,
    loading: refLoading,
    error: refError,
  } = useRefereeApplications()
  const divisions = useDivisions()
  const [tab, setTab] = useState<ApplicationTab>('team')
  const [selectedTeam, setSelectedTeam] = useState<ApplicationDoc | null>(null)
  const [selectedReferee, setSelectedReferee] =
    useState<RefereeApplicationDoc | null>(null)
  const [addingTeam, setAddingTeam] = useState(false)
  const [teamQuery, setTeamQuery] = useState('')
  const [teamStatus, setTeamStatus] = useState<ApplicationStatus | 'all'>('all')
  const [teamDivision, setTeamDivision] = useState<DivisionCode | 'all'>('all')
  const [refereeQuery, setRefereeQuery] = useState('')
  const [refereeStatus, setRefereeStatus] =
    useState<ApplicationStatus | 'all'>('all')
  const [refereeDivision, setRefereeDivision] =
    useState<DivisionCode | 'all'>('all')
  const [statusNotice, setStatusNotice] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [syncingAccepted, setSyncingAccepted] = useState(false)
  const [emailSelection, setEmailSelection] = useState<
    Record<ApplicationTab, Set<string>>
  >(() => ({ team: new Set(), referee: new Set() }))
  const [copyingEmails, setCopyingEmails] = useState(false)
  const [emailCopyNotice, setEmailCopyNotice] = useState<{
    tab: ApplicationTab
    message: string
    fallbackText?: string
  } | null>(null)

  const openTeam = applications.find((a) => a.id === selectedTeam?.id) ?? null
  const openReferee =
    refereeApplications.find((a) => a.id === selectedReferee?.id) ?? null

  const visibleTeamApplications = useMemo(() => {
    const query = teamQuery.trim().toLowerCase()
    return applications.filter((app) => {
      const matchesQuery =
        !query ||
        [
          app.teamName,
          app.organizationName,
          app.contactName,
          app.contactEmail,
          app.hometown,
        ].some((value) => value.toLowerCase().includes(query))
      return (
        matchesQuery &&
        (teamStatus === 'all' || app.status === teamStatus) &&
        (teamDivision === 'all' || app.divisionCode === teamDivision)
      )
    })
  }, [applications, teamDivision, teamQuery, teamStatus])

  const visibleRefereeApplications = useMemo(() => {
    const query = refereeQuery.trim().toLowerCase()
    return refereeApplications.filter((app) => {
      const matchesQuery =
        !query ||
        [app.firstName, app.lastName, app.email, app.refereeSociety].some(
          (value) => value.toLowerCase().includes(query),
        )
      return (
        matchesQuery &&
        (refereeStatus === 'all' || app.status === refereeStatus) &&
        (refereeDivision === 'all' ||
          app.divisionCodes.includes(refereeDivision))
      )
    })
  }, [refereeApplications, refereeDivision, refereeQuery, refereeStatus])

  const activeApplications =
    tab === 'team' ? applications : refereeApplications
  const visibleApplications =
    tab === 'team' ? visibleTeamApplications : visibleRefereeApplications
  const selectedIds = emailSelection[tab]
  const selectedApplications = activeApplications.filter((app) =>
    selectedIds.has(app.id),
  )
  const selectedVisibleCount = visibleApplications.filter((app) =>
    selectedIds.has(app.id),
  ).length
  const hiddenSelectedCount = selectedApplications.length - selectedVisibleCount
  const allVisibleSelected =
    visibleApplications.length > 0 &&
    selectedVisibleCount === visibleApplications.length
  const visibleEmails = collectApplicationEmails(visibleApplications)
  const selectedEmails = collectApplicationEmails(selectedApplications)
  const allApplicantEmails = collectApplicationEmails([
    ...applications,
    ...refereeApplications,
  ])
  const activeApplicationsUnavailable =
    tab === 'team' ? loading || !!error : refLoading || !!refError

  function updateEmailSelection(ids: string[], checked: boolean) {
    setEmailSelection((prev) => {
      const next = new Set(prev[tab])
      for (const id of ids) {
        if (checked) next.add(id)
        else next.delete(id)
      }
      return { ...prev, [tab]: next }
    })
    setEmailCopyNotice(null)
  }

  function clearEmailSelection() {
    setEmailSelection((prev) => ({ ...prev, [tab]: new Set() }))
    setEmailCopyNotice(null)
  }

  async function copyEmails(emails: string[]) {
    const text = emails.join(', ')
    setCopyingEmails(true)
    setEmailCopyNotice(null)
    try {
      await navigator.clipboard.writeText(text)
      setEmailCopyNotice({
        tab,
        message: `Copied ${emails.length} email ${emails.length === 1 ? 'address' : 'addresses'} to the clipboard.`,
      })
    } catch {
      setEmailCopyNotice({
        tab,
        message:
          'Clipboard access is unavailable. Select and copy the email addresses below.',
        fallbackText: text,
      })
    } finally {
      setCopyingEmails(false)
    }
  }

  const emailControls = (
    <>
      <div className="admin-email-toolbar">
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={
            copyingEmails ||
            activeApplicationsUnavailable ||
            visibleEmails.length === 0
          }
          onClick={() => void copyEmails(visibleEmails)}
        >
          Copy{' '}
          {visibleApplications.length === activeApplications.length
            ? 'all'
            : 'filtered'}{' '}
          {tab} emails
        </Button>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={
            copyingEmails ||
            activeApplicationsUnavailable ||
            selectedEmails.length === 0
          }
          onClick={() => void copyEmails(selectedEmails)}
        >
          Copy selected emails ({selectedEmails.length})
        </Button>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={
            copyingEmails ||
            loading ||
            refLoading ||
            !!error ||
            !!refError ||
            allApplicantEmails.length === 0
          }
          onClick={() => void copyEmails(allApplicantEmails)}
        >
          Copy all team &amp; referee emails
        </Button>
        <div className="admin-email-toolbar__selection">
          <span aria-live="polite">
            {selectedApplications.length} selected
            {hiddenSelectedCount > 0
              ? ` (${hiddenSelectedCount} hidden by filters)`
              : ''}
          </span>
          {selectedApplications.length > 0 ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={clearEmailSelection}
            >
              Clear selection
            </Button>
          ) : null}
        </div>
      </div>
      {emailCopyNotice?.tab === tab ? (
        <div
          className={`admin-notice admin-email-notice${emailCopyNotice.fallbackText ? ' admin-notice--error' : ''}`}
          role={emailCopyNotice.fallbackText ? 'alert' : 'status'}
        >
          {emailCopyNotice.message}
          {emailCopyNotice.fallbackText ? (
            <TextTextarea
              aria-label="Email addresses to copy"
              value={emailCopyNotice.fallbackText}
              readOnly
              onFocus={(event) => event.currentTarget.select()}
            />
          ) : null}
        </div>
      ) : null}
    </>
  )

  const selectAllEmailCheckbox = (
    <th className="admin-table__selection" scope="col">
      <label>
        <input
          type="checkbox"
          aria-label={`Select all visible ${tab} applications`}
          checked={allVisibleSelected}
          disabled={visibleApplications.length === 0}
          ref={(input) => {
            if (input) {
              input.indeterminate =
                selectedVisibleCount > 0 && !allVisibleSelected
            }
          }}
          onChange={(event) =>
            updateEmailSelection(
              visibleApplications.map((app) => app.id),
              event.currentTarget.checked,
            )
          }
        />
      </label>
    </th>
  )

  function emailSelectionCell(id: string, name: string) {
    return (
      <td
        className="admin-table__selection"
        onClick={(event) => event.stopPropagation()}
      >
        <label>
          <input
            type="checkbox"
            aria-label={`Select email for ${name}`}
            checked={selectedIds.has(id)}
            onChange={(event) =>
              updateEmailSelection([id], event.currentTarget.checked)
            }
          />
        </label>
      </td>
    )
  }

  const awaitingReview = applications.filter(
    (app) => app.status === 'submitted' || app.status === 'reviewing',
  ).length
  const accepted = applications.filter(
    (app) => app.status === 'accepted',
  ).length
  const acceptedWithoutTeam = applications.filter(
    (app) =>
      app.status === 'accepted' &&
      !tournamentTeams.some(
        (team) =>
          team.applicationId === app.id ||
          (team.divisionCode === app.divisionCode &&
            team.name.trim().toLowerCase() === app.teamName.trim().toLowerCase()),
      ),
  )

  async function changeTeamStatus(
    app: ApplicationDoc,
    status: ApplicationStatus,
  ) {
    setActionError(null)
    setStatusNotice(null)
    try {
      const existingTeam = tournamentTeams.find(
        (team) =>
          team.applicationId === app.id ||
          (team.divisionCode === app.divisionCode &&
            team.name.trim().toLowerCase() === app.teamName.trim().toLowerCase()),
      )
      await updateStatus(app.id, status, existingTeam?.id)
      setStatusNotice(
        status === 'accepted'
          ? `${app.teamName} was accepted and added to Tournament teams as an unpublished, unpaid team.`
          : `${app.teamName} is now ${APPLICATION_STATUS_LABELS[status].toLowerCase()}.`,
      )
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Could not update the application.',
      )
    }
  }

  async function syncAcceptedTeams() {
    setSyncingAccepted(true)
    setActionError(null)
    setStatusNotice(null)
    try {
      for (const app of acceptedWithoutTeam) {
        await updateStatus(app.id, 'accepted')
      }
      setStatusNotice(
        `${acceptedWithoutTeam.length} accepted ${acceptedWithoutTeam.length === 1 ? 'team was' : 'teams were'} added to Tournament teams as unpublished, unpaid teams.`,
      )
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Could not add the accepted teams.',
      )
    } finally {
      setSyncingAccepted(false)
    }
  }

  function exportTeamCsv() {
    const header = [
      'teamName',
      'organizationName',
      'divisionCode',
      'contactName',
      'contactEmail',
      'contactPhone',
      'hometown',
      'mailingStreet',
      'mailingCity',
      'mailingState',
      'mailingPostal',
      'instagram',
      'facebook',
      'legacyKitInterest',
      'batchId',
      'status',
      'createdAt',
    ]
    const rows = visibleTeamApplications.map((a) =>
      [
        a.teamName,
        a.organizationName,
        a.divisionCode,
        a.contactName,
        a.contactEmail,
        a.contactPhone,
        a.hometown,
        a.mailingAddress.street,
        a.mailingAddress.city,
        a.mailingAddress.state,
        a.mailingAddress.postalCode,
        a.instagram ?? '',
        a.facebook ?? '',
        a.legacyKitInterest,
        a.batchId ?? '',
        a.status,
        a.createdAt,
      ]
        .map((v) => JSON.stringify(String(v)))
        .join(','),
    )
    const blob = new Blob([[header.join(','), ...rows].join('\n')], {
      type: 'text/csv',
    })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'team-applications.csv'
    a.click()
    URL.revokeObjectURL(url)
  }

  function exportRefereeCsv() {
    const header = [
      'firstName',
      'lastName',
      'email',
      'phone',
      'yearsOfficiating',
      'refereeGrade',
      'refereeSociety',
      'recommendationContact',
      'instagram',
      'facebook',
      'positions',
      'divisionCodes',
      'highestSevensCompetition',
      'highestSevensScope',
      'matchFootageUrl',
      'status',
      'createdAt',
    ]
    const rows = visibleRefereeApplications.map((a) =>
      [
        a.firstName,
        a.lastName,
        a.email,
        a.phone,
        a.yearsOfficiating,
        a.refereeGrade ?? '',
        a.refereeSociety,
        a.recommendationContact ?? '',
        a.instagram ?? '',
        a.facebook ?? '',
        a.positions.map((p) => REFEREE_POSITION_LABELS[p]).join('; '),
        a.divisionCodes.join('; '),
        SEVENS_COMPETITION_LABELS[a.highestSevensCompetition],
        SEVENS_OFFICIATING_SCOPE_LABELS[a.highestSevensScope],
        a.matchFootageUrl ?? '',
        a.status,
        a.createdAt,
      ]
        .map((v) => JSON.stringify(String(v)))
        .join(','),
    )
    const blob = new Blob([[header.join(','), ...rows].join('\n')], {
      type: 'text/csv',
    })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'referee-applications.csv'
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <h1>Applications</h1>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {tab === 'team' ? (
            <Button size="sm" onClick={() => setAddingTeam(true)}>
              Add team application
            </Button>
          ) : null}
          <Button
            size="sm"
            variant="secondary"
            onClick={tab === 'team' ? exportTeamCsv : exportRefereeCsv}
          >
            Export CSV
          </Button>
        </div>
      </div>

      {error || refError ? (
        <p role="alert" style={{ color: 'var(--color-danger, #c62828)' }}>
          {error || refError}
        </p>
      ) : null}
      {loading || refLoading ? <p>Loading applications…</p> : null}
      {actionError ? (
        <p className="admin-notice admin-notice--error" role="alert">
          {actionError}
        </p>
      ) : null}
      {statusNotice ? (
        <p className="admin-notice" role="status">
          {statusNotice}
          {statusNotice.includes('Tournament teams') ? (
            <>
              {' '}
              <Link to="/admin/teams">Open Tournament teams</Link>
            </>
          ) : null}
        </p>
      ) : null}

      <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
        <Button
          size="sm"
          variant={tab === 'team' ? 'primary' : 'secondary'}
          onClick={() => {
            setTab('team')
            setEmailCopyNotice(null)
          }}
        >
          Teams ({applications.length})
        </Button>
        <Button
          size="sm"
          variant={tab === 'referee' ? 'primary' : 'secondary'}
          onClick={() => {
            setTab('referee')
            setEmailCopyNotice(null)
          }}
        >
          Referees ({refereeApplications.length})
        </Button>
      </div>

      {tab === 'team' ? (
        <>
          <div className="admin-card-grid admin-card-grid--compact">
            <div className="admin-card">
              <strong className="tabular">{applications.length}</strong>
              Total applications
            </div>
            <div className="admin-card">
              <strong className="tabular">{awaitingReview}</strong>
              Awaiting review
            </div>
            <div className="admin-card">
              <strong className="tabular">{accepted}</strong>
              Accepted
            </div>
            <div className="admin-card">
              <strong className="tabular">
                {applications.filter((app) => app.status === 'waitlisted').length}
              </strong>
              Waitlisted
            </div>
          </div>

          {acceptedWithoutTeam.length > 0 ? (
            <div className="admin-sync-callout">
              <div>
                <strong>
                  {acceptedWithoutTeam.length}{' '}
                  {acceptedWithoutTeam.length === 1
                    ? 'accepted application is'
                    : 'accepted applications are'}{' '}
                  not in Tournament teams yet.
                </strong>
                <p>
                  These were accepted before the team-creation workflow was added.
                </p>
              </div>
              <Button
                type="button"
                size="sm"
                disabled={syncingAccepted}
                onClick={() => void syncAcceptedTeams()}
              >
                {syncingAccepted
                  ? 'Adding teams…'
                  : `Add ${acceptedWithoutTeam.length} to Tournament teams`}
              </Button>
            </div>
          ) : null}

          <section
            className="admin-section"
            aria-labelledby="division-summary-title"
          >
            <div className="admin-section__heading">
              <div>
                <h2 id="division-summary-title">Applications by division</h2>
                <p>Accepted teams count toward each division's capacity.</p>
              </div>
            </div>
            <div className="admin-table-wrap">
              <table className="admin-table admin-table--summary">
                <thead>
                  <tr>
                    <th>Division</th>
                    <th>Applications</th>
                    <th>Accepted</th>
                    <th>Capacity</th>
                    <th>Open spots</th>
                  </tr>
                </thead>
                <tbody>
                  {divisions.map((division) => {
                    const divisionApps = applications.filter(
                      (app) => app.divisionCode === division.code,
                    )
                    const divisionAccepted = divisionApps.filter(
                      (app) => app.status === 'accepted',
                    ).length
                    return (
                      <tr key={division.id}>
                        <td>
                          <strong>{division.name}</strong>
                        </td>
                        <td>{divisionApps.length}</td>
                        <td>{divisionAccepted}</td>
                        <td>{division.capacity}</td>
                        <td>
                          {Math.max(division.capacity - divisionAccepted, 0)}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </section>

          <div className="admin-filters" aria-label="Filter team applications">
            <label>
              <span>Search</span>
              <TextInput
                type="search"
                value={teamQuery}
                placeholder="Team, contact, email, city…"
                onChange={(event) => {
                  setTeamQuery(event.target.value)
                  setEmailCopyNotice(null)
                }}
              />
            </label>
            <label>
              <span>Status</span>
              <TextSelect
                value={teamStatus}
                onChange={(event) => {
                  setTeamStatus(event.target.value as ApplicationStatus | 'all')
                  setEmailCopyNotice(null)
                }}
              >
                <option value="all">All statuses</option>
                {APPLICATION_STATUSES.map((status) => (
                  <option key={status} value={status}>
                    {APPLICATION_STATUS_LABELS[status]}
                  </option>
                ))}
              </TextSelect>
            </label>
            <label>
              <span>Division</span>
              <TextSelect
                value={teamDivision}
                onChange={(event) => {
                  setTeamDivision(event.target.value as DivisionCode | 'all')
                  setEmailCopyNotice(null)
                }}
              >
                <option value="all">All divisions</option>
                {divisions.map((division) => (
                  <option key={division.id} value={division.code}>
                    {division.name}
                  </option>
                ))}
              </TextSelect>
            </label>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                setTeamQuery('')
                setTeamStatus('all')
                setTeamDivision('all')
                setEmailCopyNotice(null)
              }}
            >
              Clear filters
            </Button>
          </div>
          <p className="admin-table__hint">
            Showing {visibleTeamApplications.length} of {applications.length}.
            Tap a row to read the full application.
          </p>

          {emailControls}

          <div className="admin-table-wrap">
            <table className="admin-table">
            <thead>
              <tr>
                {selectAllEmailCheckbox}
                <th>Team</th>
                <th>Division</th>
                <th>Contact</th>
                <th>Status</th>
                <th>Submitted</th>
              </tr>
            </thead>
            <tbody>
              {visibleTeamApplications.map((app) => (
                <tr
                  key={app.id}
                  className="admin-table__row--clickable"
                  tabIndex={0}
                  onClick={() => setSelectedTeam(app)}
                  onKeyDown={(e) => {
                    if (
                      e.target === e.currentTarget &&
                      (e.key === 'Enter' || e.key === ' ')
                    ) {
                      e.preventDefault()
                      setSelectedTeam(app)
                    }
                  }}
                >
                  {emailSelectionCell(
                    app.id,
                    `${app.teamName} (${app.divisionCode})`,
                  )}
                  <td>
                    <strong>{app.teamName}</strong>
                    <div>{app.hometown}</div>
                    {app.entrySource === 'admin' ? (
                      <div style={{ fontSize: '0.8rem', opacity: 0.75 }}>
                        Manual entry
                      </div>
                    ) : null}
                    {app.batchId ? (
                      <div style={{ fontSize: '0.8rem', opacity: 0.75 }}>
                        Multi-team batch
                      </div>
                    ) : null}
                  </td>
                  <td>{app.divisionCode}</td>
                  <td>
                    {app.contactName}
                    <div>{app.contactEmail}</div>
                    <div>{app.contactPhone}</div>
                  </td>
                  <td onClick={(e) => e.stopPropagation()}>
                    <select
                      value={app.status}
                      aria-label={`Status for ${app.teamName}`}
                      onChange={(e) =>
                        void changeTeamStatus(
                          app,
                          e.target.value as ApplicationStatus,
                        )
                      }
                    >
                      {APPLICATION_STATUSES.map((s) => (
                        <option key={s} value={s}>
                          {APPLICATION_STATUS_LABELS[s]}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>{new Date(app.createdAt).toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
            </table>
          </div>
          {applications.length === 0 ? <p>No team applications yet.</p> : null}
          {applications.length > 0 && visibleTeamApplications.length === 0 ? (
            <p>No team applications match these filters.</p>
          ) : null}
        </>
      ) : (
        <>
          <div
            className="admin-filters"
            aria-label="Filter referee applications"
          >
            <label>
              <span>Search</span>
              <TextInput
                type="search"
                value={refereeQuery}
                placeholder="Name, email, society…"
                onChange={(event) => {
                  setRefereeQuery(event.target.value)
                  setEmailCopyNotice(null)
                }}
              />
            </label>
            <label>
              <span>Status</span>
              <TextSelect
                value={refereeStatus}
                onChange={(event) => {
                  setRefereeStatus(event.target.value as ApplicationStatus | 'all')
                  setEmailCopyNotice(null)
                }}
              >
                <option value="all">All statuses</option>
                {APPLICATION_STATUSES.map((status) => (
                  <option key={status} value={status}>
                    {APPLICATION_STATUS_LABELS[status]}
                  </option>
                ))}
              </TextSelect>
            </label>
            <label>
              <span>Division</span>
              <TextSelect
                value={refereeDivision}
                onChange={(event) => {
                  setRefereeDivision(event.target.value as DivisionCode | 'all')
                  setEmailCopyNotice(null)
                }}
              >
                <option value="all">All divisions</option>
                {divisions.map((division) => (
                  <option key={division.id} value={division.code}>
                    {division.name}
                  </option>
                ))}
              </TextSelect>
            </label>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                setRefereeQuery('')
                setRefereeStatus('all')
                setRefereeDivision('all')
                setEmailCopyNotice(null)
              }}
            >
              Clear filters
            </Button>
          </div>
          <p className="admin-table__hint">
            Showing {visibleRefereeApplications.length} of{' '}
            {refereeApplications.length}. Tap a row to read the full application.
          </p>
          {emailControls}
          <div className="admin-table-wrap">
            <table className="admin-table">
            <thead>
              <tr>
                {selectAllEmailCheckbox}
                <th>Official</th>
                <th>Positions</th>
                <th>Sevens level</th>
                <th>Society</th>
                <th>Status</th>
                <th>Submitted</th>
              </tr>
            </thead>
            <tbody>
              {visibleRefereeApplications.map((app) => (
                <tr
                  key={app.id}
                  className="admin-table__row--clickable"
                  tabIndex={0}
                  onClick={() => setSelectedReferee(app)}
                  onKeyDown={(e) => {
                    if (
                      e.target === e.currentTarget &&
                      (e.key === 'Enter' || e.key === ' ')
                    ) {
                      e.preventDefault()
                      setSelectedReferee(app)
                    }
                  }}
                >
                  {emailSelectionCell(app.id, `${app.firstName} ${app.lastName}`)}
                  <td>
                    <strong>
                      {app.firstName} {app.lastName}
                    </strong>
                    <div>{app.email}</div>
                    <div>{app.phone}</div>
                  </td>
                  <td>
                    {app.positions
                      .map((p) => REFEREE_POSITION_LABELS[p])
                      .join(', ')}
                    <div style={{ fontSize: '0.85rem' }}>
                      {app.divisionCodes.join(', ')}
                    </div>
                  </td>
                  <td>
                    {SEVENS_COMPETITION_LABELS[app.highestSevensCompetition]}
                    <div style={{ fontSize: '0.85rem' }}>
                      {SEVENS_OFFICIATING_SCOPE_LABELS[app.highestSevensScope]}
                    </div>
                  </td>
                  <td>{app.refereeSociety}</td>
                  <td onClick={(e) => e.stopPropagation()}>
                    <select
                      value={app.status}
                      aria-label={`Status for ${app.firstName} ${app.lastName}`}
                      onChange={(e) =>
                        updateRefereeStatus(
                          app.id,
                          e.target.value as ApplicationStatus,
                        )
                      }
                    >
                      {APPLICATION_STATUSES.map((s) => (
                        <option key={s} value={s}>
                          {APPLICATION_STATUS_LABELS[s]}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>{new Date(app.createdAt).toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
            </table>
          </div>
          {refereeApplications.length === 0 ? (
            <p>No referee applications yet.</p>
          ) : null}
          {refereeApplications.length > 0 &&
          visibleRefereeApplications.length === 0 ? (
            <p>No referee applications match these filters.</p>
          ) : null}
        </>
      )}

      {openTeam ? (
        <AdminApplicationDetail
          kind="team"
          app={openTeam}
          onClose={() => setSelectedTeam(null)}
          onStatusChange={(status) => void changeTeamStatus(openTeam, status)}
        />
      ) : null}
      {openReferee ? (
        <AdminApplicationDetail
          kind="referee"
          app={openReferee}
          onClose={() => setSelectedReferee(null)}
          onStatusChange={(status) =>
            void updateRefereeStatus(openReferee.id, status)
          }
        />
      ) : null}
      {addingTeam ? (
        <AdminAddTeamApplication
          onClose={() => setAddingTeam(false)}
          onSave={async (input) => {
            await addApplication(input)
          }}
        />
      ) : null}
    </div>
  )
}

export function AdminTeamsPage() {
  const { teams, loading, error, addTeam, saveTeam, removeTeam } =
    useAdminTeams()
  const divisions = useDivisions()
  const [name, setName] = useState('')
  const [divisionCode, setDivisionCode] = useState<DivisionCode>('premier-men')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)

  const editing = teams.find((t) => t.id === editingId) ?? null

  async function onAdd(e: FormEvent) {
    e.preventDefault()
    setActionError(null)
    setPending(true)
    try {
      await addTeam(name.trim(), divisionCode)
      setName('')
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Could not add team.',
      )
    } finally {
      setPending(false)
    }
  }

  return (
    <div>
      <h1>Tournament teams</h1>
      <p>
        This is the working tournament roster, not the application inbox.
        Accepting a team application creates an unpublished, unpaid team here.
        Use this section to track payment, complete the team profile, and decide
        when the team is ready to publish on the public site.
      </p>
      <div className="admin-card-grid admin-card-grid--compact">
        <div className="admin-card">
          <strong className="tabular">{teams.length}</strong>
          Tournament teams
        </div>
        <div className="admin-card">
          <strong className="tabular">
            {teams.filter((team) => team.published).length}
          </strong>
          Published
        </div>
        <div className="admin-card">
          <strong className="tabular">
            {teams.filter((team) => team.paymentStatus === 'paid').length}
          </strong>
          Paid
        </div>
        <div className="admin-card">
          <strong className="tabular">
            {teams.filter((team) => team.paymentStatus !== 'paid').length}
          </strong>
          Payment outstanding
        </div>
      </div>
      {error ? (
        <p role="alert" style={{ color: 'var(--color-danger, #c62828)' }}>
          {error}
        </p>
      ) : null}
      {actionError ? (
        <p role="alert" style={{ color: 'var(--color-danger, #c62828)' }}>
          {actionError}
        </p>
      ) : null}
      {loading ? <p>Loading teams…</p> : null}
      <form
        onSubmit={(e) => void onAdd(e)}
        style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16 }}
      >
        <TextInput
          placeholder="Team name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
          disabled={pending}
        />
        <TextSelect
          value={divisionCode}
          disabled={pending}
          onChange={(e) => setDivisionCode(e.target.value as DivisionCode)}
        >
          {divisions.map((d) => (
            <option key={d.id} value={d.code}>
              {d.name}
            </option>
          ))}
        </TextSelect>
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? 'Saving…' : 'Add team'}
        </Button>
      </form>
      <table className="admin-table">
        <thead>
          <tr>
            <th>Name</th>
            <th>Division</th>
            <th>Hometown</th>
            <th>Payment</th>
            <th>Published</th>
            <th>Roster</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          {teams.map((t) => (
            <tr key={t.id}>
              <td>{t.name}</td>
              <td>{t.divisionCode}</td>
              <td>{t.hometown ?? t.location}</td>
              <td>{t.paymentStatus}</td>
              <td>{t.published ? 'yes' : 'no'}</td>
              <td>{t.rosterAccess}</td>
              <td style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    setEditingId((id) => (id === t.id ? null : t.id))
                  }
                >
                  {editingId === t.id ? 'Close' : 'Edit'}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="danger"
                  disabled={pending}
                  onClick={() => {
                    if (
                      !window.confirm(
                        `Remove ${t.name} from the tournament list?`,
                      )
                    ) {
                      return
                    }
                    setEditingId((id) => (id === t.id ? null : id))
                    setPending(true)
                    setActionError(null)
                    void removeTeam(t.id)
                      .catch((err) =>
                        setActionError(
                          err instanceof Error
                            ? err.message
                            : 'Could not remove team.',
                        ),
                      )
                      .finally(() => setPending(false))
                  }}
                >
                  Remove
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!loading && teams.length === 0 ? (
        <p>No teams yet. Add one above — deletes stay gone after refresh.</p>
      ) : null}

      {editing ? (
        <form
          key={editing.id}
          style={{
            marginTop: 24,
            padding: 16,
            border: '1px solid var(--color-border)',
            background: 'var(--color-bg-elevated)',
            maxWidth: 560,
          }}
          onSubmit={(e) => {
            e.preventDefault()
            const fd = new FormData(e.currentTarget)
            const nextName = String(fd.get('name'))
            const hometown = String(fd.get('hometown'))
            setPending(true)
            setActionError(null)
            void saveTeam(editing.id, {
              name: nextName,
              slug: nextName.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
              divisionCode: String(fd.get('divisionCode')) as DivisionCode,
              divisionId: String(fd.get('divisionCode')),
              hometown,
              location: hometown,
              website: String(fd.get('website') || '') || undefined,
              instagram: String(fd.get('instagram') || '') || undefined,
              facebook: String(fd.get('facebook') || '') || undefined,
              description: String(fd.get('description') || '') || undefined,
              paymentStatus: String(fd.get('paymentStatus')) as PaymentStatus,
              published: fd.get('published') === 'on',
              mailingAddress: {
                street: String(fd.get('street')),
                city: String(fd.get('city')),
                state: String(fd.get('state')),
                postalCode: String(fd.get('postalCode')),
                country: String(fd.get('country') || 'United States'),
              },
            })
              .then(() => setEditingId(null))
              .catch((err) =>
                setActionError(
                  err instanceof Error ? err.message : 'Could not save team.',
                ),
              )
              .finally(() => setPending(false))
          }}
        >
          <h2 style={{ marginTop: 0 }}>Edit · {editing.name}</h2>
          <p style={{ fontSize: '0.9rem' }}>
            Profile shell — coaches and players attach later when roster access
            opens for accepted managers.
          </p>
          <Field label="Team name" htmlFor="edit-name">
            <TextInput
              id="edit-name"
              name="name"
              required
              defaultValue={editing.name}
            />
          </Field>
          <Field label="Division" htmlFor="edit-division">
            <TextSelect
              id="edit-division"
              name="divisionCode"
              defaultValue={editing.divisionCode}
            >
              {divisions.map((d) => (
                <option key={d.id} value={d.code}>
                  {d.name}
                </option>
              ))}
            </TextSelect>
          </Field>
          <Field label="Hometown" htmlFor="edit-hometown">
            <TextInput
              id="edit-hometown"
              name="hometown"
              required
              defaultValue={editing.hometown ?? editing.location}
            />
          </Field>
          <Field label="Street" htmlFor="edit-street">
            <TextInput
              id="edit-street"
              name="street"
              defaultValue={editing.mailingAddress?.street ?? ''}
            />
          </Field>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <Field label="City" htmlFor="edit-city">
              <TextInput
                id="edit-city"
                name="city"
                defaultValue={editing.mailingAddress?.city ?? ''}
              />
            </Field>
            <Field label="State" htmlFor="edit-state">
              <TextInput
                id="edit-state"
                name="state"
                defaultValue={editing.mailingAddress?.state ?? ''}
              />
            </Field>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <Field label="Postal code" htmlFor="edit-postal">
              <TextInput
                id="edit-postal"
                name="postalCode"
                defaultValue={editing.mailingAddress?.postalCode ?? ''}
              />
            </Field>
            <Field label="Country" htmlFor="edit-country">
              <TextInput
                id="edit-country"
                name="country"
                defaultValue={editing.mailingAddress?.country ?? 'United States'}
              />
            </Field>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <Field label="Instagram" htmlFor="edit-ig">
              <TextInput
                id="edit-ig"
                name="instagram"
                defaultValue={editing.instagram ?? ''}
              />
            </Field>
            <Field label="Facebook" htmlFor="edit-fb">
              <TextInput
                id="edit-fb"
                name="facebook"
                defaultValue={editing.facebook ?? ''}
              />
            </Field>
          </div>
          <Field label="Website" htmlFor="edit-web">
            <TextInput
              id="edit-web"
              name="website"
              defaultValue={editing.website ?? ''}
            />
          </Field>
          <Field label="Internal notes / description" htmlFor="edit-desc">
            <TextInput
              id="edit-desc"
              name="description"
              defaultValue={editing.description ?? ''}
            />
          </Field>
          <Field label="Payment status" htmlFor="edit-pay">
            <TextSelect
              id="edit-pay"
              name="paymentStatus"
              defaultValue={editing.paymentStatus}
            >
              <option value="unpaid">unpaid</option>
              <option value="partial">partial</option>
              <option value="paid">paid</option>
              <option value="waived">waived</option>
            </TextSelect>
          </Field>
          <label className="apply-check" style={{ display: 'flex', gap: 8 }}>
            <input
              type="checkbox"
              name="published"
              defaultChecked={editing.published}
            />
            Published (admin / future public listing)
          </label>
          <div style={{ marginTop: 12, display: 'flex', gap: 8 }}>
            <Button type="submit" size="sm" disabled={pending}>
              {pending ? 'Saving…' : 'Save team'}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => setEditingId(null)}
            >
              Cancel
            </Button>
          </div>
        </form>
      ) : null}
    </div>
  )
}

export function AdminSchedulePage({
  embedded = false,
}: {
  embedded?: boolean
} = {}) {
  const { matches, upsertMatch } = useAdminMatches()
  const { state } = useDemo()

  function addMatch() {
    const now = new Date().toISOString()
    const match: MatchDoc = {
      id: `match-${crypto.randomUUID()}`,
      eventId: EVENT_ID,
      divisionId: 'premier-men',
      divisionCode: 'premier-men',
      stage: 'pool',
      day: 'saturday',
      kickoffAt: new Date('2027-01-02T10:00:00-06:00').toISOString(),
      field: 'Field 1',
      homeTeamId: state.teams[0]?.id ?? null,
      awayTeamId: state.teams[1]?.id ?? null,
      homeScore: null,
      awayScore: null,
      status: 'upcoming',
      published: true,
      version: 1,
      updatedAt: now,
    }
    upsertMatch(match)
  }

  const Title = embedded ? 'h2' : 'h1'

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
        <Title>Schedule</Title>
        <Button size="sm" onClick={addMatch}>
          Add match slot
        </Button>
      </div>
      <p>22-minute slot model. Publish/unpublish from each row.</p>
      <table className="admin-table">
        <thead>
          <tr>
            <th>Kickoff</th>
            <th>Division</th>
            <th>Home</th>
            <th>Away</th>
            <th>Status</th>
            <th>Published</th>
          </tr>
        </thead>
        <tbody>
          {matches.map((m) => (
            <tr key={m.id}>
              <td>{new Date(m.kickoffAt).toLocaleString()}</td>
              <td>{m.divisionCode}</td>
              <td>
                <TeamLabel id={m.homeTeamId} />
              </td>
              <td>
                <TeamLabel id={m.awayTeamId} />
              </td>
              <td>{m.status}</td>
              <td>
                <button
                  type="button"
                  onClick={() =>
                    upsertMatch({ ...m, published: !m.published })
                  }
                >
                  {m.published ? 'Unpublish' : 'Publish'}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function TeamLabel({ id }: { id: string | null }) {
  return <>{useTeamName(id)}</>
}

export function AdminResultsPage({
  embedded = false,
}: {
  embedded?: boolean
} = {}) {
  const { matches, upsertMatch } = useAdminMatches()
  const { setState } = useDemo()

  function saveAndRecalc(match: MatchDoc) {
    upsertMatch(match)
    if (!match.poolId || (match.status !== 'final' && match.status !== 'forfeit')) {
      return
    }
    setState((prev) => {
      const pool = prev.pools.find((p) => p.id === match.poolId)
      if (!pool) return prev
      const poolMatches = prev.matches
        .map((m) => (m.id === match.id ? match : m))
        .filter(
          (m) =>
            m.poolId === pool.id &&
            (m.status === 'final' || m.status === 'forfeit'),
        )
      type Acc = {
        played: number
        won: number
        drawn: number
        lost: number
        pointsFor: number
        pointsAgainst: number
        competitionPoints: number
      }
      const table = new Map<string, Acc>()
      for (const teamId of pool.teamIds) {
        table.set(teamId, {
          played: 0,
          won: 0,
          drawn: 0,
          lost: 0,
          pointsFor: 0,
          pointsAgainst: 0,
          competitionPoints: 0,
        })
      }
      for (const m of poolMatches) {
        if (
          m.homeTeamId == null ||
          m.awayTeamId == null ||
          m.homeScore == null ||
          m.awayScore == null
        ) {
          continue
        }
        const home = table.get(m.homeTeamId)
        const away = table.get(m.awayTeamId)
        if (!home || !away) continue
        home.played += 1
        away.played += 1
        home.pointsFor += m.homeScore
        home.pointsAgainst += m.awayScore
        away.pointsFor += m.awayScore
        away.pointsAgainst += m.homeScore
        if (m.homeScore > m.awayScore) {
          home.won += 1
          away.lost += 1
          home.competitionPoints += 3
        } else if (m.awayScore > m.homeScore) {
          away.won += 1
          home.lost += 1
          away.competitionPoints += 3
        } else {
          home.drawn += 1
          away.drawn += 1
          home.competitionPoints += 1
          away.competitionPoints += 1
        }
      }
      const standings = [...table.entries()].map(([teamId, row]) => ({
        id: `${pool.id}_${teamId}`,
        eventId: pool.eventId,
        poolId: pool.id,
        divisionCode: pool.divisionCode,
        teamId,
        ...row,
        pointDiff: row.pointsFor - row.pointsAgainst,
        updatedAt: new Date().toISOString(),
      }))
      return {
        ...prev,
        standings: [
          ...prev.standings.filter((s) => s.poolId !== pool.id),
          ...standings,
        ],
      }
    })
  }

  return (
    <div>
      {embedded ? <h2>Results</h2> : <h1>Results</h1>}
      <table className="admin-table">
        <thead>
          <tr>
            <th>Match</th>
            <th>Home</th>
            <th>Away</th>
            <th>Status</th>
            <th>Save</th>
          </tr>
        </thead>
        <tbody>
          {matches.map((m) => (
            <ScoreRow key={m.id} match={m} onSave={saveAndRecalc} />
          ))}
        </tbody>
      </table>
    </div>
  )
}

function ScoreRow({
  match,
  onSave,
}: {
  match: MatchDoc
  onSave: (m: MatchDoc) => void
}) {
  const [home, setHome] = useState(String(match.homeScore ?? 0))
  const [away, setAway] = useState(String(match.awayScore ?? 0))
  const [status, setStatus] = useState<MatchStatus>(match.status)
  const homeName = useTeamName(match.homeTeamId)
  const awayName = useTeamName(match.awayTeamId)

  return (
    <tr>
      <td>
        {homeName} vs {awayName}
      </td>
      <td>
        <input
          className="tabular"
          style={{ width: 64 }}
          value={home}
          onChange={(e) => setHome(e.target.value)}
        />
      </td>
      <td>
        <input
          className="tabular"
          style={{ width: 64 }}
          value={away}
          onChange={(e) => setAway(e.target.value)}
        />
      </td>
      <td>
        <select
          value={status}
          onChange={(e) => setStatus(e.target.value as MatchStatus)}
        >
          <option value="upcoming">upcoming</option>
          <option value="live">live</option>
          <option value="final">final</option>
          <option value="delayed">delayed</option>
          <option value="cancelled">cancelled</option>
          <option value="forfeit">forfeit</option>
        </select>
      </td>
      <td>
        <Button
          size="sm"
          onClick={() =>
            onSave({
              ...match,
              homeScore: Number(home),
              awayScore: Number(away),
              status,
              version: match.version + 1,
              updatedAt: new Date().toISOString(),
            })
          }
        >
          Save
        </Button>
      </td>
    </tr>
  )
}

export function AdminFanMvpPage({
  embedded = false,
}: {
  embedded?: boolean
} = {}) {
  const { nominees, votingOpen, setVotingOpen, upsertNominee, publishWinner } =
    useAdminMvp()
  const [name, setName] = useState('')
  const [teamName, setTeamName] = useState('')

  return (
    <div>
      {embedded ? <h2>Fan MVP</h2> : <h1>Fan MVP</h1>}
      <label style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
        <input
          type="checkbox"
          checked={votingOpen}
          onChange={(e) => setVotingOpen(e.target.checked)}
        />
        Voting open
      </label>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          const nominee: MvpNomineeDoc = {
            id: `mvp-${crypto.randomUUID()}`,
            eventId: EVENT_ID,
            displayName: name,
            teamId: 'unknown',
            teamName,
            published: true,
            isWinner: false,
            order: nominees.length + 1,
          }
          upsertNominee(nominee)
          setName('')
          setTeamName('')
        }}
        style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16 }}
      >
        <TextInput
          placeholder="Player display name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
        />
        <TextInput
          placeholder="Team name"
          value={teamName}
          onChange={(e) => setTeamName(e.target.value)}
          required
        />
        <Button type="submit" size="sm">
          Add nominee
        </Button>
      </form>
      <table className="admin-table">
        <thead>
          <tr>
            <th>Nominee</th>
            <th>Team</th>
            <th>Winner</th>
          </tr>
        </thead>
        <tbody>
          {nominees.map((n) => (
            <tr key={n.id}>
              <td>{n.displayName}</td>
              <td>{n.teamName}</td>
              <td>
                <Button size="sm" variant="secondary" onClick={() => publishWinner(n.id)}>
                  {n.isWinner ? 'Winner' : 'Publish winner'}
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function AdminAnnouncementsPage({
  embedded = false,
}: {
  embedded?: boolean
} = {}) {
  const { state, setState } = useDemo()
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')

  return (
    <div>
      {embedded ? <h2>Announcements</h2> : <h1>Announcements</h1>}
      <p>
        Published announcements appear on the public{' '}
        <Link to="/updates">Updates</Link> page and as “Latest update” on the
        homepage.
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          const now = new Date().toISOString()
          setState((prev) => ({
            ...prev,
            announcements: [
              {
                id: `ann-${crypto.randomUUID()}`,
                eventId: EVENT_ID,
                title,
                slug: title.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
                body,
                urgent: false,
                state: 'published',
                publishedAt: now,
                createdAt: now,
                updatedAt: now,
              },
              ...prev.announcements,
            ],
          }))
          setTitle('')
          setBody('')
        }}
      >
        <Field label="Title" htmlFor="title">
          <TextInput
            id="title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            required
          />
        </Field>
        <Field label="Body" htmlFor="body">
          <TextInput
            id="body"
            value={body}
            onChange={(e) => setBody(e.target.value)}
            required
          />
        </Field>
        <Button type="submit">Publish</Button>
      </form>
      <ul>
        {state.announcements.map((a) => (
          <li key={a.id}>
            <strong>{a.title}</strong> — {a.state}
          </li>
        ))}
      </ul>
    </div>
  )
}

export function AdminContentPage({
  embedded = false,
}: {
  embedded?: boolean
} = {}) {
  return (
    <div>
      {embedded ? <h2>Content</h2> : <h1>Content</h1>}
      <p>
        Manage FAQ, privacy, terms, and homepage copy here. Seeded FAQ content is
        editable in a future CMS iteration; current FAQ lives in demo state.
      </p>
    </div>
  )
}

export function AdminSponsorsPage({
  embedded = false,
}: {
  embedded?: boolean
} = {}) {
  const { state } = useDemo()
  return (
    <div>
      {embedded ? <h2>Sponsors</h2> : <h1>Sponsors</h1>}
      <ul>
        {state.sponsors.map((s) => (
          <li key={s.id}>
            {s.name} ({s.tier})
          </li>
        ))}
      </ul>
    </div>
  )
}

export function AdminOperationsPage({
  embedded = false,
}: {
  embedded?: boolean
} = {}) {
  return (
    <div>
      {embedded ? <h2>Operations</h2> : <h1>Operations</h1>}
      <p>Staff-only operational notes. Do not store medical records here.</p>
      <ul>
        <li>Venue contacts</li>
        <li>Referee information</li>
        <li>Emergency action plan links</li>
        <li>Daily opening / closing checklists</li>
        <li>Facility and sanitation status</li>
      </ul>
    </div>
  )
}

export function AdminUsersPage({
  embedded = false,
}: {
  embedded?: boolean
} = {}) {
  const { users, currentUserId, loading, error, setRole } = useAdminUsers()
  const [query, setQuery] = useState('')
  const [draftRoles, setDraftRoles] = useState<Record<string, UserRole>>({})
  const [pendingUid, setPendingUid] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const visibleUsers = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (!needle) return users
    return users.filter((user) =>
      [user.firstName, user.lastName, user.displayName ?? '', user.email ?? '']
        .join(' ')
        .toLowerCase()
        .includes(needle),
    )
  }, [query, users])

  async function saveRole(
    user: (typeof users)[number],
    nextRole: UserRole,
  ) {
    const name =
      `${user.firstName} ${user.lastName}`.trim() || user.email || 'this user'
    const message =
      nextRole === 'admin'
        ? `Grant ${name} full admin access? They will be able to manage applications, teams, users, scores, content, and settings.`
        : `Change ${name} from ${user.role} to ${USER_ROLE_LABELS[nextRole]}?`
    if (!window.confirm(message)) return

    setPendingUid(user.uid)
    setActionError(null)
    setNotice(null)
    try {
      await setRole(user, nextRole)
      setDraftRoles((current) => {
        const next = { ...current }
        delete next[user.uid]
        return next
      })
      setNotice(`${name} is now ${USER_ROLE_LABELS[nextRole]}.`)
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Could not update the user role.',
      )
    } finally {
      setPendingUid(null)
    }
  }

  return (
    <div>
      {embedded ? <h2>Users</h2> : <h1>Users</h1>}
      <p>
        Manage access for people who have signed in at least once. Admins have
        full tournament access; users cannot choose that role themselves.
      </p>
      {error ? (
        <p className="admin-notice admin-notice--error" role="alert">
          {error}
        </p>
      ) : null}
      {actionError ? (
        <p className="admin-notice admin-notice--error" role="alert">
          {actionError}
        </p>
      ) : null}
      {notice ? (
        <p className="admin-notice" role="status">
          {notice}
        </p>
      ) : null}
      {loading ? <p>Loading users…</p> : null}

      <div className="admin-card-grid admin-card-grid--compact">
        <div className="admin-card">
          <strong className="tabular">{users.length}</strong>
          Members
        </div>
        <div className="admin-card">
          <strong className="tabular">
            {
              users.filter((user) =>
                ['admin', 'owner', 'eventAdmin'].includes(user.role),
              ).length
            }
          </strong>
          Admins
        </div>
        <div className="admin-card">
          <strong className="tabular">
            {users.filter((user) => user.role === 'teamManager').length}
          </strong>
          Team managers
        </div>
        <div className="admin-card">
          <strong className="tabular">
            {users.filter((user) => user.role === 'referee').length}
          </strong>
          Referees
        </div>
      </div>

      <div className="admin-user-toolbar">
        <label>
          <span>Search members</span>
          <TextInput
            type="search"
            value={query}
            placeholder="Name or email…"
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        <span>
          Showing {visibleUsers.length} of {users.length}
        </span>
      </div>

      <div className="admin-table-wrap">
        <table className="admin-table admin-users-table">
          <thead>
            <tr>
              <th>Member</th>
              <th>Current access</th>
              <th>Change role</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            {visibleUsers.map((user) => {
              const assignable = USER_ROLES.includes(user.role as UserRole)
              const isCurrentUser = user.uid === currentUserId
              const currentRole = assignable ? (user.role as UserRole) : null
              const draftRole =
                draftRoles[user.uid] ?? currentRole ?? 'fan'
              const displayName =
                `${user.firstName} ${user.lastName}`.trim() ||
                user.displayName ||
                'Unnamed member'
              return (
                <tr key={user.uid}>
                  <td>
                    <strong>{displayName}</strong>
                    <div>{user.email ?? 'No email available'}</div>
                    {isCurrentUser ? (
                      <span className="admin-user-tag">You</span>
                    ) : null}
                  </td>
                  <td>
                    {currentRole ? USER_ROLE_LABELS[currentRole] : user.role}
                  </td>
                  <td>
                    <TextSelect
                      aria-label={`Role for ${displayName}`}
                      value={draftRole}
                      disabled={isCurrentUser || !assignable || pendingUid !== null}
                      onChange={(event) =>
                        setDraftRoles((current) => ({
                          ...current,
                          [user.uid]: event.target.value as UserRole,
                        }))
                      }
                    >
                      {USER_ROLES.map((role) => (
                        <option key={role} value={role}>
                          {USER_ROLE_LABELS[role]}
                        </option>
                      ))}
                    </TextSelect>
                    {isCurrentUser ? (
                      <div className="admin-user-help">
                        Your own access is protected.
                      </div>
                    ) : null}
                    {!assignable ? (
                      <div className="admin-user-help">
                        This protected role is managed outside this screen.
                      </div>
                    ) : null}
                  </td>
                  <td>
                    <Button
                      type="button"
                      size="sm"
                      disabled={
                        isCurrentUser ||
                        !assignable ||
                        pendingUid !== null ||
                        draftRole === currentRole
                      }
                      onClick={() => void saveRole(user, draftRole)}
                    >
                      {pendingUid === user.uid ? 'Saving…' : 'Save role'}
                    </Button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {!loading && users.length === 0 ? (
        <p>No members yet. A person appears here after signing in once.</p>
      ) : null}
      {users.length > 0 && visibleUsers.length === 0 ? (
        <p>No members match that search.</p>
      ) : null}
    </div>
  )
}

export function AdminSettingsPage({
  embedded = false,
}: {
  embedded?: boolean
} = {}) {
  const event = useEvent()
  const updateSettings = useUpdateEventSettings()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [banner, setBanner] = useState(event.emergencyBanner ?? '')
  const [appDeadline, setAppDeadline] = useState(
    event.applicationDeadline ?? '2026-10-01',
  )
  const [payDeadline, setPayDeadline] = useState(
    event.paymentDeadline || '2026-11-20',
  )

  useEffect(() => {
    setBanner(event.emergencyBanner ?? '')
    setAppDeadline(event.applicationDeadline ?? '2026-10-01')
    setPayDeadline(event.paymentDeadline || '2026-11-20')
  }, [
    event.emergencyBanner,
    event.applicationDeadline,
    event.paymentDeadline,
  ])

  async function applyPatch(
    patch: Parameters<typeof updateSettings>[0],
  ) {
    setError(null)
    setSaved(false)
    setPending(true)
    try {
      await updateSettings(patch)
      setSaved(true)
    } catch (err) {
      console.error(err)
      setError(
        err instanceof Error ? err.message : 'Could not save settings.',
      )
    } finally {
      setPending(false)
    }
  }

  return (
    <div>
      {embedded ? <h2>Event</h2> : <h1>Settings</h1>}
      <p style={{ marginBottom: 16, color: 'var(--color-text-secondary)' }}>
        These controls write to Firestore and affect the live apply flow.
        Display deadlines:{' '}
        <strong>{formatEventDeadline(appDeadline)}</strong> (apply) ·{' '}
        <strong>{formatEventDeadline(payDeadline)}</strong> (payment).
      </p>
      {error ? (
        <p role="alert" style={{ color: 'var(--color-danger, #c62828)' }}>
          {error}
        </p>
      ) : null}
      {saved && !error ? (
        <p role="status" style={{ marginBottom: 12 }}>
          Saved.
        </p>
      ) : null}
      <label style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
        <input
          type="checkbox"
          checked={event.applicationOpen}
          disabled={pending}
          onChange={(e) =>
            void applyPatch({ applicationOpen: e.target.checked })
          }
        />
        Applications open
      </label>
      <Field label="Emergency banner" htmlFor="banner">
        <TextInput
          id="banner"
          value={banner}
          disabled={pending}
          onChange={(e) => setBanner(e.target.value)}
          onBlur={() => {
            const next = banner.trim() || null
            if (next === (event.emergencyBanner ?? null)) return
            void applyPatch({ emergencyBanner: next })
          }}
        />
      </Field>
      <Field label="Application deadline (YYYY-MM-DD)" htmlFor="appDeadline">
        <TextInput
          id="appDeadline"
          value={appDeadline}
          disabled={pending}
          onChange={(e) => setAppDeadline(e.target.value)}
          onBlur={() => {
            const value = appDeadline.trim()
            if (!value || value === event.applicationDeadline) return
            void applyPatch({ applicationDeadline: value })
          }}
        />
      </Field>
      <Field label="Payment deadline (YYYY-MM-DD)" htmlFor="payDeadline">
        <TextInput
          id="payDeadline"
          value={payDeadline}
          disabled={pending}
          onChange={(e) => setPayDeadline(e.target.value)}
          onBlur={() => {
            const value = payDeadline.trim()
            if (!value || value === event.paymentDeadline) return
            void applyPatch({ paymentDeadline: value })
          }}
        />
      </Field>
      <Field label="Event phase" htmlFor="phase">
        <TextSelect
          id="phase"
          value={event.phase}
          disabled={pending}
          onChange={(e) => {
            const value = e.target.value
            if (!isEventPhase(value)) return
            void applyPatch({ phase: value })
          }}
        >
          <option value="promo">promo</option>
          <option value="prep">prep</option>
          <option value="live">live</option>
          <option value="archive">archive</option>
        </TextSelect>
      </Field>
    </div>
  )
}

export function AdminEventDayPage() {
  return (
    <div>
      <h1>Schedule & results</h1>
      <p className="admin-table__hint">
        Demo tools for match day. Live schedule wiring comes later.
      </p>
      <AdminHubTabs
        tabs={[
          {
            id: 'schedule',
            label: 'Schedule',
            content: <AdminSchedulePage embedded />,
          },
          {
            id: 'results',
            label: 'Results',
            content: <AdminResultsPage embedded />,
          },
          {
            id: 'fan-mvp',
            label: 'Fan MVP',
            content: <AdminFanMvpPage embedded />,
          },
        ]}
      />
    </div>
  )
}

export function AdminSitePage() {
  return (
    <div>
      <h1>Content & sponsors</h1>
      <p className="admin-table__hint">
        Site CMS is still demo-backed until content ships live.
      </p>
      <AdminHubTabs
        tabs={[
          {
            id: 'announcements',
            label: 'Announcements',
            content: <AdminAnnouncementsPage embedded />,
          },
          {
            id: 'content',
            label: 'Content',
            content: <AdminContentPage embedded />,
          },
          {
            id: 'sponsors',
            label: 'Sponsors',
            content: <AdminSponsorsPage embedded />,
          },
        ]}
      />
    </div>
  )
}

export function AdminSettingsHubPage() {
  return (
    <div>
      <h1>Settings</h1>
      <AdminHubTabs
        tabs={[
          {
            id: 'event',
            label: 'Event',
            content: <AdminSettingsPage embedded />,
          },
          {
            id: 'users',
            label: 'Users',
            content: <AdminUsersPage embedded />,
          },
          {
            id: 'operations',
            label: 'Operations',
            content: <AdminOperationsPage embedded />,
          },
        ]}
      />
    </div>
  )
}
