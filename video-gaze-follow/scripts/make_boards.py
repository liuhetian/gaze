"""清理姿态 PNG 的窄黑边，拼出同画幅的回正视频首尾图。"""

import argparse
from pathlib import Path

from PIL import Image, ImageStat


COMPASS = ("up-left", "up", "up-right", "left", "center", "right", "down-left", "down", "down-right")


def black_edge_width(luminance):
    width, height = luminance.size
    if width < 5:
        return 0

    # Ignore corners, where a perpendicular border could contaminate the sample.
    top = height // 20
    bottom = height - top
    edge = luminance.crop((0, top, 1, bottom))
    if sum(edge.histogram()[:40]) < 0.85 * edge.height:
        return 0

    limit = min(32, max(3, width // 40), width - 2)
    interior = luminance.crop((limit, top, min(2 * limit, width), bottom))
    background = ImageStat.Stat(interior).median[0]
    if background < ImageStat.Stat(edge).median[0] + 48:
        return 0

    # Include dim pixels from resampling the black bar, up to the first stable clean column.
    threshold = background - max(10, background // 10)
    consecutive = 0
    for x in range(1, limit + 2):
        column = luminance.crop((x, top, x + 1, bottom))
        if ImageStat.Stat(column).median[0] >= threshold:
            consecutive += 1
            if consecutive == 2:
                return x - 1
        else:
            consecutive = 0
    return 0


def remove_edge_bars(image):
    for _ in range(4):
        margin = black_edge_width(image.convert("L"))
        if margin:
            # Extend adjacent pixels in place so every pose keeps its original geometry.
            clean = image.crop((margin, 0, margin + 1, image.height))
            image.paste(clean.resize((margin, image.height), Image.Resampling.NEAREST), (0, 0))
        image = image.transpose(Image.Transpose.ROTATE_90)
    return image


def make_boards(poses, output, tile_width=480):
    if tile_width < 1:
        raise ValueError("单格宽度必须大于零")
    with Image.open(poses / "center.png") as center:
        size = center.size
    tile_height = max(1, round(tile_width * size[1] / size[0]))
    tiles = {}
    for direction in COMPASS:
        with Image.open(poses / f"{direction}.png") as pose:
            if pose.size != size:
                raise ValueError(f"{direction} 与正视帧的画幅不同")
            cleaned = remove_edge_bars(pose.convert("RGB"))
            tiles[direction] = cleaned.resize((tile_width, tile_height), Image.Resampling.LANCZOS)

    board_size = (tile_width * 3, tile_height * 3)
    output.mkdir(parents=True, exist_ok=False)
    for name, order in (("回正首图", COMPASS), ("回正尾图", ("center",) * 9)):
        board = Image.new("RGB", board_size)
        for i, direction in enumerate(order):
            x = (i % 3) * tile_width
            y = (i // 3) * tile_height
            board.paste(tiles[direction], (x, y))
        board.save(output / f"{name}.png")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("poses", type=Path, help="含 center.png 和八张方向 PNG 的目录")
    parser.add_argument("output", type=Path, help="新建的输出目录")
    args = parser.parse_args()
    make_boards(args.poses, args.output)
