// Temporary: the server's clock runs a day ahead, so "earlier this month" exists on the 1st.
const Real = Date;
const DAY = 86_400_000;
globalThis.Date = class Date extends Real {
  constructor(...args) {
    if (args.length === 0) super(Real.now() + DAY);
    else super(...args);
  }
  static now() {
    return Real.now() + DAY;
  }
};
