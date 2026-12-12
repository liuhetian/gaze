"""按画幅、尺寸和配色，导出一张 RGB 真彩色半身构图 PNG。依赖 Pillow。"""

import argparse
import math
import re
from fractions import Fraction
from pathlib import Path
from tempfile import TemporaryDirectory

from PIL import Image, ImageColor, ImageDraw


PRESETS = ("4:3", "3:4", "16:9", "9:16", "1:1", "3:2", "2:3", "4:5", "5:4", "21:9")
DEFAULT_LONG_EDGE = 1440
COLOR_OPTIONS = {
    "background": ("背景", "#cbcee2"),
    "face": ("脸部", "#c7bfc4"),
    "neck": ("颈肩", "#b7afb7"),
    "hair": ("头发与刘海", "#898693"),
    "clothing": ("衣服", "#777786"),
}
# 原稿坐标。两个数表示直线终点，四个数表示二次贝塞尔曲线的控制点和终点。
SHAPES = (
    ("neck", (
        (215, 191), (218, 213, 212, 225), (206, 238, 174, 242),
        (151, 243, 142, 249), (124, 261, 119, 287), (111, 306),
        (96, 317, 94, 338), (93, 350, 99, 360), (381, 360),
        (389, 347, 385, 331), (382, 318, 367, 305), (359, 282),
        (352, 258, 338, 249), (328, 243, 306, 242), (274, 238, 268, 225),
        (262, 214, 265, 191),
    )),
    ("clothing", (
        (121, 286), (150, 293, 171, 303), (207, 312, 240, 334),
        (273, 312, 309, 303), (331, 292, 359, 286), (365, 303),
        (381, 316, 385, 330), (390, 347, 381, 360), (99, 360),
        (91, 346, 95, 330), (98, 317, 113, 303),
    )),
    ("hair", (
        (166, 155), (166, 118, 187, 96), (205, 76, 238, 76),
        (269, 75, 290, 97), (309, 114, 313, 147), (322, 178, 308, 200),
        (302, 209, 288, 214), (295, 207, 294, 199), (282, 213, 267, 218),
        (267, 202, 259, 196), (219, 196), (213, 205, 214, 218),
        (199, 214, 189, 204), (188, 212, 193, 216), (172, 208, 167, 193),
        (162, 179, 166, 155),
    )),
    ("face", (
        (194, 146), (197, 112, 218, 104), (241, 95, 262, 104),
        (281, 114, 286, 145), (282, 169), (278, 189, 262, 203),
        (249, 215, 241, 215), (230, 215, 216, 204), (201, 191, 197, 173),
    )),
    ("hair", (
        (182, 158), (179, 121, 197, 102), (215, 82, 240, 82),
        (271, 81, 288, 108), (300, 128, 296, 163), (284, 151, 272, 137),
        (253, 115, 240, 111), (220, 116, 208, 132), (196, 151, 182, 158),
    )),
)


def choose_ratio():
    print("画幅  " + "   ".join(f"{i}. {value}" for i, value in enumerate(PRESETS, 1)))
    answer = input("输入编号或宽:高，回车使用 4:3 > ").strip()
    choices = {str(i): value for i, value in enumerate(PRESETS, 1)}
    return choices.get(answer, answer or PRESETS[0])


def dimensions(value):
    match = re.fullmatch(r"\s*(\d+)\s*[:：∶/xX×]\s*(\d+)\s*", value)
    if not match:
        raise ValueError("请使用 宽:高 或 宽x高，例如 3:4 或 1080x1440")
    width, height = map(int, match.groups())
    if min(width, height) < 1:
        raise ValueError("宽和高都必须大于零")
    return width, height


def parse_ratio(value):
    return Fraction(*dimensions(value))


def rgb_color(text):
    try:
        channels = ImageColor.getrgb(text.strip())
    except ValueError:
        raise ValueError(f"无效颜色 {text!r}，可使用 #RRGGBB 或英文颜色名") from None
    if len(channels) != 3:
        raise ValueError("请使用不含透明度的 RGB 颜色")
    return "#" + "".join(f"{channel:02x}" for channel in channels)


def ask_optional(prompt):
    try:
        return input(prompt).strip()
    except EOFError:
        return ""


