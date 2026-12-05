/**
 * Mutable breadcrumb the route handler passes into suggestRoute so a failure
 * can report where it happened. Holds labels only, never coordinates.
 */
export type SuggestStage =
  | 'resolve_location'
  | 'geocode'
  | 'directions'
  | 'select'
  | 'elevation'
  | 'cache_insert'

export type StartSource = 'coord' | 'placeText' | 'browserCoord' | 'home' | 'lastActivity'

export interface SuggestTrace {
  stage: SuggestStage
  startSource?: StartSource
}
