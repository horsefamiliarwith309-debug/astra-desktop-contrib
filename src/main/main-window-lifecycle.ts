export class MainWindowLifecycle {
  private readonly readiness: Promise<void>
  private resolveReadiness!: () => void
  private creating: Promise<void> | null = null

  constructor(
    private readonly hasWindow: () => boolean,
    private readonly create: () => Promise<void>,
  ) {
    this.readiness = new Promise((resolve) => {
      this.resolveReadiness = resolve
    })
  }

  markReady(): void {
    this.resolveReadiness()
  }

  async activate(): Promise<void> {
    await this.readiness
    await this.createWindow()
  }

  async createWindow(): Promise<void> {
    if (this.creating) return this.creating
    if (this.hasWindow()) return
    const creating = this.create()
    this.creating = creating
    try {
      await creating
    } finally {
      this.creating = null
    }
  }
}
