declare const __ASTRA_BUILD_COMMIT__: string
declare const __ASTRA_BUILD_TIME__: string

declare const __ASTRA_UPDATE_FEED_URL__: string
declare const __ASTRA_UPDATE_PREVIEW__: boolean
declare const __ASTRA_UPDATE_TEST__: boolean

export const buildInfo = {
  commit: __ASTRA_BUILD_COMMIT__,
  time: __ASTRA_BUILD_TIME__,
  updateFeedUrl: __ASTRA_UPDATE_FEED_URL__,
  updatePreview: __ASTRA_UPDATE_PREVIEW__,
  updateTest: __ASTRA_UPDATE_TEST__,
}