def export(ratio, directory, long_edge=DEFAULT_LONG_EDGE, colors=None):
    w, h = ratio.numerator, ratio.denominator
    if long_edge <= 0:
        raise ValueError("长边像素上限必须大于零")
    multiple = long_edge // max(w, h)
    if multiple < 1:
        raise ValueError(f"长边至少需要 {max(w, h)} 像素才能精确表示 {w}:{h}，可用 --size 指定像素尺寸")
    width, height = w * multiple, h * multiple
    if Image.MAX_IMAGE_PIXELS and width * height > Image.MAX_IMAGE_PIXELS:
        raise ValueError("输出超过 Pillow 的默认像素预算，请减小尺寸")
    palette = {key: default for key, (_, default) in COLOR_OPTIONS.items()}
    palette.update({key: rgb_color(value) for key, value in (colors or {}).items()})
    background = palette["background"]
    # 先保留原图的胸下裁切和人物比例，再为窄画幅的两侧肩袖留边。
    view_width = max(360 * w / h, 300 / 0.90)
    view_height = view_width * h / w
    left, top = 240 - view_width / 2, 360 - view_height
    # 大图减少超采样倍数，控制抗锯齿临时画布的内存开销。
    aa = max(1, min(4, math.isqrt(36_000_000 // (width * height))))
    raster = Image.new("RGB", (width * aa, height * aa), background)
    draw = ImageDraw.Draw(raster)
    scale = width * aa / view_width
    for role, outline in SHAPES:
        color = palette[role]
        x, y = outline[0]
        polygon = [(x, y)]
        for segment in outline[1:]:
            end_x, end_y = segment[-2:]
            if len(segment) == 2:
                polygon.append((end_x, end_y))
            else:
                cx, cy = segment[:2]
                for step in range(1, 33):
                    t = step / 32
                    u = 1 - t
                    polygon.append((u*u*x + 2*u*t*cx + t*t*end_x, u*u*y + 2*u*t*cy + t*t*end_y))
            x, y = end_x, end_y
        draw.polygon([(round((x-left)*scale), round((y-top)*scale)) for x, y in polygon], fill=color)
    image = raster.resize((width, height), Image.Resampling.LANCZOS) if aa > 1 else raster
    directory.mkdir(parents=True, exist_ok=True)
    output = directory / f"bust-framing-{w}x{h}.png"
    with TemporaryDirectory(dir=directory) as staging:
        bitmap = Path(staging) / output.name
        image.save(bitmap)
        bitmap.replace(output)
    print(output.resolve())



def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--ratio", help="宽:高。常用：" + "、".join(PRESETS) + "，也支持自定义比例")
    size_args = parser.add_mutually_exclusive_group()
    size_args.add_argument("--long-edge", type=int, help=f"长边像素上限，默认 {DEFAULT_LONG_EDGE}，按比例取整数尺寸")
    size_args.add_argument("--size", help="精确像素尺寸，例如 1080x1440，可独立决定画幅")
    for key, (label, default) in COLOR_OPTIONS.items():
        parser.add_argument("--" + key, metavar="COLOR", help=f"{label}颜色，默认 {default}，支持 #RGB、#RRGGBB 和英文颜色名")
    parser.add_argument("-o", "--output", type=Path, default=Path.cwd(), help="输出目录，默认当前目录")
    args = parser.parse_args()
    try:
        colors = {key: getattr(args, key) for key in COLOR_OPTIONS if getattr(args, key) is not None}
        interactive = args.ratio is None and args.size is None and args.long_edge is None and not colors
        long_edge = args.long_edge
        if args.size is not None:
            width, height = dimensions(args.size)
            ratio = Fraction(width, height)
            if args.ratio is not None and parse_ratio(args.ratio) != ratio:
                raise ValueError("--ratio 与 --size 的宽高比不一致")
            long_edge = max(width, height)
        else:
            ratio_text = choose_ratio() if interactive else args.ratio or PRESETS[0]
            ratio = parse_ratio(ratio_text)
        if interactive and long_edge is None:
            answer = ask_optional(f"长边像素上限，回车使用 {DEFAULT_LONG_EDGE} > ")
            if answer:
                long_edge = int(answer)
        if interactive and not colors and ask_optional("自定义配色？[y/N] > ").lower() in ("y", "yes", "是"):
            for key, (label, default) in COLOR_OPTIONS.items():
                answer = ask_optional(f"{label}颜色，回车使用 {default} > ")
                if answer:
                    colors[key] = answer
        export(ratio, args.output, DEFAULT_LONG_EDGE if long_edge is None else long_edge, colors)
    except EOFError:
        parser.exit(2, "请通过 --ratio 指定比例，例如 --ratio 4:3\n")
    except (ValueError, OSError) as error:
        parser.exit(2, f"{error}\n")


if __name__ == "__main__":
    main()
