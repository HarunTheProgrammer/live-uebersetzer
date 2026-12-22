/**
 * Current review and remaining roadmap.
 *
 * Agent 2 now runs optionally in context-client.mjs / parallel-pipeline.mjs.
 * It checks the fixed Arabic source and German draft before first publication.
 * PILOT_REVIEW=auto may rewrite that initial draft; suggest keeps rewrites private.
 * Missing/invalid settings disable the review. Uncertainty/timeouts hold the line.
 * It never overwrites a published or human-edited line. This is not a verifier
 * of the original audio, nor a guarantee that the Arabic ASR text is correct.
 *
 * Agent 3: retrieve candidate passages from a licensed local Shamela corpus.
 * Keep source metadata and exact quotations separate from the live transcript.
 * Do not present a candidate as a verified source or fill in unspoken quotes.
 * No web or source-lookup tools are attached to the live translation connection.
 *
 * Later audio output: add a separate opt-in delivery path only after the text
 * pilot passes its acceptance tests. Define what to do with already spoken
 * incorrect translations before enabling it. The current reader receives text.
 */
export const roadmapOnly=Object.freeze({localShamela:false,readerAudio:false});
