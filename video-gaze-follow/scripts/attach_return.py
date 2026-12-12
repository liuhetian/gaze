#!/usr/bin/env python3
"""接入九宫格回正视频，输出完整图集和可试用的 index.html。"""

import argparse
from contextlib import ExitStack
import json
import math
from pathlib import Path, PurePosixPath
import shutil
from tempfile import TemporaryDirectory

import cv2
import numpy as np
from PIL import Image

from pack_atlas import (DIRECTIONS, bar_mode, content_box, export_debug_bundle, motion_tiles, remove_bars,
                        resize, sample_frames, write_sheets)


GRID = ('up-left', 'up', 'up-right', 'left', 'center', 'right', 'down-left', 'down', 'down-right')

# 每个方向取几张回正帧 → (各帧在回正动作中的位置, 哪一张是中圈停点)。
# 位置 0 是外圈姿态，1 是正视。停点都在 1/3 处。
# 三张：停点之后放两张播放帧。五张：停点之前再补一张，六段等长。
LAYOUTS = {
    3: ((1 / 3, 5 / 9, 7 / 9), 0),
    5: ((1 / 6, 1 / 3, 1 / 2, 2 / 3, 5 / 6), 1),
}


def layout(count):
    """按帧数给出位置和停点序号。两张是旧配置，按一张停点、一张播放帧处理。"""
    if count == 2:
        return (1 / 3, 2 / 3), 0
    return LAYOUTS[count]


