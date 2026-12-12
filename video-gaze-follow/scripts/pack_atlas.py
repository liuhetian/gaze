#!/usr/bin/env python3
"""Pack a gaze atlas, downstream pose PNGs, and a local workbench page (index.html)."""

import argparse
import json
import math
import re
import tempfile
from contextlib import ExitStack
from pathlib import Path

import cv2
import numpy as np
from PIL import Image


PLAN_EXAMPLE = """Plan example for one direction:
{
  "canvas": [1024, 576],
  "eye": [0.5, 0.31],
  "radius": 0.19,
  "poses": {"center": 0, "right": 24},
  "routes": [{"from": "center", "to": "right", "frames": [0, 8, 16, 24], "duration_ms": 172}],
  "layers": [{"name": "character", "rect": [0, 0, 1024, 576], "tile": [768, 432]}]
}
Use zero-based frame numbers or a path to an approved still beside the plan.
Each route must start and end at its two pose references. The player may reverse a route.
Layers are in back-to-front order. Omitting layers uses the entire canvas.
Use a new or empty output directory. The manifest addresses tiles by pixel rectangles.
Provide radius as the head sweep radius divided by canvas height for mouse-follow debugging.
"""


MAX_SHEET = 4096   # 图集单张图的最大边长
DIRECTIONS = ('right', 'down-right', 'down', 'down-left', 'left', 'up-left', 'up', 'up-right')
DEBUG_TEMPLATE = Path(__file__).resolve().parents[1] / 'assets' / 'workbench.html'


def integers(values, length, label, minimum):
    if not isinstance(values, list) or len(values) != length or any(type(v) is not int or v < minimum for v in values):
        raise ValueError(f'{label} must contain {length} integers, each at least {minimum}')
    return values


def read_plan(plan_path, sheet_limit):
    plan = json.loads(plan_path.read_text())
    if not isinstance(plan, dict):
        raise ValueError('The atlas plan must be a JSON object')
    width, height = integers(plan.get('canvas'), 2, 'canvas', 1)
    eye = plan.get('eye', [.5, .31])
    if not isinstance(eye, list) or len(eye) != 2 or any(type(value) not in (float, int) or not 0 <= value <= 1 for value in eye):
        raise ValueError('eye must contain normalized x and y coordinates')
    radius = plan.get('radius')
    if radius is not None and (type(radius) not in (int, float) or not math.isfinite(radius) or radius <= 0):
        raise ValueError('radius must be a positive fraction of canvas height')

    frames = {}

    def frame_id(ref):
        if isinstance(ref, str) and ref.strip():
            ref = (plan_path.parent / ref).resolve()
            if not ref.is_file():
                raise ValueError(f'Approved still does not exist: {ref}')
        elif type(ref) is not int or ref < 0:
            raise ValueError('Each frame reference must be a zero-based frame number or an approved still path')
        return frames.setdefault(ref, len(frames))

    pose_input = plan.get('poses')
    if not isinstance(pose_input, dict) or 'center' not in pose_input or len(pose_input) < 2:
        raise ValueError('Select a center pose and at least one direction')
    poses = {name: frame_id(ref) for name, ref in pose_input.items()}
    extra_stops = plan.get('extra_stops', [])
    if (not isinstance(extra_stops, list)
            or any(not isinstance(name, str) or name not in poses
                   or name in ('center', *DIRECTIONS) for name in extra_stops)
            or len(set(extra_stops)) != len(extra_stops)):
        raise ValueError('extra_stops must list distinct additional pose names in numbering order')
    disabled_stops = plan.get('disabled_stops', [])
    if (not isinstance(disabled_stops, list)
            or any(not isinstance(label, str) or not re.fullmatch(r'(?!00$)[0-9]{2,}|R0[1-8]', label)
                   for label in disabled_stops)):
        raise ValueError('disabled_stops must list stop numbers such as "18" and "R02"')
    routes = []
    connected = set()
    for route in plan.get('routes', []):
        start, end = route['from'], route['to']
        pair = frozenset((start, end))
        if start not in poses or end not in poses or len(pair) != 2 or pair in connected:
            raise ValueError(f'Each reversible route must connect two distinct poses once: {start} to {end}')
        if not isinstance(route['frames'], list):
            raise ValueError(f'Route {start} to {end} needs an ordered frame list')
        path = [frame_id(ref) for ref in route['frames']]
        if len(path) < 2 or path[0] != poses[start] or path[-1] != poses[end]:
            raise ValueError(f'Route {start} to {end} must begin and end at its pose frames')
        duration = route.get('duration_ms', 172 if 'center' in pair else 148)
        if type(duration) not in (int, float) or not math.isfinite(duration) or duration <= 0:
            raise ValueError(f'Invalid duration for route {start} to {end}')
        routes.append({'from': start, 'to': end, 'duration_ms': duration, 'frames': path})
        connected.add(pair)
    if not routes:
        raise ValueError('Add at least one confirmed route')

    layers = []
    layer_inputs = plan.get('layers', [{'name': 'character', 'rect': [0, 0, width, height]}])
    for layer in layer_inputs:
        name = layer['name']
        if not isinstance(name, str) or not re.fullmatch(r'[a-z][a-z0-9-]*', name) or any(item['name'] == name for item in layers):
            raise ValueError('Layer names must be unique, lowercase file-safe names')
        x, y, w, h = integers(layer['rect'], 4, f'{name}.rect', 0)
        if not w or not h or x + w > width or y + h > height:
            raise ValueError(f'{name}.rect is outside the canvas')
        tile = integers(layer.get('tile', [w, h]), 2, f'{name}.tile', 1)
        flow_tile = integers(layer.get('flow_tile', [min(80, tile[0]), min(72, tile[1])]), 2, f'{name}.flow_tile', 1)
        if max(*tile, *flow_tile) > sheet_limit:
            raise ValueError(f'{name} contains a tile larger than the sheet limit')
        layers.append({'name': name, 'rect': [x, y, w, h], 'tile': tile, 'flow_tile': flow_tile})
    if not layers:
        raise ValueError('Add at least one layer')
    config = {'canvas': [width, height], 'eye': eye, 'radius': radius,
              'poses': poses, 'routes': routes, 'layers': layers,
              'disabled_stops': list(dict.fromkeys(disabled_stops))}
    if 'extra_stops' in plan:
        config['extra_stops'] = extra_stops
    return config, frames


