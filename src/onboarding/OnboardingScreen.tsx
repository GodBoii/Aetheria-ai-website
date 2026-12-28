import { useCallback, useEffect, useId, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { startAuthParticles } from '../auth/authParticles'
import { startCheckout } from './checkout'
import { deviceDefaults, deviceOptions, getBrowserDeviceSettings, saveBrowserDeviceSettings, unavailableReason } from './deviceSettings'
import type { DeviceSettings } from './deviceSettings'
import { billingNotice, canCheckout, defaultPreferences, type PaidPlan, goals, isRecord, parseSetup, parseSubscription, responseStyles, workspaces } from './model'
import type { OnboardingPreferences, OnboardingRequest, OnboardingSetup, Subscription } from './model'
import './onboarding.css'

export type { OnboardingPreferences, OnboardingRequest } from './model'

const steps = ['goals', 'start', 'responseStyle', 'device', 'terms', 'plan'] as const
type Step = typeof steps[number]
const stepDetails = {
  goals: { label: 'Goals', title: 'What brings you to Aetheria?', description: 'Choose what you want to work on.' },
  start: { label: 'Workspace', title: 'Where should we start?', description: 'Choose which part of Aetheria should open when you launch the app.' },
  responseStyle: { label: 'Response style', title: 'How should Aetheria respond?', description: 'Set a default for new replies. You can change this any time in your account settings.' },
  device: { label: 'Browser settings', title: 'Set up this browser', description: 'Choose how Aetheria looks and notifies you. You can change these settings later in Account.' },
  terms: { label: 'Terms', title: 'Review the terms', description: 'Please review the Terms of Service before you enter your workspace.' },
  plan: { label: 'Plan', title: 'Choose your plan', description: 'Start on Core for free, or choose a paid plan for a higher usage allowance.' },
}

const accountError = { title: 'Your workspace couldn’t load', description: 'Check your connection and try again to resume your setup.' }
const planError = 'Plan status is unavailable. You can still enter your workspace.'
const planPrice = new Intl.NumberFormat('en-IN')

type Screen = { kind: 'loading' | 'error' } | { kind: 'setup'; setup: OnboardingSetup; step: Step; previous?: Step }
type PlanStatus = { kind: 'loading' | 'unavailable' } | { kind: 'available'; subscription: Subscription }

interface OnboardingScreenProps {
  initialSetup?: OnboardingSetup | null
  request: OnboardingRequest
  onReady: (preferences: OnboardingPreferences, firstSetup?: boolean) => void
  onSignOut: () => Promise<void>
  user?: { name?: string; email?: string }
  loadingContent?: ReactNode
}

interface Choice {
  value: string
  title: string
  description: string
  icon: string
}

function Choices<T extends Choice>({ name, type, choices, selected, onChange, disabled }: {
  name: 'goals' | 'start' | 'responseStyle'
  type: 'checkbox' | 'radio'
  choices: readonly T[]
  selected: readonly string[]
  onChange: (value: T['value'], checked: boolean) => void
  disabled: boolean
}) {
  return (
    <fieldset className="setup-options" disabled={disabled}>
      <legend className="setup-visually-hidden">{stepDetails[name].title}</legend>
      {choices.map(({ value, title, description, icon }) => (
        <label className="setup-choice" key={value}>
          <input type={type} name={name} value={value} checked={selected.includes(value)} onChange={event => onChange(value, event.target.checked)} />
          <span className="setup-option-icon" aria-hidden="true">{icon}</span>
          <span>
            <strong>{title}</strong>
            <span className="setup-choice-description"><small>{description}</small></span>
          </span>
        </label>
      ))}
    </fieldset>
  )
}

function DeviceOptions({ settings, disabled, onChange, onRecommended }: {
  settings: DeviceSettings
  disabled: boolean
  onChange: (key: keyof DeviceSettings, checked: boolean) => void
  onRecommended: () => void
}) {
  const id = useId()

  return (
    <>
      <div className="setup-device-preset">
        <span className="setup-device-visual" aria-hidden="true"><i /><i /><i /></span>
        <span><strong>Recommended settings</strong><small>Show updates and allow task completion alerts with browser permission.</small></span>
        <button type="button" className="setup-quiet" disabled={disabled} onClick={onRecommended}>Use recommended</button>
      </div>
      <div className="setup-device-list">{deviceOptions.map(option => {
        const reason = unavailableReason(option)
        const hintId = `${id}-${option.key}-hint`
        const permitted = option.key !== 'nativeNotifications' || ('Notification' in window && Notification.permission === 'granted')
        return (
          <label key={option.key} className="setup-device-option" title={reason}>
            <span><strong>{option.label}</strong><small id={hintId}>{reason ?? option.hint}</small></span>
            <input
              type="checkbox" role="switch" aria-label={option.label} aria-describedby={hintId}
              name={option.key} checked={!reason && permitted && settings[option.key]} disabled={disabled || Boolean(reason)}
              onChange={event => onChange(option.key, event.target.checked)}
            />
            <span className="setup-device-switch" aria-hidden="true" />
          </label>
        )
      })}</div>
    </>
  )
}

function Terms({ terms, agreed, disabled, onChange }: {
  terms: OnboardingSetup['terms']
  agreed: boolean
  disabled: boolean
  onChange: (value: boolean) => void
}) {
  const hintId = useId()

  return (
    <>
      <div className="setup-documents">
        <a href={terms.url ?? undefined} target="_blank" rel="noopener"><span>Terms of Service · v{terms.version}</span><span aria-hidden="true">↗</span></a>
        <a href={terms.privacyUrl ?? undefined} target="_blank" rel="noopener">Privacy Policy <span aria-hidden="true">↗</span></a>
      </div>
      <label className="setup-consent">
        <input type="checkbox" aria-describedby={hintId} checked={agreed} disabled={disabled} onChange={event => onChange(event.target.checked)} />
        <span>I agree to the Terms of Service.</span>
      </label>
      <p className="setup-consent-hint" id={hintId}>Your acceptance is saved to your account.</p>
    </>
  )
}

export function OnboardingScreen({ request, onReady, onSignOut, user, loadingContent, initialSetup }: OnboardingScreenProps) {
  const [screen, setScreen] = useState<Screen>({ kind: 'loading' })
  const [preferences, setPreferences] = useState(defaultPreferences)
  const [deviceSettings, setDeviceSettings] = useState(getBrowserDeviceSettings)
  const [planStatus, setPlanStatus] = useState<PlanStatus>({ kind: 'loading' })
  const [agreed, setAgreed] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const lifecycle = useRef<AbortController>(null)
  const pendingAction = useRef(false)
  const viewport = useRef<HTMLDivElement>(null)
  const layout = useRef<HTMLElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const artwork = useRef<HTMLDivElement>(null)
  const motionToggle = useRef<HTMLButtonElement>(null)
  const title = useRef<HTMLHeadingElement>(null)
  const actionFocus = useRef<HTMLElement>(null)
  const step = screen.kind === 'setup' ? screen.step : null
  const view = step ?? screen.kind
  const termsVersion = screen.kind === 'setup' && step === 'terms' ? screen.setup.terms.version : undefined
  const hasParticles = step !== null
  const subscription = planStatus.kind === 'available' ? planStatus.subscription : null
  const paidAccount = subscription && subscription.type !== 'free'

  const loadSubscription = useCallback(async (signal: AbortSignal, refresh = false) => {
    setPlanStatus({ kind: 'loading' })
    try {
      const result = parseSubscription(await request(refresh ? '/api/subscription/status?refresh=true' : '/api/subscription/status', { signal }))
      if (!signal.aborted) setPlanStatus({ kind: 'available', subscription: result })
    } catch {
      if (!signal.aborted) setPlanStatus({ kind: 'unavailable' })
    }
  }, [request])

  const loadSetup = useCallback(async (signal: AbortSignal, renewConsent = false, initial?: OnboardingSetup) => {
    try {
      const setup = initial ?? parseSetup(await request('/api/onboarding', { signal }))
      if (signal.aborted) return
      if (!renewConsent) setPreferences(setup.preferences)
      setAgreed(false)
      if (setup.finished && setup.terms.acceptedAt) {
        onReady(setup.preferences)
        return
      }
      const step = setup.terms.acceptedAt ? 'plan' : renewConsent || setup.finished ? 'terms' : 'goals'
      setScreen({ kind: 'setup', setup, step })
      if (step === 'plan') void loadSubscription(signal)
    } catch {
      if (!signal.aborted) setScreen({ kind: 'error' })
    }
  }, [loadSubscription, onReady, request])

  useEffect(() => {
    const controller = new AbortController()
    lifecycle.current = controller
    if (initialSetup === null) setScreen({ kind: 'error' })
    else void loadSetup(controller.signal, false, initialSetup)
    return () => controller.abort()
  }, [loadSetup, initialSetup])

  useEffect(() => {
    if (!hasParticles || !layout.current || !canvas.current || !artwork.current || !motionToggle.current) return
    return startAuthParticles({
      layout: layout.current,
      canvas: canvas.current,
      artwork: artwork.current,
      toggle: motionToggle.current,
      space: true,
      focusFallback: () => title.current?.focus({ preventScroll: true }),
    })
  }, [hasParticles])

  useEffect(() => {
    if (view === 'loading') return
    viewport.current?.scrollTo(0, 0)
    title.current?.focus({ preventScroll: true })
  }, [view, termsVersion])

  useEffect(() => {
    if (busy) return
    const focused = actionFocus.current
    actionFocus.current = null
    if (focused?.isConnected && document.activeElement === document.body) focused.focus({ preventScroll: true })
  }, [busy])

  function moveTo(next: Step, setup?: OnboardingSetup) {
    setError('')
    if (next === 'terms') setAgreed(false)
    const transition = !matchMedia('(prefers-reduced-motion: reduce)').matches
    setScreen(current => current.kind === 'setup'
      ? { kind: 'setup', setup: setup ?? current.setup, step: next, previous: transition ? current.step : undefined }
      : current)
  }

  async function run(action: (signal: AbortSignal) => Promise<void>, fallback: string) {
    const signal = lifecycle.current?.signal
    if (!signal || signal.aborted || pendingAction.current) return
    pendingAction.current = true
    actionFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setBusy(true)
    setError('')
    try {
      await action(signal)
    } catch (cause) {
      if (signal.aborted) return
      if (isRecord(cause) && cause.code === 'terms_changed') await loadSetup(signal, true)
      else setError(cause instanceof Error && !(cause instanceof TypeError) ? cause.message : fallback)
    } finally {
      pendingAction.current = false
      if (!signal.aborted) setBusy(false)
    }
  }

  async function finish(signal: AbortSignal) {
    const setup = parseSetup(await request('/api/onboarding', { method: 'POST', body: { action: 'finish' }, signal }))
    if (signal.aborted) return
    if (!setup.finished || !setup.terms.acceptedAt) throw new Error('Could not finish setup. Try again.')
    onReady(setup.preferences, true)
  }

  function acceptTerms(setup: OnboardingSetup) {
    if (!agreed) return
    void run(async signal => {
      const body = { action: 'accept', accepted: true, version: setup.terms.version, preferences }
      const next = parseSetup(await request('/api/onboarding', { method: 'POST', body, signal }))
      if (signal.aborted) return
      if (!next.terms.acceptedAt) throw new Error('Could not save your agreement. Try again.')
      if (next.finished) onReady(next.preferences)
      else {
        moveTo('plan', next)
        void loadSubscription(signal)
      }
    }, 'Could not save your agreement. Check your connection and try again.')
  }

  function selectPlan(plan: PaidPlan) {
    void run(async signal => {
      const result = await startCheckout({ plan, request, user, signal }).catch(async error => {
        if (!signal.aborted) await loadSubscription(signal)
        throw error
      })
      if (!result && !signal.aborted) await loadSubscription(signal)
      if (result && !signal.aborted) {
        setPlanStatus({ kind: 'available', subscription: result })
        await finish(signal)
      }
    }, 'Could not complete checkout. Try again or continue with Core.')
  }

  function changeDeviceSetting(key: keyof DeviceSettings, checked: boolean) {
    setDeviceSettings(current => ({ ...current, [key]: checked }))
    if (key === 'nativeNotifications' && checked && Notification.permission === 'default') {
      void Notification.requestPermission().then(permission => {
        setDeviceSettings(current => ({ ...current, nativeNotifications: permission === 'granted' }))
      }).catch(() => setError('Could not enable browser notifications. Check your browser settings.'))
    }
  }

  function renderStep(current: Step, setup: OnboardingSetup, disabled: boolean): ReactNode {
    switch (current) {
      case 'goals':
        return <Choices name={current} type="checkbox" choices={goals} selected={preferences.goals} disabled={disabled}
          onChange={(value, checked) => setPreferences(previous => ({ ...previous, goals: goals
            .filter(goal => goal.value === value ? checked : previous.goals.includes(goal.value)).map(goal => goal.value) }))} />
      case 'start':
        return <Choices name={current} type="radio" choices={workspaces} selected={[preferences.start]} disabled={disabled}
          onChange={start => setPreferences(previous => ({ ...previous, start }))} />
      case 'responseStyle':
        return <Choices name={current} type="radio" choices={responseStyles} selected={[preferences.responseStyle]} disabled={disabled}
          onChange={responseStyle => setPreferences(previous => ({ ...previous, responseStyle }))} />
      case 'device':
        return <DeviceOptions settings={deviceSettings} disabled={disabled} onChange={changeDeviceSetting} onRecommended={() => setDeviceSettings(deviceDefaults)} />
      case 'terms':
        return <Terms terms={setup.terms} agreed={agreed} disabled={disabled} onChange={setAgreed} />
      case 'plan':
        return (
          <div className="setup-plans">
            {subscription?.summary.billing_mode === 'test' && <p>Test mode</p>}
            {subscription && billingNotice(subscription.summary) && <div role="status">
              {billingNotice(subscription.summary)} <button type="button" className="setup-quiet" disabled={disabled}
                onClick={() => void run(signal => loadSubscription(signal, true), planError)}>Refresh billing</button>
            </div>}
            {(subscription?.plans ?? setup.plans).map(plan => (
              <article className="setup-plan" key={plan.type} data-current={subscription?.type === plan.type || undefined}>
                <h2>{plan.name}</h2>
                <p className="setup-price">₹{planPrice.format(plan.price)} / {plan.interval}</p>
                <p className="setup-allowance">{plan.allowance}</p>
                {plan.type !== 'free' && !paidAccount && (
                  <button type="button" className="setup-quiet" disabled={disabled || !plan.available || !subscription || !canCheckout(subscription.summary)}
                    onClick={() => { if (plan.type !== 'free') selectPlan(plan.type) }}>{!plan.available ? 'Unavailable' : subscription?.summary.subscription_status === 'created' ? `Resume ${plan.name}` : `Choose ${plan.name}`}</button>
                )}
              </article>
            ))}
          </div>
        )
    }
  }

  function renderActions() {
    if (screen.kind === 'error') {
      return <button type="button" className="setup-primary" disabled={busy}
        onClick={() => void run(loadSetup, 'Could not load your workspace.')}>Try again</button>
    }
    if (screen.kind !== 'setup') return null
    const { setup, step } = screen
    const index = steps.indexOf(step)
    const previous = steps[index - 1]
    const next = steps[index + 1]
    const back = previous && <button type="button" className="setup-quiet" disabled={busy} onClick={() => moveTo(previous)}>Back</button>

    if (step === 'terms') {
      return (
        <>
          {!setup.finished && back}
          <button type="button" className="setup-primary" disabled={busy || !agreed} onClick={() => acceptTerms(setup)}>Agree and continue</button>
        </>
      )
    }
    if (step === 'plan') {
      return (
        <>
          {planStatus.kind === 'unavailable' && <button type="button" className="setup-quiet" disabled={busy}
            onClick={() => void run(loadSubscription, planError)}>Retry plan lookup</button>}
          <button type="button" className="setup-primary" disabled={busy}
            onClick={() => void run(finish, 'Could not finish setup. Check your connection and try again.')}>
            {subscription ? `Continue with ${paidAccount ? subscription.name : 'Core'}` : 'Continue to workspace'}
          </button>
        </>
      )
    }

    return (
      <>
        {back}
        <button type="button" className="setup-quiet setup-skip" disabled={busy} onClick={() => {
          if (step === 'device') setDeviceSettings(getBrowserDeviceSettings())
          else setPreferences(previous => ({ ...previous, [step]: defaultPreferences[step] }))
          moveTo(next)
        }}>Skip</button>
        <button type="button" className="setup-primary" disabled={busy} onClick={() => {
          if (step === 'device') {
            try {
              saveBrowserDeviceSettings(deviceSettings)
            } catch {
              setError('Could not save your device settings. Try again or skip this step.')
              return
            }
          }
          moveTo(next)
        }}>Continue</button>
      </>
    )
  }

  if (screen.kind === 'loading' && loadingContent) return loadingContent

  const details = step ? stepDetails[step] : accountError
  const index = step === null ? -1 : steps.indexOf(step)
  const previous = screen.kind === 'setup' ? screen.previous : undefined
  const direction = previous && steps.indexOf(previous) > index ? 'back' : 'forward'
  const displayError = error || (step === 'plan' && planStatus.kind === 'unavailable' ? planError : '')

  return (
    <div className="setup-viewport" ref={viewport}>
      <main className="setup-shell" ref={layout} aria-labelledby={screen.kind !== 'loading' ? 'setup-title' : undefined} aria-busy={busy || screen.kind === 'loading'}>
        <canvas className="setup-starfield" ref={canvas} aria-hidden="true" />
        <header className="setup-header">
          <span className="setup-wordmark">aetheria</span>
          <div className="setup-header-actions">
            <button type="button" className="setup-quiet setup-motion-toggle" ref={motionToggle} disabled={busy} aria-label="Pause particle animation" hidden>
              <svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16">
                <path className="setup-motion-pause" d="M9 5v14m6-14v14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                <path className="setup-motion-play" d="m8 5 11 7-11 7z" fill="currentColor" />
              </svg>
            </button>
            <button type="button" className="setup-quiet" disabled={busy} onClick={() => void run(async () => onSignOut(), 'Could not sign out. Try again.')}>Sign out</button>
          </div>
        </header>
        <div className="setup-layout">
          <aside className="setup-rail">
            <div className="setup-artwork" ref={artwork} aria-hidden="true"><span>✦</span></div>
            <p className="setup-rail-title">Set up your workspace</p>
            <ol aria-label="Setup progress">
              {steps.map((item, itemIndex) => (
                <li key={item} className={itemIndex < index ? 'is-done' : undefined} aria-current={item === step ? 'step' : undefined}>
                  <span aria-hidden="true" />{stepDetails[item].label}
                </li>
              ))}
            </ol>
          </aside>
          <div className="setup-form">
            <span className="setup-progress" aria-live="polite">{step && `Step ${index + 1} of ${steps.length} · ${stepDetails[step].label}`}</span>
            {screen.kind === 'loading' ? <p role="status">Preparing your workspace…</p> : (
              <div className="setup-pages" data-direction={direction}>
                {previous && screen.kind === 'setup' && (
                  <section key={previous} className="setup-page setup-previous" inert onAnimationEnd={event => {
                    if (event.target !== event.currentTarget) return
                    setScreen(current => current.kind === 'setup' && current.step === step && current.previous === previous
                      ? { kind: 'setup', setup: current.setup, step: current.step } : current)
                  }}>
                    <h1>{stepDetails[previous].title}</h1>
                    <p className="setup-description">{stepDetails[previous].description}</p>
                    {renderStep(previous, screen.setup, true)}
                  </section>
                )}
                <section key={view} className="setup-page setup-current" aria-labelledby="setup-title">
                  <h1 id="setup-title" tabIndex={-1} ref={title}>{details.title}</h1>
                  <p className="setup-description">{details.description}</p>
                  {screen.kind === 'setup' && renderStep(screen.step, screen.setup, busy)}
                </section>
              </div>
            )}
            <p className="setup-error" role="alert">{displayError}</p>
            <div className="setup-actions">{renderActions()}</div>
          </div>
        </div>
      </main>
    </div>
  )
}
