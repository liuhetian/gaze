#!/usr/bin/env python3
"""Write numbered contact sheets and presentation timestamps for a video."""

import argparse
import json
import math
import subprocess
from pathlib import Path

import cv2
from PIL import Image, ImageDraw


def probe(path):
    result = subprocess.run([
        'ffprobe', '-v', 'error', '-select_streams', 'v:0',
        '-show_entries', 'stream=width,height:frame=best_effort_timestamp_time',
        '-of', 'json', str(path),
    ], check=True, capture_output=True, text=True)
    info = json.loads(result.stdout)
    stream = info['streams'][0]
    times = [float(frame['best_effort_timestamp_time']) for frame in info['frames']]
    if not times or any(a >= b for a, b in zip(times, times[1:])):
        raise ValueError('Expected a video with strictly increasing presentation timestamps')
    return stream['width'], stream['height'], times[0], [round(t - times[0], 6) for t in times]


def sample_indices(times, interval):
    if len(times) == 1 or interval <= min(b - a for a, b in zip(times, times[1:])):
        return list(range(len(times)))
    closest = {}
    for i, time in enumerate(times):
        sample = time / interval
        bucket = round(sample)
        distance = abs(sample - bucket)
        if bucket not in closest or distance < closest[bucket][0]:
            closest[bucket] = (distance, i)
    return sorted({0, len(times) - 1, *(i for _, i in closest.values())})


def write_sheets(capture, marks, times, crop, output):
    x, y, w, h = crop
    columns = 6
    inset = 16
    cell_w = 220
    image_h = max(1, round(cell_w * h / w))
    cell_h = image_h + inset
    page_size = columns * 6
    position = 0
    for frame_number in range(marks[-1] + 1):
        if not capture.grab():
            raise ValueError(f'Cannot decode source frame {frame_number}')
        if frame_number != marks[position]:
            continue
        ok, frame = capture.retrieve()
        if not ok:
            raise ValueError(f'Cannot read source frame {frame_number}')
        slot = position % page_size
        if slot == 0:
            count = min(page_size, len(marks) - position)
            rows = (count + columns - 1) // columns
            sheet = Image.new('RGB', (columns * cell_w, rows * cell_h), '#f6f4f2')
            labels = ImageDraw.Draw(sheet)
        left, top = slot % columns * cell_w, slot // columns * cell_h
        area = frame[y:y + h, x:x + w]
        img = Image.fromarray(cv2.cvtColor(area, cv2.COLOR_BGR2RGB))
        sheet.paste(img.resize((cell_w, image_h), Image.Resampling.LANCZOS), (left, top))
        labels.text((left + 4, top + image_h + 1), f'{frame_number}  {times[frame_number]:.3f}s', fill='#201d1c')
        position += 1
        if position % page_size == 0 or position == len(marks):
            sheet.save(output / f'contact-{(position - 1) // page_size + 1:02d}.jpg', quality=93)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('video', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--interval', type=float, default=.17, help='Spacing in seconds for initial review')
    parser.add_argument('--frames', type=int, nargs='+', help='Review these exact zero-based source frames instead')
    parser.add_argument('--crop', type=int, nargs=4, metavar=('X', 'Y', 'W', 'H'))
    args = parser.parse_args()
    if not math.isfinite(args.interval) or args.interval <= 0:
        parser.error('--interval must be a finite positive number')
    w, h, source_start, times = probe(args.video)
    capture = cv2.VideoCapture(str(args.video))
    try:
        if not capture.isOpened():
            raise ValueError(f'Cannot open {args.video}')
        width = int(capture.get(cv2.CAP_PROP_FRAME_WIDTH)) or w
        height = int(capture.get(cv2.CAP_PROP_FRAME_HEIGHT)) or h
        crop = args.crop or (0, 0, width, height)
        x, y, cw, ch = crop
        if x < 0 or y < 0 or cw <= 0 or ch <= 0 or x + cw > width or y + ch > height:
            raise ValueError('Crop extends outside the decoded frame')
        marks = sorted(set(args.frames)) if args.frames else sample_indices(times, args.interval)
        if marks[0] < 0 or marks[-1] >= len(times):
            raise ValueError('A requested frame is outside the video')
        args.output.mkdir(parents=True, exist_ok=True)
        write_sheets(capture, marks, times, crop, args.output)
        metadata = {
            'width': width, 'height': height, 'source_start_time': source_start,
            'timestamps': times, 'selected': marks,
        }
        (args.output / 'frames.json').write_text(json.dumps(metadata, indent=2) + '\n')
        print(f'{len(marks)} samples from {len(times)} source frames in {args.output}')
    finally:
        capture.release()


if __name__ == '__main__':
    main()
