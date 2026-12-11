"""Build the 28 section GLBs from models/teeth (Python, NumPy, SciPy, Pillow)."""

import io
import json
from pathlib import Path
import struct

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage, sparse
from scipy.sparse.csgraph import dijkstra


MODELS = Path(__file__).resolve().parents[1] / 'models'


def read_tooth(path):
    data = path.read_bytes()
    length = struct.unpack_from('<I', data, 12)[0]
    doc = json.loads(data[20:20 + length])
    binary = memoryview(data)[28 + length:]

    def read(index):
        acc = doc['accessors'][index]
        view = doc['bufferViews'][acc['bufferView']]
        dtype = {5126: '<f4', 5125: '<u4', 5123: '<u2'}[acc['componentType']]
        columns = 3 if acc['type'] == 'VEC3' else 1
        return np.frombuffer(binary, dtype, acc['count'] * columns,
                             view.get('byteOffset', 0) + acc.get('byteOffset', 0)).reshape(-1, 3)

    primitive = doc['meshes'][0]['primitives'][0]
    points = read(primitive['attributes']['POSITION']).astype(float)
    normals = read(primitive['attributes']['NORMAL']).astype(float)
    faces = read(primitive['indices'])
    return doc, points, normals, faces


def cut_edges(triangles, depths):
    crossing = (depths.min(axis=1) < 0) & (depths.max(axis=1) > 0)
    triangles, depths = triangles[crossing], depths[crossing]
    next_depth = np.roll(depths, -1, axis=1)
    rows, edges = np.nonzero((depths < 0) != (next_depth < 0))
    following = (edges + 1) % 3
    weight = depths[rows, edges] / (depths[rows, edges] - depths[rows, following])
    start, end = triangles[rows, edges], triangles[rows, following]
    return (start + (end - start) * weight[:, None]).reshape(-1, 2, 2)


def scanlines(segments, levels):
    x0, y0 = segments[:, 0].T
    x1, y1 = segments[:, 1].T
    lower, upper = np.minimum(y0, y1), np.maximum(y0, y1)
    slopes = np.divide(x1 - x0, y1 - y0, out=np.zeros_like(x0), where=y1 != y0)
    for level in levels:
        edges = np.flatnonzero((lower <= level) & (level < upper))
        yield edges[np.argsort(x0[edges] + (level - y0[edges]) * slopes[edges])]


