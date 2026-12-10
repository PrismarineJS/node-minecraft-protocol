# Java 26.4 reference bytes

Mojang's 26.4 server bundle has SHA-1 `61082a6d523bb729ae1e775a0c3c74bdee576c27`.
The inner game jar has SHA-1 `f6ecedf5466f44c39991fcc0fe254ad7c38c2093`.
These fixtures come from its Java stream codecs, using vanilla registry
bootstrap and the dynamic registry IDs in the 26.4 minecraft-data login
snapshot. No Minecraft server needs to run during the test.

```sh
npx --no-install mocha test/java264ReferenceTest.js
MC_PACKET_OFFLINE=1 npx --no-install mocha test/packetTest.js
```

* `packet.json` contains 61 complete, unframed packets across 45 phase,
  direction and type combinations. The first VarInt is the ID from Mojang's
  packet report. Each subsequent byte was written by the packet class's
  STREAM_CODEC. The cases cover every added registration and every directly
  or transitively changed packet schema identified in the minecraft-data
  fork's Java 26.1–26.4 comparison. The configuration commands fixture
  contains 2,475 nodes from the game's vanilla command dispatcher.
  The chunk sample uses section bytes captured from Paper 26.4 inside an
  envelope encoded by the vanilla game class.
* `item-defaults.json.gz` records the first item producing each distinct
  TypedDataComponent.STREAM_CODEC encoding. Vanilla supplied 25,152 defaults
  across 1,686 items and 4,002 distinct encodings. The Python generator can
  recreate this fixture from the unpacked game and the login registry snapshot.
* `alternative.json` contains 77 additional component values, their input
  or Java description, and the vanilla network encoding. Together with the
  defaults these exercise all 123 registered component types. Samples include
  constant and registry-key fuel providers, filtered sign text, inline
  instrument and trim material, patched nested item stacks and holder sets.
* `metadata.json` contains a key byte, Mojang serializer ID and encoded
  Java value for each of 53 entries across all 44 serializers. Cases include
  present and absent optionals, direct and registered paintings, and both
  profile forms.
* `item-predicates.json` pairs input to each component's Java data codec
  with the bytes written by TypedDataComponent.STREAM_CODEC. The samples
  cover all 15 registered component predicates, a component-presence
  predicate, a block with exact and partial matches, an occupied hive,
  and written-book pages with and without filtered text.
* `particle.json` has a registry ID and payload from ParticleTypes.STREAM_CODEC
  for each of the 128 registered particle types. The values were created
  through the game's particle data codec.

The tests check full consumption, public type names and re-encoding against
the original Java bytes in compiled and interpreted mode. Selected fields
also have value assertions. The fixtures sample legal payloads. They do not
enumerate all optional-field combinations, numerical values, custom registry
contents or gameplay effects.
