const { types, utils: { PartialReadError } } = require('protodef')
const [readVarInt, writeVarInt, sizeVarInt] = types.varint

// Bit zero carries onGround. A zero step count selects the three-short linear form.
module.exports = function entityDelta (hasStartFlag) {
  function countSteps (value) {
    const { steps } = value
    if (!steps.length) throw new RangeError('entityDelta requires at least one step')
    return steps.length === 1 && steps[0].ticks === 0 && value.startImmediately == null ? 0 : steps.length
  }

  function read (buffer, offset) {
    const properties = readVarInt(buffer, offset)
    const count = properties.value >>> 1
    let cursor = offset + properties.size
    const length = count || 1
    const value = { onGround: !!(properties.value & 1), steps: [] }
    if (cursor + (count ? count * 7 + Number(hasStartFlag) : 6) > buffer.length) {
      throw new PartialReadError('Incomplete entity movement')
    }
    if (count && hasStartFlag) value.startImmediately = !!buffer[cursor++]
    for (let i = 0; i < length; i++) {
      let ticks = 0
      if (count) {
        const duration = readVarInt(buffer, cursor)
        cursor += duration.size
        ticks = duration.value
      }
      if (cursor + 6 > buffer.length) throw new PartialReadError('Incomplete entity movement step')
      value.steps.push({ ticks, dX: buffer.readInt16BE(cursor), dY: buffer.readInt16BE(cursor + 2), dZ: buffer.readInt16BE(cursor + 4) })
      cursor += 6
    }
    return { value, size: cursor - offset }
  }

  function write (value, buffer, offset) {
    const count = countSteps(value)
    offset = writeVarInt(count * 2 + Number(!!value.onGround), buffer, offset)
    if (count && hasStartFlag) buffer[offset++] = Number(!!value.startImmediately)
    for (const step of value.steps) {
      if (count) offset = writeVarInt(step.ticks, buffer, offset)
      offset = buffer.writeInt16BE(step.dX, offset)
      offset = buffer.writeInt16BE(step.dY, offset)
      offset = buffer.writeInt16BE(step.dZ, offset)
    }
    return offset
  }

  function sizeOf (value) {
    const count = countSteps(value)
    let size = sizeVarInt(count * 2 + Number(!!value.onGround)) + value.steps.length * 6
    if (count) {
      if (hasStartFlag) size++
      for (const step of value.steps) size += sizeVarInt(step.ticks)
    }
    return size
  }

  return [read, write, sizeOf]
}