def choose_plane(points, faces, up):
    center = (points.max(axis=0) + points.min(axis=0)) / 2
    height = np.ptp(points[:, 1])
    elevations = points[:, 1] * up
    low = elevations.min()
    levels = low + height * (np.arange(24) + 0.5) / 24
    best = None
    for angle in np.deg2rad(np.arange(-75, 76, 15)):
        normal = up * np.array([np.sin(angle), 0, np.cos(angle)])
        vertical = np.array([0, up, 0])
        horizontal = np.cross(vertical, normal)
        profile = points @ np.stack((horizontal, vertical), axis=1)
        for offset in (-0.20, -0.10, 0, 0.10, 0.20):
            projection = (points - center) @ normal
            origin = center @ normal + offset * np.ptp(projection) + height * 1e-7
            depths = points @ normal - origin
            segments = cut_edges(profile[faces], depths[faces])
            if not len(segments):
                continue
            spans = [len(edges) // 2 for edges in scanlines(segments, levels)]
            # Prefer a full longitudinal view with several roots when the cut intersects them.
            score = (sum(bool(count) for count in spans) + 0.55 * sum(spans[:11])
                     - 2 * abs(offset) - abs(angle) * 0.30)
            if best is None or score > best[0]:
                best = (score, horizontal, vertical, normal, origin, depths, segments, low, height)
    return best[1:]


def clip_shell(points, normals, faces, depths):
    shell, shading = [], []
    for face in faces:
        vertices, vertex_normals = [], []
        for a, b in zip(np.roll(face, 1), face):
            if (depths[a] < 0) != (depths[b] < 0):
                weight = depths[a] / (depths[a] - depths[b])
                vertices.append(points[a] + weight * (points[b] - points[a]))
                normal = normals[a] + weight * (normals[b] - normals[a])
                vertex_normals.append(normal / np.linalg.norm(normal))
            if depths[b] < 0:
                vertices.append(points[b])
                vertex_normals.append(normals[b])
        for index in range(1, len(vertices) - 1):
            triangle = [0, index, index + 1]
            shell.extend(vertices[i] for i in triangle)
            shading.extend(vertex_normals[i] for i in triangle)
    return shell, shading


def cap_triangles(segments, height):
    # Between consecutive vertices of the outline, each filled span is a trapezoid.
    levels = np.unique(segments[:, :, 1])
    levels = levels[np.r_[True, np.diff(levels) > height * 1e-8]]
    points = []
    for bottom, top, edges in zip(levels, levels[1:], scanlines(segments, (levels[:-1] + levels[1:]) / 2)):
        if len(edges) % 2:
            raise ValueError('The section outline is open')
        for pair in edges.reshape(-1, 2):
            start, end = segments[pair, 0], segments[pair, 1]
            slope = (end[:, 0] - start[:, 0]) / (end[:, 1] - start[:, 1])
            left0, right0 = start[:, 0] + (bottom - start[:, 1]) * slope
            left1, right1 = start[:, 0] + (top - start[:, 1]) * slope
            points.extend([(left0, bottom), (right0, bottom), (right1, top),
                           (left0, bottom), (right1, top), (left1, top)])
    return np.asarray(points)


def canal_mask(mask, distance, chamber, fraction, pixels_per_tooth):
    # Trace each visible branch toward the chamber, preferring the middle of the dentin.
    rows, columns = np.nonzero(mask)
    indices = np.full(mask.shape, -1, dtype=int)
    indices[rows, columns] = np.arange(len(rows))
    links, costs = [], []
    for dy, dx in ((0, 1), (1, -1), (1, 0), (1, 1)):
        other = indices[rows + dy, columns + dx]
        valid = other >= 0
        start, end = indices[rows[valid], columns[valid]], other[valid]
        width = distance[rows[valid], columns[valid]] + distance[rows[valid] + dy, columns[valid] + dx]
        links.append(np.stack((start, end)))
        costs.append(np.hypot(dy, dx) / width**2)
    graph = sparse.coo_matrix((np.concatenate(costs), np.concatenate(links, axis=1)),
                              shape=(len(rows), len(rows))).tocsr()
    _, parent = dijkstra(graph, directed=False, indices=indices[chamber], return_predecessors=True)
    image = Image.new('1', (mask.shape[1], mask.shape[0]))
    draw = ImageDraw.Draw(image)
    tips = set()
    # Inspect several heights so a shorter branch can contribute its own canal.
    for level in (0.18, 0.26, 0.34, 0.42, 0.50):
        branches, count = ndimage.label(mask & (fraction < level))
        for branch in range(1, count + 1):
            ys, xs = np.nonzero(branches == branch)
            if np.ptp(ys) < pixels_per_tooth * 0.06:
                continue
            near_tip = np.flatnonzero(ys >= ys.max() - pixels_per_tooth * 0.06)
            tip = near_tip[np.argmax(distance[ys[near_tip], xs[near_tip]])]
            tips.add(indices[ys[tip], xs[tip]])
    for node in sorted(tips):
        while node >= 0:
            y, x = rows[node], columns[node]
            radius = min(distance[y, x] * 0.30, pixels_per_tooth * 0.020)
            draw.ellipse((x - radius, y - radius, x + radius, y + radius), fill=1)
            node = parent[node]
    return np.array(image)


def paint_section(segments, bounds, low, height, crown_line):
    minimum, maximum = bounds
    density = 320 / height
    width, length = np.ceil((maximum - minimum) * density).astype(int)
    x = minimum[0] + (np.arange(width) + 0.5) * (maximum[0] - minimum[0]) / width
    y = maximum[1] - (np.arange(length) + 0.5) * (maximum[1] - minimum[1]) / length
    mask = np.zeros((length, width), dtype=bool)
    for row, edges in enumerate(scanlines(segments, y)):
        start, end = segments[edges, 0], segments[edges, 1]
        crossings = start[:, 0] + (y[row] - start[:, 1]) * (end[:, 0] - start[:, 0]) / (end[:, 1] - start[:, 1])
        for left, right in crossings.reshape(-1, 2):
            mask[row, (x >= left) & (x <= right)] = True

    fraction = (y[:, None] - low) / height
    distance = ndimage.distance_transform_edt(mask)
    chamber = np.unravel_index(np.argmax(distance * np.exp(-((fraction - (crown_line + 0.08)) / 0.05)**2)), mask.shape)
    cy, cx = chamber
    dy, dx = np.ogrid[:length, :width]
    chamber_mask = (((dx - cx) / (distance[chamber] * 0.62))**2
                    + ((dy - cy) / (density * height * 0.073))**2 <= 1)
    pulp = (chamber_mask | canal_mask(mask, distance, chamber, fraction, density * height)) & (distance >= 2)

    # Enamel is visible only in the crown. The pulp chamber connects to the displayed canals.
    enamel = (fraction >= crown_line) & (distance <= np.clip((fraction - crown_line) * 60, 0, 11))
    colors = np.full((*mask.shape, 3), (224, 178, 103), dtype=np.uint8)
    colors[enamel] = (255, 242, 208)
    colors[pulp] = (184, 44, 71)
    data = io.BytesIO()
    Image.fromarray(colors).save(data, format='PNG', optimize=True)
    return data.getvalue()


def write_glb(path, doc, shell, normals, cap, direction, uv, image):
    binary, views, accessors = bytearray(), [], []

    def add_view(data):
        binary.extend(b'\0' * (-len(binary) % 4))
        views.append({'buffer': 0, 'byteOffset': len(binary), 'byteLength': len(data)})
        binary.extend(data)
        return len(views) - 1

    def add_accessor(values, kind, bounds=False):
        values = np.asarray(values, dtype='<f4')
        acc = {'bufferView': add_view(values.tobytes()), 'componentType': 5126,
               'count': len(values), 'type': kind}
        if bounds:
            acc.update(min=values.min(axis=0).tolist(), max=values.max(axis=0).tolist())
        accessors.append(acc)
        return len(accessors) - 1

    exterior = {'POSITION': add_accessor(shell, 'VEC3', True), 'NORMAL': add_accessor(normals, 'VEC3')}
    interior = {'POSITION': add_accessor(cap, 'VEC3', True),
                'NORMAL': add_accessor(np.tile(direction, (len(cap), 1)), 'VEC3'),
                'TEXCOORD_0': add_accessor(uv, 'VEC2')}
    cap_material = {'name': 'Section tissues', 'pbrMetallicRoughness': {
        'baseColorTexture': {'index': 0}, 'metallicFactor': 0, 'roughnessFactor': 0.85}}
    image_view = add_view(image)
    output = {'asset': doc['asset'], 'materials': [doc['materials'][0], cap_material],
              'scenes': [{'nodes': [0]}], 'scene': 0, 'nodes': doc['nodes'],
              'meshes': [{'primitives': [{'attributes': exterior, 'material': 0},
                                         {'attributes': interior, 'material': 1}]}],
              'accessors': accessors, 'bufferViews': views, 'buffers': [{'byteLength': len(binary)}],
              'textures': [{'source': 0}], 'images': [{'bufferView': image_view, 'mimeType': 'image/png'}]}
    encoded = json.dumps(output, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
    encoded += b' ' * (-len(encoded) % 4)
    binary.extend(b'\0' * (-len(binary) % 4))
    path.write_bytes(struct.pack('<4sII', b'glTF', 2, 28 + len(encoded) + len(binary))
                     + struct.pack('<I4s', len(encoded), b'JSON') + encoded
                     + struct.pack('<I4s', len(binary), b'BIN\0') + binary)


def build_section(source, destination):
    doc, points, normals, faces = read_tooth(source)
    up = -1 if source.name.startswith('upper-') else 1
    horizontal, vertical, normal, origin, depths, segments, low, height = choose_plane(points, faces, up)
    shell, shading = clip_shell(points, normals, faces, depths)
    cap = cap_triangles(segments, height)
    minimum, maximum = cap.min(axis=0) - height * 0.012, cap.max(axis=0) + height * 0.012
    uv = (cap - minimum) / (maximum - minimum)
    uv[:, 1] = 1 - uv[:, 1]
    crown_line = 0.58 if source.stem.endswith('-molar') else 0.65
    image = paint_section(segments, (minimum, maximum), low, height, crown_line)
    cap_world = cap[:, :1] * horizontal + cap[:, 1:] * vertical + normal * origin
    write_glb(destination, doc, shell, shading, cap_world, normal, uv, image)


if __name__ == '__main__':
    destination = MODELS / 'sections'
    destination.mkdir(exist_ok=True)
    sources = sorted((MODELS / 'teeth').glob('*.glb'))
    for source in sources:
        build_section(source, destination / source.name)
    print(f'Generated {len(sources)} section models')
