import json
import struct
import sys
from pathlib import Path

source = Path(sys.argv[1])
output = Path(__file__).resolve().parents[1] / "public/assets"
files = {}
for model in ("winter-farmhouse-lod", "winter-smoking-farmhouse", "winter-outbuilding"):
    path = source / f"{model}.glb"
    glb = path.read_bytes()
    magic, version, length, size, kind = struct.unpack_from("<4sIII4s", glb)
    assert (magic, version, length, kind) == (b"glTF", 2, len(glb), b"JSON")
    doc = json.loads(glb[20:20 + size])
    binary = glb[28 + size:]
    views = doc["bufferViews"]
    images = doc["images"]
    first = len(views) - len(images)
    # Only the trailing PNG views may be trimmed without remapping accessor indices.
    assert [image["bufferView"] for image in images] == list(range(first, len(views)))
    assert all(a["bufferView"] < first for a in doc["accessors"])
    assert [image["name"] for image in images] == ["relief", "clay", "matte"]
    for image in images:
        view = views[image.pop("bufferView")]
        start = view["byteOffset"]
        png = binary[start:start + view["byteLength"]]
        assert png.startswith(b"\x89PNG\r\n\x1a\n")
        uri = image["uri"] = f'winter-farm-{image["name"]}.png'
        if files.setdefault(uri, png) != png:
            raise ValueError(f"{path} has different pixels for {uri}")
    binary = binary[:views[first]["byteOffset"]]
    del views[first:]
    doc["buffers"][0]["byteLength"] = len(binary)
    data = json.dumps(doc, separators=(",", ":")).encode()
    data += b" " * (-len(data) % 4)
    header = struct.pack("<4sIII4s", magic, version, 28 + len(data) + len(binary), len(data), kind)
    files[path.name] = header + data + struct.pack("<I4s", len(binary), b"BIN\0") + binary

for name, data in files.items():
    (output / name).write_bytes(data)
    print(name, len(data))
