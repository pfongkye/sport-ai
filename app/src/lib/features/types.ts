/**
 * Client-safe feature-toggle types. No server imports and no env access here: client components
 * import this file, and it must never pull the email lists into the browser bundle.
 *
 * Server side (lists, checks, guards): `./server`, `./guard`.
 */

/** Modules that can be switched on per athlete email. */
export const FEATURES = ['routes', 'nutrition'] as const
export type Feature = (typeof FEATURES)[number]

/** What the current athlete may use. Plain booleans, safe to pass to client components as props. */
export type EnabledFeatures = Record<Feature, boolean>

/** Fail-closed default. */
export const NO_FEATURES: EnabledFeatures = { routes: false, nutrition: false }

/** Every feature on. For tests and the e2e stub only, never a runtime default. */
export const ALL_FEATURES: EnabledFeatures = { routes: true, nutrition: true }
