"""Bake normal-aligned surface Gaussians from the CC0 Poly Haven Coast Rocks 05 scan.

Run: python bake-reef-splats.py reef.gltf coast_rocks_05.bin diffuse.jpg reef-splats.bin
Requires NumPy and Pillow. The game loads only the compact result.
"""
import argparse
import json
from pathlib import Path
import numpy as np
from PIL import Image

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("gltf", type=Path)
parser.add_argument("mesh", type=Path)
parser.add_argument("diffuse", type=Path)
parser.add_argument("output", type=Path)
parser.add_argument("--center", action="store_true", help="Center the scan horizontally")
args = parser.parse_args()
model = json.loads(args.gltf.read_text(encoding="utf8"))
buffer = args.mesh.read_bytes()

def read_accessor(index, columns, dtype):
    spec = model["accessors"][index]
    view = model["bufferViews"][spec["bufferView"]]
    offset = view.get("byteOffset", 0) + spec.get("byteOffset", 0)
    return np.frombuffer(buffer, dtype=dtype, count=spec["count"] * columns, offset=offset).reshape(-1, columns)

primitive = model["meshes"][0]["primitives"][0]
attributes = primitive["attributes"]
positions = read_accessor(attributes["POSITION"], 3, "<f4")
texcoords = read_accessor(attributes["TEXCOORD_0"], 2, "<f4")
normals = read_accessor(attributes["NORMAL"], 3, "<f4")
index_accessor = primitive["indices"]
index_dtype = {5123: "<u2", 5125: "<u4"}[model["accessors"][index_accessor]["componentType"]]
triangles = read_accessor(index_accessor, 1, index_dtype).reshape(-1, 3)
faces = positions[triangles]
areas = np.linalg.norm(np.cross(faces[:, 1] - faces[:, 0], faces[:, 2] - faces[:, 0]), axis=1) * .5
rng = np.random.default_rng(8176)
count = 26000
selection = rng.choice(len(triangles), size=count, p=areas.astype("float64") / np.sum(areas, dtype="float64"))
vertices = triangles[selection]
root = np.sqrt(rng.random(count))
v = rng.random(count)
weights = np.column_stack((1 - root, root * (1 - v), root * v))
sample = lambda values: np.einsum("ni,nij->nj", weights, values[vertices])
points = sample(positions)
if args.center:
    points[:, (0, 2)] -= (positions.min(axis=0) + positions.max(axis=0))[[0, 2]] * .5
directions = sample(normals)
directions /= np.maximum(1e-8, np.linalg.norm(directions, axis=1, keepdims=True))
uv = sample(texcoords) % 1
albedo = np.asarray(Image.open(args.diffuse).convert("RGB"), dtype=np.float32) / 255
pixels = uv * np.array([albedo.shape[1] - 1, albedo.shape[0] - 1])
low = pixels.astype(int)
frac = pixels - low
x, y = low.T
u, v = frac.T[:, :, None]
rgb = (albedo[y, x] * (1-u)*(1-v) + albedo[y, x+1]*u*(1-v)
       + albedo[y+1, x]*(1-u)*v + albedo[y+1, x+1]*u*v)
linear = np.where(rgb < .04045, rgb / 12.92, ((rgb + .055) / 1.055)**2.4)
sigma = np.sqrt(areas.sum() / count) * .66
records = np.column_stack((points, directions, linear)).astype("<f4")
with args.output.open("wb") as out:
    out.write(np.asarray((count, sigma), dtype="<f4").tobytes())
    out.write(records.tobytes())
print(f"{count} surface Gaussians, sigma {sigma:.4f} m, {args.output.stat().st_size} bytes")
