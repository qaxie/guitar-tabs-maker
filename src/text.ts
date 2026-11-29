import type { RenderContext } from 'vexflow'
import { TEXT_FONT, TEXT_SIZE } from './measure'

export type Align = 'left' | 'center' | 'right'

export interface TextStyle {
  size?: number // px
  weight?: 'normal' | 'bold'
  style?: 'normal' | 'italic'
  align?: Align
  font?: string
}

/** Draw text with its baseline at y, aligned around x. */
export function drawText(
  ctx: RenderContext,
  text: string,
  x: number,
  y: number,
  { size = TEXT_SIZE, weight = 'normal', style = 'normal', align = 'center', font = TEXT_FONT }: TextStyle = {},
) {
  ctx.save()
  // Give VexFlow px explicitly: a bare number is read as points.
  ctx.setFont(font, `${size}px`, weight, style)
  const w = ctx.measureText(text).width
  const left = align === 'left' ? x : align === 'right' ? x - w : x - w / 2
  ctx.fillText(text, left, y)
  ctx.restore()
}
