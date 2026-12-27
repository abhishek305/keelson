import { HttpError } from './errors.js';

const TIERS = [
  { min: 100, percent: 15 },
  { min: 50, percent: 10 },
  { min: 10, percent: 5 },
];
const FREE_SHIPPING_FROM = 10_000;
const SHIPPING = 799;

/** Volume discount, then coupon, then shipping. All amounts are integer cents; discounts round half up. */
export function quote({ unitCents, quantity, coupon = null }) {
  if (!Number.isInteger(quantity) || quantity < 1) throw new HttpError(422, 'invalid_quantity', 'Quantity must be a whole number above 0');
  const subtotal = unitCents * quantity;
  const percent = TIERS.find((t) => quantity >= t.min)?.percent ?? 0;
  const volumeDiscount = Math.round((subtotal * percent) / 100);
  let goods = subtotal - volumeDiscount;
  let couponDiscount = 0;
  if (coupon) {
    if (coupon.minCents && goods < coupon.minCents) throw new HttpError(422, 'coupon_minimum', 'Order is below the coupon minimum');
    couponDiscount = Math.min(goods, coupon.type === 'percent' ? Math.round((goods * coupon.value) / 100) : coupon.value);
    goods -= couponDiscount;
  }
  const shipping = goods >= FREE_SHIPPING_FROM ? 0 : SHIPPING;
  return { subtotal, volumeDiscount, couponDiscount, shipping, total: goods + shipping };
}
