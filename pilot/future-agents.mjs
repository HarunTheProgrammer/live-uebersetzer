/**
 * Design notes only. None of these components runs in the pilot.
 *
 * Agent 2: inspect meaning against the original Arabic context. Flag negations,
 * conditions, exceptions, quantities, names and attributions. Proposals go to
 * the human moderator; this agent must never overwrite or release reader text.
 * A review needs the line ID, original version and enough surrounding context.
 * Arabic and German streaming transcripts are NOT automatically aligned pairs.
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
export const roadmapOnly=Object.freeze({meaningReview:false,localShamela:false,readerAudio:false});
