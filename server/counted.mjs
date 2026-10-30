// Which rows of hits are requests. A browser playing audio or video fetches
// one file in many ranged pieces; only a piece starting at byte 0 counts, so
// one play is one request. Shared by stats.mjs and forget.mjs so that what one
// reports and the other clears are the same number.
export const COUNTED = `(range IS NULL OR range LIKE 'bytes=0-%')`;
