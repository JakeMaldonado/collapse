import { expect, it } from 'vitest'
import { validDeviceName } from '../src/shared/deviceName'
import { deviceNameSchema } from '../src/shared/planSchema'

it('REQ-SETUP renderer validates names without running a code-generation probe', () => {
  for (const value of [' River ', '', ' ', 'a'.repeat(60), 'a'.repeat(61), 'a\u202eb', 'A\0B', 'Québec']) {
    expect(validDeviceName(value)).toBe(deviceNameSchema.safeParse(value).success)
  }
})
