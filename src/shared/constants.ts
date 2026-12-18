// --------------------------- Chat attachments ------------

/** Maximum decoded size accepted for one image attachment. */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024

/** Maximum decoded size accepted for one non-image attachment. */
export const MAX_FILE_BYTES = 20 * 1024 * 1024

/** Maximum number of files sent with one chat message. */
export const MAX_FILE_ATTACHMENTS = 4

export const MAX_CONVERSATION_REFERENCES = 5

/** Maximum number of text or image selections quoted from document previews. */
export const MAX_PREVIEW_REFERENCES = 8
