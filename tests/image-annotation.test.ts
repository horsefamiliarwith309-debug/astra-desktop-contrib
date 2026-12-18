import { describe, expect, it } from 'vitest'
import { annotatedFileName, hasRectangleArea, normalizedImagePoint, rectangleFromPoints, rectanglePixels, regionFileName } from '../src/renderer/image-annotation'

describe('image annotation coordinates', () => {
  it.each([
    { width: 1200, height: 600 },
    { width: 600, height: 1200 },
    { width: 301, height: 997 },
  ])('preserves a drag rectangle at the original image resolution ($width x $height)', ({ width, height }) => {
    const bounds = { left: 80, top: 40, width: 500, height: 250 }
    const start = normalizedImagePoint(180, 90, bounds)
    const end = normalizedImagePoint(430, 215, bounds)
    const rectangle = rectangleFromPoints(start, end)

    const pixels = rectanglePixels(rectangle, width, height)
    expect(pixels.x).toBeCloseTo(width * 0.2, 8)
    expect(pixels.y).toBeCloseTo(height * 0.2, 8)
    expect(pixels.width).toBeCloseTo(width * 0.5, 8)
    expect(pixels.height).toBeCloseTo(height * 0.5, 8)
  })

  it('normalizes reverse drags and clamps pointers to the image', () => {
    const bounds = { left: 10, top: 20, width: 200, height: 100 }
    const rectangle = rectangleFromPoints(
      normalizedImagePoint(190, 100, bounds),
      normalizedImagePoint(-10, 0, bounds),
    )
    expect(rectangle).toEqual({ x: 0, y: 0, width: 0.9, height: 0.8 })
  })

  it('keeps coordinates stable when the same image is displayed at another size', () => {
    const rectangle = rectangleFromPoints({ x: 0.1, y: 0.2 }, { x: 0.6, y: 0.8 })
    const large = rectanglePixels(rectangle, 2000, 1000)
    expect(large.x).toBeCloseTo(200, 8)
    expect(large.y).toBeCloseTo(200, 8)
    expect(large.width).toBeCloseTo(1000, 8)
    expect(large.height).toBeCloseTo(600, 8)
    const small = rectanglePixels(rectangle, 1000, 500)
    expect(small.x).toBeCloseTo(100, 8)
    expect(small.y).toBeCloseTo(100, 8)
    expect(small.width).toBeCloseTo(500, 8)
    expect(small.height).toBeCloseTo(300, 8)
  })

  it('ignores accidental clicks and tiny drags', () => {
    expect(hasRectangleArea(rectangleFromPoints({ x: 0.2, y: 0.2 }, { x: 0.2, y: 0.2 }))).toBe(false)
    expect(hasRectangleArea(rectangleFromPoints({ x: 0.2, y: 0.2 }, { x: 0.201, y: 0.3 }))).toBe(false)
    expect(hasRectangleArea(rectangleFromPoints({ x: 0.2, y: 0.2 }, { x: 0.4, y: 0.5 }))).toBe(true)
  })
})

describe('annotatedFileName', () => {
  it('writes a PNG copy without accumulating annotation suffixes', () => {
    expect(annotatedFileName('screen shot.jpg')).toBe('screen shot-annotated.png')
    expect(annotatedFileName('screen-annotated.png')).toBe('screen-annotated.png')
    expect(annotatedFileName('README')).toBe('README-annotated.png')
  })
})

describe('regionFileName', () => {
  it('creates a non-destructive PNG name for a quoted image region', () => {
    expect(regionFileName('screen shot.jpg')).toBe('screen shot-region.png')
    expect(regionFileName('screen-region.png')).toBe('screen-region.png')
  })
})
