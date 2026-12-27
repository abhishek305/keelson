import { randomUUID } from 'node:crypto';

/** Stand-in for the external gateway. Tests pass their own object with the same two methods. */
export function demoGateway({ delayMs = 20 } = {}) {
  const wait = () => new Promise((r) => setTimeout(r, delayMs));
  return {
    async charge({ amountCents }) {
      await wait();
      return { id: `ch_${randomUUID()}`, amountCents };
    },
    async refund({ chargeId, amountCents }) {
      await wait();
      return { id: `re_${randomUUID()}`, chargeId, amountCents };
    },
  };
}
