import type { StripeGateway } from '../../services/o11-subscriptions/src/ports/stripe-gateway.js';
import type { StripeSubShape } from '../../services/o11-subscriptions/src/domain.js';

// Local-only Stripe stand-in for o11: every org gets an ACTIVE Club plan for a year, so all
// features are unlocked in dev without Stripe keys. Swapped in through o11's own `Deps` seam
// (makeApp / consume), the live adapter is never touched.
export const DEV_CLUB_PRICE = 'price_dev_club';

const sub = (organizationId: string): StripeSubShape => ({
  id: `sub_dev_${organizationId}`,
  status: 'active',
  customer: `cus_dev_${organizationId}`,
  trial_end: null,
  current_period_end: Math.floor(Date.now() / 1000) + 365 * 86400,
  items: { data: [{ price: { id: DEV_CLUB_PRICE } }] },
  metadata: { organizationId },
});

export function devStripeGateway(): StripeGateway {
  return {
    async createTrialSubscription({ organizationId }) { return sub(organizationId); },
    async getSubscription(id) { return sub(id.replace(/^sub_dev_/, '')); },
    async findSubscriptionByOrg() { return undefined; },
    async createBillingPortalSession({ returnUrl }) { return { url: returnUrl }; },
    parseEvent() { throw new Error('Stripe webhooks are not available in local dev'); },
  };
}
