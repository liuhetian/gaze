"""gaze-web 的抽帧脚本：在浏览器里由 Pyodide 运行。

把视频的每一帧按 pack_atlas 同样的去边和缩放输出成 JPEG，选帧界面上看到的画面和归一化坐标就是打包后的画面和坐标。
帧号是 cv2 顺序读取的零基序号，与 plan.json 一致。环转视频另算动作量曲线和预填的选帧。

用法：studio_frames.py VIDEO OUTPUT [--clean] [--reference FRONT.png] [--height 720]
"""
import argparse
import json
import math
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

from pack_atlas import bar_mode, content_box, remove_bars, resize, sample_frames

SMALL_WIDTH = 320
DEFAULT_EYE = (.5, .33)
ORDER = ('up', 'up-right', 'right', 'down-right', 'down', 'down-left', 'left', 'up-left')


def head_area(shape, eye=DEFAULT_EYE):
    height, width = shape
    x, y = eye[0] * width, eye[1] * height
    return np.s_[max(0, round(y - .225 * height)):round(y + .15 * height),
                 max(0, round(x - .156 * width)):round(x + .156 * width)]


def motion_curve(grays):
    """相邻帧之间头部区域的平均光流幅值，第 0 项为 0。"""
    area = head_area(grays[0].shape)
    curve = [0.0]
    for previous, current in zip(grays, grays[1:]):
        flow = cv2.calcOpticalFlowFarneback(previous, current, None, .5, 3, 15, 3, 5, 1.2, 0)
        curve.append(float(np.linalg.norm(flow[area], axis=2).mean()))
    return curve


def eye_change(grays, reference):
    height, width = grays[0].shape
    w, h = round(.3125 * width), round(.12 * height)
    x, y = round(DEFAULT_EYE[0] * width - w / 2), round(DEFAULT_EYE[1] * height - h / 2)
    base = grays[reference][y:y + h, x:x + w].astype(np.float32)
    return np.array([float(np.abs(g[y:y + h, x:x + w].astype(np.float32) - base).mean()) for g in grays])


def suggest(grays, times, curve):
    """按提示词的节奏预填：找抬头到位、第二次抬头、回到平视停稳三个节拍，两次抬头之间八段等时。

    只是起点，界面上由人逐个核对。返回 {center, main, second_up, rest, notes}。"""
    count = len(curve)
    step = float(np.median(np.diff(times))) if count > 1 else .04
    frames = lambda seconds: max(1, round(seconds / step))
    smooth = np.convolve(np.pad(np.asarray(curve), 2, mode='edge'), np.ones(5) / 5, mode='valid')
    peak = int(np.argmax(smooth))
    quiet = smooth < .1 * smooth[peak]
    run = frames(.16)
    rest = next((i for i in range(peak, count - run) if quiet[i:i + run].all()), None)
    result = {'center': None, 'main': {}, 'second_up': None, 'rest': rest, 'notes': []}
    if rest is None or rest < frames(2.5):
        result['notes'].append('没找到回到平视后的停稳段，请手动选帧')
        return result

    center = min(rest + frames(.32), count - 1)
    change = eye_change(grays, min(rest + 2, count - 1))[rest:]
    baseline = float(np.median(change[:max(3, frames(.3))]))
    blinking = np.flatnonzero(change > max(baseline * 3, baseline + 4))
    if len(blinking):
        result['blink'] = rest + int(blinking[0])
        center = max(rest + 1, min(center, rest + int(blinking[0]) - 3))
    else:
        result['notes'].append('没检测到眨眼，正视帧按停稳后 0.3 秒取')
    result['center'] = int(center)

    def calmest(low, high):
        low, high = max(1, low), min(count - 1, high)
        return low + int(np.argmin(smooth[low:high + 1])) if high > low else None

    up = calmest(frames(.5), frames(1.3))
    second = calmest(rest - frames(1.3), rest - frames(.35))
    if up is None or second is None or second - up < 16:
        result['notes'].append('没找到两次抬头，请手动选主方向')
        return result
    result['main'] = {name: int(round(up + (second - up) * i / 8)) for i, name in enumerate(ORDER)}
    result['second_up'] = int(second)
    result['notes'].append('主方向按两次抬头之间等时预填，请逐个核对')
    return result


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('video', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--clean', action='store_true', help='按 pack_atlas 的规则去掉黑边白边（环转视频）')
    parser.add_argument('--analyze', action='store_true', help='算动作量曲线并预填选帧（环转视频）')
    parser.add_argument('--reference', type=Path, help='平视图，用来判断边条是裁掉还是补边')
    parser.add_argument('--height', type=int, default=720)
    args = parser.parse_args()

    samples = sample_frames(args.video)
    height, width = samples[0].shape[:2]
    box, mode = (0, 0, width, height), 'crop'
    if args.clean:
        box = content_box(samples)
        if args.reference and args.reference.is_file() and box != (0, 0, width, height):
            with Image.open(args.reference) as image:
                original = cv2.cvtColor(np.asarray(image.convert('RGB')), cv2.COLOR_RGB2BGR)
            mode, _ = bar_mode(samples[0], box, original)
        if box != (0, 0, width, height):
            print(f'检测到边条，内容范围 {box}，按 {mode} 处理')
    # 画布按原片画幅取：crop 模式下去边后的画面会被拉回原画幅，与 pack_atlas 一致
    canvas = [round(args.height * width / height / 2) * 2, args.height]
    small = (SMALL_WIDTH, round(SMALL_WIDTH * canvas[1] / canvas[0]))

    folder = args.output / 'frames'
    folder.mkdir(parents=True, exist_ok=True)
    capture = cv2.VideoCapture(str(args.video))
    fps = capture.get(cv2.CAP_PROP_FPS)
    fps = fps if math.isfinite(fps) and fps > 0 else 25
    times, grays = [], []
    try:
        while True:
            ok, frame = capture.read()
            if not ok:
                break
            number = len(times)
            ms = capture.get(cv2.CAP_PROP_POS_MSEC)
            times.append(round(ms / 1000 if math.isfinite(ms) and ms > 0 else number / fps, 4))
            image = resize(remove_bars(frame, box, mode) if args.clean else frame, canvas)
            cv2.imwrite(str(folder / f'{number:04d}.jpg'), image, [cv2.IMWRITE_JPEG_QUALITY, 88])
            if args.analyze:
                grays.append(cv2.cvtColor(cv2.resize(image, small, interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2GRAY))
    finally:
        capture.release()
    if len(times) < 4:
        raise SystemExit('视频至少需要四帧')
    if times[0] > 0:
        times = [round(t - times[0], 4) for t in times]
    print(f'抽出 {len(times)} 帧，画布 {canvas[0]}×{canvas[1]}')

    meta = {'count': len(times), 'times': times, 'fps': round(fps, 3), 'canvas': canvas,
            'source_size': [width, height], 'bars': {'box': list(box), 'mode': mode}}
    if args.analyze:
        print('计算动作量曲线')
        meta['motion'] = [round(v, 4) for v in motion_curve(grays)]
        meta['suggestion'] = suggest(grays, times, meta['motion'])
    (args.output / 'meta.json').write_text(json.dumps(meta))


if __name__ == '__main__':
    main()
