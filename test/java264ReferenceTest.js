/* eslint-env mocha */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const zlib = require('node:zlib')
const { createDeserializer, createSerializer } = require('../src/transforms/serializer')
const packets = require('./fixtures/java264/packet.json')
const alternatives = require('./fixtures/java264/alternative.json')
const metadata = require('./fixtures/java264/metadata.json')
const particles = require('./fixtures/java264/particle.json')
const predicateItems = require('./fixtures/java264/item-predicates.json')
const { simplify } = require('prismarine-nbt')
const defaults = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(__dirname, 'fixtures/java264/item-defaults.json.gz'))))
const data = require('minecraft-data')('26.4')

describe('26.4v vanilla STREAM_CODEC fixtures', function () {
  for (const compiled of [true, false]) {
    const options = { version: '26.4', state: 'play', compiled }
    const proto = createDeserializer(options).proto

    function read (type, hex, label) {
      const bytes = Buffer.from(hex, 'hex')
      const { value, size } = proto.read(bytes, 0, type, {})
      assert.equal(size, bytes.length, label)
      assert.deepEqual(proto.createPacketBuffer(type, value), bytes, label)
      return value
    }

    it(`decodes the equipment slot on vanilla items with compiled=${compiled}`, function () {
      const slots = {
        diamond_boots: 'feet',
        diamond_leggings: 'legs',
        diamond_chestplate: 'chest',
        carved_pumpkin: 'head',
        shield: 'off_hand',
        wolf_armor: 'body',
        saddle: 'saddle'
      }
      const samples = Object.entries(defaults['minecraft:equippable'])
      for (const [item, slot] of Object.entries(slots)) {
        const [hex] = samples.find(([, name]) => name === 'minecraft:' + item)
        assert.equal(read('SlotComponent', hex, item).data.slot, slot, item)
      }
    })

    it(`reads typed bee occupants and filtered written pages with compiled=${compiled}`, function () {
      const [, , bees] = predicateItems.find(([name]) => name === 'bees')
      assert.deepEqual(read('SlotComponent', bees).data.bees, [{
        entityType: data.entitiesByName.bee.id,
        nbtData: { type: 'compound', value: { HasNectar: { type: 'byte', value: 1 } } },
        ticksInHive: 130,
        minTicksInHive: 300
      }])
      const [, , book] = predicateItems.find(([name]) => name === 'written_book_content')
      const { rawTitle, filteredTitle, pages } = read('SlotComponent', book).data
      assert.equal(rawTitle, 'Title')
      assert.equal(filteredTitle, 'Edited')
      assert.deepEqual(pages.map(page => [simplify(page.content), page.filteredContent && simplify(page.filteredContent)]), [
        ['raw', 'filtered'], ['next', undefined]
      ])
    })

    it(`dispatches every component predicate and the component-presence alternative with compiled=${compiled}`, function () {
      const registry = data.registries['minecraft:data_component_predicate_type'].entries
      const seen = new Set()
      for (const [name, source, hex] of predicateItems.filter(([name]) => name.startsWith('can_'))) {
        const component = read('SlotComponent', hex, name)
        assert.equal(component.type, name)
        const [block] = component.data.predicates
        const { partialMatchers, exactMatchers } = block.components
        assert.equal(partialMatchers.length, Object.keys(source[0].predicates).length)
        for (const { isPredicate, type, data } of partialMatchers) {
          const key = 'minecraft:' + type
          assert.ok(Object.hasOwn(source[0].predicates, key), key)
          assert.equal(isPredicate, Object.hasOwn(registry, key), key)
          if (isPredicate) seen.add(key)
          let expected = source[0].predicates[key]
          if (type === 'custom_data') expected = '{marker:"probe"}'
          if (type === 'firework_explosion') expected = { ...expected, has_trail: 1 }
          assert.deepEqual(simplify(data), expected, key)
        }
        if (name === 'can_place_on') {
          assert.deepEqual(simplify(block.nbt), source[0].nbt)
          assert.deepEqual(exactMatchers, [{ type: 'max_damage', data: 37 }])
          assert.deepEqual(block.properties.map(p => p.value), [
            { exactValue: 'north' }, { minValue: '2', maxValue: '7' }
          ])
        }
      }
      assert.deepEqual(seen, new Set(Object.keys(registry)))
    })

    it(`reads every vanilla item default and all component types with compiled=${compiled}`, function () {
      const seen = new Set()
      let count = 0
      for (const [key, samples] of Object.entries(defaults)) {
        for (const [hex, item] of Object.entries(samples)) {
          const component = read('SlotComponent', hex, item + '/' + key)
          assert.equal('minecraft:' + component.type, key)
          seen.add(key)
          count++
        }
      }
      assert.equal(count, 4002)
      for (const [name, source, hex] of alternatives) {
        const component = read('SlotComponent', hex, name)
        assert.equal(component.type, name)
        seen.add('minecraft:' + name)
        if (name === 'cooking_fuel') {
          assert.deepEqual(component.data.burnTime, { constant: true, value: source.burn_time })
          assert.deepEqual(component.data.speedMultiplier, { constant: true, value: source.speed_multiplier })
        }
      }
      assert.deepEqual(seen, new Set(Object.keys(data.registries['minecraft:data_component_type'].entries)))
    })

    it(`reads every particle and metadata serializer with compiled=${compiled}`, function () {
      for (const [name, hex] of Object.entries(particles)) {
        assert.equal(read('Particle', hex, name).type, name)
      }
      assert.equal(Object.keys(particles).length, data.particlesArray.length)
      for (const [name, samples] of Object.entries(metadata)) {
        for (const hex of samples) {
          const entry = read('entityMetadataEntry', hex, name)
          assert.equal(entry.type, name)
          assert.equal(entry.key, 7)
        }
      }
      assert.equal(Object.keys(metadata).length, 44)
      assert.deepEqual(metadata.optional_unsigned_int.map(hex => read('entityMetadataEntry', hex).value), [null, 0, 127])
    })

    it(`reads and emits vanilla packet bytes with compiled=${compiled}`, function () {
      const spectatorIds = []
      const statesAndTypes = new Set()
      assert.equal(packets.length, 61)
      for (const sample of packets) {
        statesAndTypes.add([sample.state, sample.toClient, sample.name].join('/'))
        const packetOptions = { ...options, state: sample.state }
        const reader = createDeserializer({ ...packetOptions, isServer: !sample.toClient })
        const writer = createSerializer({ ...packetOptions, isServer: sample.toClient })
        const bytes = Buffer.from(sample.hex, 'hex')
        const result = reader.parsePacketBuffer(bytes)
        assert.equal(bytes.toString('hex'), sample.hex, sample.mojang)
        assert.equal(result.metadata.size, bytes.length, sample.mojang)
        assert.equal(result.data.name, sample.name)
        assert.deepEqual(writer.createPacketBuffer(result.data), bytes, sample.mojang)
        if (sample.name === 'spectator_action') spectatorIds.push(result.data.params.entityId)
        if (sample.name === 'declare_commands' && sample.state === 'configuration') assert.equal(result.data.params.nodes.length, 2475)
      }
      assert.equal(statesAndTypes.size, 45)
      assert.deepEqual(spectatorIds, [null, 0, 127])
    })
  }
})
