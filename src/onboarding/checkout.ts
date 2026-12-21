import { isRecord, parseSubscription } from './model'
import type { OnboardingRequest, PaidPlan, Subscription } from './model'

interface RazorpayOptions {
  key: string
  subscription_id: string
  recurring: 1
  name: string
  description: string
  prefill: { name?: string; email?: string }
  theme: { color: string }
  handler: (payment: unknown) => void
  modal: { ondismiss: () => void }
}

interface RazorpayCheckout {
  open: () => void
  close: () => void
  on: (event: 'payment.failed', listener: (event: unknown) => void) => void
}

declare global {
  interface Window {
    Razorpay?: new (options: RazorpayOptions) => RazorpayCheckout
  }
}

const sdkUrl = 'https://checkout.razorpay.com/v1/checkout.js'

async function loadCheckout() {
  if (!window.Razorpay) {
    await new Promise<void>((resolve, reject) => {
      const existing = document.querySelector<HTMLScriptElement>(`script[src="${sdkUrl}"]`)
      const script = existing ?? document.createElement('script')
      const listeners = new AbortController()
      const timer = window.setTimeout(fail, 15_000)
      function finish() {
        window.clearTimeout(timer)
        listeners.abort()
      }
      function fail() {
        finish()
        script.remove()
        reject(new Error('Checkout failed to load. Try again or continue with Core.'))
      }
      script.addEventListener('load', () => { finish(); resolve() }, { signal: listeners.signal })
      script.addEventListener('error', fail, { signal: listeners.signal })
      if (!existing) {
        script.src = sdkUrl
        script.async = true
        document.head.append(script)
      }
    })
  }
  if (!window.Razorpay) {
    document.querySelector(`script[src="${sdkUrl}"]`)?.remove()
    throw new Error('Checkout failed to load. Try again.')
  }
  return window.Razorpay
}

function checkoutPayment(value: unknown) {
  if (!isRecord(value) || typeof value.razorpay_payment_id !== 'string'
      || typeof value.razorpay_subscription_id !== 'string' || typeof value.razorpay_signature !== 'string') {
    throw new Error('Could not verify the checkout response. Try again.')
  }
  return {
    razorpay_payment_id: value.razorpay_payment_id,
    razorpay_subscription_id: value.razorpay_subscription_id,
    razorpay_signature: value.razorpay_signature,
  }
}

export async function startCheckout({ plan, request, signal, user }: {
  plan: PaidPlan
  request: OnboardingRequest
  signal: AbortSignal
  user?: { name?: string; email?: string }
}): Promise<Subscription | null> {
  const Razorpay = await loadCheckout()
  signal.throwIfAborted()
  const payload = await request('/api/subscription/create', { method: 'POST', body: { plan_type: plan }, signal })
  signal.throwIfAborted()
  if (!isRecord(payload) || payload.plan_type !== plan || payload.checkout_required !== true
      || typeof payload.key_id !== 'string' || !payload.key_id || !payload.subscription_id
      || typeof payload.subscription_id !== 'string' || typeof payload.plan_name !== 'string') {
    throw new Error('Could not start checkout. Try again.')
  }
  const { key_id: key, subscription_id: subscriptionId, plan_name: planName } = payload

  async function confirmPayment(payment: unknown) {
    const callback = checkoutPayment(payment)
    if (callback.razorpay_subscription_id !== subscriptionId) {
      throw new Error('Checkout returned a different subscription. Refresh billing to check payment.')
    }
    // Webhooks can hold the billing lock or arrive after the checkout callback.
    for (const delay of [null, 0, 1500, 3000, 5000]) {
      if (delay) await new Promise(resolve => window.setTimeout(resolve, delay))
      signal.throwIfAborted()
      let subscription: Subscription
      try {
        const response = delay === null
          ? await request('/api/subscription/verify', { method: 'POST', body: callback, signal })
          : await request('/api/subscription/status?refresh=true', { signal })
        subscription = parseSubscription(response)
      } catch {
        signal.throwIfAborted()
        continue
      }
      if (subscription.summary.razorpay_subscription_id !== subscriptionId) continue
      if (subscription.type === plan) return subscription
      if (subscription.summary.subscription_status === 'authenticated') break
    }
    throw new Error('Payment is awaiting confirmation. Refresh billing before trying again.')
  }

  const result = await new Promise<{ subscription: Subscription | null; error?: string }>((resolve, reject) => {
    let verifying = false
    let paymentError: string | undefined
    const abort = () => {
      reject(signal.reason)
      checkout.close()
    }
    const close = (subscription: Subscription | null, error?: string) => {
      signal.removeEventListener('abort', abort)
      resolve({ subscription, error })
    }
    const verify = async (payment: unknown) => {
      if (verifying) return
      verifying = true
      try {
        close(await confirmPayment(payment))
      } catch (error) {
        signal.removeEventListener('abort', abort)
        reject(error)
      }
    }
    const checkout = new Razorpay({
      key,
      subscription_id: subscriptionId,
      recurring: 1,
      name: 'Aetheria AI',
      description: `${planName} ${plan === 'max' ? 'annual' : 'monthly'} subscription`,
      prefill: { name: user?.name ?? '', email: user?.email ?? '' },
      theme: { color: '#BD18C9' },
      handler: payment => void verify(payment),
      modal: { ondismiss: () => { if (!verifying) close(null, paymentError) } },
    })
    checkout.on('payment.failed', event => {
      const error = isRecord(event) ? event.error : null
      paymentError = isRecord(error) && typeof error.description === 'string'
        ? error.description : 'Payment failed. Try again or continue with Core.'
    })
    signal.addEventListener('abort', abort, { once: true })
    try {
      checkout.open()
    } catch (error) {
      signal.removeEventListener('abort', abort)
      reject(error)
    }
  })

  if (result.error) throw new Error(result.error)
  return result.subscription
}
