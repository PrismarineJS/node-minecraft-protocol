"""Usage: python generate-item-defaults.py <unpacked server directory> <loginPacket.json> <output.gz>

Requires JPype1, the 26.4 server's unpacked versions/ and libraries/, and a Java 25 JVM.
JAVA_HOME selects the JVM. No server is started.
"""
import gzip
import json
from pathlib import Path
import sys

import jpype


def main(directory, login_packet, output):
    jars = sorted((directory / "versions").rglob("*.jar")) + sorted((directory / "libraries").rglob("*.jar"))
    if not jars:
        raise ValueError("Expected versions/ and libraries/ below the server directory")
    jpype.startJVM("-Xms256m", "-Xmx768m", "-XX:ActiveProcessorCount=2",
                   classpath=[str(jar) for jar in jars], convertStrings=True)
    java = jpype.JClass
    java("net.minecraft.SharedConstants").tryDetectVersion()
    java("net.minecraft.server.Bootstrap").bootStrap()
    registries = java("net.minecraft.core.registries.BuiltInRegistries")
    lookup = java("net.minecraft.data.registries.VanillaRegistries").createWorldLookup()
    access = java("net.minecraft.core.RegistryAccess").fromRegistryOfRegistries(registries.REGISTRY)
    for initializer in registries.DATA_COMPONENT_INITIALIZERS.build(lookup):
        initializer.apply()

    dynamic_ids = {
        registry: {entry["key"]: i for i, entry in enumerate(snapshot["entries"])}
        for registry, snapshot in json.loads(login_packet.read_text())["dimensionCodec"].items()
    }

    class RegistryIds:
        def idMapOrThrow(self, key):
            return access.idMapOrThrow(key)

        def idHolderMapOrThrow(self, key):
            if access.lookup(key).isPresent():
                return access.idHolderMapOrThrow(key)
            mapping = dynamic_ids[str(key.identifier())]

            def holder_id(holder):
                return mapping[holder.getRegisteredName()]

            return jpype.JProxy("net.minecraft.core.IdMap", dict(getId=holder_id, getIdOrThrow=holder_id))

    ids = jpype.JProxy("net.minecraft.core.registries.IdMapProvider", inst=RegistryIds())
    buffer = java("net.minecraft.network.RegistryFriendlyByteBuf")(java("io.netty.buffer.Unpooled").buffer(), lookup, ids)
    codec = java("net.minecraft.core.component.TypedDataComponent").STREAM_CODEC
    hex_dump = java("io.netty.buffer.ByteBufUtil").hexDump
    samples = {}
    count = 0
    for item in registries.ITEM:
        for component in item.components():
            buffer.clear()
            codec.encode(buffer, component)
            key = str(registries.DATA_COMPONENT_TYPE.getKey(component.type()))
            samples.setdefault(key, {}).setdefault(hex_dump(buffer), str(registries.ITEM.getKey(item)))
            count += 1
    assert count == 25152
    assert sum(map(len, samples.values())) == 4002
    output.write_bytes(gzip.compress(json.dumps(samples, separators=(",", ":"), sort_keys=True).encode(), mtime=0))


if __name__ == "__main__":
    main(*(Path(arg) for arg in sys.argv[1:]))
