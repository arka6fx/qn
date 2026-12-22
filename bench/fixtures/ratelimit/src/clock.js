// Milliseconds since the epoch. Tests pass their own clock to createApp.
export const systemClock = { now: () => Date.now() }
