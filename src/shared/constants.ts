// --------------------------- Chat attachments ------------

/** Maximum decoded size accepted for one image attachment. */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024

/** Maximum decoded size accepted for one non-image attachment. */
export const MAX_FILE_BYTES = 20 * 1024 * 1024

/** Maximum number of files sent with one chat message. */
export const MAX_FILE_ATTACHMENTS = 20

/** Maximum combined decoded size of files sent with one chat message. */
export const MAX_ATTACHMENT_TOTAL_BYTES = 50 * 1024 * 1024

/** Safety limits applied before and while extracting an uploaded archive. */
export const MAX_ARCHIVE_ENTRIES = 500
export const MAX_ARCHIVE_ENTRY_BYTES = MAX_FILE_BYTES
export const MAX_ARCHIVE_TOTAL_BYTES = 100 * 1024 * 1024
export const MAX_ARCHIVE_COMPRESSION_RATIO = 200
export const MAX_ARCHIVE_ANALYSIS_FILES = 20
export const MAX_ARCHIVE_ANALYSIS_CHARS = 100_000

export const MAX_CONVERSATION_REFERENCES = 5

/** Maximum number of text or image selections quoted from document previews. */
export const MAX_PREVIEW_REFERENCES = 8
