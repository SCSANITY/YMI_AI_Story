// A trailing edge, not a request queue. Both Preview and Cart supply the
// current choice when this runs. Purchase actions can skip the quiet period.
export class LatestFormat {
  private timer?: ReturnType<typeof setTimeout>
  private run?: () => void

  get pending() { return this.run !== undefined }

  schedule(run: () => void) {
    this.cancel()
    this.run = run
    this.timer = setTimeout(() => this.flush(), 300)
  }

  flush() {
    const run = this.run
    this.cancel()
    run?.()
  }

  cancel() {
    clearTimeout(this.timer)
    this.run = undefined
  }
}
