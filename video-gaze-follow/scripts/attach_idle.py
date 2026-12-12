#!/usr/bin/env python3
"""接入正视待机：帧呼吸和眨眼，输出带待机的图集和 index.html。

素材取自环转视频的尾段：人物回到平视并停稳后，眨眼一次，再呼吸一次。
  帧呼吸  默认多存四张帧：吸气到顶，以及原片那次呼吸的另外三张关键帧，全部用光流过渡。
          每次呼吸按概率抽取：深呼吸（沿四张关键帧按原片节奏播放，带嘴形等细节）、
          中等幅度和浅呼吸（都只在正视帧和吸气到顶帧之间来回，只有身体起伏）。
  眨眼    把闭眼、睁眼过程的几帧裁成眼部贴片，叠在正视画面上。
两者互不依赖。视频里找不到其中一个时跳过它，只接入另一个。

    python3 attach_idle.py path/to/atlas path/to/source.mp4 path/to/new-atlas
"""

import argparse
import json
import shutil
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

from pack_atlas import content_box, motion_tiles, remove_bars, resize, sample_frames, write_debug_page, write_sheets

FEATHER = 14            # 眼部贴片边缘羽化的宽度（画布像素）
STILL = 1.0             # 头部位移不超过这么多像素算“没动”
BLINK_HOLD = 80         # 眨眼闭合帧停留的毫秒数
DEEP_SETTLE = 400       # 深呼吸最后一张关键帧回到正视帧用的毫秒数
MIN_BREATH = 1.5        # 吸气到顶时头部至少要上移这么多像素，才算检测到呼吸


def tail_frames(video, start, box, mode, canvas):
    """读出从 start 帧到片尾的所有帧，按图集同样的去边和缩放处理。"""
    capture = cv2.VideoCapture(str(video))
    fps = capture.get(cv2.CAP_PROP_FPS)
    frames = []
    try:
        number = 0
        while capture.grab():
            if number >= start:
                ok, image = capture.retrieve()
                if not ok:
                    break
                frames.append(resize(remove_bars(image, box, mode), canvas))
            number += 1
    finally:
        capture.release()
    if not frames:
        raise ValueError(f'视频里没有第 {start} 帧')
    return frames, fps if fps and fps > 0 else 25


def regions(config):
    """按双眼位置定出三块区域：眼部贴片、量头部位移的脸部、量呼吸的胸肩。"""
    width, height = config['canvas']
    ex, ey = config['eye'][0] * width, config['eye'][1] * height
    w, h = round(.3125 * width), round(.12 * height)
    eye = (round(ex - w / 2), round(ey - h / 2), w, h)
    head = np.s_[max(0, round(ey - .225 * height)):round(ey + .15 * height),
                 round(ex - .156 * width):round(ex + .156 * width)]
    chest = np.s_[round(.78 * height):round(.99 * height), round(.26 * width):round(.74 * width)]
    return eye, head, chest


def shift(reference, frame, area):
    """frame 里这块区域相对 reference 平移了多少像素 (dx, dy)。"""
    a = cv2.cvtColor(reference[area], cv2.COLOR_BGR2GRAY).astype(np.float32)
    b = cv2.cvtColor(frame[area], cv2.COLOR_BGR2GRAY).astype(np.float32)
    window = cv2.createHanningWindow((a.shape[1], a.shape[0]), cv2.CV_32F)
    return cv2.phaseCorrelate(a, b, window)[0]


def measure(frames, config):
    """逐帧量三条曲线：头部纵向位移、胸肩纵向位移、眼部与正视帧的差异。frames[0] 是正视帧。"""
    (x, y, w, h), head, chest = regions(config)
    center = frames[0]
    eye_center = cv2.cvtColor(center[y:y + h, x:x + w], cv2.COLOR_BGR2GRAY).astype(np.float32)
    middle = (x + (w - 1) / 2, y + (h - 1) / 2)
    head_dy, chest_dy, eye_diff = [], [], []
    for frame in frames:
        dx, dy = shift(center, frame, head)
        head_dy.append(dy)
        chest_dy.append(shift(center, frame, chest)[1])
        # 眼部跟着头部的位移取样，呼吸带来的整体平移就不会被算成眼睛的变化。
        gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY).astype(np.float32)
        eye = cv2.getRectSubPix(gray, (w, h), (middle[0] + dx, middle[1] + dy))
        eye_diff.append(float(np.abs(eye - eye_center).mean()))
    return np.array(head_dy), np.array(chest_dy), np.array(eye_diff)


