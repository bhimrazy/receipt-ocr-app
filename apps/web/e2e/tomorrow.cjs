// Temporary: the server's clock runs a day ahead, so "earlier this month" exists on the 1st.
const Real = Date;
const DAY = 86_400_000;
const now = () => Real.now() + DAY;
function Tomorrow(...args) {
  if (!new.target) return new Real(now()).toString();
  return Reflect.construct(Real, args.length === 0 ? [now()] : args, new.target);
}
// Own properties, because Next copies only those when it wraps Date.
Object.defineProperties(Tomorrow, Object.getOwnPropertyDescriptors(Real));
Tomorrow.now = now;
Real.prototype.constructor = Tomorrow;
globalThis.Date = Tomorrow;