def grid_bounds(box):
    """在去掉黑边、白边后的内容范围 (x0, y0, x1, y1) 里等分九宫格。"""
    x0, y0, x1, y1 = box
    if x1 - x0 < 9 or y1 - y0 < 9:
        raise ValueError('回正视频的九宫格尺寸过小')
    x = [x0 + round(i * (x1 - x0) / 3) for i in range(4)]
    y = [y0 + round(i * (y1 - y0) / 3) for i in range(4)]
    return {name: (x[i % 3], y[i // 3], x[i % 3 + 1], y[i // 3 + 1])
            for i, name in enumerate(GRID) if name != 'center'}


def signature(gray, bounds):
    x0, y0, x1, y1 = bounds
    w, h = x1 - x0, y1 - y0
    face = gray[y0 + h // 16:y0 + 5 * h // 8, x0 + w // 4:x1 - w // 4]
    return cv2.resize(face, (40, 40), interpolation=cv2.INTER_AREA).astype(np.float32)


def choose_frames(samples, count=3):
    fractions = layout(count)[0]
    if len(samples) < count + 2:
        raise ValueError(f'自动选 {count} 张需要至少 {count + 2} 帧。短片可用 --frames 指定内部帧号。')
    start_pose = np.median(samples[:3], axis=0)
    end_pose = np.median(samples[-3:], axis=0)
    start_diff = np.abs(samples - start_pose).mean(axis=(1, 2))
    end_diff = np.abs(samples - end_pose).mean(axis=(1, 2))
    progress = start_diff / np.maximum(start_diff + end_diff, 1)
    smooth = np.convolve(np.pad(progress, 1, mode='edge'), [.25, .5, .25], mode='valid')
    moving = np.flatnonzero(smooth >= .12)
    span = count + 1
    start = min(int(moving[0]) if len(moving) else 0, len(samples) - span - 1)
    settled = np.flatnonzero(smooth[start + span:] >= .86)
    end = start + span + int(settled[0]) if len(settled) else len(samples) - 1
    result = []
    for i, fraction in enumerate(fractions):
        first = (result[-1] if result else start) + 1
        candidate = start + round((end - start) * fraction)
        result.append(min(max(candidate, first), end - (count - i)))
    return result


def read_return_video(video, overrides, board, count=3):
    """board 是用图集里九张姿态拼出的九宫格，也就是回正视频首帧不带边条的原图。"""
    capture = cv2.VideoCapture(str(video))
    profiles = {name: [] for name in DIRECTIONS}
    timestamps = []
    try:
        ok, first = capture.read()
        if not ok:
            raise ValueError(f'无法读取回正视频：{video}')
        box = content_box(sample_frames(video))
        mode, offsets = bar_mode(first, box, board)
        print(f'回正视频边条按 {mode} 处理，两种去法的四角偏移（像素）：{offsets or "未测"}')

        def clean(frame):
            return remove_bars(frame, box, mode) if mode == 'fill' else frame

        first = clean(first)
        bounds = grid_bounds((0, 0, first.shape[1], first.shape[0]) if mode == 'fill' else box)
        fps = capture.get(cv2.CAP_PROP_FPS)
        frame = first
        while ok:
            time_ms = capture.get(cv2.CAP_PROP_POS_MSEC)
            seconds = time_ms / 1000 if math.isfinite(time_ms) and time_ms >= 0 else None
            if timestamps and not seconds and math.isfinite(fps) and fps > 0:
                seconds = len(timestamps) / fps
            timestamps.append(round(seconds, 6) if seconds is not None else None)
            gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
            for name, values in profiles.items():
                values.append(signature(gray, bounds[name]))
            ok, frame = capture.read()
    finally:
        capture.release()
    if len(timestamps) < 4:
        raise ValueError('回正视频至少需要四帧')

    selection = {}
    for name, values in profiles.items():
        numbers = overrides.get(name) if name in overrides else choose_frames(np.asarray(values), count)
        if (not isinstance(numbers, list) or len(numbers) not in (2, *LAYOUTS)
                or any(type(index) is not int for index in numbers)
                or not 0 < numbers[0] <= numbers[-1] < len(timestamps) - 1
                or any(a >= b for a, b in zip(numbers, numbers[1:]))):
            raise ValueError(f'{name} 需要两个、三个或五个递增且位于视频首尾之间的零基帧号')
        selection[name] = numbers

    selected = {frame_id for numbers in selection.values() for frame_id in numbers}
    captured = {}
    capture = cv2.VideoCapture(str(video))
    try:
        for index in range(max(selected) + 1):
            if not capture.grab():
                raise ValueError(f'无法定位回正视频第 {index} 帧')
            if index in selected:
                ok, frame = capture.retrieve()
                if not ok:
                    raise ValueError(f'无法解码回正视频第 {index} 帧')
                captured[index] = clean(frame)
    finally:
        capture.release()
    return first, captured, selection, timestamps, bounds


def crop_tile(frame, bounds, size):
    x0, y0, x1, y1 = bounds
    # 格线上的一两个像素可能混入相邻格，裁掉后用邻近像素补回，几何位置不变。
    dx = max(1, round((x1 - x0) * .004))
    dy = max(1, round((y1 - y0) * .004))
    tile = frame[y0 + dy:y1 - dy, x0 + dx:x1 - dx]
    tile = cv2.copyMakeBorder(tile, dy, dy, dx, dx, cv2.BORDER_REPLICATE)
    return resize(tile, size)


def shoulder_shift(anchor, first):
    height, width = anchor.shape[:2]
    area = np.s_[round(.62 * height):round(.94 * height), round(.14 * width):round(.86 * width)]
    a = cv2.cvtColor(anchor[area], cv2.COLOR_BGR2GRAY).astype(np.float32)
    b = cv2.cvtColor(first[area], cv2.COLOR_BGR2GRAY).astype(np.float32)
    window = cv2.createHanningWindow((a.shape[1], a.shape[0]), cv2.CV_32F)
    (dx, dy), score = cv2.phaseCorrelate(a, b, window)
    if score < .45 or abs(dx) > .025 * width or abs(dy) > .025 * height:
        dx, dy = 0, 0
    return np.array([[1, 0, -dx], [0, 1, -dy]], dtype=np.float32)


def asset_path(atlas, name):
    relative = PurePosixPath(name)
    if not relative.parts or relative.parts[0] != 'assets' or '..' in relative.parts or '\\' in name:
        raise ValueError(f'无效的图集资源路径：{name}')
    path = (atlas / relative).resolve()
    if atlas not in path.parents or not path.is_file():
        raise ValueError(f'找不到图集资源：{name}')
    return path


def extend_atlas(atlas, video, config, bundle, overrides, count=3):
    layer = config['layers'][0]
    placements = layer['placements']
    size = tuple(config['canvas'])
    poses = config['poses']
    pose_ids = {poses[name] for name in ('center', *DIRECTIONS)}
    edges = layer['motion']['pairs']
    sheet_limit = max(max(x + w, y + h) for x, y, w, h in
                      (item['rect'] for item in [*placements, *edges.values()]))
    assets = bundle / 'assets'

    paths = {entry['image'] for entry in placements}
    paths.update(entry['image'] for entry in edges.values())
    if config.get('neutral'):
        paths.add(config['neutral'])
    blink = config.get('idle', {}).get('blink')
    if blink:
        paths.add(blink['image'])   # 第三步接入的眨眼贴片不在帧图集里，单独带上
    for name in sorted(paths):
        source_path = asset_path(atlas, name)
        destination = bundle / name
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source_path, destination)

    anchors = {}
    opened = {}
    with ExitStack() as stack:
        for id in sorted(pose_ids):
            tile = placements[id]
            name = tile['image']
            if name not in opened:
                opened[name] = stack.enter_context(Image.open(bundle / name))
            x, y, w, h = tile['rect']
            rgb = np.asarray(opened[name].crop((x, y, x + w, y + h)).convert('RGB'))
            anchors[id] = resize(cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR), size)

    prior = atlas / 'poses' / 'frames.json'
    source_frames = json.loads(prior.read_text()).get('frames', {}) if prior.is_file() else {}
    sources = {id: source_frames.get(str(id), {'atlas_frame': id}) for id in range(len(placements))}
    stills = [anchors[poses[name]] for name in GRID]
    board = np.vstack([np.hstack(stills[row:row + 3]) for row in (0, 3, 6)])
    first, captured, selection, timestamps, bounds = read_return_video(video, overrides, board, count)
    tile_size = layer['tile']
    new_tiles = []
    routes = []
    for name in DIRECTIONS:
        outer = anchors[poses[name]]
        transform = shoulder_shift(outer, crop_tile(first, bounds[name], size))
        ids = []
        selected = selection[name]
        stop = layout(len(selected))[1]
        for step, number in enumerate(selected):
            frame = cv2.warpAffine(crop_tile(captured[number], bounds[name], size), transform, size,
                                   flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)
            ids.append(len(placements) + len(new_tiles))
            new_tiles.append(cv2.cvtColor(resize(frame, tile_size), cv2.COLOR_BGR2RGB))
            x0, y0, x1, y1 = bounds[name]
            sources[ids[-1]] = {
                'video': video.name, 'source_frame': number, 'time_s': timestamps[number],
                'input_size': [first.shape[1], first.shape[0]], 'input_crop': [x0, y0, x1 - x0, y1 - y0],
                'direction': name, 'role': 'return-stop' if step == stop else 'transition',
            }
        poses['return-' + name] = ids[stop]
        routes.append({'from': 'center', 'to': name,
                       'frames': [poses['center'], *reversed(ids), poses[name]], 'duration_ms': 210})

    ids = [*anchors, *range(len(placements), len(placements) + len(new_tiles))]
    tiles = [cv2.cvtColor(resize(frame, tile_size), cv2.COLOR_BGR2RGB) for frame in anchors.values()] + new_tiles
    indices = {frame_id: i for i, frame_id in enumerate(ids)}
    motion_routes = [{'frames': [indices[id] for id in route['frames']]} for route in routes]
    fields = motion_tiles(tiles, motion_routes, layer['flow_tile'], assets, 'return', sheet_limit)
    for key, entry in fields.items():
        a, b = (ids[int(i)] for i in key.split(':'))
        edges[f'{a}:{b}'] = entry
    placements.extend(write_sheets(new_tiles, tile_size, assets, 'return', 'webp', sheet_limit))
    config['routes'] = [route for route in config['routes'] if 'center' not in (route['from'], route['to'])] + routes
    export_debug_bundle(config, sources, bundle)


def attach(atlas, video, output, overrides, count=3):
    atlas = atlas.resolve()
    config = json.loads((atlas / 'gaze-config.json').read_text())
    if (len(config['layers']) != 1 or config['layers'][0]['rect'] != [0, 0, *config['canvas']]
            or not config['layers'][0].get('motion') or not config.get('radius')):
        raise ValueError('需要第三步含 radius 和双向光流的单层整画布图集')
    if config.get('return_turns') or any('center' in (r['from'], r['to']) and len(r['frames']) >= 4
                                         for r in config['routes']):
        raise ValueError('请选择尚未接入回正的第三步图集')
    if config.get('background'):
        raise ValueError('这个图集已经抠过图。回正要接在第三步的图集上，最后再抠图')
    if output.exists() or output.is_symlink():
        raise ValueError('请选择尚未创建的输出目录')
    if not isinstance(overrides, dict) or set(overrides) - set(DIRECTIONS):
        raise ValueError('--frames 需使用方向名和帧号列表的 JSON 对象')
    output.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(prefix='.return-', dir=output.parent) as temporary:
        bundle = Path(temporary) / 'bundle'
        extend_atlas(atlas, video, config, bundle, overrides, count)
        if output.exists() or output.is_symlink():
            raise ValueError('输出目录已存在')
        bundle.rename(output)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('atlas', type=Path, help='第三步生成的图集目录')
    parser.add_argument('video', type=Path, help='第四步生成的九宫格回正视频')
    parser.add_argument('output', type=Path, help='尚未创建的输出目录')
    parser.add_argument('--frames', type=Path, help='可选的方向帧号 JSON，例如 {"right": [28, 44, 58]}')
    parser.add_argument('--count', type=int, choices=sorted(LAYOUTS), default=3,
                        help='每个方向自动选几张回正帧。3 为停点加两张播放帧，5 为六段等长（第二张是停点）')
    args = parser.parse_args()
    try:
        overrides = json.loads(args.frames.read_text()) if args.frames else {}
        attach(args.atlas, args.video, args.output, overrides, args.count)
    except (KeyError, IndexError, OSError, TypeError, ValueError, cv2.error) as error:
        parser.exit(2, f'attach_return: {error}\n')
    print(f'Workbench: {args.output / "index.html"} | Frames: {args.output / "poses" / "frames.json"}')


if __name__ == '__main__':
    main()