def find_blink(head_dy, eye_diff):
    """找头部静止时眼部差异的那个尖峰。返回 (闭眼过程帧, 闭合帧, 睁眼过程帧)，都是相对正视帧的序号。

    只在“从正视帧起头部一直没动”的这一段里找：呼吸开始后脸部不再是单纯的平移，
    眼部差异会被带高，贴片也对不上。"""
    still = np.abs(head_dy) < STILL
    run = len(still) if still.all() else int(np.argmin(still))
    if run < 4:
        return None
    diff = eye_diff[:run]
    top = int(np.argmax(diff))
    peak = float(diff[top])
    floor = float(np.percentile(diff[:top + 1], 20))
    if peak < max(3 * floor, 2.0):
        return None
    level = floor + .2 * (peak - floor)
    first = last = top
    while first > 1 and diff[first - 1] > level:
        first -= 1
    # 睁眼后眼睑常常停在比正视帧略低的位置，眼部差异降不回底。差异不再明显下降就算睁开了，
    # 否则睁眼段会一直拖到呼吸开始。
    while last < run - 1 and diff[last + 1] > level and (
            diff[last] >= floor + .85 * (peak - floor) or diff[last] - diff[last + 1] >= .03 * (peak - floor)):
        last += 1
    closed = [i for i in range(first, last + 1) if diff[i] >= floor + .85 * (peak - floor)]
    closing = list(range(first, closed[0]))
    opening = list(range(closed[-1] + 1, last + 1))
    return closing, closed[len(closed) // 2], opening


def find_breath(head_dy, chest_dy, after):
    """找眨眼之后的那次呼吸。返回 (起点, 顶点, 终点)，都是相对正视帧的序号。"""
    lift = np.convolve(np.pad(-(head_dy + chest_dy) / 2, 2, mode='edge'), np.ones(5) / 5, mode='valid')
    lift[:after] = 0
    top = int(np.argmax(lift))
    if lift[top] < MIN_BREATH or -head_dy[top] < MIN_BREATH:
        return None
    low = .05 * lift[top]
    start = top
    while start > after and lift[start - 1] > low:
        start -= 1
    end = top
    while end < len(lift) - 1 and lift[end + 1] > low:
        end += 1
    return start, top, end


def deep_plan(head_dy, chest_dy, breath, keys, length, frame_ms, settle_ms):
    """规划完整深呼吸：选关键帧，并把原片每一帧换算成“正视 → 关键帧… → 正视”这条链上的位置。

    返回 (关键帧, 轨迹, 到顶的轨迹序号)，关键帧是相对正视帧的序号。轨迹每项是 [段号, 段内进度]，
    按原片帧间隔播放。段内进度取头部和胸肩平均上移量在两张关键帧之间的比例，所以快慢沿用原片；
    两张关键帧的上移量几乎相同（只有嘴形等变化）时改按时间平分。最后一段从末张关键帧回到正视帧，
    原片里没有这一段，按 settle_ms 用平滑曲线补上。"""
    start, top, end = breath
    lift = -(head_dy + chest_dy) / 2
    if keys:
        if any(not 0 < n < length for n in keys) or sorted(set(keys)) != list(keys):
            raise ValueError('--deep-frames 的帧号要在正视帧之后、片尾之前，并按播放顺序递增')
        start = min(start, keys[0])
    else:
        peak = lift[top]
        inhale = next(i for i in range(start, top + 1) if lift[i] >= .5 * peak)
        after = range(top + 1, end + 1)
        exhale = next((i for i in after if lift[i] <= .7 * peak), None)
        settle = next((i for i in after if lift[i] <= .25 * peak), end)
        keys = sorted({k for k in (inhale, top, exhale, settle) if k is not None})
    points = [start, *keys]
    levels = [0.0, *(float(lift[k]) for k in keys)]
    track = [[0, 0.0]]
    for segment in range(len(keys)):
        a, b = points[segment], points[segment + 1]
        low, high = levels[segment], levels[segment + 1]
        progress = 0.0
        for i in range(a + 1, b + 1):
            if abs(high - low) >= .5:
                value = (float(lift[i]) - low) / (high - low)
            else:
                value = (i - a) / (b - a)
            progress = max(progress, min(1.0, max(0.0, value)))
            track.append([segment, round(progress, 3)])
        track[-1][1] = 1.0
    steps = max(2, round(settle_ms / frame_ms))
    for i in range(1, steps + 1):
        t = i / steps
        track.append([len(keys), round(t * t * (3 - 2 * t), 3)])
    peak_index = next(i for i, (segment, value) in enumerate(track)
                      if segment == keys.index(top) and value == 1.0) if top in keys else len(track) // 2
    return list(keys), track, peak_index


def blink_box(frames, numbers, config):
    """把眼部贴片收紧到眨眼时真正变化的那一块（双眼连同眼睑），四周只留羽化的余量。

    贴片越小越好：伸到脸侧会把鬓发、耳朵和耳环带进来，它们在这几帧里稍有晃动就会跟着闪。
    """
    x, y, w, h = regions(config)[0]
    gray = lambda frame: cv2.GaussianBlur(cv2.cvtColor(frame[y:y + h, x:x + w], cv2.COLOR_BGR2GRAY), (5, 5), 0).astype(np.float32)
    base = gray(frames[0])
    change = np.max([np.abs(gray(frames[n]) - base) for n in numbers], axis=0)
    mask = (change > max(10, .25 * float(change.max()))).astype(np.uint8)
    mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
    count, _, stats, _ = cv2.connectedComponentsWithStats(mask)
    blobs = stats[1:count]
    if not len(blobs):
        return x, y, w, h
    # 只留大块的变化（两只眼睛），发丝和饰物的零星闪动不算。
    eyes = blobs[blobs[:, cv2.CC_STAT_AREA] >= .2 * blobs[:, cv2.CC_STAT_AREA].max()]
    pad = FEATHER + 4
    left = max(0, int(eyes[:, cv2.CC_STAT_LEFT].min()) - pad)
    top = max(0, int(eyes[:, cv2.CC_STAT_TOP].min()) - pad)
    right = min(w, int((eyes[:, cv2.CC_STAT_LEFT] + eyes[:, cv2.CC_STAT_WIDTH]).max()) + pad)
    bottom = min(h, int((eyes[:, cv2.CC_STAT_TOP] + eyes[:, cv2.CC_STAT_HEIGHT]).max()) + pad)
    return x + left, y + top, right - left, bottom - top


def blink_sheet(frames, numbers, config, path):
    x, y, w, h = blink_box(frames, numbers, config)
    yy, xx = np.ogrid[:h, :w]
    edge = np.minimum(np.minimum(xx, w - 1 - xx), np.minimum(yy, h - 1 - yy)).astype(np.float32)
    alpha = np.clip(edge / FEATHER, 0, 1)
    alpha = (alpha * alpha * (3 - 2 * alpha) * 255).astype(np.uint8)
    sheet = Image.new('RGBA', (w * len(numbers), h))
    for i, number in enumerate(numbers):
        patch = cv2.cvtColor(frames[number][y:y + h, x:x + w], cv2.COLOR_BGR2RGBA)
        patch[:, :, 3] = alpha
        sheet.paste(Image.fromarray(patch), (i * w, 0))
    sheet.save(path)
    return [x, y, w, h]


def attach(atlas, video, output, args):
    config = json.loads((atlas / 'gaze-config.json').read_text())
    layer = config['layers'][0]
    if (len(config['layers']) != 1 or layer['rect'] != [0, 0, *config['canvas']] or not layer.get('motion')):
        raise ValueError('需要含双向光流的单层整画布图集')
    if config.get('idle'):
        raise ValueError('这个图集已经接入过待机')
    if config.get('background'):
        raise ValueError('这个图集已经抠过图。先接入待机，最后再抠图')
    if output.exists() or output.is_symlink():
        raise ValueError('请选择尚未创建的输出目录')

    records = json.loads((atlas / 'poses' / 'frames.json').read_text())
    center_id = config['poses']['center']
    source = records['frames'][str(center_id)]
    if 'source_frame' not in source:
        raise ValueError('正视帧不是取自视频，无法定位待机素材')
    if source.get('video') != video.name:
        print(f'注意：图集的正视帧取自 {source.get("video")}，现在传入的是 {video.name}')
    center_frame = source['source_frame']
    box = content_box(sample_frames(video))
    mode = 'crop' if source['input_crop'] == [box[0], box[1], box[2] - box[0], box[3] - box[1]] else 'fill'
    canvas = tuple(config['canvas'])
    frames, fps = tail_frames(video, center_frame, box, mode, canvas)
    head_dy, chest_dy, eye_diff = measure(frames, config)
    absolute = lambda numbers: [center_frame + int(n) for n in numbers]

    idle = {'source': {'video': video.name, 'center_frame': center_frame}}

    # ---- 眨眼 ----
    blink = None
    if args.blink:
        numbers = [n - center_frame for n in args.blink]
        if min(numbers) < 1 or max(numbers) >= len(frames):
            raise ValueError('--blink 的帧号要在正视帧之后、片尾之前')
        hold = min(range(len(numbers)), key=lambda i: -eye_diff[numbers[i]])
        blink = (numbers, hold)
    elif not args.no_blink:
        found = find_blink(head_dy, eye_diff)
        if found:
            closing, closed, opening = found
            blink = ([*closing, closed, *opening], len(closing))
    if blink:
        numbers, hold = blink
        frame_ms = round(1000 / fps)
        ms = [BLINK_HOLD if i == hold else frame_ms for i in range(len(numbers))]
        idle['source']['blink_frames'] = absolute(numbers)
        idle['blink'] = {'image': 'assets/blink.png', 'ms': ms}
        print(f'眨眼：取第 {absolute(numbers)} 帧，其中第 {center_frame + numbers[hold]} 帧是闭合帧，'
              f'这几帧头部位移最大 {max(abs(head_dy[n]) for n in numbers):.2f} px')
    elif not args.no_blink:
        print('眨眼：没有在头部静止时找到眨眼，跳过')

    # ---- 帧呼吸 ----
    breath = None
    after = max(blink[0]) if blink else 1
    if args.peak is not None:
        top = args.peak - center_frame
        if not 1 <= top < len(frames):
            raise ValueError('--peak 的帧号要在正视帧之后、片尾之前')
        start = top
        while start > 1 and abs(head_dy[start - 1]) > .05 * abs(head_dy[top]):
            start -= 1
        end = top
        while end < len(frames) - 1 and abs(head_dy[end + 1]) > .05 * abs(head_dy[top]):
            end += 1
        breath = (start, top, end)
    elif not args.no_breath:
        breath = find_breath(head_dy, chest_dy, after)
    if breath:
        start, top, end = breath
        peak_dy = float(head_dy[top])
        # 曲线取头部和胸肩位移的平均。呼气结束时人物不一定正好回到起点，减掉首尾之间的线性差，
        # 让曲线两端都落在 0，循环播放时不会跳。
        raw = (head_dy[start:end + 1] + chest_dy[start:end + 1]) / 2
        raw = raw - np.linspace(raw[0], raw[-1], len(raw))
        curve = np.clip(raw / raw[top - start], 0, 1)
        measured = round((end - start + 1) / fps * 1000)
        # 原片的呼吸往往又快又大。默认把周期放慢到至少 4 秒，把动得最多的部位压到约 4 像素，都可以在调试页里再调。
        largest = max(abs(peak_dy), abs(float(chest_dy[top])))
        amount = args.amount if args.amount is not None else round(min(1, 4 / largest), 2)
        idle['breath'] = {
            'peak': None, 'peak_dy': round(peak_dy, 2), 'chest_dy': round(float(chest_dy[top]), 2),
            'amount': amount, 'period_ms': args.period_ms or max(measured, 4000), 'measured_period_ms': measured,
            'curve': [round(float(v), 3) for v in curve],
        }
        idle['source'].update(peak_frame=center_frame + top, breath_frames=[center_frame + start, center_frame + end])
        print(f'帧呼吸：第 {center_frame + start}–{center_frame + end} 帧是一次呼吸，吸气到顶在第 {center_frame + top} 帧，'
              f'头部上移 {-peak_dy:.2f} px，胸肩上移 {-chest_dy[top]:.2f} px，原片周期 {measured} ms')
        print(f'        幅度 {amount}（头部约 {abs(peak_dy) * amount:.1f} px，胸肩约 {abs(chest_dy[top]) * amount:.1f} px），'
              f'周期 {idle["breath"]["period_ms"]} ms')
    elif not args.no_breath:
        print('帧呼吸：眨眼之后没有找到足够明显的呼吸，跳过')

    if 'blink' not in idle and 'breath' not in idle:
        raise ValueError('眨眼和呼吸都没有找到。检查正视帧之后的尾段，或用 --peak、--blink 指定帧号')

    # ---- 深呼吸 ----
    deep = None
    if breath and not args.no_deep:
        deep = deep_plan(head_dy, chest_dy, breath, args.deep_frames and [n - center_frame for n in args.deep_frames],
                         len(frames), round(1000 / fps), DEEP_SETTLE)
        keys, track, peak_index = deep
        print(f'深呼吸：关键帧第 {absolute(keys)} 帧，新增 {sum(k != breath[1] for k in keys)} 帧，'
              f'一次约 {round(len(track) * 1000 / fps)} ms')
    if breath:
        chance_deep, chance_mid = args.mix
        idle['breath'].update(mid_amount=args.mid_amount,
                              chances={'deep': chance_deep if deep else 0, 'mid': chance_mid})
        print(f'        每次呼吸：深呼吸 {chance_deep if deep else 0:.0%}，中等幅度（{args.mid_amount}）{chance_mid:.0%}，其余为浅呼吸')

    shutil.copytree(atlas, output)
    assets = output / 'assets'
    tile = tuple(layer['tile'])
    limit = max(max(x + w, y + h) for x, y, w, h in
                (item['rect'] for item in [*layer['placements'], *layer['motion']['pairs'].values()]))
    if 'blink' in idle:
        idle['blink']['rect'] = blink_sheet(frames, blink[0], config, assets / 'blink.png')
        print(f"眨眼贴片：{idle['blink']['rect'][2]}×{idle['blink']['rect'][3]} px，"
              f"左上角 {idle['blink']['rect'][:2]}（搜索范围 {regions(config)[0][2]}×{regions(config)[0][3]} px）")
    if 'breath' in idle:
        pair = [cv2.cvtColor(resize(frames[n], tile), cv2.COLOR_BGR2RGB) for n in (0, breath[1])]
        peak_id = len(layer['placements'])
        layer['placements'].extend(write_sheets(pair[1:], tile, assets, 'idle', 'webp', limit))
        fields = motion_tiles(pair, [{'frames': [0, 1]}], layer['flow_tile'], assets, 'idle', limit)
        ids = (center_id, peak_id)
        for key, entry in fields.items():
            a, b = (ids[int(i)] for i in key.split(':'))
            layer['motion']['pairs'][f'{a}:{b}'] = entry
        idle['breath']['peak'] = peak_id
        time_s = round((center_frame + breath[1]) / fps, 6)
        records['frames'][str(peak_id)] = {**{k: source[k] for k in ('input_size', 'input_crop')},
                                           'video': video.name, 'source_frame': center_frame + breath[1],
                                           'time_s': time_s, 'role': 'breath-peak'}
        config.setdefault('frame_times', {})[str(peak_id)] = time_s
    if deep:
        keys, track, peak_index = deep
        # 已经作为吸气帧存过的那一帧直接复用，其余关键帧新存。光流沿 正视 → 关键帧… → 正视 打包。
        local = [cv2.cvtColor(resize(frames[n], tile), cv2.COLOR_BGR2RGB) for n in (0, *keys)]
        ids = [center_id]
        fresh = []
        for i, n in enumerate(keys, 1):
            if 'breath' in idle and n == breath[1]:
                ids.append(idle['breath']['peak'])
            else:
                ids.append(len(layer['placements']) + len(fresh))
                fresh.append(i)
        layer['placements'].extend(write_sheets([local[i] for i in fresh], tile, assets, 'deep', 'webp', limit))
        loop = [{'frames': [*range(len(local)), 0]}]
        for key, entry in motion_tiles(local, loop, layer['flow_tile'], assets, 'deep', limit).items():
            a, b = (ids[int(i)] for i in key.split(':'))
            layer['motion']['pairs'][f'{a}:{b}'] = entry
        for i in fresh:
            number = center_frame + keys[i - 1]
            time_s = round(number / fps, 6)
            records['frames'][str(ids[i])] = {**{k: source[k] for k in ('input_size', 'input_crop')},
                                              'video': video.name, 'source_frame': number,
                                              'time_s': time_s, 'role': 'deep-breath'}
            config.setdefault('frame_times', {})[str(ids[i])] = time_s
        idle['deep'] = {'frames': ids[1:], 'track': track, 'peak_index': peak_index,
                        'frame_ms': round(1000 / fps)}
        idle['source']['deep_frames'] = absolute(keys)
    if 'breath' in idle or deep:
        (output / 'poses' / 'frames.json').write_text(json.dumps(records, indent=2, ensure_ascii=False) + '\n',
                                                      encoding='utf-8')
    config['idle'] = idle
    write_debug_page(config, output)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('atlas', type=Path, help='第三步打包出的图集目录（已接入回正的图集也可以）')
    parser.add_argument('video', type=Path, help='环转视频，尾段含一次眨眼和一次呼吸')
    parser.add_argument('output', type=Path, help='尚未创建的输出目录')
    parser.add_argument('--peak', type=int, help='吸气到顶的零基帧号。省略时自动找')
    parser.add_argument('--blink', type=int, nargs='+', help='眨眼用到的零基帧号，按播放顺序。省略时自动找')
    parser.add_argument('--amount', type=float, help='浅呼吸的幅度，0 到 1，表示走到吸气帧的几成。省略时按动得最多的部位约 4 像素定')
    parser.add_argument('--period-ms', type=int, help='一次呼吸的毫秒数。省略时取原片周期，但不短于 4000')
    parser.add_argument('--no-breath', action='store_true', help='不接入帧呼吸')
    parser.add_argument('--no-blink', action='store_true', help='不接入眨眼')
    parser.add_argument('--no-deep', action='store_true', help='不接入深呼吸，只存吸气到顶一张帧')
    parser.add_argument('--deep-frames', type=int, nargs='+',
                        help='深呼吸的零基关键帧号，按播放顺序。省略时取吸气五成、吸气到顶、呼气剩七成、呼气剩两成五四张')
    parser.add_argument('--mix', type=float, nargs=2, default=[.1, .3], metavar=('DEEP', 'MID'),
                        help='每次呼吸是深呼吸、中等幅度的概率，其余为浅呼吸。默认 0.1 0.3')
    parser.add_argument('--mid-amount', type=float, default=.5, help='中等幅度走到吸气帧的几成，默认 0.5')
    args = parser.parse_args()
    if min(args.mix) < 0 or sum(args.mix) > 1:
        parser.error('--mix 的两个概率都不能为负，相加不超过 1')
    try:
        attach(args.atlas.resolve(), args.video, args.output, args)
    except (KeyError, IndexError, OSError, TypeError, ValueError, cv2.error) as error:
        parser.exit(2, f'attach_idle: {error}\n')
    print(f'Workbench: {args.output / "index.html"}')


if __name__ == '__main__':
    main()