def resize(image, size):
    original_height, original_width = image.shape[:2]
    if (original_width, original_height) == tuple(size):
        return image
    method = cv2.INTER_AREA if size[0] <= original_width and size[1] <= original_height else cv2.INTER_CUBIC
    return cv2.resize(image, tuple(size), interpolation=method)


def sample_frames(video, count=5):
    """沿时间均匀取几帧，用于判断整段视频共有的边条。"""
    capture = cv2.VideoCapture(str(video))
    try:
        total = int(capture.get(cv2.CAP_PROP_FRAME_COUNT))
        wanted = {round(i * (total - 1) / (count - 1)) for i in range(count)} if total > 1 else {0}
        frames = []
        for number in range(max(wanted) + 1):
            if not capture.grab():
                break
            if number in wanted:
                ok, image = capture.retrieve()
                if ok:
                    frames.append(image)
        if not frames:
            raise ValueError(f'Cannot read {video}')
        return frames
    finally:
        capture.release()


def content_box(frames):
    """返回去掉四周黑边、白边后的内容范围 (x0, y0, x1, y1)。

    边条指整条近黑或近白、并且在整段视频里都不变的行列。紧贴边条的一两条是缩放留下的
    过渡色，一并去掉。没有边条时原样返回整幅画面。"""
    gray = np.median([cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY) for frame in frames], axis=0)
    height, width = gray.shape

    def bar(lines):
        # lines 第 0 行是最外侧一条，向内排列。两端各略去 5%，避开垂直方向的边条。
        skip = lines.shape[1] // 20
        lines = lines[:, skip:lines.shape[1] - skip]
        limit = max(2, min(32, len(lines) // 40))
        interior = float(np.median(lines[limit:2 * limit]))
        found = 0
        for i in range(limit):
            line = lines[i]
            dark = np.mean(line < 40) > .85 and interior > 80
            bright = np.mean(line > 245) > .85 and interior < 225
            if dark or bright:
                found = i + 1
        # 过渡色：整条线上绝大多数像素都比往内三条的同位置像素同向偏暗或偏亮。
        # 画面内容的明暗有正有负，不会整条同向。
        for _ in range(3):
            shift = lines[found + 3] - lines[found]
            if max(np.mean(shift > 8), np.mean(shift < -8)) > .85:
                found += 1
            else:
                break
        return found

    left, right = bar(gray.T), bar(gray.T[::-1])
    top, bottom = bar(gray), bar(gray[::-1])
    return left, top, width - right, height - bottom


def remove_bars(frame, box, mode):
    """按 mode 去掉边条。'crop' 裁掉边条，之后缩放到画布时画面被拉回原宽高。
    'fill' 用紧邻的像素原位盖住边条，画面的几何位置不变。"""
    x0, y0, x1, y1 = box
    inner = frame[y0:y1, x0:x1]
    if mode == 'crop':
        return inner
    height, width = frame.shape[:2]
    return cv2.copyMakeBorder(inner, y0, height - y1, x0, width - x1, cv2.BORDER_REPLICATE)


def corner_offset(reference, image):
    """整幅仿射配准后，image 的四角相对 reference 偏了多少像素。配准不可靠时返回 None。"""
    def smooth(picture):
        return cv2.GaussianBlur(cv2.cvtColor(picture, cv2.COLOR_BGR2GRAY), (0, 0), 1.5).astype(np.float32)

    criteria = (cv2.TERM_CRITERIA_EPS | cv2.TERM_CRITERIA_COUNT, 300, 1e-7)
    try:
        score, matrix = cv2.findTransformECC(smooth(reference), smooth(image), np.eye(2, 3, dtype=np.float32),
                                             cv2.MOTION_AFFINE, criteria, None, 5)
    except cv2.error:
        return None
    if score < .9:
        return None
    height, width = reference.shape[:2]
    corners = np.array([[0, 0], [width, 0], [0, height], [width, height]], dtype=np.float32)
    return float(np.abs(corners @ matrix[:, :2].T + matrix[:, 2] - corners).max())


def bar_mode(frame, box, reference):
    """对照没有边条的参考图，判断这段视频的边条该怎么去，并返回两种去法各自的四角偏移。

    视频模型加边条有两种做法。一种是把画面压窄再补边，这时裁掉边条并拉回画布（'crop'）才对齐。
    另一种是直接盖住画面边缘，这时画面没有缩放，原位补色（'fill'）才对齐。
    reference 是这一帧不带边条的原图，例如视频首帧所用的输入图。偏移按视频帧的像素计。"""
    height, width = frame.shape[:2]
    if box == (0, 0, width, height):
        return 'crop', {}
    scale = min(1, 960 / width)
    size = (round(width * scale), round(height * scale))
    target = resize(reference, size)
    offsets = {}
    for mode in ('crop', 'fill'):
        offset = corner_offset(target, resize(remove_bars(frame, box, mode), size))
        if offset is not None:
            offsets[mode] = round(offset / scale, 2)
    return min(offsets, key=offsets.get, default='crop'), offsets


def load_frames(video, references, canvas, sources=None, reference=None):
    result = [None] * len(references)
    numbers = {ref for ref in references if isinstance(ref, int)}
    box, mode = None, 'crop'
    if numbers:
        samples = sample_frames(video)
        box = content_box(samples)
        if reference is not None:
            with Image.open(reference) as image:
                original = cv2.cvtColor(np.asarray(image.convert('RGB')), cv2.COLOR_RGB2BGR)
            mode, offsets = bar_mode(samples[0], box, original)
            height, width = samples[0].shape[:2]
            bars = (box[0], box[1], width - box[2], height - box[3])
            print(f'Edge bars (left, top, right, bottom): {bars}. Corner offset in source pixels: '
                  f'{offsets or "not measured"}. Using {mode}.')

    def record(ref, image, timestamp=None, estimated=False):
        full = [image.shape[1], image.shape[0]]
        crop = [0, 0, *full]
        if isinstance(ref, int):
            x0, y0, x1, y1 = box
            if mode == 'crop':
                crop = [x0, y0, x1 - x0, y1 - y0]
            image = remove_bars(image, box, mode)
        h, w = image.shape[:2]
        if abs((w * canvas[1]) / (h * canvas[0]) - 1) > .02:
            raise ValueError(f'Frame {ref} and canvas have different aspect ratios. Prepare aligned inputs first.')
        result[references[ref]] = resize(image, canvas)
        if sources is not None:
            info = {'input_size': full, 'input_crop': crop}
            if isinstance(ref, int):
                info.update(video=video.name, source_frame=ref, time_s=timestamp, estimated=estimated)
            else:
                info.update(still=ref.name)
            sources[references[ref]] = info

    if numbers:
        capture = cv2.VideoCapture(str(video))
        try:
            if not capture.isOpened():
                raise ValueError(f'Cannot open {video}')
            fps = capture.get(cv2.CAP_PROP_FPS)
            for number in range(max(numbers) + 1):
                if not capture.grab():
                    raise ValueError(f'Video ends before requested frame {max(numbers)}')
                if number in numbers:
                    ok, image = capture.retrieve()
                    if not ok:
                        raise ValueError(f'Cannot decode frame {number}')
                    time_ms = capture.get(cv2.CAP_PROP_POS_MSEC)
                    timestamp = time_ms / 1000 if math.isfinite(time_ms) and time_ms >= 0 else None
                    estimated = number > 0 and not timestamp
                    if estimated:
                        timestamp = number / fps if math.isfinite(fps) and fps > 0 else None
                    record(number, image, round(timestamp, 6) if timestamp is not None else None, estimated)
        finally:
            capture.release()
    for ref in references:
        if isinstance(ref, Path):
            with Image.open(ref) as image:
                record(ref, cv2.cvtColor(np.asarray(image.convert('RGB')), cv2.COLOR_RGB2BGR))
    return result


def write_sheets(tiles, size, assets, prefix, extension, limit):
    width, height = size
    cols = min(len(tiles), limit // width)
    capacity = cols * (limit // height)
    placements = []
    for page, start in enumerate(range(0, len(tiles), capacity), 1):
        chunk = tiles[start:start + capacity]
        rows = (len(chunk) + cols - 1) // cols
        sheet = Image.new('RGB', (width * min(cols, len(chunk)), height * rows))
        filename = f'{prefix}-{page:02d}.{extension}'
        for i, tile in enumerate(chunk):
            x, y = i % cols * width, i // cols * height
            sheet.paste(Image.fromarray(tile), (x, y))
            placements.append({'image': f'assets/{filename}', 'rect': [x, y, width, height]})
        options = {'quality': 91, 'method': 4} if extension == 'webp' else {'optimize': True}
        sheet.save(assets / filename, **options)
    return placements


def motion_tiles(tiles, routes, size, assets, name, limit):
    fields = []
    labels = []
    seen = set()
    gray = [cv2.cvtColor(tile, cv2.COLOR_RGB2GRAY) for tile in tiles]
    engine = cv2.DISOpticalFlow_create(cv2.DISOPTICAL_FLOW_PRESET_MEDIUM)
    for route in routes:
        ids = route['frames']
        for a, b in zip(ids, ids[1:]):
            if a == b or (a, b) in seen:
                continue
            for start, end in ((a, b), (b, a)):
                flow = engine.calc(gray[start], gray[end], None)
                resized = cv2.resize(flow, tuple(size), interpolation=cv2.INTER_AREA)
                encoded = np.zeros((size[1], size[0], 3), dtype=np.uint8)
                encoded[:, :, :2] = np.clip(np.rint(resized * 2 + 128), 0, 255).astype(np.uint8)
                fields.append(encoded)
                labels.append(f'{start}:{end}')
                seen.add((start, end))
    if not fields:
        return {}
    placements = write_sheets(fields, size, assets, f'{name}-flow', 'png', limit)
    return dict(zip(labels, placements))


def build(config, frames, bundle, limit, use_flow):
    assets = bundle / 'assets'
    assets.mkdir(parents=True)
    neutral = frames[config['poses']['center']]
    Image.fromarray(cv2.cvtColor(neutral, cv2.COLOR_BGR2RGB)).save(assets / 'neutral.webp', quality=94)
    config['neutral'] = 'assets/neutral.webp'
    config['version'] = 1
    for layer in config['layers']:
        x, y, w, h = layer['rect']
        name, size = layer['name'], layer['tile']
        if use_flow and min(size) < 16:
            raise ValueError(f'{name}.tile must be at least 16 pixels on each side for optical flow')
        tiles = [cv2.cvtColor(resize(frame[y:y + h, x:x + w], size), cv2.COLOR_BGR2RGB) for frame in frames]
        layer['placements'] = write_sheets(tiles, size, assets, name, 'webp', limit)
        if use_flow:
            layer['motion'] = {
                'zero': 128, 'scale': .5, 'units': 'tile_pixels',
                'pairs': motion_tiles(tiles, config['routes'], layer['flow_tile'], assets, name, limit),
            }


def export_debug_bundle(config, sources, bundle):
    poses = bundle / 'poses'
    poses.mkdir()
    exported = {}
    with ExitStack() as sheets:
        opened = {}
        for name in ('center', *DIRECTIONS):
            if name not in config['poses']:
                continue
            index = config['poses'][name]
            frame = Image.new('RGB', config['canvas'])
            for layer in config['layers']:
                tile = layer['placements'][index]
                image = tile['image']
                if image not in opened:
                    opened[image] = sheets.enter_context(Image.open(bundle / image))
                x, y, w, h = tile['rect']
                raster = opened[image].crop((x, y, x + w, y + h))
                left, top, width, height = layer['rect']
                if raster.size != (width, height):
                    raster = raster.resize((width, height), Image.Resampling.BILINEAR)
                frame.paste(raster, (left, top))
            filename = f'{name}.png'
            frame.save(poses / filename)
            exported[name] = {'file': filename, 'id': index, **sources[index]}

    metadata = {key: config[key] for key in ('canvas', 'eye', 'radius')}
    metadata.update(poses=exported, frames=sources)
    (poses / 'frames.json').write_text(json.dumps(metadata, indent=2, ensure_ascii=False) + '\n',
                                     encoding='utf-8')
    config = {**config, 'frame_times': {index: source['time_s'] for index, source in sources.items()
                                      if source.get('time_s') is not None}}
    write_debug_page(config, bundle)


def write_debug_page(config, bundle):
    """写出 gaze-config.json，并把同一份配置嵌进调试模板生成 index.html。调试和展示在同一页里切换。"""
    template = DEBUG_TEMPLATE.read_text(encoding='utf-8')
    if template.count('__GAZE_CONFIG__') != 1:
        raise ValueError('The debug HTML template needs one config placeholder')
    (bundle / 'gaze-config.json').write_text(json.dumps(config, indent=2) + '\n')
    embedded = json.dumps(config, separators=(',', ':')).replace('<', '\\u003c')
    (bundle / 'index.html').write_text(template.replace('__GAZE_CONFIG__', embedded), encoding='utf-8')
    for old in ('debug.html', 'view.html'):   # 旧版图集留下的页面，已并入 index.html
        (bundle / old).unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__, epilog=PLAN_EXAMPLE,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('video', type=Path)
    parser.add_argument('plan', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--reference', type=Path,
                        help='The still used as the first video frame. With it, edge bars are removed by cropping '
                             'or by filling in place, whichever aligns the first frame with this still. '
                             'Without it, bars are cropped.')
    args = parser.parse_args()
    try:
        config, references = read_plan(args.plan, MAX_SHEET)
        if args.output.exists() and (not args.output.is_dir() or any(args.output.iterdir())):
            raise ValueError('Choose a new or empty output directory')
        sources = {}
        frames = load_frames(args.video, references, config['canvas'], sources=sources, reference=args.reference)
        args.output.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(prefix='.atlas-', dir=args.output.parent) as work:
            bundle = Path(work) / 'bundle'
            build(config, frames, bundle, MAX_SHEET, True)
            export_debug_bundle(config, sources, bundle)
            bundle.rename(args.output)
        print(f'{len(frames)} frames and {len(config["routes"])} routes in {args.output / "gaze-config.json"}')
        print(f'Workbench: {args.output / "index.html"} | Poses: {args.output / "poses"}')
    except (KeyError, OSError, TypeError, ValueError, cv2.error) as error:
        parser.exit(2, f'pack_atlas: {error}\n')


if __name__ == '__main__':
    main()
