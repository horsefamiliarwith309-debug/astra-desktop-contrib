export type NormalizedPoint = { x: number; y: number }
export type NormalizedRectangle = { x: number; y: number; width: number; height: number }

type CanvasBounds = { left: number; top: number; width: number; height: number }

const clamp = (value: number) => Math.max(0, Math.min(1, value))

/** Convert a pointer position to image coordinates, independent of preview scaling and DPR. */
export function normalizedImagePoint(clientX: number, clientY: number, bounds: CanvasBounds): NormalizedPoint {
  return {
    x: clamp((clientX - bounds.left) / Math.max(1, bounds.width)),
    y: clamp((clientY - bounds.top) / Math.max(1, bounds.height)),
  }
}

export function rectangleFromPoints(start: NormalizedPoint, end: NormalizedPoint): NormalizedRectangle {
  return {
    x: Math.min(start.x, end.x),
    y: Math.min(start.y, end.y),
    width: Math.abs(end.x - start.x),
    height: Math.abs(end.y - start.y),
  }
}

export function rectanglePixels(rectangle: NormalizedRectangle, imageWidth: number, imageHeight: number) {
  return {
    x: rectangle.x * imageWidth,
    y: rectangle.y * imageHeight,
    width: rectangle.width * imageWidth,
    height: rectangle.height * imageHeight,
  }
}

export function hasRectangleArea(rectangle: NormalizedRectangle): boolean {
  return rectangle.width >= 0.005 && rectangle.height >= 0.005
}

function imageBaseName(name: string, suffix: RegExp): string {
  const extension = name.lastIndexOf('.') > 0 ? name.slice(name.lastIndexOf('.')) : ''
  return (extension ? name.slice(0, -extension.length) : name).replace(suffix, '')
}

export function annotatedFileName(name: string): string {
  return `${imageBaseName(name, /(?:-annotated)+$/) || 'image'}-annotated.png`
}

export function regionFileName(name: string): string {
  return `${imageBaseName(name, /(?:-region)+$/) || 'image'}-region.png`
}
