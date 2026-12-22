// Preloaded into a test server so that it starts at TEST_CLOCK. Time then runs on as usual.
const RealDate = Date
const shift = RealDate.parse(process.env.TEST_CLOCK) - RealDate.now()
globalThis.Date = class extends RealDate {
  constructor(...args) {
    if (args.length) super(...args)
    else super(RealDate.now() + shift)
  }
  static now() {
    return RealDate.now() + shift
  }
}
