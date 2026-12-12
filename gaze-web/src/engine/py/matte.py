#!/usr/bin/env python3
"""可选的最后一步：把图集里每一帧的背景修成同一个纯色，并让网页把这个背景当成透明。

视频模型画出来的“纯色背景”带有几个色阶的斑驳花纹，各帧底色也略有出入。背景的起伏远小于
人物边缘与背景的差距，所以按“离背景色有多远”做一次色彩范围选择就够了：
  1. 量出每帧的背景色，把整帧平移到统一的目标色上。
  2. 离目标色不到 near 的像素换成目标色，超过 far 的原样保留，中间平滑过渡。阈值自动选。
  3. 只处理与画面边缘连通的区域，以及被人物围住、面积够大且平均色就是背景色的空隙。
输出一个结构相同的新图集，配置里多一项 background。调试页据此把背景输出成透明。

    python3 matte.py path/to/atlas path/to/new-atlas
"""

import argparse
import json
import shutil
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

from pack_atlas import content_box, remove_bars, resize, sample_frames, write_debug_page


def edge_color(frame):
    """一帧在画面边缘的背景色：上边和左右两边上半段，RGB。"""
    height, width, _ = frame.shape
    pixels = np.concatenate([
        frame[6:40, 20:250].reshape(-1, 3), frame[6:40, width - 250:width - 20].reshape(-1, 3),
        frame[40:height * 3 // 5, 8:40].reshape(-1, 3), frame[40:height * 3 // 5, width - 40:width - 8].reshape(-1, 3),
    ])
    middle = np.median(pixels, axis=0)
    return pixels[(np.abs(pixels - middle) <= 6).all(axis=1)].mean(0)


LEVELS = ((8, 16), (12, 22), (16, 28))   # 自动选阈值时依次尝试的 (near, far)
HOLE = 300                               # 被人物围住的背景空隙达到这么多像素才处理


def residual(frame):
    """抠完的一帧在上方两角还剩多少背景花纹（标准差，色阶）。人物闯进取样块时那一块不算。"""
    width = frame.shape[1]
    worst = 0.0
    for x in (80, width - 144):
        block = frame[50:114, x:x + 64].reshape(-1, 3)
        if np.abs(block - block.mean(0)).max() < 20:
            worst = max(worst, float(block.std(0).mean()))
    return worst


def flatten(frame, target, near, far, hole=HOLE):
    """frame 是 H×W×3 的 float32 RGB。返回 (修好的帧, 每个像素保留原色的比例, 这一帧平移了多少)。"""
    offset = target - edge_color(frame)
    frame = frame + offset
    distance = np.abs(frame - target).max(axis=2)
    count, labels, stats, _ = cv2.connectedComponentsWithStats((distance < far).astype(np.uint8), connectivity=4)
    border = np.unique(np.concatenate([labels[0], labels[-1], labels[:, 0], labels[:, -1]]))
    region = np.isin(labels, border[border > 0])
    for label in range(1, count):
        if label in border or stats[label, cv2.CC_STAT_AREA] < hole:
            continue
        part = labels == label
        if np.abs(frame[part].mean(0) - target).max() < 3:
            region |= part
    keep = np.clip((distance - near) / (far - near), 0, 1)
    keep = keep * keep * (3 - 2 * keep)
    keep[~region] = 1
    return target + (frame - target) * keep[..., None], keep, offset


def source_tiles(atlas, config, videos, decoded):
    """按 poses/frames.json 回到原视频重取每一帧，返回 {帧序号: H×W×3 float32 RGB}。

    图集里的 webp 已经压过一次，在它上面抠图再存等于压两次。从原片重取后只压一次，
    抠图的阈值判断也不受 webp 噪点影响。decoded(i) 给出图集里现有的那一帧，用来对齐和核对：
    重取的帧与它相差过大（对不上）时放弃重取，那一帧仍用图集里的画面。"""
    from attach_return import crop_tile, grid_bounds, shoulder_shift

    records = json.loads((atlas / 'poses' / 'frames.json').read_text())['frames']
    size = tuple(config['canvas'])
    by_video = {}
    for key, record in records.items():
        if 'source_frame' in record and record.get('video') in videos:
            by_video.setdefault(record['video'], {})[int(key)] = record
    bgr = lambda rgb: cv2.cvtColor(np.clip(np.round(rgb), 0, 255).astype(np.uint8), cv2.COLOR_RGB2BGR)
    result = {}
    for name, wanted in by_video.items():
        path = videos[name]
        box = content_box(sample_frames(path))
        numbers = {record['source_frame'] for record in wanted.values()}
        if any('direction' in record for record in wanted.values()):
            numbers.add(0)
        raw = {}
        capture = cv2.VideoCapture(str(path))
        try:
            for number in range(max(numbers) + 1):
                if not capture.grab():
                    break
                if number in numbers:
                    ok, frame = capture.retrieve()
                    if ok:
                        raw[number] = frame
        finally:
            capture.release()
        height, width = next(iter(raw.values())).shape[:2]
        crop_box = [box[0], box[1], box[2] - box[0], box[3] - box[1]]
        shifts = {}
        for index, record in wanted.items():
            frame = raw.get(record['source_frame'])
            if frame is None:
                continue
            if 'direction' in record:
                # 回正帧：九宫格里的一格，裁格、去格线，再按肩部与外圈姿态对齐。做法与 attach_return 相同。
                direction = record['direction']
                mode = next((m for m in ('crop', 'fill') if list(record['input_crop']) == [
                    (b := grid_bounds(box if m == 'crop' else (0, 0, width, height))[direction])[0], b[1],
                    b[2] - b[0], b[3] - b[1]]), None)
                if mode is None or 0 not in raw:
                    continue
                clean = (lambda f: remove_bars(f, box, 'fill')) if mode == 'fill' else (lambda f: f)
                bounds = grid_bounds(box if mode == 'crop' else (0, 0, width, height))[direction]
                if direction not in shifts:
                    outer = bgr(decoded(config['poses'][direction]))
                    shifts[direction] = shoulder_shift(outer, crop_tile(clean(raw[0]), bounds, size))
                tile = cv2.warpAffine(crop_tile(clean(frame), bounds, size), shifts[direction], size,
                                      flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)
            else:
                mode = 'crop' if list(record['input_crop']) == crop_box else 'fill'
                tile = resize(remove_bars(frame, box, mode), size)
            tile = cv2.cvtColor(tile, cv2.COLOR_BGR2RGB).astype(np.float32)
            if np.abs(tile - decoded(index)).mean() < 4:
                result[index] = tile
    return result


def matte(atlas, output, args):
    config = json.loads((atlas / 'gaze-config.json').read_text())
    if config.get('background'):
        raise ValueError('这个图集已经抠过图')
    if output.exists() or output.is_symlink():
        raise ValueError('请选择尚未创建的输出目录')
    layer = config['layers'][0]
    if len(config['layers']) != 1 or layer['rect'] != [0, 0, *config['canvas']] or layer['tile'] != config['canvas']:
        raise ValueError('需要单层、整画布、未缩小的图集')
    load = lambda path: np.asarray(Image.open(path).convert('RGB'), np.float32)
    image = lambda pixels: Image.fromarray(np.clip(np.round(pixels), 0, 255).astype(np.uint8))

    sheets = {}
    for place in layer['placements']:
        sheets.setdefault(place['image'], None)
    for name in sheets:
        sheets[name] = load(atlas / name)

    def tile(index):
        place = layer['placements'][index]
        x, y, w, h = place['rect']
        return sheets[place['image']][y:y + h, x:x + w]

    # 先把图集里的每一帧换成从原片重取的无损画面，再抠图。原视频按 frames.json 里的文件名，
    # 在图集的上两级目录里找；不在那里时用 --source 指定。
    fresh = {}
    names = {record.get('video') for record in
             json.loads((atlas / 'poses' / 'frames.json').read_text())['frames'].values()} - {None}
    videos = {path.name: path for path in args.source or []}
    for name in names - set(videos):
        found = next((folder / name for folder in (atlas.parent, atlas.parent.parent) if (folder / name).is_file()), None)
        if found:
            videos[name] = found
    if names - set(videos):
        print(f'没有找到原视频 {sorted(names - set(videos))}，这些帧在图集的 webp 上抠。可用 --source 指定')
    if videos:
        fresh = source_tiles(atlas, config, videos, lambda i: tile(i).copy())
        for index, pixels in fresh.items():
            tile(index)[...] = pixels
        print(f'{len(fresh)}/{len(layer["placements"])} 帧从原片重取，其余沿用图集里的画面')

    if args.color:
        target = np.array([int(args.color.lstrip('#')[k:k + 2], 16) for k in (0, 2, 4)], np.float32)
    else:
        ring = sorted({i for route in config['routes'] if 'center' not in (route['from'], route['to'])
                       for i in route['frames']})
        target = np.round(np.mean([edge_color(tile(i)) for i in ring], axis=0)).astype(np.float32)

    # 阈值从小往大试，取第一档能把背景花纹压到 0.5 个色阶以内的。阈值越小，淡发丝保留得越多。
    count = len(layer['placements'])
    if args.near is not None:
        near, far = args.near, args.far if args.far is not None else args.near + 10
    else:
        for near, far in LEVELS:
            worst = max(residual(flatten(tile(i).copy(), target, near, far)[0]) for i in range(count))
            if worst <= .5:
                break
        print(f'阈值 --near {near} --far {far}，抠完后背景花纹最高 {worst:.2f} 个色阶')

    shutil.copytree(atlas, output)
    changed = []
    center = config['poses']['center']
    center_keep = center_offset = None
    for index in range(len(layer['placements'])):
        view = tile(index)
        view[...], keep, offset = flatten(view.copy(), target, near, far)
        changed.append(float((keep < 1).mean()))
        if index == center:
            center_keep, center_offset = keep, offset
    for name, sheet in sheets.items():
        image(sheet).save(output / name, quality=91, method=4)

    # 图集之外的单张图：待机底图和九张姿态图
    extras = [Path(config['neutral'])] if config.get('neutral') else []
    extras += [Path('poses') / path.name for path in sorted((atlas / 'poses').glob('*.png'))]
    # 从原片重取过的帧，单张图直接用抠好的那一帧，不再从旧文件解码。
    records = json.loads((atlas / 'poses' / 'frames.json').read_text()) if fresh else {}
    ready = {Path('poses') / pose['file']: pose['id'] for pose in records.get('poses', {}).values()}
    if config.get('neutral'):
        ready[Path(config['neutral'])] = center
    for name in extras:
        if ready.get(name) in fresh:
            fixed = tile(ready[name])
        else:
            fixed = flatten(load(atlas / name), target, near, far)[0]
        image(fixed).save(output / name, **({'quality': 94} if name.suffix == '.webp' else {}))

    # 眨眼贴片取自正视姿态，跟着正视帧做同样的平移和替换，叠上去才没有色差
    blink = config.get('idle', {}).get('blink')
    if blink:
        x, y, w, h = blink['rect']
        strip = np.asarray(Image.open(atlas / blink['image']).convert('RGBA'), np.float32)
        keep = center_keep[y:y + h, x:x + w, None]
        for k in range(strip.shape[1] // w):
            patch = strip[:, k * w:(k + 1) * w, :3] + center_offset
            strip[:, k * w:(k + 1) * w, :3] = target + (patch - target) * keep
        Image.fromarray(np.clip(np.round(strip), 0, 255).astype(np.uint8), 'RGBA').save(output / blink['image'])

    # 记下编码之后实际解出来的背景色，网页和着色器都以它为准
    decoded = np.asarray(Image.open(output / layer['placements'][center]['image']).convert('RGB'), np.float32)
    x, y, w, h = layer['placements'][center]['rect']
    config['background'] = [int(v) for v in np.round(np.median(decoded[y + 6:y + 40, x + 20:x + 250].reshape(-1, 3), axis=0))]
    write_debug_page(config, output)

    name = lambda color: '#%02x%02x%02x' % tuple(int(v) for v in color)
    print(f'目标色 {name(target)}，编码后实际背景色 {name(config["background"])}')
    print(f'处理 {len(changed)} 帧，每帧平均改动 {np.mean(changed) * 100:.1f}% 的像素')


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('atlas', type=Path, help='已经做完其他步骤的图集目录')
    parser.add_argument('output', type=Path, help='尚未创建的输出目录')
    parser.add_argument('--near', type=float, help='离背景色这么近以内的像素完全换成纯色（色阶）。省略时自动选')
    parser.add_argument('--far', type=float, help='离背景色这么远以外的像素完全保留。省略时自动选')
    parser.add_argument('--color', help='目标背景色，例如 #c5c8df。省略时取外圈各帧背景色的平均值')
    parser.add_argument('--source', type=Path, nargs='+', metavar='VIDEO',
                        help='环转视频和回正视频。省略时按文件名在图集的上两级目录里找')
    args = parser.parse_args()
    try:
        matte(args.atlas.resolve(), args.output, args)
    except (KeyError, IndexError, OSError, TypeError, ValueError, cv2.error) as error:
        parser.exit(2, f'matte: {error}\n')
    print(f'Workbench: {args.output / "index.html"}')


if __name__ == '__main__':
    main()
