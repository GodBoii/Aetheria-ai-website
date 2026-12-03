export const goals = [
  { value: 'coding', title: 'Build with code', description: 'Develop, debug and ship projects', icon: '‹/›' },
  { value: 'research', title: 'Explore a topic', description: 'Find and organize information', icon: '⌖' },
  { value: 'writing', title: 'Write and edit', description: 'Draft and refine your ideas', icon: '✎' },
  { value: 'slides', title: 'Create presentations', description: 'Turn ideas into slide decks', icon: '▤' },
  { value: 'tasks', title: 'Manage tasks', description: 'Organize work and automate routines', icon: '▦' },
] as const

export const workspaces = [
  { value: 'chat', title: 'Chat', description: 'Ask a question or start a new conversation', icon: '…' },
  { value: 'tasks', title: 'Tasks', description: 'Pick up your plans and to-dos', icon: '▦' },
  { value: 'slides', title: 'Presentations', description: 'Browse slide templates in Chat', icon: '▤' },
] as const

export const responseStyles = [
  { value: 'default', title: 'Adapt to the request', description: 'Match the depth to what I’m asking', icon: '↔' },
  { value: 'concise', title: 'Keep it concise', description: 'Lead with the answer and keep it brief', icon: '−' },
  { value: 'steps', title: 'Walk me through it', description: 'Break down explanations into steps', icon: '≡' },
] as const

type Goal = typeof goals[number]['value']
type Workspace = typeof workspaces[number]['value']
type ResponseStyle = typeof responseStyles[number]['value']
type PlanType = 'free' | 'pro' | 'elite'

export interface OnboardingPreferences {
  goals: Goal[]
  start: Workspace
  responseStyle: ResponseStyle
}

export const defaultPreferences: OnboardingPreferences = {
  goals: [],
  start: 'chat',
  responseStyle: 'default',
}

export interface Plan {
  type: PlanType
  name: string
  price: number
  allowance: string
}

export interface OnboardingSetup {
  preferences: OnboardingPreferences
  terms: { version: string; url: string | null; privacyUrl: string | null; acceptedAt: string | null }
  finished: boolean
  plans: Plan[]
}

export interface Subscription {
  type: PlanType
  name: string
}

export type OnboardingRequest = (
  path: string,
  options: { method?: 'GET' | 'POST'; body?: object; signal?: AbortSignal },
) => Promise<unknown>

function choiceValue<T extends string>(choices: readonly { value: T }[], value: unknown): T | undefined {
  return choices.find(choice => choice.value === value)?.value
}

function documentUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null
  try {
    const url = new URL(value)
    return url.origin === 'https://aetheriaai.online' && !url.username && !url.password ? url.href : null
  } catch {
    return null
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isPlanType(value: unknown): value is PlanType {
  return value === 'free' || value === 'pro' || value === 'elite'
}

export function parsePlans(rows: unknown[]): Plan[] {
  const plans: Plan[] = []
  for (const plan of rows) {
    if (isRecord(plan) && isPlanType(plan.type) && typeof plan.name === 'string'
        && typeof plan.price_inr === 'number' && Number.isFinite(plan.price_inr)
        && typeof plan.token_limit_label === 'string') {
      plans.push({ type: plan.type, name: plan.name, price: plan.price_inr, allowance: plan.token_limit_label })
    }
  }
  return plans
}

export function parseSetup(value: unknown): OnboardingSetup {
  if (!isRecord(value) || !isRecord(value.preferences) || !isRecord(value.terms)
      || typeof value.finished !== 'boolean' || !Array.isArray(value.plans)) {
    throw new Error('Could not read your workspace setup. Try again.')
  }

  const { preferences, terms } = value
  const start = choiceValue(workspaces, preferences.start)
  const responseStyle = choiceValue(responseStyles, preferences.responseStyle)
  if (!start || !responseStyle || typeof terms.version !== 'string'
      || !Array.isArray(preferences.goals) || (typeof terms.acceptedAt !== 'string' && terms.acceptedAt !== null)) {
    throw new Error('Could not read your workspace preferences. Try again.')
  }
  const requestedGoals: unknown[] = preferences.goals

  return {
    preferences: { goals: goals.filter(goal => requestedGoals.includes(goal.value)).map(goal => goal.value), start, responseStyle },
    terms: { version: terms.version, acceptedAt: terms.acceptedAt, url: documentUrl(terms.url), privacyUrl: documentUrl(terms.privacyUrl) },
    finished: value.finished,
    plans: parsePlans(value.plans),
  }
}

export function parseSubscription(value: unknown): Subscription {
  const summary = isRecord(value) ? value.summary : null
  if (!isRecord(summary) || !isPlanType(summary.plan_type) || typeof summary.plan_name !== 'string') {
    throw new Error('Could not read your current plan. Try again.')
  }
  return { type: summary.plan_type, name: summary.plan_name }
}
