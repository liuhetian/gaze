"""把透明背景的半身像铺到纯色画布上，由代码决定画幅、底色和构图。依赖 Pillow。

人物水平居中，最高点上方留出指定的顶部留白，最宽处占画宽的指定比例，下沿贴齐画布底边。
"""

import argparse
from fractions import Fraction
from pathlib import Path

from PIL import Image, ImageColor

from make_framing import DEFAULT_LONG_EDGE, PRESETS, dimensions, parse_ratio, rgb_color


DEFAULT_BACKGROUND = "#cbcee2"
DEFAULT_TOP = 0.13      # 人物最高点上方的留白，占画高的比例
DEFAULT_WIDTH = 0.60    # 人物最宽处占画宽的比例
SOLID = 32              # 透明度高于这个值才算人物，忽略抠图边缘的淡淡一圈


def canvas_size(ratio, long_edge):
    w, h = ratio.numerator, ratio.denominator
    multiple = long_edge // max(w, h)
    if multiple < 1:
        raise ValueError(f"长边至少需要 {max(w, h)} 像素才能精确表示 {w}:{h}，可用 --size 指定像素尺寸")
    return w * multiple, h * multiple


def figure_box(alpha):
    """人物的外接框，以及按不透明度加权的水平重心。"""
    solid = alpha.point(lambda value: 255 if value > SOLID else 0)
    box = solid.getbbox()
    if box is None:
        raise ValueError("图里没有不透明的内容")
    transparent = 1 - sum(solid.histogram()[1:]) / (alpha.width * alpha.height)
    if alpha.getextrema()[0] > SOLID or transparent < 0.05:
        raise ValueError("这张图没有透明背景。请让生成工具输出透明底，或改走实色背景的做法")
    columns = solid.resize((alpha.width, 1), Image.Resampling.BOX).tobytes()
    weight = sum(columns)
    center = sum((x + 0.5) * value for x, value in enumerate(columns)) / weight
    return box, center, transparent


def compose(source, size, background, top, width, shift):
    canvas_w, canvas_h = size
    with Image.open(source) as opened:
        figure = opened.convert("RGBA")
    box, center, transparent = figure_box(figure.getchannel("A"))
    left, upper, right, lower = box
    box_w, box_h = right - left, lower - upper

    notes = []
    scale = width * canvas_w / box_w
    needed = (1 - top) * canvas_h / box_h          # 让人物下沿够到画布底边所需的最小倍数
    if scale < needed:
        scale = needed
    if scale * box_w / canvas_w > width + 0.01:
        notes.append(f"人物不够长，已放大到下沿贴齐底边，最宽处实际占画宽 {scale * box_w / canvas_w:.0%}")
    if scale * box_w > canvas_w:
        notes.append("人物比画布宽，两侧会被裁掉。可以调小 --width，或换一张下沿更低的半身像")
    if scale > 1.05:
        notes.append(f"原图被放大了 {scale:.2f} 倍，画面会偏软。可以生成更大的原图，或减小画布")

    # 带透明度的图直接缩放会在边缘带出原背景的颜色，先转成预乘再缩放。
    target = (max(1, round(figure.width * scale)), max(1, round(figure.height * scale)))
    resized = figure.convert("RGBa").resize(target, Image.Resampling.LANCZOS).convert("RGBA")

    x = round(canvas_w / 2 - center * scale + shift * canvas_w)
    y = round(top * canvas_h - upper * scale)
    canvas = Image.new("RGBA", size, ImageColor.getrgb(background) + (255,))
    canvas.alpha_composite(resized, dest=(max(x, 0), max(y, 0)),
                           source=(max(-x, 0), max(-y, 0)))
    kept = min(1.0, (canvas_h - top * canvas_h) / (box_h * scale))
    report = {
        "画布": f"{canvas_w}×{canvas_h}",
        "底色": background,
        "顶部留白": f"{top:.0%}",
        "最宽处占画宽": f"{scale * box_w / canvas_w:.0%}",
        "保留的人物高度": f"{kept:.0%}",
        "原图透明区域": f"{transparent:.0%}",
    }
    return canvas.convert("RGB"), report, notes


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("source", type=Path, help="透明背景的半身像 PNG")
    parser.add_argument("-o", "--output", type=Path, help="输出 PNG，默认在原图旁边生成 <原名>-composed.png")
    parser.add_argument("--ratio", help="宽:高，默认 4:3。常用：" + "、".join(PRESETS))
    size_args = parser.add_mutually_exclusive_group()
    size_args.add_argument("--long-edge", type=int, help=f"长边像素上限，默认 {DEFAULT_LONG_EDGE}")
    size_args.add_argument("--size", help="精确像素尺寸，例如 1440x1080，可独立决定画幅")
    parser.add_argument("--background", default=DEFAULT_BACKGROUND, help=f"底色，默认 {DEFAULT_BACKGROUND}")
    parser.add_argument("--top", type=float, default=DEFAULT_TOP,
                        help=f"人物最高点上方的留白，占画高的比例，默认 {DEFAULT_TOP}")
    parser.add_argument("--width", type=float, default=DEFAULT_WIDTH,
                        help=f"人物最宽处占画宽的比例，默认 {DEFAULT_WIDTH}")
    parser.add_argument("--shift-x", type=float, default=0,
                        help="水平微调，占画宽的比例，正数向右。人物重心不在脸的中线上时使用")
    args = parser.parse_args()
    try:
        if not 0 <= args.top < 0.9 or not 0 < args.width <= 1:
            raise ValueError("--top 需在 0 到 0.9 之间，--width 需在 0 到 1 之间")
        if args.size is not None:
            size = dimensions(args.size)
            if args.ratio is not None and parse_ratio(args.ratio) != Fraction(*size):
                raise ValueError("--ratio 与 --size 的宽高比不一致")
        else:
            size = canvas_size(parse_ratio(args.ratio or PRESETS[0]), args.long_edge or DEFAULT_LONG_EDGE)
        image, report, notes = compose(args.source, size, rgb_color(args.background),
                                       args.top, args.width, args.shift_x)
        output = args.output or args.source.with_name(args.source.stem + "-composed.png")
        output.parent.mkdir(parents=True, exist_ok=True)
        image.save(output)
    except (ValueError, OSError) as error:
        parser.exit(2, f"compose_bust: {error}\n")
    print(output.resolve())
    print("  ".join(f"{key} {value}" for key, value in report.items()))
    for note in notes:
        print("注意：" + note)


if __name__ == "__main__":
    main()
