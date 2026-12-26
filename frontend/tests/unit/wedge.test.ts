import { afterEach, expect, test, vi } from 'vitest'
import { onWedge } from '@/lib/wedge'

let stop = () => {}
afterEach(() => stop())
let clock = 10_000
function type(text: string, pause: (i: number) => number) {
  ;[...text, 'Enter'].forEach((key, i) => {
    clock += pause(i)
    const event = new KeyboardEvent('keydown', { key, bubbles: true })
    Object.defineProperty(event, 'timeStamp', { value: clock })
    document.body.dispatchEvent(event)
  })
}

test('Scanner werden erkannt, auch wenn die Verbindung einmal stockt', () => {
  const got = vi.fn()
  stop = onWedge(got)
  type('4006381333931', () => 12)
  clock += 1000
  type('4006381333931', (i) => (i === 7 ? 150 : 15))
  expect(got.mock.calls).toEqual([['4006381333931'], ['4006381333931']])
})

test('Tippen von Hand löst keinen Scan aus', () => {
  const got = vi.fn()
  stop = onWedge(got)
  type('4006381333931', () => 110)
  expect(got).not.toHaveBeenCalled()
})
