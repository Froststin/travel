"""產生「旅遊｜投資｜記帳」三分頁圖文選單的圖（每張 2500×1686）。

執行：python tools/make_invest_menu.py <版本>（需要 Pillow）
  - macOS：蘋方＋Apple Color Emoji
  - Windows：微軟正黑體＋Segoe UI Emoji
改了圖要把 gas/Invest.gs 的 INVEST_MENU_VERSION 改成同一個版本，檔名跟著換。
"""

import glob
import os
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

W, H, TAB_H = 2500, 1686, 250
VERSION = sys.argv[1] if len(sys.argv) > 1 else "1"
OUT = Path(__file__).resolve().parent.parent / "gas"

PINGFANG = (glob.glob("/System/Library/AssetsV2/com_apple_MobileAsset_Font*/*/AssetData/PingFang.ttc")
            + glob.glob("/System/Library/Fonts/**/PingFang.ttc", recursive=True))
WIN_FONTS = os.path.join(os.environ.get("WINDIR", "C:/Windows"), "Fonts")
APPLE_EMOJI = "/System/Library/Fonts/Apple Color Emoji.ttc"
EMOJI = APPLE_EMOJI if os.path.exists(APPLE_EMOJI) else os.path.join(WIN_FONTS, "seguiemj.ttf")


def font(size, weight="Semibold"):
    if PINGFANG:
        index = {"Regular": 2, "Medium": 6, "Semibold": 10, "Light": 14}[weight]  # PingFang TC
        return ImageFont.truetype(PINGFANG[0], size, index=index)
    bold = weight in ("Semibold", "Medium")
    return ImageFont.truetype(os.path.join(WIN_FONTS, "msjhbd.ttc" if bold else "msjh.ttc"), size)


def emoji(char, size):
    """Apple Color Emoji 只有固定幾種點陣大小：先用 160 畫，再縮放到需要的大小（Segoe 也照做，結果一致）。"""
    f = ImageFont.truetype(EMOJI, 160)
    char = char.replace("️", "")  # Segoe 會把變體符號當成另一個字，置中時整個圖示偏掉
    tile = Image.new("RGBA", (200, 200), (0, 0, 0, 0))
    ImageDraw.Draw(tile).text((100, 100), char, font=f, embedded_color=True, anchor="mm")
    return tile.resize((size, size), Image.LANCZOS)


def draw_cell(img, box, colors, icon, title, subtitle):
    x0, y0, x1, y1 = box
    d = ImageDraw.Draw(img)
    d.rectangle(box, fill=colors["cell"])
    d.rectangle(box, outline=colors["line"], width=6)
    cx, h = (x0 + x1) // 2, y1 - y0
    size = 250
    pic = emoji(icon, size)
    img.paste(pic, (cx - size // 2, y0 + int(h * 0.11)), pic)
    title_font = font(112 if len(title) <= 4 else 96)
    d.text((cx, y0 + int(h * 0.62)), title, font=title_font, fill="#FFFFFF", anchor="mm")
    d.text((cx, y0 + int(h * 0.82)), subtitle, font=font(50, "Regular"), fill=colors["sub"], anchor="mm")


TABS = [("travel", "🧭  旅遊"), ("invest", "📈  投資"), ("ledger", "💰  記帳")]  # 順序要跟 gas/Invest.gs 的 INVEST_MENU_ALIAS 一致


def draw_tabs(img, active, palettes):
    d = ImageDraw.Draw(img)
    for i, (key, label) in enumerate(TABS):
        x0, x1 = round(i * W / len(TABS)), round((i + 1) * W / len(TABS))
        on = key == active
        pal = palettes[key]
        d.rectangle((x0, 0, x1, TAB_H), fill=pal["tab_on"] if on else pal["tab_off"])
        icon, text = label.split("  ")
        pic = emoji(icon, 110)
        f = font(96 if on else 84, "Semibold" if on else "Regular")
        tw = d.textlength(text, font=f)
        start = (x0 + x1) // 2 - int(tw + 140) // 2
        if not on:
            pic.putalpha(pic.getchannel("A").point(lambda a: int(a * 0.55)))
        img.paste(pic, (start, TAB_H // 2 - 58), pic)
        d.text((start + 140, TAB_H // 2 - 6), text, font=f, fill="#FFFFFF" if on else "#B8C4C9", anchor="lm")
        if on:
            d.rectangle((x0 + 60, TAB_H - 16, x1 - 60, TAB_H), fill="#FFD54A")


PALETTES = {
    "travel": {"tab_on": "#17877B", "tab_off": "#0B4F49", "cells": ["#127268", "#17877B"], "line": "#0E5F57", "sub": "#CDEBE6"},
    "invest": {"tab_on": "#2A5C99", "tab_off": "#16324F", "cells": ["#1F4675", "#2A5C99"], "line": "#173A5E", "sub": "#CFE0F5"},
    "ledger": {"tab_on": "#B4562E", "tab_off": "#5C2C17", "cells": ["#9A4826", "#B4562E"], "line": "#7A3A1E", "sub": "#F6DCCD"},
}

TRAVEL = [  # 上排 3 格、下排 4 格（跟原本的旅遊選單一樣）
    [("📆", "今天", "今天的行程"), ("🗓️", "明天", "明天的行程"), ("🧳", "所有旅程", "旅程列表")],
    [("📒", "旅遊日誌", "查看今天的紀錄"), ("🌐", "開啟網站", "編輯完整行程"), ("📤", "匯出備份", "PDF 與網站連結"), ("💡", "使用說明", "可以怎麼問")],
]
INVEST = [  # 上排 3 格、下排 4 格（順序要跟 gas/Invest.gs 的 INVEST_MENU 一致）
    [("📂", "持股損益", "每檔收益率"), ("📝", "交易紀錄", "已實現損益"), ("📈", "報酬率", "每日損益")],
    [("🎯", "準確率", "模型勝率"), ("🔧", "模型參數", "參數與調整紀錄"), ("📊", "今日選股", "台股推薦"), ("🪙", "虛擬貨幣", "幣種推薦")],
]
LEDGER = [  # 上排 3 格、下排 4 格（順序要跟 gas/Ledger.gs 的 ledgerMenuActions_ 一致）
    [("📅", "每日記帳", "依日期記一筆"), ("💳", "待繳款", "信用卡帳單"), ("🔮", "預計收支", "未來餘額預估")],
    [("🏦", "帳戶", "餘額與明細"), ("📊", "月報", "分類統計"), ("📲", "加到桌面", "iPhone 主畫面"), ("💡", "記帳說明", "可以怎麼用")],
]


def make(name, rows):
    pal = PALETTES[name]
    img = Image.new("RGB", (W, H), pal["line"])
    draw_tabs(img, name, PALETTES)
    row_h = (H - TAB_H) // len(rows)
    for r, cells in enumerate(rows):
        for c, (icon, title, subtitle) in enumerate(cells):
            x0, x1 = round(c * W / len(cells)), round((c + 1) * W / len(cells))
            colors = {"cell": pal["cells"][(r + c) % 2], "line": pal["line"], "sub": pal["sub"]}
            draw_cell(img, (x0, TAB_H + r * row_h, x1, TAB_H + (r + 1) * row_h), colors, icon, title, subtitle)
    path = OUT / f"investmenu-{name}-v{VERSION}.png"
    img.save(path, optimize=True)
    print(path.name, f"{path.stat().st_size / 1024:.0f} KB")


make("travel", TRAVEL)
make("invest", INVEST)
make("ledger", LEDGER)
