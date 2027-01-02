#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Кинетика 1.35 (бывш. Winch Control) — пульт для DMX-лебёдок (EastSun ES-L32 и другие) по Art-Net.

Запуск:
    python winch_control.py            — откроется пульт в браузере
    python winch_control.py --lan      — плюс доступ с планшета/телефона в той же сети
    python winch_control.py --port 9000 --no-browser

Нужен только Python 3.8+ (сторонние библиотеки не нужны).
Шоу (патч, пресеты, группы, последовательности) сохраняется в winch_show.json рядом с программой.
"""
import argparse, base64, json, math, os, random, socket, struct, subprocess, sys, threading, time, traceback, webbrowser
import urllib.request
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler

VERSION = '1.35'
EXE_DIR = os.path.dirname(os.path.abspath(sys.executable if getattr(sys, 'frozen', False) else __file__))


def _win_documents():
    try:
        import ctypes
        buf = ctypes.create_unicode_buffer(260)
        if ctypes.windll.shell32.SHGetFolderPathW(None, 5, None, 0, buf) == 0 and buf.value:
            return buf.value
    except Exception:
        pass
    return os.path.join(os.path.expanduser('~'), 'Documents')


def _data_dir():
    """Папка данных установленной программы: «Документы\\Кинетика». В 1.14–1.15 это была «Документы\\Winch Control» —
    при первом запуске она переименовывается, а пути к шоу в настройках поправляются."""
    docs = _win_documents()
    new, old = os.path.join(docs, 'Кинетика'), os.path.join(docs, 'Winch Control')
    if os.path.isdir(old) and not os.path.exists(new):
        try:
            os.rename(old, new)
        except OSError:
            return old
        try:
            cf = os.path.join(new, 'winch_app.json')
            with open(cf, 'r', encoding='utf-8') as f:
                txt = f.read()
            js = lambda p: json.dumps(p, ensure_ascii=False)[1:-1]   # как в app_save: кириллица в пути как есть
            txt = txt.replace(js(old), js(new))
            with open(cf, 'w', encoding='utf-8') as f:
                f.write(txt)
        except Exception:
            pass
    return new


# Установленная программа (Windows, exe) хранит шоу в «Документы\Кинетика» (до 1.16 — «Winch Control»),
# потому что в Program Files писать нельзя. Из исходников и с файлом portable.txt рядом с exe — как раньше, рядом с программой.
INSTALLED = getattr(sys, 'frozen', False) and sys.platform == 'win32' and not os.path.exists(os.path.join(EXE_DIR, 'portable.txt'))
BASE_DIR = _data_dir() if INSTALLED else EXE_DIR
UI_PROFILE_DIR = (os.path.join(os.environ.get('LOCALAPPDATA') or os.path.expanduser('~'), 'Kinetika', 'ui')
                  if INSTALLED else os.path.join(BASE_DIR, '.winch_ui'))
os.makedirs(BASE_DIR, exist_ok=True)
SHOW_FILE = os.path.join(BASE_DIR, 'winch_show.json')      # старый формат (до 1.05) — переносится в Shows
SHOWS_DIR = os.path.join(BASE_DIR, 'Shows')
APP_FILE = os.path.join(BASE_DIR, 'winch_app.json')

# Встроенная библиотека приборов. Роли каналов:
#   safety  — вкл/выкл мотора (on/off)      pos_hi / pos_lo — позиция 16 бит (грубо / fine)
#   pos8    — позиция 8 бит                 speed — скорость (fast = значение при 100%, slow — при минимуме)
#   reset   — сброс (val при сбросе, idle в покое)   fixed — постоянное значение (val)
BUILTIN_FIXTURES = [
    {'id': 'eastsun-es-l32-5ch', 'maker': 'EastSun', 'model': 'ES-L32', 'mode': '5CH · 16 бит', 'builtin': True, 'ch': [
        {'name': 'Safety', 'role': 'safety', 'on': 130, 'off': 0},
        {'name': 'Мотор', 'role': 'pos_hi'}, {'name': 'Мотор fine', 'role': 'pos_lo'},
        {'name': 'Скорость', 'role': 'speed', 'fast': 1, 'slow': 255},
        {'name': 'Reset', 'role': 'reset', 'val': 248, 'idle': 0, 'hold': 5, 'arm': True}]},
    {'id': 'eastsun-es-l32-4ch', 'maker': 'EastSun', 'model': 'ES-L32', 'mode': '4CH · 8 бит', 'builtin': True, 'ch': [
        {'name': 'Safety', 'role': 'safety', 'on': 130, 'off': 0},
        {'name': 'Мотор', 'role': 'pos8'},
        {'name': 'Скорость', 'role': 'speed', 'fast': 1, 'slow': 255},
        {'name': 'Reset', 'role': 'reset', 'val': 248, 'idle': 0, 'hold': 5, 'arm': True}]},
    # VDF, режим A. CH3 «Brake & speed»: 0 — тормоз, 1…255 — скорость от медленной к быстрой.
    # Позиция: 0 — верх, 255 — низ (как у EastSun).
    # VDF Kinetic H2, 4 канала — с 1.28 та же раскладка, что у T5F, без наклона (по пользователю):
    # 1-2 подъём 16 бит (0 — верх), 3 тормоз и скорость (0 — тормоз), 4 скорость и Reset: быстро 77, средне 153,
    # медленно 230, при выкл. моторах 0, Reset 252 на 8 с.
    {'id': 'vdf-kinetic-h2', 'maker': 'VDF', 'model': 'Kinetic H2', 'mode': '4CH · 16 бит', 'builtin': True, 'ch': [
        {'name': 'Подъём', 'role': 'pos_hi'}, {'name': 'Подъём fine', 'role': 'pos_lo'},
        {'name': 'Тормоз и скорость', 'role': 'speed', 'fast': 255, 'slow': 1, 'brake': 0},
        {'name': 'Скорость и Reset', 'role': 'mode', 'opts': [['Медленно', 230], ['Средне', 153], ['Быстро', 77]],
         'def': 1, 'off': 0, 'reset': 252, 'hold': 8}]},
    # VDF T5F (до 1.20 называлась «VDF Лебёдка с наклоном»), режим A. CH4 «Speed & Reset» — только точные значения: 77 медленно (25 см/с), 153 средне (40),
    # 230 быстро (70), любое другое — тормоз; 252 держать 8 с — сброс. CH5 наклон: 0–5 ровно, 6–130 влево, 131–255 вправо.
    # VDF Kinetic T5F — одна лебёдка, два барабана на перекладине 1 м; наклон = разница высот концов, его скорость
    # задают те же CH3 (скорость) и CH4 (режим). Проверено на лебёдке: CH5 128 — ровно, 1 — влево до упора, 255 — вправо
    # до упора (даташит писал 0–5 / 6–130 / 131–255 — на деле не так); CH4: 77 — быстро, 153 — средне, 230 — медленно.
    # весь ход DMX 0–65535 = 11,28 м: замер пользователя — при ходе 12 м «1 м» дал 94 см → 12 × 0,94 (1 м ≈ CH1 22,7)
    {'id': 'vdf-a5', 'maker': 'VDF', 'model': 'T5F', 'mode': 'A · 5CH · 16 бит', 'builtin': True, 'travel': 11.28, 'vmax': 40, 'hang': 12, 'ch': [
        {'name': 'Подъём', 'role': 'pos_hi'}, {'name': 'Подъём fine', 'role': 'pos_lo'},
        {'name': 'Тормоз и скорость', 'role': 'speed', 'fast': 255, 'slow': 1, 'brake': 0},
        {'name': 'Скорость и Reset', 'role': 'mode', 'opts': [['Медленно', 230], ['Средне', 153], ['Быстро', 77]],
         'def': 1, 'off': 0, 'reset': 252, 'hold': 8, 'kick': True},
        {'name': 'Наклон', 'role': 'tilt', 'level': 128, 'lmin': 128, 'lmax': 1, 'rmin': 128, 'rmax': 255, 'deg': 25}]},
    # Gerriets RollUp (рулонный подъём), 6 каналов-команд по инструкции: 1 подъём, 2 спуск, 3 скорость,
    # 4-6 — в позицию 1/2/3 (позиции записаны на блоке управления RollUp).
    {'id': 'gerriets-rollup', 'maker': 'Gerriets', 'model': 'RollUp', 'mode': '6CH · команды', 'builtin': True, 'ch': [
        {'name': 'Подъём', 'role': 'cmd_up', 'on': 255, 'off': 0}, {'name': 'Спуск', 'role': 'cmd_down', 'on': 255, 'off': 0},
        {'name': 'Скорость', 'role': 'speed', 'fast': 255, 'slow': 0},
        {'name': 'Позиция 1', 'role': 'cmd_p1', 'on': 255, 'off': 0}, {'name': 'Позиция 2', 'role': 'cmd_p2', 'on': 255, 'off': 0},
        {'name': 'Позиция 3', 'role': 'cmd_p3', 'on': 255, 'off': 0}]},
]
BUILTIN_IDS = {f['id'] for f in BUILTIN_FIXTURES}
# Убраны из встроенных в 1.14. Если старое шоу их использует — описание переезжает в библиотеку этого шоу
# (как свой прибор), чтобы лебёдки не переключились молча на другой прибор с другими каналами.
RETIRED_FIXTURES = [
    # до 1.28 — встроенная «VDF T5F · 6CH»; убрана. VDF T5F, 6 каналов (инструкция пользователя, A-режим): CH5 — наклон ВЛЕВО 0 ровно, 1–255 = 1–40°;
    # CH6 — наклон ВПРАВО 0 ровно, 1–255 = 1–40°. Наклон в программе один (−100…+100 %), раскладывается на два канала.
    {'id': 'vdf-t5f-6', 'maker': 'VDF', 'model': 'T5F', 'mode': '6CH · наклон L/R', 'travel': 12, 'vmax': 40, 'hang': 12, 'ch': [
        {'name': 'Подъём', 'role': 'pos_hi'}, {'name': 'Подъём fine', 'role': 'pos_lo'},
        {'name': 'Тормоз и скорость', 'role': 'speed', 'fast': 255, 'slow': 1, 'brake': 0},
        {'name': 'Скорость и Reset', 'role': 'mode', 'opts': [['Медленно', 230], ['Средне', 153], ['Быстро', 77]],
         'def': 1, 'off': 0, 'reset': 252, 'hold': 8, 'kick': True},
        {'name': 'Наклон влево', 'role': 'tilt', 'level': 0, 'lmin': 1, 'lmax': 255, 'rmin': 0, 'rmax': 0, 'deg': 40},
        {'name': 'Наклон вправо', 'role': 'tilt2', 'level': 0, 'lmin': 0, 'lmax': 0, 'rmin': 1, 'rmax': 255, 'deg': 40}]},
    # до 1.20 — встроенная «VDF Лебёдка» на 3 канала; заменена на VDF Kinetic H2 (4 канала)
    {'id': 'vdf-a3', 'maker': 'VDF', 'model': 'Лебёдка (3CH, старая)', 'mode': 'A · 3CH · 16 бит', 'ch': [
        {'name': 'Подъём', 'role': 'pos_hi'}, {'name': 'Подъём fine', 'role': 'pos_lo'},
        {'name': 'Тормоз и скорость', 'role': 'speed', 'fast': 255, 'slow': 1, 'brake': 0}]},
    {'id': 'generic-16bit', 'maker': 'Generic', 'model': 'Лебёдка', 'mode': '3CH · 16 бит', 'ch': [
        {'name': 'Позиция', 'role': 'pos_hi'}, {'name': 'Позиция fine', 'role': 'pos_lo'},
        {'name': 'Скорость', 'role': 'speed', 'fast': 255, 'slow': 0}]},
    {'id': 'generic-8bit', 'maker': 'Generic', 'model': 'Лебёдка', 'mode': '2CH · 8 бит', 'ch': [
        {'name': 'Позиция', 'role': 'pos8'}, {'name': 'Скорость', 'role': 'speed', 'fast': 255, 'slow': 0}]},
]
DEFAULT_FIXTURE = 'eastsun-es-l32-5ch'
ROLES = ('safety', 'pos_hi', 'pos_lo', 'pos8', 'speed', 'reset', 'fixed',
         'cmd_up', 'cmd_down', 'cmd_p1', 'cmd_p2', 'cmd_p3', 'tilt', 'mode', 'tilt2')
# tilt2 — второй канал наклона (T5F 6CH: CH5 влево, CH6 вправо); считается так же, как tilt, своими диапазонами.
# «Режим движения» (VDF CH4): варианты [[название, DMX]], def — по умолчанию; off — значение при выключенных моторах
# (у T5F 0 = тормоз; у H2 нет — держится выбранный режим); reset/hold — сброс на этом же канале.
# «Наклон» (VDF T5F CH5): −100…+100 % → level (ровно) / lmin…lmax (влево) / rmin…rmax (вправо); deg — угол на 100 % для картинки.


def tilt_dmx(c, t):
    t = clamp(fnum(t), -100, 100)
    if abs(t) < 0.5:
        return c['level']
    lo, hi = (c['lmin'], c['lmax']) if t < 0 else (c['rmin'], c['rmax'])
    return int(round(lo + (hi - lo) * abs(t) / 100.0))
# «Подъём по командам» (RollUp Gerriets): нет канала позиции — каналы-команды «вверх / вниз / в позицию 1-2-3».
# Команда держится (on), пока не нажата другая команда или «Стоп»; при выключенных моторах все команды = off.
CMD_ROLES = {'cmd_up': 'up', 'cmd_down': 'down', 'cmd_p1': 'p1', 'cmd_p2': 'p2', 'cmd_p3': 'p3'}
CMD_VIEW = {'up': 0.0, 'down': 100.0, 'p1': 0.0, 'p2': 50.0, 'p3': 100.0}   # куда примерно ехать шарику на экране
FX_TYPES = ('wave', 'breathe', 'chase', 'pingpong', 'standing', 'random', 'cascade', 'fill', 'bounce', 'pulse',
            'morph', 'seesaw', 'mirror', 'ripple', 'flow', 'alternate')
ORDERS = ('index', 'x', 'y', 'radial')
SHAPES = ('flat', 'line', 'v', 'a', 'sine', 'arc', 'checker', 'random')
TC_ACTIONS = ('preset', 'seq', 'seq_stop', 'fx', 'fx_stop', 'stop', 'home')


def clamp(v, a, b):
    return a if v < a else b if v > b else v


def ease(k):
    k = clamp(k, 0.0, 1.0)
    return 0.5 - 0.5 * math.cos(math.pi * k)


def frac(x):
    return x - math.floor(x)


def fnum(v, d=0.0):
    try:
        x = float(v)
        return x if math.isfinite(x) else d
    except (TypeError, ValueError):
        return d


def mk_winch(i, u, a):
    return {'id': i, 'name': str(i), 'universe': u, 'address': a, 'invert': False,
            'min': 0.0, 'max': 100.0, 'home': 0.0, 'enabled': True, 'fixture': DEFAULT_FIXTURE,
            'px': None, 'pz': None, 'py': None,  # px/pz — точка подвеса в плане, py — высота подвеса, м (None = по умолчанию)
            'tinv': False,  # инверт наклона: лебёдка (VDF T5F) висит развёрнутой — «влево» и «вправо» меняются местами
            'trim': 0.0}   # поправка, % хода: лебёдки одного экрана висят не на одной высоте — экран (ферма) остаётся ровным


def default_show():
    return {
        'version': 1,
        'artnet': {'ip': '255.255.255.255', 'port': 6454, 'fps': 40, 'enabled': True, 'bind': ''},
        'device': {'reset_time': 2.0, 'speed': 60},
        'library': [],
        'layout': {'cols': 8},
        'winches': [mk_winch(i + 1, 0, 1 + i * 5) for i in range(8)],
        'groups': [], 'objects': [], 'presets': [], 'sequences': [],
        'timecode': {'enabled': False, 'source': 'artnet', 'port': 6454, 'offset': 0.0, 'fps': 25,
                     'chase': True, 'events': []},
    }


def b255(v, d=0):
    return int(clamp(fnum(v, d), 0, 255))


def norm_fixture(f, i):
    ch = []
    for c in (f.get('ch') or [])[:64]:
        if not isinstance(c, dict):
            continue
        role = c.get('role') if c.get('role') in ROLES else 'fixed'
        x = {'name': (str(c.get('name') or '').strip() or role)[:24], 'role': role}
        if role == 'safety':
            x['on'], x['off'] = b255(c.get('on'), 255), b255(c.get('off'), 0)
            if c.get('reset') is not None:          # Reset на этом же канале (VDF CH4: 252, держать 8 с)
                x['reset'] = b255(c.get('reset'), 255)
                x['hold'] = round(clamp(fnum(c.get('hold'), 2.0), 0.5, 30.0), 1)
        elif role == 'speed':
            x['fast'], x['slow'] = b255(c.get('fast'), 255), b255(c.get('slow'), 0)
            if c.get('brake') is not None:          # тормоз на канале скорости (VDF CH3: 0) — пока моторы выключены
                x['brake'] = b255(c.get('brake'), 0)
        elif role == 'reset':
            x['val'], x['idle'] = b255(c.get('val'), 255), b255(c.get('idle'), 0)
            if c.get('hold') is not None:            # сколько держать сброс, с (EastSun — 5)
                x['hold'] = round(clamp(fnum(c.get('hold'), 2), 0.2, 30), 1)
            if c.get('arm'):                         # на время сброса включить Safety (мотор), даже при выкл. «МОТОРЫ»
                x['arm'] = True
        elif role == 'fixed':
            x['val'] = b255(c.get('val'), 0)
        elif role in CMD_ROLES:
            x['on'], x['off'] = b255(c.get('on'), 255), b255(c.get('off'), 0)
        elif role == 'mode':
            opts = [[str(o[0] or '')[:16] or 'Режим', b255(o[1], 0)] for o in (c.get('opts') or [])
                    if isinstance(o, (list, tuple)) and len(o) == 2][:6] or [['Режим', 0]]
            x['opts'], x['def'] = opts, int(clamp(fnum(c.get('def')), 0, len(opts) - 1))
            if c.get('off') is not None:
                x['off'] = b255(c.get('off'), 0)
            if c.get('reset') is not None:
                x['reset'] = b255(c.get('reset'), 255)
                x['hold'] = round(clamp(fnum(c.get('hold'), 2.0), 0.5, 30.0), 1)
            if c.get('kick'):
                # VDF T5F: скорость наклона применяется, только когда меняется CH4 — при каждом новом наклоне
                # на 0,3 с сдвигаем значение на 1 (режим не меняется), лебёдка берёт скорость заново
                x['kick'] = True
        elif role in ('tilt', 'tilt2'):
            x['level'] = b255(c.get('level'), 0)
            x['lmin'], x['lmax'] = b255(c.get('lmin'), 6), b255(c.get('lmax'), 130)
            x['rmin'], x['rmax'] = b255(c.get('rmin'), 131), b255(c.get('rmax'), 255)
            x['deg'] = round(clamp(fnum(c.get('deg'), 30), 1, 90), 1)
        ch.append(x)
    fid = str(f.get('id') or 'u%d' % i)
    if fid in BUILTIN_IDS:
        fid = 'u-' + fid
    x = {'id': fid, 'maker': str(f.get('maker') or '').strip()[:32] or 'Свой',
         'model': str(f.get('model') or '').strip()[:32] or 'Лебёдка %d' % (i + 1),
         'mode': str(f.get('mode') or '').strip()[:32] or '%dCH' % len(ch),
         'ch': ch or [{'name': 'Позиция', 'role': 'pos8'}]}
    if fnum(f.get('travel')) > 0:     # ход троса прибора, м (весь диапазон позиции) — для показа в метрах и шага в см
        x['travel'] = round(clamp(fnum(f.get('travel')), 0.5, 100), 3)
    if fnum(f.get('hang')) > 0:       # высота подвеса по умолчанию для 3D, м (T5F — 12 м от пола)
        x['hang'] = round(clamp(fnum(f.get('hang')), 1, 100), 2)
    if fnum(f.get('vmax')) > 0:       # скорость при «Скорость» 100 %, см/с — для расчёта времени в Программаторе
        x['vmax'] = round(clamp(fnum(f.get('vmax')), 1, 500), 1)
    return x


def normalize(s):
    d = default_show()
    if not isinstance(s, dict):
        s = {}
    s = {k: v for k, v in s.items() if not str(k).startswith('_')}
    for k, v in d.items():
        if k not in s or type(s[k]) is not type(v):
            s[k] = v
    for sect in ('artnet', 'device', 'layout', 'timecode'):
        for k, v in d[sect].items():
            s[sect].setdefault(k, v)
    a = s['artnet']
    a['ip'] = str(a['ip']).strip() or '255.255.255.255'
    a['port'] = int(clamp(fnum(a['port'], 6454), 1, 65535))
    a['fps'] = int(clamp(fnum(a['fps'], 40), 1, 44))
    a['enabled'] = bool(a['enabled'])
    a['bind'] = str(a.get('bind') or '').strip()
    dv = s['device']
    legacy = {'5ch': 'eastsun-es-l32-5ch', '4ch': 'eastsun-es-l32-4ch'}.get(dv.pop('profile', None), DEFAULT_FIXTURE)
    for k in ('safety_on', 'safety_off', 'reset_val'):
        dv.pop(k, None)
    used = {w.get('fixture') for w in s['winches'] if isinstance(w, dict)}
    have = {f.get('id') for f in s['library'] if isinstance(f, dict)}
    for rf in RETIRED_FIXTURES:
        if rf['id'] in used and rf['id'] not in have:
            s['library'].append(json.loads(json.dumps(rf)))
    lib, lids = [], set()
    for i, f in enumerate(s['library']):
        if isinstance(f, dict):
            x = norm_fixture(f, i)
            if x['id'] in lids:
                x['id'] += '-%d' % i
            lids.add(x['id'])
            lib.append(x)
    s['library'] = lib
    fix_ids = BUILTIN_IDS | lids
    dv['reset_time'] = clamp(fnum(dv['reset_time'], 2), 0.2, 10)
    dv['speed'] = clamp(fnum(dv['speed'], 60), 1, 100)
    # «подталкивание» при наклоне (VDF T5F берёт скорость наклона только при смене CH4): способ, задержка, длительность, с
    tk = dv.get('tkick') if isinstance(dv.get('tkick'), dict) else {}
    dv['tkick'] = {'m': tk.get('m') if tk.get('m') in ('mode', 'brake', 'nudge', 'speed', 'off') else 'mode',
                   'd': round(clamp(fnum(tk.get('d'), 0.1), 0, 2), 2), 't': round(clamp(fnum(tk.get('t'), 0.3), 0.05, 2), 2)}
    s['layout']['cols'] = int(clamp(fnum(s['layout']['cols'], 8), 1, 64))
    v3 = s['layout'].get('v3d')
    if v3 is not None:
        s['layout']['v3d'] = {k: clamp(fnum(v3.get(k) if isinstance(v3, dict) else None, dflt), lo, hi)
                               for k, dflt, lo, hi in (('height', 12, 1, 60), ('travel', 6, 0.5, 60), ('step', 1, 0.2, 20),
                                                        ('row', 2, 0.2, 30), ('panel', 1.5, 0.1, 20))}

    ws, seen = [], set()
    for w in s['winches']:
        if not isinstance(w, dict):
            continue
        x = mk_winch(0, 0, 1)
        x['fixture'] = legacy
        x.update(w)
        if x['fixture'] not in fix_ids:
            x['fixture'] = DEFAULT_FIXTURE
        wid = int(fnum(x['id'], 0))
        if wid <= 0 or wid in seen:
            wid = max(seen | {0}) + 1
        seen.add(wid)
        x['id'] = wid
        x['name'] = (str(x['name']).strip() or str(wid))[:24]
        x['universe'] = int(clamp(fnum(x['universe']), 0, 32767))
        x['address'] = int(clamp(fnum(x['address'], 1), 1, 512))
        x['invert'] = bool(x['invert'])
        x['tinv'] = bool(x.get('tinv'))
        x['enabled'] = bool(x['enabled'])
        mn, mx = clamp(fnum(x['min']), 0, 100), clamp(fnum(x['max'], 100), 0, 100)
        if mx < mn:
            mn, mx = mx, mn
        x['min'], x['max'] = mn, mx
        x['home'] = clamp(fnum(x['home']), 0, 100)
        x['trim'] = round(clamp(fnum(x.get('trim')), -50, 50), 2)
        for k in ('px', 'pz'):
            x[k] = None if x.get(k) in (None, '') else round(clamp(fnum(x[k]), -1000, 1000), 3)
        x['py'] = None if x.get('py') in (None, '') else round(clamp(fnum(x['py']), 0.5, 200), 3)
        ws.append({k: x[k] for k in mk_winch(0, 0, 1)})
    s['winches'] = ws

    gs = []
    for g in s['groups']:
        if isinstance(g, dict) and isinstance(g.get('members'), list):
            gs.append({'id': str(g.get('id') or 'g%d' % len(gs)), 'name': str(g.get('name') or 'Группа')[:32],
                       'members': [int(fnum(m)) for m in g['members'] if int(fnum(m)) in seen]})
    s['groups'] = gs

    used, objs = set(), []
    for o in s['objects']:
        if not isinstance(o, dict):
            continue
        mem = []
        for m in o.get('members') or []:
            m = int(fnum(m))
            if m in seen and m not in used:
                used.add(m)
                mem.append(m)
        if mem:
            objs.append({'id': str(o.get('id') or 'o%d' % len(objs)),
                         'name': str(o.get('name') or 'Экран %d' % (len(objs) + 1))[:32], 'members': mem})
    s['objects'] = objs

    ps = []
    for p in s['presets']:
        if not isinstance(p, dict) or not isinstance(p.get('pos'), dict):
            continue
        ps.append({'id': str(p.get('id') or 'p%d' % len(ps)), 'name': str(p.get('name') or 'Пресет')[:40],
                   'fade': clamp(fnum(p.get('fade'), 3), 0, 600),
                   'pos': {str(int(fnum(k))): clamp(fnum(v), 0, 100) for k, v in p['pos'].items()},
                   'en': {str(int(fnum(k))): bool(v) for k, v in (p.get('en') or {}).items()},
                   'cmd': {str(int(fnum(k))): (v if v in ('up', 'down', 'p1', 'p2', 'p3') else None)
                           for k, v in (p.get('cmd') or {}).items()},
                   'speed': {str(int(fnum(k))): clamp(fnum(v, 60), 1, 100)
                             for k, v in (p.get('speed') or {}).items()},
                   'tilt': {str(int(fnum(k))): clamp(fnum(v), -100, 100) for k, v in (p.get('tilt') or {}).items()},
                   'mode': {str(int(fnum(k))): int(clamp(fnum(v), 0, 5)) for k, v in (p.get('mode') or {}).items()},
                   'fx': [{'params': e['params'], 'members': [int(fnum(m)) for m in e.get('members') or [] if int(fnum(m)) in seen],
                           'base': {str(int(fnum(k))): clamp(fnum(v), 0, 100) for k, v in (e.get('base') or {}).items()}}
                          for e in (p.get('fx') or []) if isinstance(e, dict) and isinstance(e.get('params'), dict)]})
    s['presets'] = ps

    qs = []
    for q in s['sequences']:
        if not isinstance(q, dict):
            continue
        cues = []
        for c in q.get('cues') or []:
            if not isinstance(c, dict):
                continue
            h = c.get('hold')
            hold = None if h in (None, '') else clamp(fnum(h), 0, 3600)
            cues.append({'preset': str(c.get('preset') or ''), 'fade': clamp(fnum(c.get('fade'), 3), 0, 600), 'hold': hold})
        qs.append({'id': str(q.get('id') or 's%d' % len(qs)), 'name': str(q.get('name') or 'Шоу')[:40],
                   'loop': bool(q.get('loop')), 'cues': cues})
    s['sequences'] = qs

    tc = s['timecode']
    tc['enabled'] = bool(tc['enabled'])
    tc['source'] = tc['source'] if tc['source'] in ('artnet', 'ltc', 'internal') else 'artnet'
    tc['port'] = int(clamp(fnum(tc['port'], 6454), 1, 65535))
    tc['offset'] = clamp(fnum(tc['offset']), 0, 86400)
    tc['fps'] = int(fnum(tc['fps'], 25)) if int(fnum(tc['fps'], 25)) in (24, 25, 30) else 25
    tc['chase'] = bool(tc['chase'])
    evs = []
    for e in tc.get('events') or []:
        if not isinstance(e, dict) or e.get('action') not in TC_ACTIONS:
            continue
        f = e.get('fade')
        x = {'id': str(e.get('id') or 'e%d' % len(evs)), 't': clamp(fnum(e.get('t')), 0, 172800),
             'action': e['action'], 'ref': str(e.get('ref') or ''),
             'fade': None if f in (None, '') else clamp(fnum(f), 0, 600), 'note': str(e.get('note') or '')[:60]}
        if e['action'] == 'fx':
            x['params'] = e.get('params') if isinstance(e.get('params'), dict) else {}
            x['members'] = [int(fnum(m)) for m in (e.get('members') or []) if int(fnum(m)) in seen]
        evs.append(x)
    evs.sort(key=lambda e: e['t'])
    tc['events'] = evs
    return s


# Пример шоу (как в веб-демо): 10 экранов на 23 лебёдках EastSun ES-L32 по кругу, группы, пресеты, шоу, события TC.
EXAMPLE_NAME = 'Пример 3D'
EXAMPLE_V = 2
EXAMPLE_SHOW = r'''{"version":1,"artnet":{"ip":"255.255.255.255","port":6454,"fps":40,"enabled":true,"bind":""},"device":{"reset_time":2,"speed":60},"library":[],"layout":{"cols":23},"winches":[{"id":1,"name":"1","fixture":"eastsun-es-l32-5ch","universe":0,"address":1,"invert":false,"min":0,"max":100,"home":0,"enabled":true,"px":-0.5,"pz":4.297},{"id":2,"name":"2","fixture":"eastsun-es-l32-5ch","universe":0,"address":6,"invert":false,"min":0,"max":100,"home":0,"enabled":true,"px":0.5,"pz":4.297},{"id":3,"name":"3","fixture":"eastsun-es-l32-5ch","universe":0,"address":11,"invert":false,"min":0,"max":100,"home":0,"enabled":true,"px":1.717,"pz":4.064},{"id":4,"name":"4","fixture":"eastsun-es-l32-5ch","universe":0,"address":16,"invert":false,"min":0,"max":100,"home":0,"enabled":true,"px":2.526,"pz":3.476},{"id":5,"name":"5","fixture":"eastsun-es-l32-5ch","universe":0,"address":21,"invert":false,"min":0,"max":82,"home":0,"enabled":true,"px":3.335,"pz":2.889},{"id":6,"name":"6","fixture":"eastsun-es-l32-5ch","universe":0,"address":26,"invert":false,"min":0,"max":82,"home":0,"enabled":true,"px":3.932,"pz":1.803},{"id":7,"name":"7","fixture":"eastsun-es-l32-5ch","universe":0,"address":31,"invert":false,"min":0,"max":82,"home":0,"enabled":true,"px":4.241,"pz":0.852},{"id":8,"name":"8","fixture":"eastsun-es-l32-5ch","universe":0,"address":36,"invert":false,"min":0,"max":100,"home":0,"enabled":true,"px":4.241,"pz":-0.852},{"id":9,"name":"9","fixture":"eastsun-es-l32-5ch","universe":0,"address":41,"invert":false,"min":0,"max":100,"home":0,"enabled":true,"px":3.932,"pz":-1.803},{"id":10,"name":"10","fixture":"eastsun-es-l32-5ch","universe":0,"address":46,"invert":false,"min":0,"max":100,"home":0,"enabled":true,"px":3.335,"pz":-2.889},{"id":11,"name":"11","fixture":"eastsun-es-l32-5ch","universe":0,"address":51,"invert":false,"min":0,"max":100,"home":0,"enabled":true,"px":2.526,"pz":-3.476},{"id":12,"name":"12","fixture":"eastsun-es-l32-5ch","universe":0,"address":56,"invert":false,"min":0,"max":100,"home":0,"enabled":true,"px":1.717,"pz":-4.064},{"id":13,"name":"13","fixture":"eastsun-es-l32-5ch","universe":0,"address":61,"invert":false,"min":0,"max":100,"home":0,"enabled":true,"px":0.5,"pz":-4.297},{"id":14,"name":"14","fixture":"eastsun-es-l32-5ch","universe":0,"address":66,"invert":false,"min":0,"max":100,"home":0,"enabled":true,"px":-0.5,"pz":-4.297},{"id":15,"name":"15","fixture":"eastsun-es-l32-5ch","universe":0,"address":71,"invert":false,"min":0,"max":100,"home":0,"enabled":true,"px":-2.121,"pz":-3.77},{"id":16,"name":"16","fixture":"eastsun-es-l32-5ch","universe":0,"address":76,"invert":false,"min":0,"max":100,"home":0,"enabled":true,"px":-2.93,"pz":-3.183},{"id":17,"name":"17","fixture":"eastsun-es-l32-5ch","universe":0,"address":81,"invert":false,"min":0,"max":100,"home":0,"enabled":true,"px":-3.778,"pz":-2.279},{"id":18,"name":"18","fixture":"eastsun-es-l32-5ch","universe":0,"address":86,"invert":false,"min":0,"max":100,"home":0,"enabled":true,"px":-4.087,"pz":-1.328},{"id":19,"name":"19","fixture":"eastsun-es-l32-5ch","universe":0,"address":91,"invert":false,"min":0,"max":100,"home":0,"enabled":true,"px":-4.396,"pz":-0.377},{"id":20,"name":"20","fixture":"eastsun-es-l32-5ch","universe":0,"address":96,"invert":false,"min":0,"max":100,"home":0,"enabled":true,"px":-4.241,"pz":0.852},{"id":21,"name":"21","fixture":"eastsun-es-l32-5ch","universe":0,"address":101,"invert":false,"min":0,"max":100,"home":0,"enabled":true,"px":-3.932,"pz":1.803},{"id":22,"name":"22","fixture":"eastsun-es-l32-5ch","universe":0,"address":106,"invert":false,"min":0,"max":100,"home":0,"enabled":true,"px":-2.93,"pz":3.183},{"id":23,"name":"23","fixture":"eastsun-es-l32-5ch","universe":0,"address":111,"invert":false,"min":0,"max":100,"home":0,"enabled":true,"px":-2.121,"pz":3.77}],"objects":[{"id":"o1","name":"Экран 1","members":[1,2]},{"id":"o2","name":"Экран 2","members":[3,4,5]},{"id":"o3","name":"Экран 3","members":[6,7]},{"id":"o4","name":"Экран 4","members":[8,9]},{"id":"o5","name":"Экран 5","members":[10,11,12]},{"id":"o6","name":"Экран 6","members":[13,14]},{"id":"o7","name":"Экран 7","members":[15,16]},{"id":"o8","name":"Экран 8","members":[17,18,19]},{"id":"o9","name":"Экран 9","members":[20,21]},{"id":"o10","name":"Экран 10","members":[22,23]}],"groups":[{"id":"g1","name":"Левые экраны","members":[1,2,3,4,5,6,7,8,9,10,11,12]},{"id":"g2","name":"Правые экраны","members":[13,14,15,16,17,18,19,20,21,22,23]},{"id":"g3","name":"Центр","members":[8,9,10,11,12,13,14,15,16]}],"presets":[{"id":"p1","name":"Все вверх","fade":4,"pos":{"1":0,"2":0,"3":0,"4":0,"5":0,"6":0,"7":0,"8":0,"9":0,"10":0,"11":0,"12":0,"13":0,"14":0,"15":0,"16":0,"17":0,"18":0,"19":0,"20":0,"21":0,"22":0,"23":0},"speed":{"1":60,"2":60,"3":60,"4":60,"5":60,"6":60,"7":60,"8":60,"9":60,"10":60,"11":60,"12":60,"13":60,"14":60,"15":60,"16":60,"17":60,"18":60,"19":60,"20":60,"21":60,"22":60,"23":60}},{"id":"p2","name":"Середина","fade":5,"pos":{"1":50,"2":50,"3":50,"4":50,"5":50,"6":50,"7":50,"8":50,"9":50,"10":50,"11":50,"12":50,"13":50,"14":50,"15":50,"16":50,"17":50,"18":50,"19":50,"20":50,"21":50,"22":50,"23":50},"speed":{"1":60,"2":60,"3":60,"4":60,"5":60,"6":60,"7":60,"8":60,"9":60,"10":60,"11":60,"12":60,"13":60,"14":60,"15":60,"16":60,"17":60,"18":60,"19":60,"20":60,"21":60,"22":60,"23":60}},{"id":"p3","name":"V-образ","fade":6,"pos":{"1":10,"2":10,"3":27.78,"4":27.78,"5":27.78,"6":45.56,"7":45.56,"8":63.33,"9":63.33,"10":81.11,"11":81.11,"12":81.11,"13":81.11,"14":81.11,"15":63.33,"16":63.33,"17":45.56,"18":45.56,"19":45.56,"20":27.78,"21":27.78,"22":10,"23":10},"speed":{"1":70,"2":70,"3":70,"4":70,"5":70,"6":70,"7":70,"8":70,"9":70,"10":70,"11":70,"12":70,"13":70,"14":70,"15":70,"16":70,"17":70,"18":70,"19":70,"20":70,"21":70,"22":70,"23":70}},{"id":"p4","name":"Λ-купол","fade":6,"pos":{"1":90,"2":90,"3":72.22,"4":72.22,"5":72.22,"6":54.44,"7":54.44,"8":36.67,"9":36.67,"10":18.89,"11":18.89,"12":18.89,"13":18.89,"14":18.89,"15":36.67,"16":36.67,"17":54.44,"18":54.44,"19":54.44,"20":72.22,"21":72.22,"22":90,"23":90},"speed":{"1":70,"2":70,"3":70,"4":70,"5":70,"6":70,"7":70,"8":70,"9":70,"10":70,"11":70,"12":70,"13":70,"14":70,"15":70,"16":70,"17":70,"18":70,"19":70,"20":70,"21":70,"22":70,"23":70}},{"id":"p5","name":"Наклон","fade":5,"pos":{"1":15,"2":15,"3":22.78,"4":22.78,"5":22.78,"6":30.56,"7":30.56,"8":38.33,"9":38.33,"10":46.11,"11":46.11,"12":46.11,"13":53.89,"14":53.89,"15":61.67,"16":61.67,"17":69.44,"18":69.44,"19":69.44,"20":77.22,"21":77.22,"22":85,"23":85},"speed":{"1":50,"2":50,"3":50,"4":50,"5":50,"6":50,"7":50,"8":50,"9":50,"10":50,"11":50,"12":50,"13":50,"14":50,"15":50,"16":50,"17":50,"18":50,"19":50,"20":50,"21":50,"22":50,"23":50}},{"id":"p6","name":"Шахматы","fade":3,"pos":{"1":25,"2":25,"3":75,"4":75,"5":75,"6":25,"7":25,"8":75,"9":75,"10":25,"11":25,"12":25,"13":75,"14":75,"15":25,"16":25,"17":75,"18":75,"19":75,"20":25,"21":25,"22":75,"23":75},"speed":{"1":80,"2":80,"3":80,"4":80,"5":80,"6":80,"7":80,"8":80,"9":80,"10":80,"11":80,"12":80,"13":80,"14":80,"15":80,"16":80,"17":80,"18":80,"19":80,"20":80,"21":80,"22":80,"23":80}},{"id":"p7","name":"Волна по экранам","fade":3,"pos":{"1":40,"2":40,"3":40,"4":40,"5":40,"6":40,"7":40,"8":40,"9":40,"10":40,"11":40,"12":40,"13":40,"14":40,"15":40,"16":40,"17":40,"18":40,"19":40,"20":40,"21":40,"22":40,"23":40},"speed":{"1":70,"2":70,"3":70,"4":70,"5":70,"6":70,"7":70,"8":70,"9":70,"10":70,"11":70,"12":70,"13":70,"14":70,"15":70,"16":70,"17":70,"18":70,"19":70,"20":70,"21":70,"22":70,"23":70},"fx":[{"params":{"type":"wave","lo":8,"hi":88,"period":6,"spread":1,"width":0.15,"order":"index","reverse":false,"fadein":3,"linked":true},"members":[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23]}]},{"id":"p8","name":"Капля + хаос","fade":3,"pos":{"1":40,"2":40,"3":40,"4":40,"5":40,"6":40,"7":40,"8":40,"9":40,"10":40,"11":40,"12":40,"13":40,"14":40,"15":40,"16":40,"17":40,"18":40,"19":40,"20":40,"21":40,"22":40,"23":40},"speed":{"1":70,"2":70,"3":70,"4":70,"5":70,"6":70,"7":70,"8":70,"9":70,"10":70,"11":70,"12":70,"13":70,"14":70,"15":70,"16":70,"17":70,"18":70,"19":70,"20":70,"21":70,"22":70,"23":70},"fx":[{"params":{"type":"chase","lo":5,"hi":90,"period":4,"spread":1,"width":0.25,"order":"index","reverse":false,"fadein":3,"linked":true},"members":[1,2,3,4,5,6,7,8,9,10,11,12]},{"params":{"type":"random","lo":20,"hi":80,"period":3,"spread":1,"width":0.15,"order":"index","reverse":false,"fadein":3,"linked":true},"members":[13,14,15,16,17,18,19,20,21,22,23]}]}],"sequences":[{"id":"s1","name":"Открытие","loop":true,"cues":[{"preset":"p2","fade":5,"hold":2},{"preset":"p3","fade":6,"hold":2},{"preset":"p4","fade":6,"hold":2},{"preset":"p6","fade":3,"hold":null}]}],"timecode":{"enabled":false,"source":"artnet","port":6454,"offset":0,"fps":25,"chase":true,"events":[{"id":"e1","t":0,"action":"preset","ref":"p2","fade":4},{"id":"e2","t":6,"action":"fx","ref":"","fade":null,"params":{"type":"wave","lo":8,"hi":88,"period":5,"spread":1,"width":0.15,"order":"index","reverse":false,"fadein":2,"linked":true},"members":[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23]},{"id":"e3","t":18,"action":"preset","ref":"p3","fade":5},{"id":"e4","t":26,"action":"fx","ref":"","fade":null,"params":{"type":"chase","lo":5,"hi":90,"period":4,"spread":1,"width":0.2,"order":"index","reverse":false,"fadein":2,"linked":true},"members":[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23]},{"id":"e5","t":38,"action":"preset","ref":"p4","fade":5},{"id":"e6","t":46,"action":"home","ref":"","fade":6}]}}'''


def example_show():
    return normalize(json.loads(EXAMPLE_SHOW))


def load_show(path):
    with open(path, 'r', encoding='utf-8') as f:
        return normalize(json.load(f))


def save_file(path, text):
    tmp = path + '.tmp'
    try:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(tmp, 'w', encoding='utf-8') as f:
            f.write(text)
        os.replace(tmp, path)
        return True
    except Exception as e:
        print('! Не удалось сохранить шоу:', e)
        return False


def show_text(show):
    return json.dumps(show, ensure_ascii=False, indent=1)


def safe_name(name):
    n = ''.join(ch for ch in str(name or '') if ch not in '<>:"/\\|?*\r\n\t').strip().strip('.')
    return n[:60] or 'Шоу'


def show_path(name):
    return os.path.join(SHOWS_DIR, safe_name(name) + '.json')


def unique_path(name):
    base, i = safe_name(name), 1
    p = show_path(base)
    while os.path.exists(p):
        i += 1
        p = show_path('%s (%d)' % (base, i))
    return p


def show_name(path):
    return os.path.splitext(os.path.basename(path))[0]


def app_load():
    try:
        with open(APP_FILE, 'r', encoding='utf-8') as f:
            d = json.load(f)
            return d if isinstance(d, dict) else {}
    except Exception:
        return {}


def app_save(cfg):
    save_file(APP_FILE, json.dumps(cfg, ensure_ascii=False, indent=1))


def artdmx(seq, uni, data):
    return (b'Art-Net\x00' + struct.pack('<H', 0x5000) + struct.pack('>HBB', 14, seq, 0)
            + struct.pack('<H', uni & 0x7FFF) + struct.pack('>H', len(data)) + bytes(data))


def artpoll_packet():
    # ArtPoll (Art-Net 4): флаги 0x02 — присылать ArtPollReply при изменениях, приоритет диагностики 0
    return b'Art-Net\x00' + struct.pack('<H', 0x2000) + struct.pack('>H', 14) + bytes([0x02, 0x00])


def parse_pollreply(data, src_ip):
    """Разбор ArtPollReply → словарь узла (гейта) или None."""
    if len(data) < 207 or data[:8] != b'Art-Net\x00' or struct.unpack('<H', data[8:10])[0] != 0x2100:
        return None
    txt = lambda b: b.split(b'\x00', 1)[0].decode('latin-1', 'replace').strip()
    ip = '.'.join(str(x) for x in data[10:14])
    if ip == '0.0.0.0':
        ip = src_ip
    net, sub = data[18] & 0x7F, data[19] & 0x0F
    nports = min(4, data[173])
    outs, ins = [], []
    for i in range(nports):
        pt = data[174 + i]
        if pt & 0x80:
            outs.append((net << 8) | (sub << 4) | (data[190 + i] & 0x0F))
        if pt & 0x40:
            ins.append((net << 8) | (sub << 4) | (data[186 + i] & 0x0F))
    mac = ':'.join('%02X' % x for x in data[201:207]) if len(data) >= 207 else ''
    bind_index = data[211] if len(data) > 211 else 0
    return {'ip': ip, 'from': src_ip, 'short': txt(data[26:44]), 'long': txt(data[44:108]),
            'report': txt(data[108:172]), 'outs': outs, 'ins': ins, 'mac': mac,
            'oem': '%04X' % struct.unpack('>H', data[20:22])[0], 'bi': bind_index}


def poll_targets(bind=''):
    """Куда слать ArtPoll: общий broadcast и broadcast каждой сети компьютера (2.x / 10.x — класс A, остальные /24)."""
    t = ['255.255.255.255']
    for ip in ([bind] if bind else local_ips()):
        a = ip.split('.')
        if len(a) != 4:
            continue
        t.append(a[0] + '.255.255.255' if a[0] in ('2', '10') else '.'.join(a[:3]) + '.255')
    return list(dict.fromkeys(t))


def artpoll_discover(bind='', wait=2.5):
    """Найти Art-Net узлы в сети. Ответы ловим своим сокетом на 6454 и приёмником таймкода, если он занял порт."""
    found, errs = {}, []

    def add(d, src):
        n = parse_pollreply(d, src)
        if n:
            found[(n['ip'], n['bi'])] = n

    if ENGINE is not None:
        ENGINE.poll_sink = add
    socks = []
    try:
        for port in (6454, 0):      # 6454 — по стандарту гейты отвечают сюда; 0 — запасной, если порт занят
            try:
                s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
                s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
                s.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
                s.bind((bind or '', port))
                s.settimeout(0.15)
                socks.append(s)
                break
            except OSError as e:
                errs.append(str(e))
        if not socks:
            raise OSError('не удалось открыть сетевой порт: ' + '; '.join(errs))
        pkt = artpoll_packet()
        sent = 0
        for rep in range(2):                     # два захода — UDP может потеряться
            for t in poll_targets(bind):
                try:
                    socks[0].sendto(pkt, (t, 6454))
                    sent += 1
                except OSError as e:
                    errs.append('%s: %s' % (t, e))
            end = time.monotonic() + wait / 2
            while time.monotonic() < end:
                try:
                    d, a = socks[0].recvfrom(2048)
                    add(d, a[0])
                except socket.timeout:
                    pass
                except OSError:
                    time.sleep(0.05)
        if not sent:
            raise OSError('ArtPoll не отправлен: ' + '; '.join(errs[-3:]))
    finally:
        if ENGINE is not None:
            ENGINE.poll_sink = None
        for s in socks:
            s.close()
    mine = set(local_ips())
    nodes = sorted(found.values(), key=lambda n: tuple(int(x) for x in n['ip'].split('.')) + (n['bi'],))
    for n in nodes:
        n['self'] = n['ip'] in mine
    return {'nodes': nodes, 'targets': poll_targets(bind)}


def local_ips():
    ips = set()
    try:
        for i in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ips.add(i[4][0])
    except Exception:
        pass
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(('10.255.255.255', 1))
        ips.add(s.getsockname()[0])
        s.close()
    except Exception:
        pass
    return sorted(i for i in ips if not i.startswith('127.'))


class Engine:
    def __init__(self):
        self.lock = threading.RLock()
        self.show, self.show_path = self.startup_show()
        self.rev = 1
        self.rt, self.fx, self.fx_next, self.seq = {}, {}, 1, None
        self.master, self.armed, self.last_preset = 1.0, False, None
        self.stats = {'fps': 0, 'error': '', 'universes': []}
        self.sock, self.sock_key, self.sock_retry, self.sock_err = None, None, 0.0, ''
        self.dirty, self.saved_at = False, 0.0
        self.ifaces = local_ips()
        self.running = True
        self.tc = {'rx': None, 'rx_at': 0.0, 'rx_fps': 25, 'err': '', 'prev': None, 'last': None,
                   'run': False, 'base': self.show['timecode']['offset'], 'start': 0.0}
        self.rx_sock, self.rx_port = None, None
        self.poll_sink = None   # пока идёт поиск гейтов — сюда же отдаются ArtPollReply, пойманные приёмником таймкода
        self.teach = set()          # лебёдки в режиме настройки пределов (пределы временно не действуют)
        self.sync()

    # ---------- файлы шоу ----------
    def startup_show(self):
        os.makedirs(SHOWS_DIR, exist_ok=True)
        cfg = app_load()
        if cfg.get('example_v', 0) < EXAMPLE_V:            # новый пример (круг в 3D) — открыть один раз
            p = show_path(EXAMPLE_NAME)
            if not os.path.exists(p):
                save_file(p, show_text(example_show()))
            try:
                sh = load_show(p)
                self.remember(p)
                cfg = app_load()
                cfg['example_v'] = EXAMPLE_V
                app_save(cfg)
                if os.path.exists(SHOW_FILE):              # шоу из версий до 1.05 — тоже перенести в папку
                    try:
                        old = load_show(SHOW_FILE)
                        q = unique_path('Моё шоу')
                        save_file(q, show_text(old))
                        os.replace(SHOW_FILE, SHOW_FILE + '.old')
                    except Exception:
                        pass
                return sh, p
            except Exception as e:
                print('! Пример не открылся', e)
        p = cfg.get('current')
        if p and os.path.exists(p):
            try:
                return load_show(p), p
            except Exception as e:
                print('! Не удалось открыть', p, e)
        if os.path.exists(SHOW_FILE):                     # перенос шоу из версий до 1.05
            try:
                sh = load_show(SHOW_FILE)
                p = unique_path('Моё шоу')
                save_file(p, show_text(sh))
                os.replace(SHOW_FILE, SHOW_FILE + '.old')
                self.remember(p)
                return sh, p
            except Exception as e:
                print('! Не удалось перенести', SHOW_FILE, e)
        p = show_path(EXAMPLE_NAME)
        sh = load_show(p) if os.path.exists(p) else example_show()
        save_file(p, show_text(sh))
        self.remember(p)
        return sh, p

    def remember(self, path):
        cfg = app_load()
        cfg.setdefault('example_v', EXAMPLE_V)
        rec = [x for x in cfg.get('recent', []) if isinstance(x, str) and os.path.normcase(x) != os.path.normcase(path)]
        cfg['recent'] = [path] + rec[:9]
        cfg['current'] = path
        app_save(cfg)

    def flush(self):
        save_file(self.show_path, show_text(self.show))
        self.dirty = False

    def switch(self, sh, path, now):
        """Открыть другое шоу. Моторы выключаются, чтобы лебёдки не поехали к позициям нового шоу."""
        self.flush()
        self.armed = False
        self.show, self.show_path = sh, path
        self.rt, self.fx, self.seq, self.teach = {}, {}, None, set()
        self.tc['prev'], self.last_preset = None, None
        self.sync()
        self.flush()
        self.remember(path)
        self.changed()

    def resolve(self, ref):
        ref = str(ref or '')
        p = ref if os.path.isabs(ref) else os.path.join(SHOWS_DIR, ref if ref.endswith('.json') else ref + '.json')
        if not os.path.exists(p):
            raise ValueError('Файл шоу не найден')
        return p

    def shows_info(self):
        with self.lock:
            cur = self.show_path
        items = []
        try:
            for fn in os.listdir(SHOWS_DIR):
                if not fn.lower().endswith('.json'):
                    continue
                p = os.path.join(SHOWS_DIR, fn)
                try:
                    with open(p, 'r', encoding='utf-8') as f:
                        d = json.load(f)
                    meta = {'winches': len(d.get('winches') or []), 'objects': len(d.get('objects') or []),
                            'presets': len(d.get('presets') or [])}
                except Exception:
                    meta = {'winches': 0, 'objects': 0, 'presets': 0, 'broken': True}
                items.append(dict(meta, name=show_name(p), file=fn, path=p, mtime=os.path.getmtime(p),
                                  current=os.path.normcase(p) == os.path.normcase(cur)))
        except Exception:
            pass
        items.sort(key=lambda x: -x['mtime'])
        rec = [{'name': show_name(p), 'path': p, 'exists': os.path.exists(p),
                'current': os.path.normcase(p) == os.path.normcase(cur)} for p in app_load().get('recent', []) if isinstance(p, str)]
        return {'current': {'name': show_name(cur), 'path': cur}, 'dir': SHOWS_DIR, 'list': items, 'recent': rec}

    def api_show_new(self, b, now):
        p = unique_path(b.get('name') or 'Новое шоу')
        sh = default_show()
        if b.get('keep_rig', True):
            for k in ('artnet', 'device', 'library', 'layout', 'winches', 'groups', 'objects'):
                sh[k] = json.loads(json.dumps(self.show[k]))
        sh = normalize(sh)
        save_file(p, show_text(sh))
        self.switch(sh, p, now)
        return {'name': show_name(p)}

    def api_show_open(self, b, now):
        p = self.resolve(b.get('path') or b.get('file'))
        if os.path.normcase(p) == os.path.normcase(self.show_path):
            return {'name': show_name(p)}
        try:
            sh = load_show(p)
        except Exception:
            raise ValueError('Файл не читается — это не шоу Кинетики?')
        self.switch(sh, p, now)
        return {'name': show_name(p)}

    def api_show_save(self, b, now):
        self.flush()
        return {'name': show_name(self.show_path)}

    def api_show_saveas(self, b, now):
        p = unique_path(b.get('name') or show_name(self.show_path))
        self.flush()
        self.show_path = p
        self.flush()
        self.remember(p)
        self.changed()
        return {'name': show_name(p)}

    def api_show_rename(self, b, now):
        p = self.resolve(b.get('path') or b.get('file'))
        q = show_path(b.get('name'))
        if os.path.normcase(p) == os.path.normcase(q):
            return {}
        if os.path.exists(q):
            raise ValueError('Шоу с таким названием уже есть')
        if os.path.normcase(p) == os.path.normcase(self.show_path):
            self.flush()
        os.replace(p, q)
        if os.path.normcase(p) == os.path.normcase(self.show_path):
            self.show_path = q
        cfg = app_load()
        cfg['recent'] = [q if os.path.normcase(x) == os.path.normcase(p) else x for x in cfg.get('recent', [])]
        cfg['current'] = self.show_path
        app_save(cfg)
        self.changed()
        return {'name': show_name(q)}

    def api_show_delete(self, b, now):
        p = self.resolve(b.get('path') or b.get('file'))
        if os.path.normcase(p) == os.path.normcase(self.show_path):
            raise ValueError('Нельзя удалить открытое шоу — сначала откройте другое')
        trash = os.path.join(SHOWS_DIR, 'Удалённые')
        os.makedirs(trash, exist_ok=True)
        os.replace(p, os.path.join(trash, '%s %s.json' % (show_name(p), time.strftime('%Y-%m-%d %H-%M-%S'))))
        cfg = app_load()
        cfg['recent'] = [x for x in cfg.get('recent', []) if os.path.normcase(x) != os.path.normcase(p)]
        app_save(cfg)

    def api_full_reset(self, b, now):
        """Полный сброс шоу: удаляются все лебёдки (патч, пределы, Home, расстановка), экраны, группы, пресеты,
        последовательности и события таймкода. Остаются библиотека приборов и сетевые настройки Art-Net.
        Только при выключенных моторах. Копия шоу до сброса — в Shows/Удалённые."""
        if self.armed:
            raise ValueError('Сначала выключите моторы — сброс только при выключенных моторах')
        trash = os.path.join(SHOWS_DIR, 'Удалённые')
        os.makedirs(trash, exist_ok=True)
        backup = '%s до сброса %s' % (show_name(self.show_path), time.strftime('%Y-%m-%d %H-%M-%S'))
        save_file(os.path.join(trash, backup + '.json'), show_text(self.show))
        sh = default_show()
        sh['library'] = json.loads(json.dumps(self.show['library']))
        sh['artnet'] = json.loads(json.dumps(self.show['artnet']))
        sh['winches'] = []
        sh = normalize(sh)
        save_file(self.show_path, show_text(sh))
        self.switch(sh, self.show_path, now)
        return {'backup': backup}

    def api_show_import(self, b, now):
        data = b.get('data')
        if not isinstance(data, dict) or not isinstance(data.get('winches'), list):
            raise ValueError('Это не файл шоу Кинетики')
        sh = normalize(data)
        p = unique_path(b.get('name') or 'Импорт')
        save_file(p, show_text(sh))
        self.switch(sh, p, now)
        return {'name': show_name(p)}

    def api_show_folder(self, b, now):
        if sys.platform == 'win32':
            os.startfile(SHOWS_DIR)
        elif sys.platform == 'darwin':
            subprocess.Popen(['open', SHOWS_DIR])
        else:
            raise ValueError('Папка шоу: ' + SHOWS_DIR)

    # ---------- helpers ----------
    def changed(self):
        self.rev += 1
        self.dirty = True

    def winch(self, wid):
        for w in self.show['winches']:
            if w['id'] == wid:
                return w
        return None

    def ids(self, raw):
        if not raw:
            return []
        out = []
        for m in raw:
            m = int(fnum(m, -1))
            if m in self.rt and m not in out:
                out.append(m)
        return out

    def sync(self):
        dv, ids = self.show['device'], set()
        for w in self.show['winches']:
            ids.add(w['id'])
            if w['id'] not in self.rt:
                self.rt[w['id']] = {'pos': w['home'], 'est': w['home'], 'fade': None, 'fx': None, 'speed': float(dv['speed']),
                                    'reset_until': 0.0, 'out': [], 'cmd': None, 'tilt': 0.0, 'tfade': None, 'tout': None, 'mode': None, 'ovr': {}, 'kick_at': 0.0, 'kick_until': 0.0, 'kick_n': 0}
        for k in list(self.rt):
            if k not in ids:
                del self.rt[k]
        for fid, f in list(self.fx.items()):
            f['members'] = [m for m in f['members'] if m in ids]
            if not f['members']:
                del self.fx[fid]
            else:
                self.fx_coords(f)
        if self.seq and not self.find_seq(self.seq['id']):
            self.seq = None

    def coords(self, members, order='index', reverse=False, linked=True):
        """Фаза эффекта для каждой лебёдки. Связанные лебёдки (объект/экран) получают общую фазу."""
        idx = {w['id']: i for i, w in enumerate(self.show['winches'])}
        cols = self.show['layout']['cols']
        ms = sorted({m for m in members if m in idx}, key=lambda m: idx[m])
        if not ms:
            return [], {}, {}, {}, {}
        om = {}
        if linked:
            for o in self.show['objects']:
                for m in o['members']:
                    om[m] = 'o:' + o['id']
        unit = {m: om.get(m, 'w:%d' % m) for m in ms}
        grp = {}
        for m in ms:
            grp.setdefault(unit[m], []).append(m)
        v3 = self.show['layout'].get('v3d') or {}
        S, R = v3.get('step', 1.0), v3.get('row', 2.0)
        wm = {w['id']: w for w in self.show['winches']}

        def xy(m):    # реальное положение в пространстве (м) или по сетке сцены
            w = wm[m]
            if w.get('px') is not None and w.get('pz') is not None:
                return w['px'], w['pz']
            return (idx[m] % cols) * S, (idx[m] // cols) * R
        info = {k: (sum(xy(m)[0] for m in g) / len(g), sum(xy(m)[1] for m in g) / len(g),
                    min(idx[m] for m in g)) for k, g in grp.items()}
        keys = sorted(info, key=lambda k: info[k][2])
        rank = {k: i for i, k in enumerate(keys)}
        if order == 'x':
            raw = {k: info[k][0] for k in keys}
        elif order == 'y':
            raw = {k: info[k][1] for k in keys}
        elif order == 'radial':
            cx = sum(info[k][0] for k in keys) / len(keys)
            cy = sum(info[k][1] for k in keys) / len(keys)
            raw = {k: round(math.hypot(info[k][0] - cx, info[k][1] - cy), 4) for k in keys}
        else:
            raw = dict(rank)
        lo, hi = min(raw.values()), max(raw.values())
        n = len(set(raw.values()))
        uk = {k: ((raw[k] - lo) / (hi - lo) if hi > lo else 0.0) for k in keys}
        if reverse:
            uk = {k: 1 - v for k, v in uk.items()}
        u = {m: uk[unit[m]] for m in ms}
        uc = {m: (uk[unit[m]] * (n - 1) / n if n > 1 else 0.0) for m in ms}
        return ms, u, uc, unit, {m: rank[unit[m]] for m in ms}

    def fx_coords(self, f):
        p = f['params']
        _, f['u'], f['uc'], f['unit'], f['rk'] = self.coords(f['members'], p['order'], p['reverse'], p['linked'])

    def detach(self, m):
        r = self.rt[m]
        fid = r['fx']
        if fid in self.fx:
            f = self.fx[fid]
            if m in f['members']:
                f['members'].remove(m)
            if not f['members']:
                del self.fx[fid]
        r['fx'] = None

    FLOOR_GAP = 0.25   # м: запас до пола, когда лебёдка висит ниже своего хода

    def auto_max(self, w):
        """Нижний предел от высоты подвеса: лебёдка висит на py м (пусто — общая высота 3D), ход travel м (прибора
        или общий) — если ход длиннее, чем до пола, низ обрезается с запасом 25 см. %, 100 = без ограничения."""
        f = next((x for x in BUILTIN_FIXTURES + self.show['library'] if x['id'] == w['fixture']), {})
        v3 = self.show['layout'].get('v3d') or {}
        trv = fnum(f.get('travel')) or fnum(v3.get('travel'), 6) or 6
        py = w.get('py')
        h = fnum(py) if py is not None else (fnum(v3.get('height'), 12) or 12)
        free = h - self.FLOOR_GAP
        return 100.0 if free >= trv else clamp(free / trv * 100, 0, 100)

    def target(self, m, pos, fade, now):
        w, r = self.winch(m), self.rt.get(m)
        if not w or r is None:
            return
        self.detach(m)
        t = w['trim']                       # пределы физические, позиция — с учётом поправки
        am = self.auto_max(w)
        pos = clamp(fnum(pos), -t, am - t) if m in self.teach else clamp(fnum(pos), w['min'] - t, min(w['max'], am) - t)
        if fade <= 0:
            r['pos'], r['fade'] = pos, None
        else:
            r['fade'] = {'from': r['pos'], 'to': pos, 't0': now, 'dur': fade}

    def find_preset(self, pid):
        return next((p for p in self.show['presets'] if p['id'] == pid), None)

    def find_seq(self, sid):
        return next((q for q in self.show['sequences'] if q['id'] == sid), None)

    def recall(self, pid, fade, now):
        p = self.find_preset(pid)
        if not p:
            raise ValueError('Пресет не найден')
        f = p['fade'] if fade is None else clamp(fnum(fade, 3), 0, 600)
        fxl = [e for e in p.get('fx') or [] if e['members']]
        fxm = {m for e in fxl for m in e['members']}
        for k, v in p['pos'].items():
            m = int(k)
            if m in self.rt and m not in fxm:
                self.target(m, v, f, now)
        for e in fxl:                       # эффекты, записанные в пресет, запускаются заново
            prm = dict(e['params'])
            if f > 0:
                prm['fadein'] = f
            try:
                self.api_fx_start({'ids': e['members'], 'params': prm, 'base': e.get('base')}, now)
            except ValueError:
                pass
        for k, v in p.get('speed', {}).items():
            m = int(k)
            if m in self.rt:
                self.rt[m]['speed'] = v
        for k, v in (p.get('mode') or {}).items():  # режим движения
            m = int(k)
            if m in self.rt and self.mode_ch(self.winch(m)):
                self.rt[m]['mode'] = int(v)
        for k, v in (p.get('tilt') or {}).items():  # наклон (VDF T5F) — с тем же переходом
            m = int(k)
            if m in self.rt:
                self.set_tilt(m, v, f, now)
        for k, v in (p.get('cmd') or {}).items():  # «подъём по командам»: команда из пресета (только при включённых моторах)
            m = int(k)
            if m in self.rt:
                self.rt[m]['cmd'] = v if self.armed else None
        en = p.get('en') or {}
        if en:                               # Safety (мотор вкл / стоп) по лебёдкам
            for w in self.show['winches']:
                if str(w['id']) in en and w['enabled'] != bool(en[str(w['id'])]):
                    w['enabled'] = bool(en[str(w['id'])])
                    self.changed()
        self.last_preset = pid

    def fxp(self, p, base=None):
        b = dict(base or {'type': 'wave', 'lo': 0, 'hi': 100, 'period': 8, 'spread': 1, 'width': 0.15,
                          'order': 'index', 'reverse': False, 'fadein': 3, 'linked': True, 'rate': 100, 'mspeed': 0})
        if isinstance(p, dict):
            b.update(p)
        return {'type': b['type'] if b['type'] in FX_TYPES else 'wave',
                'lo': clamp(fnum(b['lo']), 0, 100), 'hi': clamp(fnum(b['hi'], 100), 0, 100),
                'period': clamp(fnum(b['period'], 8), 0.3, 600), 'spread': clamp(fnum(b['spread'], 1), 0, 10),
                'width': clamp(fnum(b['width'], 0.15), 0.02, 0.5),
                'order': b['order'] if b['order'] in ORDERS else 'index', 'reverse': bool(b['reverse']),
                'fadein': clamp(fnum(b['fadein'], 3), 0, 60), 'linked': b.get('linked', True) is not False,
                'rate': clamp(fnum(b.get('rate'), 100), 10, 400),        # скорость эффекта, %
                'mspeed': clamp(fnum(b.get('mspeed'), 0), 0, 100),       # скорость моторов, % (0 = не менять)
                # rel: off — между «верхней» и «нижней» точкой; center/down/up — от опорных (выставленных) позиций
                'rel': b.get('rel') if b.get('rel') in ('center', 'down', 'up') else 'off',
                'amp': clamp(fnum(b.get('amp'), 15), 1, 100)}

    def stop_fx(self, fid):
        f = self.fx.pop(fid, None)
        if f:
            for m in f['members']:
                if m in self.rt and self.rt[m]['fx'] == fid:
                    self.rt[m]['fx'] = None

    def run_cue(self, now):
        q = self.find_seq(self.seq['id'])
        cue = q['cues'][self.seq['idx']]
        self.seq['t0'] = now
        if self.find_preset(cue['preset']):
            self.recall(cue['preset'], cue['fade'], now)

    def advance(self, d, now):
        q = self.find_seq(self.seq['id']) if self.seq else None
        if not q or not q['cues']:
            self.seq = None
            return
        i = self.seq['idx'] + d
        if i >= len(q['cues']):
            if q['loop']:
                i = 0
            else:
                self.seq = None
                return
        self.seq['idx'] = max(0, i)
        self.run_cue(now)

    # ---------- API ----------
    def api_move(self, b, now):
        fade = clamp(fnum(b.get('fade')), 0, 600)
        if isinstance(b.get('abs'), dict):
            for k, v in b['abs'].items():
                self.target(int(fnum(k, -1)), v, fade, now)
        else:
            for m in self.ids(b.get('ids')):
                self.target(m, b.get('pos'), fade, now)

    def api_shape(self, b, now):
        sh = b.get('shape') if b.get('shape') in SHAPES else 'flat'
        ms, u, _, unit, rk = self.coords(self.ids(b.get('ids')), b.get('order', 'index'), bool(b.get('reverse')),
                                         b.get('linked', True) is not False)
        if not ms:
            raise ValueError('Выделите лебёдки')
        lo, hi = clamp(fnum(b.get('lo')), 0, 100), clamp(fnum(b.get('hi'), 100), 0, 100)
        fade = clamp(fnum(b.get('fade'), 3), 0, 600)
        idx = {w['id']: i for i, w in enumerate(self.show['winches'])}
        cols = self.show['layout']['cols']
        for m in ms:
            x = u[m]
            v = {'flat': 0.0, 'line': x, 'v': 1 - abs(2 * x - 1), 'a': abs(2 * x - 1),
                 'sine': 0.5 - 0.5 * math.cos(2 * math.pi * x),
                 'arc': math.sqrt(max(0.0, 1 - (2 * x - 1) ** 2)),
                 'checker': float(rk[m] % 2 if unit[m][0] == 'o' else (idx[m] % cols + idx[m] // cols) % 2),
                 'random': random.random()}[sh]
            self.target(m, lo + (hi - lo) * v, fade, now)

    def api_home(self, b, now):
        fade = clamp(fnum(b.get('fade'), 3), 0, 600)
        ms = self.ids(b.get('ids')) or list(self.rt)
        for m in ms:
            self.target(m, self.winch(m)['home'], fade, now)
            self.set_tilt(m, 0, fade, now)        # «Домой» — и наклон ровно

    def api_stop(self, b, now):
        self.fx.clear()
        self.seq = None
        for r in self.rt.values():
            r['fade'], r['fx'], r['cmd'] = None, None, None
            r['tfade'] = None
            r['ovr'] = {}

    def api_teach(self, b, now):
        self.teach = set(self.ids(b.get('ids'))) if b.get('on') else set()

    def api_arm(self, b, now):
        self.armed = bool(b.get('on'))
        if not self.armed:                       # после выключения моторов команды не возобновляются сами
            for r in self.rt.values():
                r['cmd'] = None
                r['ovr'] = {}                    # и ручной тест каналов снимается

    def api_align(self, b, now):
        """Запомнить выравнивание: лебёдки экрана выставлены так, что экран (ферма) висит ровно.
        Каждой — поправка = её отличие от средней по экрану; экран считает это положение «ровным».
        Физически ничего не двигается (позиция + поправка остаются прежними)."""
        ms = self.ids(b.get('ids'))
        if not ms:
            raise ValueError('Выделите экран')
        units, done = {}, set()
        for m in ms:
            o = next((o for o in self.show['objects'] if m in o['members']), None)
            key = 'o:' + o['id'] if o else 'sel'
            units.setdefault(key, set()).update(o['members'] if o else [m])
        out = {}
        for mem in units.values():
            mem = [m for m in mem if m in self.rt and self.winch(m)]
            if len(mem) < 2:
                continue
            mean = sum(self.rt[m]['pos'] for m in mem) / len(mem)
            for m in mem:
                w, r = self.winch(m), self.rt[m]
                nt = clamp(w['trim'] + r['pos'] - mean, -50, 50)
                r['pos'] += w['trim'] - nt          # физическое положение не меняется
                r['fade'] = None
                w['trim'] = round(nt, 2)
                out[str(m)] = w['trim']
                done.add(m)
        if not done:
            raise ValueError('Выделите экран из 2+ лебёдок (или 2+ лебёдки)')
        self.changed()
        return {'trim': out}

    def api_align_reset(self, b, now):
        """Сбросить выравнивание: поправки = 0. Экран снова ровняется по пределам без поправок — лебёдки могут
        сдвинуться, поэтому только при выключенных моторах."""
        if self.armed:
            raise ValueError('Сначала выключите моторы — после сброса лебёдки могут сдвинуться')
        n = 0
        for m in self.ids(b.get('ids')) or []:
            w, r = self.winch(m), self.rt.get(m)
            if w and r and w['trim']:
                r['pos'] = clamp(r['pos'] + w['trim'], 0, 100)
                r['fade'] = None
                w['trim'], n = 0.0, n + 1
        self.changed()
        return {'n': n}

    def cmd_fix(self, w):
        f = next((x for x in BUILTIN_FIXTURES + self.show['library'] if x['id'] == w['fixture']), None)
        return bool(f) and any(c['role'] in CMD_ROLES for c in f['ch'])

    def tilt_ch(self, w):
        f = next((x for x in BUILTIN_FIXTURES + self.show['library'] if x['id'] == w['fixture']), None)
        return next((c for c in f['ch'] if c['role'] == 'tilt'), None) if f else None

    def set_tilt(self, m, t, fade, now):
        w, r = self.winch(m), self.rt.get(m)
        if not w or r is None or not self.tilt_ch(w):
            return False
        t = clamp(fnum(t), -100, 100)
        if abs(t - (r['tfade']['to'] if r['tfade'] else r['tilt'])) >= 0.5:
            tk = self.show['device']['tkick']
            r['kick_at'] = now + tk['d']
            r['kick_until'], r['kick_n'] = r['kick_at'] + tk['t'], r['kick_n'] + 1
        if fade <= 0:
            r['tilt'], r['tfade'] = t, None
        else:
            r['tfade'] = {'from': r['tilt'], 'to': t, 't0': now, 'dur': fade}
        return True

    def mode_ch(self, w):
        f = next((x for x in BUILTIN_FIXTURES + self.show['library'] if x['id'] == w['fixture']), None)
        return next((c for c in f['ch'] if c['role'] == 'mode'), None) if f else None

    def api_mode(self, b, now):
        """Режим движения (Медленно / Средне / Быстро) — номер варианта прибора; abs {id: номер}."""
        items = b['abs'].items() if isinstance(b.get('abs'), dict) else [(m, b.get('mode')) for m in self.ids(b.get('ids'))]
        n = 0
        for k, v in items:
            m = int(fnum(k, -1))
            w = self.winch(m)
            c = self.mode_ch(w) if w else None
            if c:
                self.rt[m]['mode'] = int(clamp(fnum(v), 0, len(c['opts']) - 1))
                n += 1
        if not n:
            raise ValueError('У выделенных лебёдок нет канала «Режим движения»')

    def api_override(self, b, now):
        """Ручной тест каналов: держать на канале ch (1…) лебёдки id значение value (0–255); value null — снять;
        clear — снять все. Действует только при включённых моторах; «Стоп» и выключение моторов снимают тест."""
        if b.get('clear'):
            for r in self.rt.values():
                r['ovr'] = {}
            return
        m = int(fnum(b.get('id'), -1))
        if m not in self.rt:
            raise ValueError('Нет такой лебёдки')
        ch = int(fnum(b.get('ch'), 0))
        if ch < 1 or ch > 32:
            raise ValueError('Номер канала 1…32')
        if b.get('value') is None:
            self.rt[m]['ovr'].pop(ch, None)
        else:
            self.rt[m]['ovr'][ch] = b255(b.get('value'), 0)

    def api_tilt(self, b, now):
        """Наклон лебёдок с каналом «Наклон»: tilt −100 (влево) … 0 (ровно) … +100 (вправо), или abs {id: значение}."""
        fade = clamp(fnum(b.get('fade')), 0, 600)
        if isinstance(b.get('abs'), dict):
            n = sum(self.set_tilt(int(fnum(k, -1)), v, fade, now) for k, v in b['abs'].items())
        else:
            n = sum(self.set_tilt(m, b.get('tilt'), fade, now) for m in self.ids(b.get('ids')))
        if not n:
            raise ValueError('У выделенных лебёдок нет канала «Наклон»')

    def api_cmd(self, b, now):
        """Команда «подъёму по командам»: up / down / p1 / p2 / p3, или пусто — стоп."""
        c = b.get('cmd') or None
        if c not in (None, 'up', 'down', 'p1', 'p2', 'p3'):
            raise ValueError('Неизвестная команда')
        if c and not self.armed:
            raise ValueError('Сначала включите моторы')
        n = 0
        for m in self.ids(b.get('ids')) or [w['id'] for w in self.show['winches']]:
            w = self.winch(m)
            if w and self.cmd_fix(w):
                self.rt[m]['cmd'], n = c, n + 1
        if not n:
            raise ValueError('Среди выделенных нет приборов с командами')
        return {'n': n}

    def api_master(self, b, now):
        self.master = clamp(fnum(b.get('value'), 1), 0, 1)

    def api_speed(self, b, now):
        v = clamp(fnum(b.get('value'), 60), 1, 100)
        for m in self.ids(b.get('ids')):
            self.rt[m]['speed'] = v

    def api_reset(self, b, now):
        fixmap = {f['id']: f for f in BUILTIN_FIXTURES}
        fixmap.update({f['id']: f for f in self.show['library']})
        base = self.show['device']['reset_time']
        for m in self.ids(b.get('ids')) or list(self.rt):
            w = self.winch(m)
            f = fixmap.get(w['fixture'], BUILTIN_FIXTURES[0]) if w else BUILTIN_FIXTURES[0]
            hold = max([base] + [c.get('hold', 0) for c in f['ch'] if (c['role'] in ('safety', 'mode') and 'reset' in c) or c['role'] == 'reset'])
            self.rt[m]['reset_until'] = now + hold

    def api_preset_store(self, b, now):
        ms = self.ids(b.get('ids')) or [w['id'] for w in self.show['winches']]
        pos = {str(m): round(self.rt[m]['pos'], 4) for m in ms}
        spd = {str(m): round(self.rt[m]['speed'], 3) for m in ms}
        enm = {str(m): bool(self.winch(m)['enabled']) for m in ms}
        cmd = {str(m): self.rt[m]['cmd'] for m in ms if self.cmd_fix(self.winch(m))}
        tlt = {str(m): round(self.rt[m]['tilt'], 2) for m in ms if self.tilt_ch(self.winch(m))}
        mdl = {str(m): self.rt[m]['mode'] for m in ms if self.rt[m]['mode'] is not None and self.mode_ch(self.winch(m))}
        fxl = []
        if b.get('fx', True) is not False:
            inset = set(ms)
            for fx in self.fx.values():
                mem = [m for m in fx['members'] if m in inset]
                if mem:
                    fxl.append({'params': dict(fx['params']), 'members': mem,
                                'base': {str(m): round(fx['base'].get(m, self.rt[m]['pos']), 4) for m in mem}})
        pid = b.get('id')
        if pid:
            p = self.find_preset(pid)
            if not p:
                raise ValueError('Пресет не найден')
            p['pos'], p['speed'], p['fx'], p['en'], p['cmd'] = pos, spd, fxl, enm, cmd
            p['tilt'], p['mode'] = tlt, mdl
        else:
            n = len(self.show['presets']) + 1
            p = {'id': 'p%x%02x' % (int(time.time() * 1000), random.randint(0, 255)),
                 'name': (str(b.get('name') or '').strip() or 'Пресет %d' % n)[:40],
                 'fade': clamp(fnum(b.get('fade'), 3), 0, 600), 'pos': pos, 'speed': spd, 'fx': fxl, 'en': enm, 'cmd': cmd, 'tilt': tlt, 'mode': mdl}
            self.show['presets'].append(p)
        self.last_preset = p['id']
        self.changed()
        return {'id': p['id']}

    def api_preset_recall(self, b, now):
        self.recall(str(b.get('id')), b.get('fade'), now)

    def api_fx_start(self, b, now):
        p = self.fxp(b.get('params'))
        ms, u, uc, unit, rk = self.coords(self.ids(b.get('ids')), p['order'], p['reverse'], p['linked'])
        if not ms:
            raise ValueError('Выделите лебёдки')
        for m in ms:
            self.detach(m)
        fid = self.fx_next
        self.fx_next += 1
        bb = b.get('base') if isinstance(b.get('base'), dict) else {}
        base = {}
        for m in ms:                         # опорная позиция: из пресета, иначе куда лебёдка едет / где стоит
            r = self.rt[m]
            base[m] = clamp(fnum(bb.get(str(m)), r['fade']['to'] if r['fade'] else r['pos']), 0, 100)
        self.fx[fid] = {'id': fid, 'params': p, 'members': ms, 'u': u, 'uc': uc, 'unit': unit, 'rk': rk, 't0': now, 'ph': 0.0,
                        'start': {m: self.rt[m]['pos'] for m in ms}, 'base': base, 'rnd': {}}
        for m in ms:
            self.rt[m]['fx'], self.rt[m]['fade'] = fid, None
            if p['mspeed'] > 0:
                self.rt[m]['speed'] = p['mspeed']
        return {'id': fid}

    def api_fx_update(self, b, now):
        f = self.fx.get(int(fnum(b.get('id'), -1)))
        if not f:
            raise ValueError('Эффект уже остановлен')
        f['params'] = self.fxp(b.get('params'), f['params'])
        if f['params']['mspeed'] > 0:
            for m in f['members']:
                self.rt[m]['speed'] = f['params']['mspeed']
        self.fx_coords(f)

    def api_fx_stop(self, b, now):
        if b.get('all'):
            for fid in list(self.fx):
                self.stop_fx(fid)
        else:
            self.stop_fx(int(fnum(b.get('id'), -1)))

    def api_seq_play(self, b, now):
        q = self.find_seq(str(b.get('id')))
        if not q or not q['cues']:
            raise ValueError('В шоу нет шагов')
        self.seq = {'id': q['id'], 'idx': int(clamp(fnum(b.get('idx')), 0, len(q['cues']) - 1)), 't0': now}
        self.run_cue(now)

    def api_seq_go(self, b, now):
        if self.seq:
            self.advance(1, now)
        else:
            raise ValueError('Шоу не запущено')

    def api_seq_back(self, b, now):
        if self.seq:
            self.advance(-1, now)

    def api_seq_stop(self, b, now):
        self.seq = None

    # ---------- таймкод ----------
    def tc_raw(self, now):
        c, T = self.show['timecode'], self.tc
        if c['source'] == 'internal':
            return T['base'] + (now - T['start'] if T['run'] else 0.0)
        if T['rx'] is None or now - T['rx_at'] > 1.0:
            return None
        return T['rx']

    def fire(self, e, now):
        a, fade = e['action'], e['fade']
        try:
            if a == 'preset' and self.find_preset(e['ref']):
                self.recall(e['ref'], fade, now)
            elif a == 'seq' and self.find_seq(e['ref']):
                self.api_seq_play({'id': e['ref']}, now)
            elif a == 'seq_stop':
                self.seq = None
            elif a == 'fx':
                self.api_fx_start({'ids': e.get('members') or [], 'params': e.get('params')}, now)
            elif a == 'fx_stop':
                self.api_fx_stop({'all': True}, now)
            elif a == 'stop':
                self.api_stop({}, now)
            elif a == 'home':
                self.api_home({'fade': 3 if fade is None else fade}, now)
        except ValueError:
            pass
        self.tc['last'] = e['id']

    def tc_tick(self, now):
        c, T = self.show['timecode'], self.tc
        raw = self.tc_raw(now)
        if not c['enabled'] or raw is None:
            T['prev'] = None
            return
        cur, prev = raw - c['offset'], T['prev']
        if prev is not None and -0.5 < cur - prev < 0:      # дрожание/пакеты не по порядку
            return
        T['prev'] = cur
        evs = c['events']
        if prev is None or cur < prev or cur - prev > 1.0:  # старт, перемотка, возврат сигнала
            if c['chase']:
                past = [e for e in evs if e['t'] <= cur + 1e-6]
                if past:
                    self.fire(past[-1], now)
            return
        for e in evs:
            if prev < e['t'] <= cur:
                self.fire(e, now)

    def api_tc(self, b, now):
        T, off = self.tc, self.show['timecode']['offset']
        cmd = b.get('cmd')
        if cmd == 'play' and not T['run']:
            T['start'], T['run'] = now, True
        elif cmd == 'pause' and T['run']:
            T['base'] += now - T['start']
            T['run'] = False
        elif cmd == 'stop':
            T['run'], T['base'], T['prev'] = False, off, None
        elif cmd == 'seek':
            T['base'], T['start'], T['prev'] = off + max(0.0, fnum(b.get('t'))), now, None

    def api_ltc(self, b, now):
        if self.show['timecode']['source'] == 'ltc':
            self.tc['rx'] = clamp(fnum(b.get('t')), 0, 172800)
            self.tc['rx_at'] = now
            self.tc['rx_fps'] = fnum(b.get('fps'), 25)

    def api_tc_enable(self, b, now):
        self.show['timecode']['enabled'] = bool(b.get('on'))
        self.tc['prev'] = None
        self.changed()

    def api_tc_fire(self, b, now):
        e = next((x for x in self.show['timecode']['events'] if x['id'] == b.get('id')), None)
        if not e:
            raise ValueError('Событие не найдено')
        self.fire(e, now)

    def rx_loop(self):
        while self.running:
            with self.lock:
                c = self.show['timecode']
                want = c['port'] if c['source'] == 'artnet' else None
            if want != self.rx_port:
                try:
                    if self.rx_sock:
                        self.rx_sock.close()
                except OSError:
                    pass
                self.rx_sock, self.rx_port = None, want
                if want:
                    try:
                        r = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
                        r.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
                        if hasattr(socket, 'SO_REUSEPORT'):
                            try:
                                r.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEPORT, 1)
                            except OSError:
                                pass
                        r.bind(('', want))
                        r.settimeout(0.5)
                        self.rx_sock, self.tc['err'] = r, ''
                    except OSError as e:
                        self.tc['err'] = 'порт %d занят (%s)' % (want, e)
                        time.sleep(2)
                        self.rx_port = None
                        continue
            if not self.rx_sock:
                time.sleep(0.3)
                continue
            try:
                data, _ = self.rx_sock.recvfrom(2048)
            except socket.timeout:
                continue
            except OSError:
                time.sleep(0.2)
                continue
            sink = self.poll_sink
            if sink and len(data) > 10 and data[:8] == b'Art-Net\x00' and struct.unpack('<H', data[8:10])[0] == 0x2100:
                try:
                    sink(data, _[0])
                except Exception:
                    pass
                continue
            if len(data) >= 19 and data[:8] == b'Art-Net\x00' and struct.unpack('<H', data[8:10])[0] == 0x9700 \
                    and self.show['timecode']['source'] == 'artnet':
                fr, se, mi, ho, ty = data[14], data[15], data[16], data[17], data[18]
                fps = (24, 25, 29.97, 30)[ty & 3]
                with self.lock:
                    self.tc['rx'] = ho * 3600 + mi * 60 + se + fr / fps
                    self.tc['rx_at'] = time.monotonic()
                    self.tc['rx_fps'] = fps

    def api_config(self, b, now):
        for k in ('artnet', 'device', 'library', 'layout', 'winches', 'groups', 'objects', 'presets', 'sequences', 'timecode'):
            if k in b:
                self.show[k] = b[k]
        self.show = normalize(self.show)
        self.sync()
        self.changed()

    def api_quit(self, b, now):
        """Корректный выход по запросу (например, при запуске новой версии)."""
        def stop():
            time.sleep(0.2)
            if SRV:
                SRV.shutdown()
        threading.Thread(target=stop, daemon=True).start()

    def api_example(self, b, now):
        p = unique_path(EXAMPLE_NAME)
        sh = example_show()
        save_file(p, show_text(sh))
        self.switch(sh, p, now)
        return {'name': show_name(p)}

    def api_show(self, b, now):
        self.show = normalize(b)
        self.rt, self.fx, self.seq = {}, {}, None
        self.tc['prev'] = None
        self.sync()
        self.changed()

    def handle(self, path, b):
        fn = getattr(self, 'api_' + path.strip('/').replace('api/', '', 1).replace('/', '_'), None)
        if not fn:
            raise ValueError('Неизвестная команда')
        with self.lock:
            return fn(b if isinstance(b, dict) else {}, time.monotonic()) or {}

    # ---------- engine ----------
    def fx_pos(self, f, m, now):
        p, ph = f['params'], f['ph']
        t, u, sp = p['type'], f['u'].get(m, 0.0), p['spread']
        if t == 'wave':
            v = 0.5 - 0.5 * math.cos(2 * math.pi * (ph - u * sp))
        elif t == 'breathe':
            v = 0.5 - 0.5 * math.cos(2 * math.pi * ph)
        elif t == 'pingpong':
            v = ease(1 - abs(2 * frac(ph - u * sp) - 1))
        elif t == 'standing':
            v = 0.5 - 0.5 * math.cos(2 * math.pi * ph) * math.cos(2 * math.pi * u * max(sp, 0.25))
        elif t == 'chase':
            x = frac(ph - f['uc'].get(m, 0.0))
            d, w = min(x, 1 - x), p['width']
            v = 0.5 + 0.5 * math.cos(math.pi * d / w) if d < w else 0.0
        elif t == 'cascade':     # домино: по очереди вниз, по очереди вверх
            x = frac(ph)
            v = ease((x - u * 0.35) / 0.15) - ease((x - 0.5 - u * 0.35) / 0.15)
        elif t == 'fill':        # наполнение: по очереди вниз, все вместе вверх
            x = frac(ph)
            v = ease((x - u * 0.55) / 0.15) * (1 - ease((x - 0.8) / 0.2))
        elif t == 'bounce':      # мячики: отскок от верхней точки
            v = abs(math.sin(math.pi * (ph - u * sp)))
        elif t == 'pulse':       # пульс: быстро вниз, плавно вверх
            x = frac(ph - u * sp)
            v = ease(x / 0.18) if x < 0.18 else 1 - ease((x - 0.18) / 0.82)
        elif t == 'morph':       # V <-> Λ
            v = 0.5 + 0.5 * math.cos(2 * math.pi * ph) * (1 - 2 * abs(2 * u - 1))
        elif t == 'seesaw':      # качели: линия качается вокруг центра
            v = 0.5 + 0.5 * math.sin(2 * math.pi * ph) * (2 * u - 1)
        elif t == 'mirror':      # волна из центра к краям (при «От центра» — по расстоянию в пространстве)
            mm = u if p['order'] == 'radial' else abs(2 * u - 1)
            v = 0.5 - 0.5 * math.cos(2 * math.pi * (ph - mm * sp))
        elif t == 'ripple':      # затухающая рябь от центра
            mm = u if p['order'] == 'radial' else abs(2 * u - 1)
            v = 0.5 - 0.5 * (1 - 0.75 * mm) * math.cos(2 * math.pi * (ph - mm * sp))
        elif t == 'flow':        # течение: две волны с разной частотой
            v = 0.5 + 0.25 * math.sin(2 * math.pi * (ph + u * 1.7)) + 0.25 * math.sin(2 * math.pi * (ph * 1.618 - u * 2.3 + 0.3))
        elif t == 'alternate':   # чёт/нечёт навстречу
            v = 0.5 - 0.5 * math.cos(2 * math.pi * ph + math.pi * (f.get('rk', {}).get(m, 0) % 2))
        else:  # random
            key = f.get('unit', {}).get(m, m)
            s = f['rnd'].get(key)
            if s is None or now - s['t0'] >= s['dur']:
                a = s['b'] if s else random.random()
                s = {'a': a, 'b': random.random(), 't0': now, 'dur': p['period'] * 100.0 / p['rate'] * (0.6 + 0.8 * random.random())}
                f['rnd'][key] = s
            v = s['a'] + (s['b'] - s['a']) * ease((now - s['t0']) / s['dur'])
        rel = p.get('rel', 'off')
        if rel == 'off':
            pos = p['lo'] + (p['hi'] - p['lo']) * v
        else:
            b0 = f.get('base', {}).get(m, f['start'].get(m, 50))
            pos = b0 + p['amp'] * (2 * v - 1 if rel == 'center' else (v if rel == 'down' else -v))
        if p['fadein'] > 0:
            k = (now - f['t0']) / p['fadein']
            if k < 1:
                st = f['start'].get(m, pos)
                pos = st + (pos - st) * ease(k)
        return pos

    def tick(self, now, dt):
        sh, dv = self.show, self.show['device']
        self.tc_tick(now)
        if self.seq:
            q = self.find_seq(self.seq['id'])
            if not q or not q['cues']:
                self.seq = None
            else:
                self.seq['idx'] = min(self.seq['idx'], len(q['cues']) - 1)
                cue = q['cues'][self.seq['idx']]
                if cue['hold'] is not None and now - self.seq['t0'] >= cue['fade'] + cue['hold']:
                    self.advance(1, now)
        for f in self.fx.values():
            f['ph'] += dt * f['params']['rate'] / 100.0 / f['params']['period']
        fixmap = {f['id']: f for f in BUILTIN_FIXTURES}
        fixmap.update({f['id']: f for f in sh['library']})
        # пределы: у экрана (объекта) — самый строгий предел из его лебёдок, чтобы экран не перекашивало
        lim = {w['id']: (w['min'] - w['trim'], min(w['max'], self.auto_max(w)) - w['trim']) for w in sh['winches']}   # с учётом поправки и пола
        for o in sh['objects']:
            ls = [lim[m] for m in o['members'] if m in lim]
            if ls:
                lo_, hi_ = max(x[0] for x in ls), min(x[1] for x in ls)
                if lo_ <= hi_:
                    for m in o['members']:
                        lim[m] = (lo_, hi_)
        for m in self.teach:
            if m in lim:
                w = self.winch(m)
                lim[m] = (-w['trim'], self.auto_max(w) - w['trim']) if w else (0.0, 100.0)
        unis = {}
        for w in sh['winches']:
            r = self.rt[w['id']]
            p = r['pos']
            f = self.fx.get(r['fx']) if r['fx'] else None
            if f:
                p = self.fx_pos(f, w['id'], now)
            elif r['fx']:
                r['fx'] = None
            elif r['fade']:
                fd = r['fade']
                k = (now - fd['t0']) / fd['dur']
                if k >= 1:
                    p, r['fade'] = fd['to'], None
                else:
                    p = fd['from'] + (fd['to'] - fd['from']) * ease(k)
            fxc = fixmap.get(w['fixture'], BUILTIN_FIXTURES[0])
            iscmd = any(c['role'] in CMD_ROLES for c in fxc['ch'])
            if iscmd:                      # позиции нет — шарик на экране едет примерно туда, куда ведёт команда
                r['fade'] = r['fx'] = None
                p = r['pos']
                if r['cmd'] and self.armed and w['enabled']:
                    tgt, step = CMD_VIEW[r['cmd']], max(0.5, clamp(r['speed'] * self.master, 0, 100)) * 0.15 * dt
                    p = min(tgt, p + step) if tgt > p else max(tgt, p - step)
            p = clamp(p, *lim[w['id']])
            r['pos'] = p
            # 1.32: где лебёдка на самом деле (примерно) — догоняет цель со своей скоростью vmax (см/с) × «Скорость» × общий
            vm = fnum(fxc.get('vmax'), 0)
            e = r.get('est')
            if vm > 0 and not iscmd:
                if e is None:
                    e = p
                if self.armed and w['enabled']:
                    trv = fnum(fxc.get('travel')) or fnum((sh['layout'].get('v3d') or {}).get('travel'), 6) or 6
                    step = vm * clamp(r['speed'] * self.master, 0, 100) / 100.0 / trv * dt    # %/тик
                    e = p if abs(p - e) <= step else e + (step if p > e else -step)
                r['est'], r['estv'] = e, True
                if f:                  # эффект: DMX не обгоняет лебёдку — шлём то, что она реально успевает
                    p = e
            else:
                r['est'], r['estv'] = p, False      # скорость неизвестна — считаем, что лебёдка там, куда послали
            if r['tfade']:
                td = r['tfade']
                k = (now - td['t0']) / td['dur'] if td['dur'] > 0 else 1
                if k >= 1:
                    r['tilt'], r['tfade'] = td['to'], None
                else:
                    r['tilt'] = td['from'] + (td['to'] - td['from']) * ease(k)
            ph = clamp(p + w['trim'], 0, 100)          # на выход — с поправкой этой лебёдки
            raw = 1 - ph / 100.0 if w['invert'] else ph / 100.0
            v16 = int(round(raw * 65535))
            sp = clamp(r['speed'] * self.master, 0, 100)
            out = []
            chs = fixmap.get(w['fixture'], BUILTIN_FIXTURES[0])['ch']
            km = self.show['device']['tkick']['m']
            kick = (km != 'off' and r['kick_at'] <= now < r['kick_until'] and self.armed and w['enabled']
                    and any(c['role'] == 'mode' and c.get('kick') for c in chs))
            for c in chs:
                role = c['role']
                if role == 'safety':
                    if 'reset' in c and now < r['reset_until']:
                        out.append(c['reset'])
                    elif now < r['reset_until'] and any(x['role'] == 'reset' and x.get('arm') for x in chs):
                        out.append(c['on'])     # EastSun: сброс принимается только при включённом моторе
                    else:
                        out.append(c['on'] if (self.armed and w['enabled']) else c['off'])
                elif role == 'pos_hi':
                    out.append(v16 >> 8)
                elif role == 'pos_lo':
                    out.append(v16 & 255)
                elif role == 'pos8':
                    out.append(int(round(raw * 255)))
                elif role == 'speed' and 'brake' in c and not (self.armed and w['enabled']):
                    out.append(c['brake'])      # моторы выключены — тормоз (VDF «Brake & speed»)
                elif role == 'speed':   # ES-L32: fast=1, slow=255 (инверсия)
                    v = c['slow'] if sp <= 0 else int(round(c['slow'] + (c['fast'] - c['slow']) * sp / 100))
                    if kick and km == 'speed':
                        d = 1 + r['kick_n'] % 2
                        v = v - d if v > d else v + d
                    out.append(v)
                elif role == 'reset':
                    out.append(c['val'] if now < r['reset_until'] else c['idle'])
                elif role in CMD_ROLES:
                    on = self.armed and w['enabled'] and r['cmd'] == CMD_ROLES[role]
                    out.append(c['on'] if on else c['off'])
                elif role == 'mode':
                    if 'reset' in c and now < r['reset_until']:
                        out.append(c['reset'])
                    elif 'off' in c and not (self.armed and w['enabled']):
                        out.append(c['off'])
                    else:
                        mi = c['def'] if r['mode'] is None else min(r['mode'], len(c['opts']) - 1)
                        v = c['opts'][mi][1]
                        if kick and c.get('kick'):
                            if km == 'mode' and len(c['opts']) > 1:      # соседний режим (Быстро → Средне) и обратно
                                v = c['opts'][mi - 1 if mi > 0 else mi + 1][1]
                            elif km == 'brake':                           # на миг тормоз (0)
                                v = c.get('off', 0)
                            elif km == 'nudge':                           # сдвиг на 1–2, режим тот же
                                d = 1 + r['kick_n'] % 2
                                v = v - d if v >= d else v + d
                        out.append(v)
                elif role in ('tilt', 'tilt2'):
                    # при выключенных моторах наклон держит последнее отправленное значение (не дёргается сам)
                    to = r['tout'] if isinstance(r['tout'], dict) else {}
                    if role not in to or (self.armed and w['enabled']):
                        to[role] = tilt_dmx(c, (-r['tilt'] if w['tinv'] else r['tilt']) if self.armed and w['enabled'] else 0)
                    r['tout'] = to
                    out.append(to[role])
                else:
                    out.append(c['val'])
            if r['ovr'] and self.armed:            # ручной тест каналов (вкладка «Каналы») — поверх всего
                for ch, v in r['ovr'].items():
                    if ch <= len(out):
                        out[ch - 1] = v
            r['out'] = out
            buf = unis.get(w['universe'])
            if buf is None:
                buf = unis[w['universe']] = bytearray(512)
            a = w['address'] - 1
            for i, v in enumerate(out):
                if a + i < 512:
                    buf[a + i] = v
        return unis

    def get_sock(self, bind, now):
        if self.sock is not None and self.sock_key == bind:
            return self.sock
        if self.sock_key == bind and now < self.sock_retry:
            return None
        try:
            if self.sock:
                self.sock.close()
        except OSError:
            pass
        self.sock, self.sock_key = None, bind
        try:
            s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            s.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
            if bind:
                s.bind((bind, 0))
            self.sock, self.sock_err = s, ''
            return s
        except OSError as e:
            self.sock_err = 'сетевая карта %s: %s' % (bind, e)
            self.sock_retry = now + 2
            return None

    def run(self):
        last = tstat = time.monotonic()
        seq = frames = 0
        while self.running:
            t = time.monotonic()
            dt, last = min(0.25, t - last), t
            snap = None
            try:
                with self.lock:
                    unis = self.tick(t, dt)
                    a = dict(self.show['artnet'])
                    if self.dirty and t - self.saved_at > 1.0:
                        snap = (self.show_path, show_text(self.show))
                        self.dirty, self.saved_at = False, t
            except Exception:
                traceback.print_exc()
                time.sleep(0.2)
                continue
            if snap:
                save_file(*snap)
            err = ''
            if a['enabled']:
                s = self.get_sock(a['bind'], t)
                if s is None:
                    err = self.sock_err
                else:
                    seq = seq % 255 + 1
                    for u, buf in unis.items():
                        try:
                            s.sendto(artdmx(seq, u, buf), (a['ip'], a['port']))
                        except OSError as e:
                            err = str(e)
            frames += 1
            if t - tstat >= 1:
                self.stats['fps'] = round(frames / (t - tstat))
                frames, tstat = 0, t
            self.stats['error'] = err
            self.stats['universes'] = sorted(unis)
            wait = 1.0 / a['fps'] - (time.monotonic() - t)
            if wait > 0:
                time.sleep(wait)

    def state(self):
        with self.lock:
            now = time.monotonic()
            sq = None
            if self.seq:
                q = self.find_seq(self.seq['id'])
                cue = q['cues'][self.seq['idx']] if q and q['cues'] else None
                if cue:
                    sq = {'id': self.seq['id'], 'idx': self.seq['idx'], 't': round(now - self.seq['t0'], 2),
                          'dur': None if cue['hold'] is None else cue['fade'] + cue['hold']}
            c, T = self.show['timecode'], self.tc
            raw = self.tc_raw(now)
            tcs = {'src': c['source'], 'en': c['enabled'], 't': None if raw is None else round(raw - c['offset'], 3),
                   'raw': None if raw is None else round(raw, 3),
                   'fps': c['fps'] if c['source'] == 'internal' else T['rx_fps'],
                   'err': T['err'] if c['source'] == 'artnet' else '', 'last': T['last'], 'run': T['run']}
            return {
                'version': VERSION, 'show': show_name(self.show_path), 'rev': self.rev, 'armed': self.armed, 'master': self.master,
                'pos': {w: round(r['pos'], 4) for w, r in self.rt.items()},
                'est': {w: round(r['est'], 3) for w, r in self.rt.items() if r.get('estv')},
                'spd': {w: round(r['speed'], 3) for w, r in self.rt.items()},
                'out': {w: r['out'] for w, r in self.rt.items()},
                'fx': [{'id': f['id'], 'members': f['members'], 'params': f['params']} for f in self.fx.values()],
                'fxOf': {w: r['fx'] for w, r in self.rt.items() if r['fx']},
                'cmd': {w: r['cmd'] for w, r in self.rt.items() if r.get('cmd')},
                'tilt': {w: round(r['tilt'], 2) for w, r in self.rt.items() if r['tilt'] or r['tfade']},
                'mode': {w: r['mode'] for w, r in self.rt.items() if r['mode'] is not None},
                'ovr': {w: r['ovr'] for w, r in self.rt.items() if r['ovr']},
                'seq': sq, 'lastPreset': self.last_preset,
                'tc': tcs, 'teach': sorted(self.teach),
                'stats': dict(self.stats), 'ifaces': self.ifaces,
                'updp': UPD['prog'] if UPD['busy'] else None,
            }

    def shutdown(self):
        with self.lock:
            self.armed = False          # Safety → выкл перед выходом
        time.sleep(0.35)
        self.running = False
        with self.lock:
            snap = (self.show_path, show_text(self.show))
        save_file(*snap)


# ---------- обновления (фирменная кнопка «⟳ версия», как в других программах VIDEO LAND) ----------
# Программа смотрит релизы на GitHub: последний опубликованный (не черновик) с тегом winch-v<версия>
# и установщиком Kinetika_Setup_<версия>.exe (до 1.16 — WinchControl_Setup_). Скачивает, сверяет SHA-256, запускает установщик тихо
# (/SILENT /UPDATE=1) и выходит — моторы выключаются, шоу сохраняется; установщик запускает новую версию сам.
# Сеть и скачивание — вне блокировки движка, чтобы Art-Net не притормаживал.
UPDATE_REPO = 'slavahoh1976-ops/-tz'
UPDATE_TAG = 'winch-v'
DL_PAGE = 'https://slavahoh1976-ops.github.io/-tz/kinetika/'    # страница скачивания (Windows и Mac)
UPD = {'info': None, 'prog': None, 'busy': False}


def vnum(v):
    out = 0
    for x in (str(v).split('.') + ['0', '0', '0'])[:3]:
        try:
            out = out * 1000 + int(x)
        except ValueError:
            out = out * 1000
    return out


def gh_json(url, timeout=8):
    req = urllib.request.Request(url, headers={'Accept': 'application/vnd.github+json', 'User-Agent': 'Kinetika/' + VERSION})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode('utf-8'))


def update_check():
    rels = gh_json('https://api.github.com/repos/%s/releases?per_page=40' % UPDATE_REPO)
    best = None
    for j in rels:
        tag = str(j.get('tag_name') or '')
        if j.get('draft') or j.get('prerelease') or not tag.startswith(UPDATE_TAG):
            continue
        v = tag[len(UPDATE_TAG):]
        if vnum(v) > vnum(VERSION) and (best is None or vnum(v) > vnum(best[0])):
            best = (v, j)
    if not best:
        UPD['info'] = None
        return {'update': None, 'version': VERSION}
    v, j = best
    a = next((x for x in j.get('assets') or [] if str(x.get('name', '')).lower().startswith(('kinetika_setup_', 'winchcontrol_setup_'))
              and str(x.get('name', '')).lower().endswith('.exe')), None)
    notes = [x.strip() for x in str(j.get('body') or '').splitlines() if x.strip()][:6]
    dg = str((a or {}).get('digest') or '')
    UPD['info'] = {'ver': v, 'notes': '\n'.join(notes)[:600], 'page': DL_PAGE if sys.platform == 'darwin' else j.get('html_url', ''),
                   'url': (a or {}).get('browser_download_url', ''), 'name': (a or {}).get('name', ''),
                   'size': (a or {}).get('size', 0), 'sha256': dg[7:] if dg.startswith('sha256:') else ''}
    i = UPD['info']
    return {'update': {'ver': i['ver'], 'notes': i['notes'], 'auto': bool(INSTALLED and i['url'])}, 'version': VERSION}


def upd_download(url, path, size):
    """Скачать установщик. GitHub отдаёт файл с другого сервера (githubusercontent) — его может не пустить провайдер,
    антивирус или прокси Windows, хотя проверка обновлений прошла. Поэтому пробуем по очереди: Python, Python мимо
    прокси, curl.exe из Windows, загрузчик Windows BITS (идёт через сетевые настройки Windows, как браузер)."""
    errs = []

    def via_urllib(direct):
        op = urllib.request.build_opener(urllib.request.ProxyHandler({})) if direct else urllib.request.build_opener()
        req = urllib.request.Request(url, headers={'User-Agent': 'Kinetika/' + VERSION})
        got = 0
        with op.open(req, timeout=30) as r, open(path, 'wb') as f:
            total = int(r.headers.get('Content-Length') or size or 0)
            while True:
                buf = r.read(1 << 16)
                if not buf:
                    break
                f.write(buf)
                got += len(buf)
                UPD['prog'] = round(got / total, 3) if total else -1

    def via_cmd(args):
        if os.path.exists(path):
            os.remove(path)
        p = subprocess.Popen(args, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, creationflags=0x08000000)
        while p.poll() is None:
            time.sleep(0.3)
            try:
                if size:
                    UPD['prog'] = round(min(os.path.getsize(path) / size, 0.99), 3)
            except OSError:
                pass
        if p.returncode != 0:
            raise OSError((p.stderr.read() or b'').decode('utf-8', 'replace').strip()[-200:] or 'код %d' % p.returncode)

    ways = [('Python', lambda: via_urllib(False)), ('Python без прокси', lambda: via_urllib(True))]
    if sys.platform == 'win32':
        sysdir = os.path.join(os.environ.get('SystemRoot', r'C:\Windows'), 'System32')
        curl = os.path.join(sysdir, 'curl.exe')
        ps = os.path.join(sysdir, 'WindowsPowerShell', 'v1.0', 'powershell.exe')
        if os.path.exists(curl):
            ways.append(('curl.exe', lambda: via_cmd([curl, '-L', '-f', '-s', '-S', '--retry', '2', '-A', 'Kinetika/' + VERSION,
                                                      '-o', path, url])))
        if os.path.exists(ps):
            q = lambda x: "'" + x.replace("'", "''") + "'"
            ways.append(('BITS', lambda: via_cmd([ps, '-NoProfile', '-NonInteractive', '-Command',
                                                  '$ProgressPreference="SilentlyContinue";Start-BitsTransfer -Source %s -Destination %s'
                                                  % (q(url), q(path))])))
            ways.append(('PowerShell', lambda: via_cmd([ps, '-NoProfile', '-NonInteractive', '-Command',
                                                        '$ProgressPreference="SilentlyContinue";[Net.ServicePointManager]::SecurityProtocol=3072;'
                                                        'Invoke-WebRequest -UseBasicParsing -Uri %s -OutFile %s' % (q(url), q(path))])))
    for name, fn in ways:
        try:
            UPD['prog'] = 0.0
            fn()
            if size and os.path.getsize(path) != size:
                raise OSError('скачано %d из %d байт' % (os.path.getsize(path), size))
            print('Обновление скачано: %s' % name)
            return name
        except Exception as e:
            errs.append('%s: %s' % (name, e))
            print('Обновление, способ «%s» не сработал: %s' % (name, e))
    raise UpdDownloadError('Не удалось скачать обновление ни одним способом. ' + ' | '.join(errs))


class UpdDownloadError(ValueError):
    pass


def update_run():
    i = UPD['info']
    if not i:
        raise ValueError('Обновлений нет')
    with ENGINE.lock:
        if ENGINE.armed:
            raise ValueError('Сначала выключите моторы — обновление только при выключенных моторах')
    if not (INSTALLED and i['url']):
        webbrowser.open(i['page'])
        return {'opened': True}
    if UPD['busy']:
        raise ValueError('Обновление уже скачивается')
    UPD['busy'], UPD['prog'] = True, 0.0
    try:
        import hashlib, tempfile
        path = os.path.join(tempfile.gettempdir(), i['name'])
        upd_download(i['url'], path, int(i['size'] or 0))
        h = hashlib.sha256()
        with open(path, 'rb') as f:
            for buf in iter(lambda: f.read(1 << 20), b''):
                h.update(buf)
        if i['sha256'] and h.hexdigest().lower() != i['sha256'].lower():
            os.remove(path)
            raise ValueError('Файл обновления повреждён (не совпала контрольная сумма) — попробуйте ещё раз')
        with ENGINE.lock:
            if ENGINE.armed:
                raise ValueError('Моторы включили во время скачивания — обновление отменено')
        UPD['prog'] = 1.0
        os.startfile(path, 'open', '/SILENT /SUPPRESSMSGBOXES /NORESTART /CLOSEAPPLICATIONS /UPDATE=1')
        ENGINE.api_quit({}, time.monotonic())
        return {'installing': True}
    finally:
        UPD['busy'] = False


ENGINE = None
SRV = None
FAVICON = base64.b64decode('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')


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def send(self, code, body, ctype='application/json; charset=utf-8'):
        if isinstance(body, (dict, list)):
            body = json.dumps(body, ensure_ascii=False)
        if isinstance(body, str):
            body = body.encode('utf-8')
        self.send_response(code)
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        path = self.path.split('?')[0]
        if path in ('/', '/index.html'):
            return self.send(200, INDEX_HTML.replace('{{VERSION}}', VERSION), 'text/html; charset=utf-8')
        if path in ('/favicon.png', '/favicon.ico'):
            return self.send(200, FAVICON, 'image/png')
        if path == '/api/state':
            return self.send(200, ENGINE.state())
        if path == '/api/shows':
            return self.send(200, ENGINE.shows_info())
        if path == '/api/show':
            with ENGINE.lock:
                data = dict(ENGINE.show)
                data['_fixtures'] = BUILTIN_FIXTURES
                return self.send(200, data)
        self.send(404, {'ok': False, 'error': 'not found'})

    def do_POST(self):
        try:
            n = int(self.headers.get('Content-Length') or 0)
            body = json.loads(self.rfile.read(n) or b'{}')
            path = self.path.split('?')[0]
            if path == '/api/update_check':
                res = update_check()
            elif path == '/api/update_run':
                res = update_run()
            elif path == '/api/open_url':
                u = str(body.get('url') or '')
                if not (u.startswith('https://github.com/') or u.startswith('https://slavahoh1976-ops.github.io/')):
                    raise ValueError('Открываю только страницы GitHub')
                webbrowser.open(u)
                res = {}
            elif path == '/api/artpoll':
                res = artpoll_discover(str(body.get('bind') or '').strip())
            else:
                res = ENGINE.handle(path, body)
            out = {'ok': True}
            out.update(res)
            self.send(200, out)
        except Exception as e:
            self.send(400, {'ok': False, 'error': str(e)})


def open_ui(url, app_window=True):
    """Windows: отдельное окно-приложение Edge/Chrome (--app), иначе браузер по умолчанию."""
    if sys.platform == 'win32' and app_window:
        for exe in ('msedge', 'chrome'):
            try:
                r = subprocess.run(['cmd', '/c', 'where', exe], capture_output=True, creationflags=0x08000000)
                ok = r.returncode == 0
            except Exception:
                ok = False
            pf = [os.environ.get(k, '') for k in ('ProgramFiles(x86)', 'ProgramFiles', 'LOCALAPPDATA')]
            cands = [os.path.join(p, sub) for p in pf if p for sub in (
                r'Microsoft\Edge\Application\msedge.exe', r'Google\Chrome\Application\chrome.exe')]
            path = next((c for c in cands if os.path.exists(c) and os.path.basename(c).startswith(exe)), None)
            if path or ok:
                try:
                    subprocess.Popen([path or exe, '--app=' + url, '--window-size=1440,900',
                                      '--user-data-dir=' + UI_PROFILE_DIR],
                                     creationflags=0x08000000)
                    return
                except Exception:
                    pass
    webbrowser.open(url)


_CTRL_HANDLER = None


def win_setup():
    global _CTRL_HANDLER
    if sys.platform != 'win32':
        return
    try:
        import ctypes
        k = ctypes.windll.kernel32
        k.SetConsoleTitleW('Кинетика %s — не закрывайте это окно во время работы' % VERSION)
        HANDLER = ctypes.WINFUNCTYPE(ctypes.c_int, ctypes.c_uint)

        def on_ctrl(ev):
            if ev in (2, 5, 6):            # закрытие окна, выход из системы, выключение
                try:
                    ENGINE.shutdown()       # Safety → выкл, сохранить шоу
                except Exception:
                    pass
                return 1
            return 0
        _CTRL_HANDLER = HANDLER(on_ctrl)
        k.SetConsoleCtrlHandler(_CTRL_HANDLER, True)
    except Exception:
        pass


def running_state(port):
    """Состояние уже запущенной Кинетики на этом порту (или None)."""
    try:
        with urllib.request.urlopen('http://127.0.0.1:%d/api/state' % port, timeout=1.0) as r:
            d = json.loads(r.read().decode('utf-8'))
            return d if 'rev' in d else None
    except Exception:
        return None


def watch_parent(pid):
    """Окно программы закрылось или упало — выключить моторы, сохранить шоу и выйти
    (чтобы невидимый движок не остался слать Art-Net)."""
    try:
        if sys.platform == 'win32':
            import ctypes
            from ctypes import wintypes
            k = ctypes.WinDLL('kernel32', use_last_error=True)
            k.OpenProcess.argtypes = (wintypes.DWORD, wintypes.BOOL, wintypes.DWORD)
            k.OpenProcess.restype = wintypes.HANDLE
            k.WaitForSingleObject.argtypes = (wintypes.HANDLE, wintypes.DWORD)
            k.WaitForSingleObject.restype = wintypes.DWORD
            h = k.OpenProcess(0x00100000, False, pid)          # SYNCHRONIZE
            if not h:
                print('Сторож: окно программы (pid %d) не найдено' % pid)
                return
            print('Сторож: слежу за окном программы, pid %d' % pid)
            k.WaitForSingleObject(h, 0xFFFFFFFF)               # INFINITE
        else:
            print('Сторож: слежу за окном программы, pid %d' % pid)
            while True:
                time.sleep(1)
                if os.getppid() != pid:      # Mac: окно умерло — движок «усыновила» система (launchd)
                    break
                try:
                    os.kill(pid, 0)
                except OSError:
                    break
    except Exception:
        traceback.print_exc()
        return
    print('Окно программы закрыто — выключаю моторы и выхожу.')
    try:
        ENGINE.shutdown()
    finally:
        os._exit(0)


def pause_exit(msg):
    print(msg)
    try:
        input('Нажмите Enter, чтобы закрыть это окно...')
    except Exception:
        time.sleep(8)


def main():
    global ENGINE
    ap = argparse.ArgumentParser(description='Кинетика %s — Art-Net пульт для лебёдок' % VERSION)
    ap.add_argument('--lan', action='store_true', help='доступ к пульту с других устройств в сети')
    ap.add_argument('--port', type=int, default=8765)
    ap.add_argument('--no-browser', action='store_true')
    ap.add_argument('--browser', action='store_true', help='открыть в браузере по умолчанию, а не отдельным окном')
    ap.add_argument('--port-file', default='', help='записать сюда порт пульта (для окна программы)')
    ap.add_argument('--parent-pid', type=int, default=0, help='выйти (выключив моторы), если окно программы закрылось')
    args = ap.parse_args()
    if args.port_file or sys.stdout is None or sys.stderr is None:   # движок внутри окна программы — журнал в файл
        try:
            log = open(os.path.join(BASE_DIR, 'kinetika_log.txt'), 'a', encoding='utf-8', buffering=1)
            log.write('\n==== %s  Кинетика %s ====\n' % (time.strftime('%Y-%m-%d %H:%M:%S'), VERSION))
            sys.stdout = sys.stderr = log
        except Exception:
            sys.stdout = sys.stdout or open(os.devnull, 'w')
            sys.stderr = sys.stderr or open(os.devnull, 'w')
    def port_file(p):
        if args.port_file:
            try:
                save_file(args.port_file, str(p))
            except Exception:
                traceback.print_exc()
    win_setup()
    other = running_state(args.port)
    if other is not None:
        if other.get('version') == VERSION:   # та же версия уже работает — просто открыть окно пульта
            print('Кинетика %s уже запущена — открываю пульт.' % VERSION)
            port_file(args.port)
            if not args.no_browser:
                open_ui('http://127.0.0.1:%d/' % args.port, not args.browser)
            return
        print('Запущена другая версия программы (%s) — закрываю её...' % other.get('version', '1.03 или старше'))
        try:
            req = urllib.request.Request('http://127.0.0.1:%d/api/quit' % args.port, data=b'{}',
                                         headers={'Content-Type': 'application/json'})
            urllib.request.urlopen(req, timeout=2).read()
        except Exception:
            pass
        for _ in range(30):
            time.sleep(0.2)
            if running_state(args.port) is None:
                break
        if running_state(args.port) is not None:
            pause_exit('\nНе удалось закрыть старую версию автоматически.\n'
                       'Закройте старую версию программы (или завершите её в Диспетчере задач)\n'
                       'и запустите Кинетику %s ещё раз.\n' % VERSION)
            return
        time.sleep(0.5)

    ENGINE = Engine()
    threading.Thread(target=ENGINE.run, daemon=True).start()
    threading.Thread(target=ENGINE.rx_loop, daemon=True).start()
    host = '0.0.0.0' if args.lan else '127.0.0.1'
    srv = None
    for p in range(args.port, args.port + 20):
        try:
            srv = ThreadingHTTPServer((host, p), Handler)
            break
        except OSError:
            continue
    if not srv:
        print('Не удалось открыть порт для пульта')
        sys.exit(1)
    global SRV
    SRV = srv
    port = srv.server_address[1]
    print('Порт пульта занят: %d' % port)
    port_file(port)
    if args.parent_pid:
        threading.Thread(target=watch_parent, args=(args.parent_pid,), daemon=True).start()
    url = 'http://127.0.0.1:%d/' % port
    print('=' * 60)
    print('  Кинетика %s запущена:' % VERSION, url)
    if args.lan:
        for ip in ENGINE.ifaces:
            print('  С планшета/телефона:  http://%s:%d/' % (ip, port))
    print('  Папка шоу:', SHOWS_DIR)
    print('  Закройте это окно (или Ctrl+C), чтобы выйти. Моторы при выходе выключатся.')
    print('  Окно пульта закрыли случайно? Запустите программу ещё раз.')
    print('=' * 60)
    if not args.no_browser:
        threading.Timer(0.6, lambda: open_ui(url, not args.browser)).start()
    print('Пульт отвечает.')
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        ENGINE.shutdown()


INDEX_HTML = r'''<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Кинетика {{VERSION}}</title><link rel="icon" href="/favicon.png">
<style>
:root{--bg:#0c0e11;--p1:#13161b;--p2:#1a1e25;--p3:#232932;--ln:#2b323c;--tx:#e7eaef;--mu:#8a94a3;--ac:#ffb020;--ac2:#3dd6c6;--ok:#33d17a;--bad:#ff4d4f}
*{box-sizing:border-box;scrollbar-width:thin;scrollbar-color:#3a424e transparent}
::-webkit-scrollbar{width:10px;height:10px}::-webkit-scrollbar-track{background:transparent}
::-webkit-scrollbar-thumb{background:#323943;border-radius:6px;border:2px solid var(--bg)}::-webkit-scrollbar-thumb:hover{background:#4a5462}
::-webkit-scrollbar-corner{background:transparent}
html,body{margin:0;height:100%;background:var(--bg);color:var(--tx);font:13px/1.35 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
button{font:inherit;color:var(--tx);background:var(--p3);border:1px solid var(--ln);border-radius:7px;padding:6px 10px;cursor:pointer}
button:hover{border-color:#4a5462}
button.pri{background:var(--ac);color:#141005;border-color:var(--ac);font-weight:600}
button.ghost{background:transparent}
input,select{font:inherit;color:var(--tx);background:var(--p1);border:1px solid var(--ln);border-radius:6px;padding:5px 7px}
input[type=range]{padding:0;accent-color:var(--ac);background:none;border:0}
input[type=checkbox]{accent-color:var(--ac)}
input.num{width:66px}
header{display:flex;align-items:center;gap:10px;padding:8px 12px;background:var(--p1);border-bottom:1px solid var(--ln);min-height:56px}
.brand{font-weight:700;font-size:15px;white-space:nowrap}.brand b{color:var(--ac)}.brand .ver{font-weight:500;font-size:11px;color:var(--mu)}
.pill{padding:4px 10px;border-radius:20px;background:var(--p3);color:var(--mu);font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:360px}
.pill.ok{color:var(--ok)}.pill.bad{color:var(--bad)}
.sp{flex:1}
.master{display:flex;align-items:center;gap:6px;color:var(--mu);white-space:nowrap}.master input{width:110px}
#arm{font-weight:700;min-width:150px}
#arm.on{background:var(--ok);color:#06210f;border-color:var(--ok)}
#stop{background:var(--bad);border-color:var(--bad);color:#fff;font-weight:800;letter-spacing:1px;padding:8px 18px}
kbd{font-size:10px;opacity:.7;margin-left:5px;font-family:inherit}
main{display:grid;grid-template-columns:400px minmax(0,1fr);height:calc(100% - 57px)}
main.pright{grid-template-columns:minmax(0,1fr) 400px}
main:not(.pright) aside{order:-1;border-left:0;border-right:1px solid var(--ln)}
#left{display:flex;flex-direction:column;min-width:0;min-height:0}
.bar{display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:8px 12px;border-bottom:1px solid var(--ln);background:var(--p1)}
.t{color:var(--mu)}
.chip{border-radius:20px;padding:4px 10px;background:var(--p2)}.chip .x{opacity:.45;margin-left:7px}.chip .x:hover{opacity:1;color:var(--bad)}
#stage{flex:1;min-height:0;overflow:auto;padding:12px;display:grid;gap:10px 4px;align-content:start;justify-content:start}
#stage[hidden]{display:none}
#stage3d{flex:1;min-height:0;position:relative;background:radial-gradient(ellipse at 50% 35%,#1a2029 0%,#0c0e11 70%)}
#stage3d[hidden]{display:none}
#views{flex:1;min-height:0;min-width:0;display:flex;flex-direction:column;align-items:stretch}#views.row{flex-direction:row}#views>*{align-self:stretch}
#views>#stage,#views>#stage3d{flex:1 1 0;min-width:0;min-height:0}
#views.split>#stage3d{border-top:2px solid var(--ln)}#views.split.row>#stage3d{border-top:0;border-left:2px solid var(--ln)}
.seg svg{display:block}
#c3d{position:absolute;inset:0;width:100%;height:100%;display:block;cursor:grab;touch-action:none}
#c3d.drag{cursor:grabbing}
.v3ui{position:absolute;left:10px;top:10px;display:flex;gap:6px;flex-wrap:wrap;align-items:center}
.v3ui button{padding:4px 9px;font-size:12px;background:#1a1e25cc;backdrop-filter:blur(4px)}
.v3help{position:absolute;left:10px;bottom:8px;color:var(--mu);font-size:11px;pointer-events:none}
.v3arr{position:absolute;right:10px;top:10px;width:330px;max-width:calc(100% - 20px);background:var(--p1);border:1px solid var(--ln);border-radius:10px;padding:10px 12px;box-shadow:0 10px 30px #0008}
.v3arr[hidden]{display:none}.v3arr button{padding:4px 8px;font-size:12px}.v3arr input.num{width:62px}
.v3set{position:absolute;left:10px;top:44px;background:var(--p1);border:1px solid var(--ln);border-radius:10px;padding:10px 12px;display:grid;grid-template-columns:auto 70px;gap:6px 10px;align-items:center;box-shadow:0 10px 30px #0008}
.v3set[hidden]{display:none}.v3set span{color:var(--mu);font-size:12px}.v3set input{width:70px}
.seg{display:inline-flex;border:1px solid var(--ln);border-radius:7px;overflow:hidden}.seg button{border:0;border-radius:0;padding:5px 11px;background:var(--p2);color:var(--mu)}
.seg button.on{background:var(--ac);color:#141005;font-weight:700}
.cell{display:flex;flex-direction:column;align-items:center;user-select:none;-webkit-user-select:none;border-radius:6px;padding:4px 0;min-width:0;background:var(--p1);border:1px solid transparent}
.cell.sel{border-color:var(--ac);background:#211b0e}
.cell.off{opacity:.4}
.lbl{font-weight:600;font-size:12px;cursor:pointer;padding:2px 1px;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.track{position:relative;width:100%;height:var(--th,200px);cursor:ns-resize;touch-action:none;margin:8px 0 10px}
.track::before{content:"";position:absolute;left:14%;right:14%;top:-3px;height:3px;background:#3a424e;border-radius:2px}
.lim{position:absolute;left:28%;right:28%;background:repeating-linear-gradient(45deg,#4a1f22 0 4px,transparent 4px 8px)}
.cable{position:absolute;left:50%;top:0;width:1px;background:#7d8796}
.ball{position:absolute;left:50%;top:0;width:18px;height:18px;border-radius:50%;background:radial-gradient(circle at 35% 30%,#fff,var(--wl,#ffcf6a) 30%,var(--wd,#d98a00) 80%);transform:translate(-50%,-50%);box-shadow:0 0 14px var(--wg,#ffb02055)}
.cell .lbl{border-bottom:2px solid var(--wc,transparent);padding-bottom:1px}
.polltab{width:100%;border-collapse:collapse;margin:8px 0;font-size:12px}.polltab th{text-align:left;color:var(--mu);font-weight:500;padding:3px 4px}.polltab td{padding:5px 4px;border-top:1px solid var(--ln);vertical-align:top}.polltab tr.dim{opacity:.5}.polltab button{padding:3px 8px;font-size:12px}
.uchip{display:inline-block;padding:1px 5px;border-radius:4px;background:var(--p3);color:var(--mu);font-size:11px;margin:1px}.uchip.on{background:#ffb02033;color:var(--ac);font-weight:600}
.nudgetip{position:fixed;z-index:60;pointer-events:none;background:var(--p1);border:1px solid var(--ac);color:var(--tx);font-size:12px;padding:3px 8px;border-radius:6px;box-shadow:0 4px 14px #0008;font-variant-numeric:tabular-nums}.nudgetip[hidden]{display:none}
.cell.tl .ball::after{content:'';position:absolute;left:-11px;right:-11px;top:50%;height:3px;margin-top:-1.5px;border-radius:2px;background:var(--wc,#7bd88f);transform:rotate(var(--tilt,0deg));box-shadow:0 0 0 1px #0007}
.pgseg{display:flex;grid-column:2 / 4;flex-wrap:wrap;height:auto}#pgmode button{flex:1 1 auto;padding:6px 6px;white-space:nowrap}
.ordmenu{position:fixed;z-index:60;width:300px;padding:6px;border-radius:10px;background:var(--p2,#171b21);border:1px solid var(--ln,#2a2f37);box-shadow:0 10px 30px rgba(0,0,0,.5)}.ordmenu button{display:block;width:100%;text-align:left;margin:0 0 4px;padding:8px 10px}.ordmenu small{display:block;color:var(--mu);font-size:11px;margin-top:2px;white-space:normal}.ordmenu p{margin:4px 6px 2px;font-size:11px;color:var(--mu)}
#stage .cell.odrag{opacity:.4}#stage .cell.odl{box-shadow:inset 3px 0 0 var(--ac)}#stage .cell.odr{box-shadow:inset -3px 0 0 var(--ac)}#stage .cell .lbl{cursor:grab}
.fxlag{margin:8px 0;padding:8px 10px;border-radius:8px;background:#3a2410;border:1px solid #a8621c;color:#ffcf8a;font-size:12px;line-height:1.4}
.fwpass{margin:6px 0 10px;padding:10px 12px;border-radius:10px;border:1px solid var(--ac);background:rgba(255,176,32,.06)}.fwpass.empty{border-style:dashed}.fwpt{font-weight:600;margin-bottom:6px}.fwpv{display:flex;gap:8px;align-items:center;margin-bottom:4px}.fwpv input{width:110px;font:600 18px ui-monospace,Menlo,Consolas,monospace}
.tchdr,.outbtn{flex-shrink:0}.tchdr #tchv{white-space:nowrap}
@media(max-width:1500px){#outlabel{display:none}.outbtn::after{content:'Выход'}#showbtn{min-width:110px}}
.outbtn{display:inline-flex;align-items:center;gap:8px;white-space:nowrap;padding:7px 12px;border-radius:6px;border:1px solid var(--ln);background:var(--p2);color:var(--tx);cursor:pointer;font-size:13px}.outbtn:hover{border-color:var(--ac2)}.outbtn .dot{width:9px;height:9px;border-radius:50%;background:#4a525e}.outbtn.live{border-color:var(--ok)}.outbtn.live .dot{background:var(--ok);box-shadow:0 0 8px var(--ok)}
.ps-pop{position:fixed;z-index:70;width:380px;max-height:calc(100vh - 80px);overflow:auto;background:var(--p2);border:1px solid var(--ln);border-radius:8px;padding:10px;box-shadow:0 12px 40px rgba(0,0,0,.6);font-size:13px;line-height:1.35}
.ps-pop h4{margin:2px 0 8px;font-size:12px;font-weight:700;color:var(--mu);text-transform:uppercase;letter-spacing:.6px}.ps-pop .hint{color:var(--mu);font-size:12px;margin:6px 0}.ps-pop .dim{color:var(--mu)}
.ps-pop .disp{display:flex;align-items:center;gap:10px;padding:8px;border-radius:6px;cursor:pointer;border:1px solid transparent}.ps-pop .disp:hover{background:var(--p3)}.ps-pop .disp.on{border-color:var(--ac)}
.ps-pop .disp .scr{width:46px;height:28px;flex:none;border:2px solid var(--mu);border-radius:3px;display:flex;align-items:center;justify-content:center;font-weight:700;color:var(--mu)}.ps-pop .disp.on .scr{border-color:var(--ac);color:var(--ac)}
.ps-pop .tag{background:var(--ok);color:#05251a;font-size:10px;font-weight:700;padding:2px 6px;border-radius:3px}
.ps-pop .oseg{display:flex;border-radius:5px;overflow:hidden;background:var(--p3);margin-bottom:4px}.ps-pop .oseg button{flex:1;border:0;border-radius:0;padding:6px 4px;background:transparent;color:var(--tx);font-size:12px;min-width:0}.ps-pop .oseg button.on{background:var(--ac);color:#1a1205;font-weight:600}
.ps-pop .row{display:flex;gap:6px;margin-top:8px;flex-wrap:wrap;align-items:center}.ps-pop .exact{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:6px}.ps-pop .exact label{display:flex;flex-direction:column;gap:2px;font-size:11px;color:var(--mu)}.ps-pop .exact input{width:100%}
.ps-pop .sub{margin-top:10px}
/* режим выхода: только сцена и таймкод */
#outframe{position:fixed;z-index:50;background:#000;display:flex;flex-direction:column;overflow:hidden}#outslot{flex:1;min-height:0;display:flex}#outslot>#views{flex:1;pointer-events:none}
#outframe.tcb{flex-direction:column-reverse}#outframe.tcn #outtc{display:none}#outframe.tco #outslot{display:none}#outframe.tco #outtc{flex:1;justify-content:center}
.otc{display:flex;flex-direction:column;align-items:center;justify-content:center;padding:.6vh 0;background:#000;color:#8a94a3;line-height:1}.otc b{font:700 1em ui-monospace,Menlo,Consolas,monospace;letter-spacing:.02em;font-variant-numeric:tabular-nums}.otc small{font-size:.22em;margin-top:.25em;opacity:.75}
.otc.live{color:#3dd6c6}.otc.nosig small{color:#ff6b6b;opacity:1}
body.outmode header,body.outmode main,body.outmode .v3ui,body.outmode #v3arr,body.outmode #v3set,body.outmode #toast,body.outmode #outmenu,body.outmode .v3help{display:none!important}body.outmode{background:#000;cursor:none}
#outblack{position:fixed;inset:0;z-index:80;background:#000}#outtest{position:fixed;z-index:79}
.pgsec{margin:14px 0 6px;padding-top:8px;border-top:1px solid var(--ln,#2a2f37);font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:var(--mu);font-weight:600}.pgsec:first-of-type{border-top:0;padding-top:0;margin-top:4px}
.calc{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin:4px 0 8px;padding:10px;border-radius:10px;background:rgba(255,255,255,.035);border:1px solid var(--ln,#2a2f37)}.calch{grid-column:1/-1;display:flex;flex-wrap:wrap;gap:4px 10px;align-items:baseline;font-size:12px;font-weight:600}.calch .hint{font-weight:400}
.cf{display:flex;flex-direction:column;gap:3px;min-width:0}.cf>span{font-size:11px;color:var(--mu);text-transform:uppercase;letter-spacing:.05em}.cf small{font-size:10.5px;color:var(--mu)}
.cin{display:flex;align-items:center;gap:4px}.cin input{width:100%;min-width:0;font:600 18px/1.2 ui-monospace,Menlo,Consolas,monospace;padding:6px 8px;color:var(--ac)}.cin b{font-size:12px;color:var(--mu);font-weight:500;white-space:nowrap}.cin input::-webkit-outer-spin-button,.cin input::-webkit-inner-spin-button{-webkit-appearance:none;margin:0}.cin input{-moz-appearance:textfield}
.cgo{grid-column:1/-1;display:flex;gap:10px;align-items:center;flex-wrap:wrap}.calc .pgsub{grid-column:1/-1;margin:0}
.tinvl{display:inline-flex;align-items:center;gap:1px;margin-left:4px;font-size:11px;color:var(--mu);white-space:nowrap}
.tiltctl{grid-column:2 / 4;display:flex;gap:4px;align-items:stretch}.tiltctl button{padding:6px 9px;min-width:38px;font-size:13px;touch-action:none;user-select:none}.tiltctl input{flex:1;min-width:0;text-align:center;font-size:16px;font-weight:600;font-variant-numeric:tabular-nums}.tiltsub{display:flex;flex-wrap:wrap;gap:6px;align-items:center}.tiltsub button{padding:2px 9px;font-size:12px}
.ovrt{border-collapse:collapse;font-size:12px;margin:6px 0}.ovrt td{padding:2px 6px}.ovrt .num{width:64px}.dmx td.ov{background:#ffb02040;color:var(--ac);font-weight:600}
.tiltmodel{margin:2px 0 4px 86px;max-width:260px}.tiltsvg{width:100%;height:auto;display:block}.tiltsvg .tb{fill:var(--p3);stroke:var(--ln)}.tiltsvg .tmk{fill:#f5b942}.tiltsvg .tmt{fill:var(--mu);font-size:9px}.tiltsvg .tc{stroke:#aab4c3;stroke-width:1.5}.tiltsvg .tbar{stroke:#7bd88f;stroke-width:6;stroke-linecap:round}.tiltsvg .tlev{stroke:var(--mu);stroke-width:1;stroke-dasharray:3 4;opacity:.5}.tiltsvg .tt{fill:var(--tx);font-size:12px;text-anchor:middle;font-variant-numeric:tabular-nums}
.pgm{font-size:16px;font-weight:600;font-variant-numeric:tabular-nums;color:var(--ac)}
.lim.auto{background:repeating-linear-gradient(135deg,#ff5a5a30 0 4px,transparent 4px 8px);border-top:1px dashed #ff6b6b}
.fdot{display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:5px;vertical-align:middle;flex:none;box-shadow:0 0 0 1px #0006}
.cell.fx .ball{background:radial-gradient(circle at 35% 30%,#fff,#8ff3ea 30%,#13a395 80%);box-shadow:0 0 14px #3dd6c655}
.cell.fx .cable{background:var(--ac2)}
.cell.obj .ball{left:12%;right:12%;width:auto;height:12px;border-radius:3px;transform:translateY(-50%);background:var(--oc);box-shadow:0 2px 10px #0008}
.cell.obj:not(.ol) .ball{left:-4px;border-top-left-radius:0;border-bottom-left-radius:0}
.cell.obj:not(.or) .ball{right:-4px;border-top-right-radius:0;border-bottom-right-radius:0}
.cell.obj.fx .ball{background:var(--oc)}
.jog{display:grid;grid-template-columns:repeat(4,1fr);gap:6px;margin:8px 0}
.jog button{padding:14px 0;font-size:18px;touch-action:none;user-select:none;-webkit-user-select:none}
.jog button:active{background:var(--ac);color:#141005}
.steps{margin:0 0 10px;padding-left:18px;line-height:1.55}
.teachon{background:#3a2a08!important;border-color:var(--ac)!important;color:var(--ac)!important;font-weight:600}
.lch{border-top:1px solid var(--ln);padding-top:8px}.lch .row{margin-bottom:6px}
.lnum{width:16px;color:var(--mu);font-variant-numeric:tabular-nums}
.lpar{padding-left:22px}.lpar fieldset{border:0;padding:0;margin:0;display:flex;gap:5px;align-items:center;flex-wrap:wrap}.lpar button{padding:3px 8px}
.otag{font-size:10px;font-weight:600;color:var(--oc,var(--mu));height:13px;white-space:nowrap;align-self:flex-start;padding-left:3px;overflow:visible;position:relative;z-index:2}
.val{font-size:11px;color:var(--mu);font-variant-numeric:tabular-nums;white-space:nowrap}
#stage.narrow .lbl{font-size:10px}#stage.narrow .val{font-size:9px;letter-spacing:-.3px}#stage.narrow .otag{font-size:9px}
#stage.narrow .cell:not(.obj) .ball{width:13px;height:13px}
.tglon{border-color:var(--ac)!important;color:var(--ac)!important}
.zoom{display:inline-flex;align-items:center;gap:6px;margin-left:auto}.zoom input[type=range]{width:110px}.zoom input.num{width:52px}
.move{display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:8px 12px;border-top:1px solid var(--ln);background:var(--p1)}
.move input[type=range]{flex:1;min-width:140px}
output{font-variant-numeric:tabular-nums;min-width:38px;display:inline-block}
aside{border-left:1px solid var(--ln);background:var(--p1);display:flex;flex-direction:column;min-height:0}
.tabs-wrap{display:flex;align-items:flex-start;border-bottom:1px solid var(--ln)}.tabs-wrap #pside{border:0;padding:9px 10px;color:var(--mu)}
.tabs{flex:1;display:flex;flex-wrap:wrap;padding:2px 4px 0}
.tabs button{flex:1 1 auto;border:0;border-radius:0;background:none;padding:9px 8px;color:var(--mu);border-bottom:2px solid transparent;white-space:nowrap}
.tabs button.on{color:var(--tx);border-bottom-color:var(--ac)}
#tab{flex:1;overflow:auto;padding:12px}
h4{margin:16px 0 8px;font-size:11px;text-transform:uppercase;letter-spacing:.7px;color:var(--mu);display:flex;align-items:center;gap:8px}
h4:first-child{margin-top:0}h4 .sp{flex:1}
.row{display:flex;gap:6px;align-items:center;margin-bottom:8px;flex-wrap:wrap}
.row>input:not(.num):not([type=checkbox]){flex:1;min-width:80px}
.hint{color:var(--mu);font-size:12px}
.chk{display:inline-flex;align-items:center;gap:6px;color:var(--mu)}
.ptiles{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.ptile{position:relative;background:var(--p2);border:1px solid var(--ln);border-radius:8px;padding:2px}
.ptile.last{border-color:var(--ac)}
.pgo{width:100%;text-align:left;padding:9px 10px;min-height:54px;display:flex;flex-direction:column;gap:3px;background:transparent;border:0}
.pgo small{color:var(--mu)}.pgo .fxb{color:var(--ac2)}.pgo .tcb{color:#8b9dff;font-family:ui-monospace,"SF Mono",Menlo,Consolas,monospace;font-size:11px}
.pk{position:absolute;right:8px;top:7px;color:var(--mu);font-size:11px}
.pact{display:flex;gap:3px;padding:0 4px 4px}.pact button{padding:2px 0;font-size:11px;flex:1;background:var(--p1)}
.fxgrid{display:grid;grid-template-columns:repeat(3,1fr);gap:6px}
.fxcard{text-align:left;padding:7px 7px 5px;background:var(--p2);display:flex;flex-direction:column;gap:4px;min-width:0}
.fxcard b{font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.fxprev{width:100%;height:32px;display:block}
.fxcard.on{border-color:var(--ac2);background:#0e2422}
.fxcard small{display:block;color:var(--mu);font-size:11px;margin-top:2px}
.rng{display:grid;grid-template-columns:118px 1fr 64px;align-items:center;gap:8px;margin:7px 0}
.rng span{color:var(--mu)}.rng output{text-align:right}
.list .it{display:flex;align-items:center;gap:6px;padding:6px 8px;border:1px solid var(--ln);border-radius:7px;margin-bottom:5px;background:var(--p2)}
.list .it.on{border-color:var(--ac2)}.list .it b{flex:1;font-weight:600}.list .it button{padding:3px 8px}
.shapes{display:grid;grid-template-columns:repeat(4,1fr);gap:6px}
.shape{padding:8px 4px 6px;background:var(--p2);display:flex;flex-direction:column;align-items:center;gap:6px;font-size:12px}
.mini{display:flex;gap:4px;height:34px;align-items:flex-start;border-top:2px solid #3a424e}
.mini i{display:block;width:1px;background:#7d8796;position:relative}
.mini i::after{content:"";position:absolute;bottom:-3px;left:-3px;width:7px;height:7px;border-radius:50%;background:var(--ac)}
table{border-collapse:collapse;width:100%}
td,th{border-bottom:1px solid var(--ln);padding:4px 3px;text-align:left}
th{color:var(--mu);font-weight:500;font-size:11px}
td input{width:100%;padding:3px 4px}td input[type=checkbox]{width:auto}
td.n{font-variant-numeric:tabular-nums;text-align:right}
tr.cur td{background:#0e2422}
tr.bad td{background:#2a1214}
.prog{height:3px;background:var(--p3);border-radius:2px;overflow:hidden;margin:6px 0}.prog i{display:block;height:100%;background:var(--ac2);width:0}
.warn{color:var(--bad)}
.dmx td{font-size:12px}
.tcbox{background:var(--p2);border:1px solid var(--ln);border-radius:10px;padding:14px 10px 10px;text-align:center;margin-bottom:10px}
.tcbig{font:600 34px/1.1 ui-monospace,"SF Mono",Menlo,Consolas,monospace;letter-spacing:1px;font-variant-numeric:tabular-nums}
.tcbig.live{color:var(--ac2)}
.meter{flex:1;height:8px;background:var(--p3);border-radius:4px;overflow:hidden;min-width:80px}.meter i{display:block;height:100%;width:0;background:var(--ok);transition:width .08s}
.mono{font-family:ui-monospace,"SF Mono",Menlo,Consolas,monospace;font-variant-numeric:tabular-nums}
#etab input.mono{font-size:11.5px;padding:3px 4px}#etab td{vertical-align:middle}
tr.next td:first-child{box-shadow:inset 3px 0 0 var(--ac)}
#tcpill{font-family:ui-monospace,"SF Mono",Menlo,Consolas,monospace;color:var(--ac2)}
.tchdr{display:flex;flex-direction:column;align-items:center;gap:0;padding:2px 14px;border:1px solid var(--ln);border-radius:9px;background:#0b0d10;min-width:200px;line-height:1.05;cursor:pointer}.tchdr #tchv{font-family:ui-monospace,"SF Mono",Menlo,Consolas,monospace;font-size:24px;font-weight:700;letter-spacing:1px;color:#5a6574;font-variant-numeric:tabular-nums}.tchdr #tchs{font-size:10px;color:var(--mu);text-transform:none}.tchdr.live{border-color:#3dd6c655}.tchdr.live #tchv{color:#3dd6c6;text-shadow:0 0 10px #3dd6c640}.tchdr.nosig #tchs{color:var(--bad)}@media (max-width:1500px){.tchdr{min-width:0;padding:2px 8px}.tchdr #tchv{font-size:17px}}@media (max-width:1300px){.tchdr #tchs{display:none}}
#dlg{position:fixed;inset:0;background:#000b;display:flex;align-items:center;justify-content:center;z-index:30;padding:16px}
#dlg[hidden]{display:none}
.dlgbox{background:var(--p2);border:1px solid var(--ln);border-radius:10px;padding:16px;width:min(400px,100%);white-space:pre-line;font-size:14px}
.dlgbox input{width:100%;margin-top:12px}
#showbtn{max-width:260px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}#showbtn b{font-weight:600}
#sdlg{position:fixed;inset:0;background:#000a;display:flex;align-items:flex-start;justify-content:center;z-index:25;padding:64px 16px 16px}
#sdlg[hidden]{display:none}
#sdlg .box{background:var(--p1);border:1px solid var(--ln);border-radius:12px;width:min(620px,100%);max-height:calc(100vh - 90px);overflow:auto;padding:16px;box-shadow:0 20px 60px #000a}
.sh-it{display:flex;align-items:center;gap:8px;padding:7px 9px;border:1px solid var(--ln);border-radius:8px;margin-bottom:5px;background:var(--p2);cursor:pointer}
.sh-it:hover{border-color:#4a5462}.sh-it.cur{border-color:var(--ac);cursor:default}.sh-it b{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600}
.sh-it .hint{white-space:nowrap}.sh-it button{padding:3px 8px}
.cell.pg .lbl{color:var(--ac2)}.cell.pg .lbl{position:relative}.cell.pg .lbl::after{content:'';position:absolute;left:2px;right:2px;bottom:-4px;height:2px;background:var(--ac2);border-radius:1px}
.pgbig{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin-bottom:8px}.pgbig button{padding:12px 0;font-size:14px;font-weight:600}
.pgrow{display:grid;grid-template-columns:78px 1fr 84px;gap:8px;align-items:center;margin:8px 0}.pgrow span{color:var(--mu)}.pgrow input.num{width:84px}
.pgsub{font-size:11px;color:var(--mu);margin:-4px 0 6px 86px}
#pgtab{font-size:12px}.saf{padding:2px 7px;font-size:11px;white-space:nowrap}.saf.on{color:var(--ok);border-color:#1f5c3a}.saf.off{color:#fff;background:var(--bad);border-color:var(--bad)}
.pgstop{color:var(--bad)}.stopon{background:var(--bad)!important;color:#fff!important;border-color:var(--bad)!important}
#pgtab td input.num{width:76px;padding:3px 4px}#pgtab td{white-space:nowrap;padding:3px 2px}
.pgedit{background:#0e2422;border:1px solid var(--ac2);border-radius:8px;padding:8px 10px;margin-bottom:8px}
#toast{position:fixed;left:50%;bottom:18px;transform:translateX(-50%);background:var(--p3);border:1px solid var(--ln);padding:8px 14px;border-radius:8px;opacity:0;transition:opacity .2s;pointer-events:none;z-index:10}
#toast.show{opacity:1}#toast.err{border-color:var(--bad)}
#off{position:fixed;inset:0;background:#000c;display:none;align-items:center;justify-content:center;font-size:16px;z-index:9;text-align:center;padding:20px}
@media(max-width:900px){main,main.pright{grid-template-columns:minmax(0,1fr);height:auto}main:not(.pright) aside{order:0;border-right:0}#left{height:72vh}aside{border-left:0;min-height:60vh}header{flex-wrap:wrap}.pill{max-width:100%}}

/* 1.14: фирменная кнопка версии / обновления (как в других программах VIDEO LAND) */
.vlogo{height:30px;width:auto;flex:none;display:block;opacity:.95}
.vlicon{height:30px;width:auto;flex:none;display:none}
@media(max-width:1600px){.vlogo{display:none}.vlicon{display:block}}
header button{white-space:nowrap}
.verb{display:inline-flex;align-items:center;gap:6px;padding:6px 10px;font-weight:600;font-size:13px;color:var(--mu);font-variant-numeric:tabular-nums;white-space:nowrap}
.verb .vic{display:inline-block;font-size:12px}
.verb.has-upd{color:#fff;border-color:var(--ac2);background:#10302d;animation:updBlink 1.2s ease-in-out infinite}
@keyframes updBlink{50%{background:var(--ac2);color:#062420}}
.verb.busy .vic{animation:updSpin 1s linear infinite}@keyframes updSpin{to{transform:rotate(360deg)}}
#udlg{position:fixed;inset:0;background:#000b;display:flex;align-items:center;justify-content:center;z-index:31;padding:16px}#udlg[hidden]{display:none}
#udlg h3{margin:0 0 8px;font-size:16px}
.ctx{position:fixed;z-index:40;min-width:220px;background:var(--p2);border:1px solid var(--ln);border-radius:9px;padding:5px;box-shadow:0 14px 40px #000b;display:flex;flex-direction:column}
.ctx[hidden]{display:none}
.ctx .h{padding:5px 10px 6px;color:var(--mu);font-size:12px}.ctx hr{border:0;border-top:1px solid var(--ln);margin:4px 2px}
.ctx button{background:transparent;border:0;text-align:left;padding:8px 10px;border-radius:6px}.ctx button:hover:not(:disabled){background:var(--p3)}.ctx button:disabled{color:var(--mu);opacity:.5;cursor:default}
.cmdbox{border:1px solid var(--ac2);border-radius:8px;padding:10px;margin:4px 0 12px;display:flex;flex-direction:column;gap:8px;background:#0f2422}
.cmdrow{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px}.cmdrow button{padding:9px 6px;font-weight:600}.cmdrow button.on{background:var(--ac2);color:#062420;border-color:var(--ac2)}
.danger{margin-top:18px;padding:10px 12px;border:1px solid #5a2a2c;border-radius:8px;background:#1d1214}.danger h4{margin-top:0;color:var(--bad)}button.bad{background:transparent;color:var(--bad);border-color:var(--bad);font-weight:600}button.bad:hover{background:var(--bad);color:#fff}
/* 1.14: простой редактор нового прибора */
#fw{position:fixed;inset:0;background:#000b;display:flex;align-items:center;justify-content:center;z-index:28;padding:16px}#fw[hidden]{display:none}
.fwbox{background:var(--p1);border:1px solid var(--ln);border-radius:12px;width:min(840px,100%);max-height:calc(100vh - 32px);overflow:auto;padding:18px;box-shadow:0 20px 60px #000a;display:flex;flex-direction:column;gap:14px}
.fwh{display:flex;align-items:center;justify-content:space-between;gap:10px}.fwh b{font-size:17px}
.fwq{display:flex;flex-wrap:wrap;gap:8px;align-items:center;color:var(--mu)}
.fwr{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.fwbox label.f{display:flex;flex-direction:column;gap:4px;color:var(--mu);font-size:12px}.fwbox label.f input{font-size:14px;padding:7px 9px}
.fwg{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:10px}
.fwk{background:var(--p2);border:1px solid var(--ln);border-left:3px solid var(--c);border-radius:10px;padding:12px;display:flex;flex-direction:column;gap:8px}
.fwk.off .v,.fwk.off .hint{opacity:.45}
.fwk h5{margin:0;font-size:13px;display:flex;align-items:center;gap:8px}.fwk h5 label{display:flex;align-items:center;gap:8px;cursor:pointer}
.fwk .v{display:flex;flex-wrap:wrap;gap:8px 14px;align-items:center;color:var(--mu)}.fwk .v span{display:inline-flex;align-items:center;gap:6px;white-space:nowrap}.fwk .v input{width:60px}.fwk .v input[type=checkbox]{width:auto;margin:0}.fwk .v label{display:inline-flex;align-items:center;gap:6px;cursor:pointer}
.fwk .hint{margin:0}
.seg{display:flex}.seg button{flex:1;border-radius:0;padding:7px 8px;white-space:nowrap}.seg button:first-child{border-radius:7px 0 0 7px}.seg button:last-child{border-radius:0 7px 7px 0;border-left:0}
.seg button.on{background:var(--ac);color:#141005;border-color:var(--ac);font-weight:600}
.fwk .seg{flex-wrap:wrap;height:auto}.fwk .seg button{flex:1 1 auto}.fwcr.fwmr{grid-template-columns:54px 1fr 64px 28px}.fwmr input[type=radio]{justify-self:center}
.fwcr{display:grid;grid-template-columns:1fr 64px 64px;gap:6px;align-items:center;margin:3px 0}.fwcr .num{width:64px}.fwch{font-size:11px;color:var(--mut,#8a94a3);margin-bottom:0}.fwch span{text-align:center}.fwfix{display:flex;gap:6px;align-items:center}.fwfix input[data-n]{flex:1;min-width:60px}.fwfix input[data-v]{width:64px}
.fwsh{color:var(--mu)}.fwsh b{color:var(--tx)}
.fwstrip{display:flex;gap:6px;overflow-x:auto;padding-bottom:6px}
.fwc{flex:none;width:118px;background:var(--p2);border:1px solid var(--ln);border-top:3px solid var(--c);border-radius:8px;padding:8px;cursor:grab;display:flex;flex-direction:column;gap:2px;user-select:none}
.fwc i{font-style:normal;color:var(--mu);font-size:11px}.fwc span{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.fwc small{color:var(--mu);font-size:11px;min-height:15px}
.fwc nav{display:flex;gap:4px;margin-top:4px}.fwc nav button{padding:2px 9px}
.fwc.drag{opacity:.35}.fwc.over{border-color:var(--ac)}
.fwfs{border:0;padding:0;margin:0;min-width:0;display:flex;flex-direction:column;gap:14px}.fwfs[disabled] .fwc{cursor:default}.fwfs[disabled] .fwc nav{display:none}
.fwf{display:flex;flex-wrap:wrap;align-items:center;gap:8px;border-top:1px solid var(--ln);padding-top:12px}
@media(max-width:600px){.fwr{grid-template-columns:1fr}}
@media(prefers-reduced-motion:reduce){.verb.has-upd,.verb.busy .vic{animation:none}}
</style></head><body>
<header>
  <div class="brand">⛓ <b>Кинетика</b></div>
  <button class="verb" id="verbtn" type="button" title="Проверить обновления"><span class="vic" aria-hidden="true">⟳</span><span id="verno">{{VERSION}}</span></button>
  <div id="net" class="pill">…</div>
  <button id="showbtn" class="ghost" title="Шоу: новое, открыть, сохранить (Ctrl+O, Ctrl+S)">📁 <b id="showname">…</b> ▾</button>
  <div class="sp"></div>
  <button id="tchdr" class="tchdr off" type="button" title="Входящий таймкод — нажмите, чтобы открыть вкладку «Таймкод»"><span id="tchv">--:--:--:--</span><span id="tchs">TC</span></button>
  <button id="outbtn" class="outbtn" type="button" title="Второй выход: 3D / 2D и таймкод на второй монитор, проектор или LED-процессор"><i class="dot"></i><span id="outlabel">Видеовыход: выкл</span></button>
  <div class="sp"></div><img class="vlicon" alt="VIDEO LAND" title="VIDEO LAND" width="31" height="30" src="data:image/png;base64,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"><img class="vlogo" alt="VIDEO LAND" width="177" height="30" src="data:image/png;base64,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"><div class="sp"></div>
  <label class="master" title="Общий множитель скорости всех лебёдок">Скорость <input type="range" id="master" min="0" max="100" value="100"><output id="masterv">100%</output></label>
  <button id="arm" title="Канал Safety: включить/выключить моторы">МОТОРЫ ВЫКЛ</button>
  <button id="home" title="Выделенные (или все) — в позицию Home">⌂ Домой</button>
  <button id="hrst" title="Reset моторов: выделенные лебёдки или все (значение Reset берётся из прибора)">⟲ Reset</button>
  <button id="stop" title="Заморозить все движения на месте">СТОП<kbd>Space</kbd></button>
</header>
<main>
  <section id="left">
    <div class="bar" id="selbar"></div>
    <div id="stage"></div>
    <div id="stage3d" hidden><canvas id="c3d"></canvas>
      <div class="v3ui"><button data-v="q">3/4</button><button data-v="f">Спереди</button><button data-v="s">Сбоку</button><button data-v="t">Сверху</button><button data-v="fit" title="Показать всё">⤢</button><button id="v3arrbtn" title="Расставить экраны и лебёдки в пространстве">✥ Расставить</button><button id="v3cfg" title="Размеры сцены в метрах">⚙ Размеры</button></div>
      <div class="v3arr" id="v3arr" hidden></div>
      <div class="v3set" id="v3set" hidden>
        <span>Высота фермы, м</span><input type="number" id="v3h" min="1" max="60" step="0.5">
        <span>Ход лебёдки, м</span><input type="number" id="v3t" min="0.5" max="60" step="0.5">
        <span>Шаг лебёдок, м</span><input type="number" id="v3s" min="0.2" max="20" step="0.1">
        <span>Между рядами, м</span><input type="number" id="v3r" min="0.2" max="30" step="0.1">
        <span>Высота экрана, м</span><input type="number" id="v3p" min="0.1" max="20" step="0.1">
        <span></span><button class="pri" id="v3save">Сохранить</button>
      </div>
      <div class="v3help">Мышь — вращать · колесо — масштаб · правая кнопка / Shift — сдвиг · клик — выделить экран/лебёдку</div>
    </div>
    <div class="move">
      <span class="t">Выделено: <b id="selc">0</b></span>
      <span class="t">Глубина</span><input type="range" id="mpos" min="0" max="100" step="0.1" value="0"><output id="mposv">0%</output>
      <button data-p="0">Верх</button><button data-p="25">25</button><button data-p="50">50</button><button data-p="75">75</button><button data-p="100">Низ</button>
      <label class="t">Переход <input type="number" id="fade" class="num" value="3" min="0" step="0.5"> с</label>
    </div>
  </section>
  <aside><div class="tabs-wrap"><div class="tabs" id="tabs"></div><button class="ghost" id="pside" title="Перенести панель на другую сторону">⇄</button></div><div id="tab"></div></aside>
</main>
<div id="toast"></div>
<div id="outmenu" class="ps-pop" hidden></div>
<div id="outframe" hidden><div id="outtc" class="otc"><b id="outtcv">--:--:--:--</b><small id="outtcs"></small></div><div id="outslot"></div></div>
<canvas id="outtest" hidden></canvas><div id="outblack" hidden></div>
<div id="sdlg" hidden><div class="box" id="sbox"></div></div>
<div id="dlg" hidden><div class="dlgbox" role="dialog" aria-modal="true"><div id="dlgmsg"></div><input id="dlgin"><div class="row" style="justify-content:flex-end;margin:14px 0 0"><button id="dlgno">Отмена</button><button class="pri" id="dlgok">OK</button></div></div></div>
<div id="udlg" hidden><div class="dlgbox" role="dialog" aria-modal="true"><h3 id="udt"></h3><div id="udm"></div><div class="row" style="justify-content:flex-end;margin:14px 0 0"><button id="udno">Позже</button><button class="pri" id="udok">Обновить</button></div></div></div>
<div id="ctx" class="ctx" hidden role="menu"></div>
<div id="fw" hidden><div class="fwbox" role="dialog" aria-modal="true" aria-labelledby="fwt" id="fwbox"></div></div>
<div id="off">Нет связи с движком программы.<br>Закройте окно и запустите Кинетику ещё раз.</div>
<script>
const $=s=>document.querySelector(s),$$=(s,r=document)=>[...r.querySelectorAll(s)];
const esc=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const clamp=(v,a,b)=>Math.min(b,Math.max(a,v));
let OUTON=false;
let show=null,st=null,rev=-1,sel=new Set(),tab='prog',editFx=null,curSeq=null,fxSig='',cells={},mposDrag=false;
const TABS=[['prog','Программатор'],['presets','Пресеты'],['fx','Эффекты'],['shapes','Формы'],['seq','Шоу'],['tc','Таймкод'],['lim','Пределы'],['ch','Каналы'],['set','Настройки']];
const FX=[{t:'wave',n:'Волна',d:'Синус бежит по ряду'},{t:'breathe',n:'Дыхание',d:'Все вместе вверх-вниз'},{t:'chase',n:'Бегущая капля',d:'Одна опускается и бежит по ряду'},
 {t:'pingpong',n:'Маятник',d:'Равномерно туда-обратно со сдвигом'},{t:'standing',n:'Стоячая волна',d:'Узлы стоят, пучности качаются'},{t:'random',n:'Хаос',d:'Случайные плавные движения'},
 {t:'cascade',n:'Домино',d:'По очереди вниз, затем по очереди вверх'},{t:'fill',n:'Наполнение',d:'По очереди вниз, все вместе вверх'},{t:'bounce',n:'Мячики',d:'Отскок от верхней точки со сдвигом'},
 {t:'pulse',n:'Пульс',d:'Резко вниз, плавно вверх — как удар сердца'},{t:'morph',n:'V ↔ Λ',d:'Фигура переливается из V в Λ и обратно'},{t:'seesaw',n:'Качели',d:'Ряд качается как наклонная линия вокруг центра'},
 {t:'mirror',n:'Из центра',d:'Волна расходится от центра к краям (реверс — к центру)'},{t:'ripple',n:'Рябь',d:'Затухающая волна от центра, края почти стоят'},{t:'flow',n:'Течение',d:'Плавное органичное движение из двух волн'},
 {t:'alternate',n:'Чёт / нечёт',d:'Соседние лебёдки или экраны идут навстречу'}];
const NOSPREAD=['breathe','random','morph','seesaw','alternate','flow','cascade','fill'];
function fxV(t,ph,u,i,sp,w){const fr=x=>x-Math.floor(x),E=k=>{k=Math.min(1,Math.max(0,k));return .5-.5*Math.cos(Math.PI*k)},P=Math.PI,m=Math.abs(2*u-1);
  switch(t){case'wave':return .5-.5*Math.cos(2*P*(ph-u*sp));case'breathe':return .5-.5*Math.cos(2*P*ph);case'pingpong':return E(1-Math.abs(2*fr(ph-u*sp)-1));
  case'standing':return .5-.5*Math.cos(2*P*ph)*Math.cos(2*P*u*Math.max(sp,.25));case'chase':{const x=fr(ph-u*8/9),d=Math.min(x,1-x);return d<w?.5+.5*Math.cos(P*d/w):0}
  case'random':return .5+.3*Math.sin(2*P*(ph*0.7+i*1.37))+.2*Math.sin(2*P*(ph*1.3+i*2.11));case'cascade':{const x=fr(ph);return E((x-u*.35)/.15)-E((x-.5-u*.35)/.15)}
  case'fill':{const x=fr(ph);return E((x-u*.55)/.15)*(1-E((x-.8)/.2))}case'bounce':return Math.abs(Math.sin(P*(ph-u*sp)));
  case'pulse':{const x=fr(ph-u*sp);return x<.18?E(x/.18):1-E((x-.18)/.82)}case'morph':return .5+.5*Math.cos(2*P*ph)*(1-2*m);case'seesaw':return .5+.5*Math.sin(2*P*ph)*(2*u-1);
  case'mirror':return .5-.5*Math.cos(2*P*(ph-m*sp));case'ripple':return .5-.5*(1-.75*m)*Math.cos(2*P*(ph-m*sp));case'flow':return .5+.25*Math.sin(2*P*(ph+u*1.7))+.25*Math.sin(2*P*(ph*1.618-u*2.3+.3));
  case'alternate':return .5-.5*Math.cos(2*P*ph+P*(i%2))}return 0}
function fxAnim(){if(tab==='fx'){const ph=performance.now()/1000/3.2,cs=$$('#tab canvas.fxprev');
  cs.forEach(c=>{const g=c.getContext('2d'),W=c.width,H=c.height,n=9,on=c.closest('.fxcard').classList.contains('on');g.clearRect(0,0,W,H);g.fillStyle='#3a424e';g.fillRect(6,2,W-12,4);
    for(let i=0;i<n;i++){const u=i/(n-1),x=12+i*(W-24)/(n-1),v=Math.min(1,Math.max(0,fxV(c.dataset.t,ph,u,i,1,.18))),y=10+v*(H-20);g.fillStyle='#7d8796';g.fillRect(x-1,6,2,y-6);g.fillStyle=on?'#3dd6c6':'#ffb020';g.beginPath();g.arc(x,y,5,0,7);g.fill()}})}
  requestAnimationFrame(fxAnim)}
requestAnimationFrame(fxAnim);
const FXN=Object.fromEntries(FX.map(f=>[f.t,f.n]));
const SH=[['flat','Ровно'],['line','Наклон'],['v','V'],['a','Λ'],['sine','Синус'],['arc','Дуга'],['checker','Шахматы'],['random','Случайно']];
const ORD=[['index','По порядку'],['x','Слева направо (X)'],['y','Спереди назад (глубина)'],['radial','От центра']];
const O={fxp:{type:'wave',lo:0,hi:100,period:8,spread:1,width:.15,order:'index',reverse:false,fadein:3,linked:true,rate:100,mspeed:0,rel:'off',amp:15},shp:{lo:0,hi:100,order:'index',reverse:false,fade:4,linked:true},chp:{spd:60}};

function dlg(msg,def){return new Promise(res=>{const d=$('#dlg'),inp=$('#dlgin'),txt=def!==undefined;$('#dlgmsg').textContent=msg;inp.hidden=!txt;inp.value=txt?def:'';d.hidden=false;
  setTimeout(()=>{if(txt){inp.focus();inp.select()}else $('#dlgok').focus()},0);
  const done=v=>{d.hidden=true;document.removeEventListener('keydown',kd,true);res(v)};
  const kd=e=>{e.stopPropagation();if(e.key==='Enter'){e.preventDefault();done(txt?inp.value:true)}else if(e.key==='Escape'){e.preventDefault();done(txt?null:false)}};
  document.addEventListener('keydown',kd,true);$('#dlgok').onclick=()=>done(txt?inp.value:true);$('#dlgno').onclick=()=>done(txt?null:false);d.onclick=e=>{if(e.target===d)done(txt?null:false)}})}
const ask=m=>dlg(m),askText=(m,d)=>dlg(m,String(d??''));
function toast(m,err){const t=$('#toast');t.textContent=m;t.className='show'+(err?' err':'');clearTimeout(t._t);t._t=setTimeout(()=>t.className='',2300)}
async function api(p,b){try{const r=await fetch(p,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b||{})});const j=await r.json();if(!j.ok)toast(j.error||'Ошибка',true);return j}catch(e){toast('Нет связи с программой',true);return{ok:false}}}
function throttle(fn,ms){let last=0,tm=null,args;return(...a)=>{args=a;const run=()=>{last=Date.now();tm=null;fn(...args)};const w=ms-(Date.now()-last);if(w<=0)run();else if(!tm)tm=setTimeout(run,w)}}
const saveCfg=part=>api('/api/config',part);
const ids=()=>show.winches.filter(w=>sel.has(w.id)).map(w=>w.id);
const fadeVal=()=>Math.max(0,+$('#fade').value||0);
const fixtures=()=>[...(show._fixtures||[]),...(show.library||[])];
const fixOf=w=>fixtures().find(f=>f.id===w.fixture)||fixtures()[0];
const fixLabel=f=>`${f.maker} ${f.model} · ${f.mode}`;
const ROLE=[['safety','Safety (вкл/выкл мотора)'],['pos_hi','Позиция — грубо (16 бит)'],['pos_lo','Позиция — fine (16 бит)'],['pos8','Позиция 8 бит'],['speed','Скорость'],['reset','Reset'],['fixed','Постоянное значение'],
  ['cmd_up','Команда: вверх'],['cmd_down','Команда: вниз'],['cmd_p1','Команда: в позицию 1'],['cmd_p2','Команда: в позицию 2'],['cmd_p3','Команда: в позицию 3']];
// «Подъём по командам» (RollUp Gerriets): каналов позиции нет, есть команды
const CMDS={up:'▲',down:'▼',p1:'П1',p2:'П2',p3:'П3'},isCmdW=w=>!!w&&fixOf(w).ch.some(c=>c.role.startsWith('cmd_'));
document.addEventListener('click',e=>{const b=e.target.closest&&e.target.closest('#tab [data-cmd]');if(!b)return;
  if(b.dataset.cmd&&st&&!st.armed)return toast('Сначала включите моторы',true);api('/api/cmd',{ids:ids(),cmd:b.dataset.cmd||null})});
let libEdit=null;

async function loadShow(){show=await (await fetch('/api/show',{cache:'no-store'})).json();const valid=new Set(show.winches.map(w=>w.id));[...sel].forEach(i=>valid.has(i)||sel.delete(i));renderAll()}
const UI_VERSION='{{VERSION}}';
async function poll(){try{const r=await fetch('/api/state',{cache:'no-store'});st=await r.json();if(st.version&&st.version!==UI_VERSION&&!UI_VERSION.includes('{')){location.reload();return}$('#off').style.display='none';if(st.rev!==rev){rev=st.rev;await loadShow()}live()}catch(e){$('#off').style.display='flex'}setTimeout(poll,90)}

function renderAll(){renderSelBar();renderStage();renderTabs();renderTab()}

/* ---------- объекты (экраны) ---------- */
// цвет типа лебёдки: по месту прибора в библиотеке (бирюзовый — «идёт эффект», красный — ошибки: их нет)
const FXCOL=['#ffb020','#5ec8ff','#ff6b9a','#7bd88f','#c38bff','#ff8f5e','#e8e05a','#8b9dff','#f0a6ff','#b8e05a','#ffd9a0','#9fd0ff'];
function fixColor(fid){const i=fixtures().findIndex(f=>f.id===fid);return FXCOL[(i<0?0:i)%FXCOL.length]}
function mixW(c,k){const n=parseInt(c.slice(1),16),f=x=>Math.round(x+(255-x)*k);return`rgb(${f(n>>16&255)},${f(n>>8&255)},${f(n&255)})`}
function darkC(c,k){const n=parseInt(c.slice(1),16),f=x=>Math.round(x*(1-k));return`rgb(${f(n>>16&255)},${f(n>>8&255)},${f(n&255)})`}
const fdot=fid=>`<i class="fdot" style="background:${fixColor(fid)}"></i>`;
const OC=['#ffb020','#3dd6c6','#ff6b9a','#8b9dff','#7bd88f','#ffd166','#c38bff','#5ec8ff','#ff8f5e','#b8e05a'];
const objOf=id=>show.objects.find(o=>o.members.includes(id));
let single=false;
const expand=arr=>{if(single)return[...arr];const s=new Set(arr);arr.forEach(i=>{const o=objOf(i);if(o)o.members.forEach(m=>s.add(m))});return[...s]};
function objInfo(w,i){const o=objOf(w.id);if(!o)return{cls:'',sty:'',tag:''};const n=show.winches.length,cols=Math.max(1,Math.min(show.layout.cols,n));
  const same=j=>j>=0&&j<n&&objOf(show.winches[j].id)===o,first=!(i%cols!==0&&same(i-1)),last=!((i+1)%cols!==0&&same(i+1));
  return{cls:' obj'+(first?' ol':'')+(last?' or':''),sty:` style="--oc:${OC[show.objects.indexOf(o)%OC.length]}"`,tag:first?esc(o.name):''}}

/* ---------- 3D-вид (Canvas, без внешних библиотек) ---------- */
let vmode=(()=>{try{const m=localStorage.getItem('viewMode');if(['2d','3d','sh','sv'].includes(m))return m;const v=localStorage.getItem('view3d');return v==='0'?'2d':'3d'}catch(e){return'3d'}})();
let view3d=vmode!=='2d',v3run=false;
// 1.16: 2D и 3D в общем контейнере — можно показать оба сразу (окно сцены пополам)
(()=>{const a=$('#stage'),b=$('#stage3d'),v=document.createElement('div');v.id='views';a.parentNode.insertBefore(v,a);v.appendChild(a);v.appendChild(b)})();
const cam={yaw:-0.62,pitch:0.32,dist:0,tx:0,ty:0,tz:0,fitted:false,ortho:false,view:'q'};let v3disp={},v3pick=[],v3drag=null,V3=null,v3arr=false,v3over={},v3fr=0;
function setView(on){setMode(on?'3d':'2d')}
function setMode(m){vmode=m;view3d=m!=='2d';if(!OUTON)try{localStorage.setItem('viewMode',m);localStorage.setItem('view3d',view3d?'1':'0')}catch(e){}
  const V=$('#views'),split=m==='sh'||m==='sv';V.classList.toggle('split',split);V.classList.toggle('row',m==='sh');
  $('#stage').hidden=m==='3d';$('#stage3d').hidden=m==='2d';
  [['v2dbtn','2d'],['v3dbtn','3d'],['vshbtn','sh'],['vsvbtn','sv']].forEach(([id,k])=>$('#'+id)?.classList.toggle('on',m===k));
  $$('#selbar .zoom .t, #cwz, #cwauto').forEach(x=>{if(x.id==='cwz'||x.id==='cwauto'||(x.classList.contains('t')&&x.textContent==='Ширина'))x.style.display=m==='3d'?'none':''});
  if(view3d){cam.fitted=false;renderArr();if(!v3run){v3run=true;requestAnimationFrame(v3loop)}}
  if(m!=='3d')setTimeout(fitStage,0)}
function v3cfg(){const v=show.layout.v3d||{};return{H:+v.height||12,T:+v.travel||6,S:+v.step||1,R:+v.row||2,P:+v.panel||1.5}}
function v3geo(C){const n=show.winches.length,cols=Math.max(1,Math.min(show.layout.cols,n||1)),rows=Math.ceil((n||1)/cols),G={};let spatial=false;
  show.winches.forEach((w,i)=>{const c=i%cols,r=Math.floor(i/cols);let x=(c-(cols-1)/2)*C.S,z=(r-(rows-1)/2)*C.R;
    let y=w.py!=null?w.py:(+fixOf(w).hang||C.H);if(w.px!=null&&w.pz!=null){x=w.px;z=w.pz;spatial=true}const o=v3over[w.id];if(o){x=o.x;z=o.z;if(o.y!=null)y=o.y;spatial=true}G[w.id]={x,z,y,row:r}});
  const xs=Object.values(G).map(o=>o.x),zs=Object.values(G).map(o=>o.z),x0=Math.min(...xs,0),x1=Math.max(...xs,0),z0=Math.min(...zs,0),z1=Math.max(...zs,0);
  return{G,spatial,x0,x1,z0,z1,w:x1-x0,d:z1-z0,mx:(x0+x1)/2,mz:(z0+z1)/2}}
function v3view(v){if(v==='f'){cam.yaw=0;cam.pitch=0}else if(v==='s'){cam.yaw=Math.PI/2;cam.pitch=0}else if(v==='t'){cam.yaw=0;cam.pitch=1.5697}else if(v==='q'){cam.yaw=-0.62;cam.pitch=0.32}else{cam.fitted=false;return}
  cam.view=v;cam.ortho=v!=='q';$$('.v3ui [data-v]').forEach(b=>b.classList.toggle('tglon',b.dataset.v===cam.view))}
function v3loop(){if(!view3d){v3run=false;return}try{draw3d()}catch(e){console.error(e)}if(v3arr&&++v3fr%12===0)liveArr();requestAnimationFrame(v3loop)}
function draw3d(){
  const c=$('#c3d');if(!c||!show)return;const W=c.clientWidth,Hh=c.clientHeight,dpr=window.devicePixelRatio||1;if(!W||!Hh)return;
  if(c.width!==Math.round(W*dpr)||c.height!==Math.round(Hh*dpr)){c.width=Math.round(W*dpr);c.height=Math.round(Hh*dpr)}
  const g=c.getContext('2d');g.setTransform(dpr,0,0,dpr,0,0);g.clearRect(0,0,W,Hh);
  const C=v3cfg(),GE=v3geo(C),G=GE.G;
  // самая высокая точка подвеса (T5F — 12 м) и ход: камера и фермы считаются по ним
  const ys=Object.values(G).map(o=>o.y),HM=Math.max(C.H,...ys),TM=Math.max(C.T,...show.winches.map(w=>+fixOf(w).travel||0));
  if(!cam.fitted){cam.tx=GE.mx;cam.tz=GE.mz;cam.ty=HM>C.H?HM*0.5:Math.max(1.2,HM-Math.min(TM,HM)*0.55);cam.dist=Math.max(GE.w*1.3+2,HM*(HM>C.H?1.95:1.6),GE.d*2.2+4,(GE.w+GE.d)*0.95+3,7);cam.fitted=true}
  const OR=cam.ortho?30:1,DI=cam.dist*OR;   // «чертёжные» виды: камера очень далеко с узким углом — почти без перспективы
  const cp=Math.cos(cam.pitch),ex=cam.tx+DI*cp*Math.sin(cam.yaw),ey=cam.ty+DI*Math.sin(cam.pitch),ez=cam.tz+DI*cp*Math.cos(cam.yaw);
  let fx=cam.tx-ex,fy=cam.ty-ey,fz=cam.tz-ez;const fl=Math.hypot(fx,fy,fz);fx/=fl;fy/=fl;fz/=fl;
  let rx=-fz,rz=fx;const rl=Math.hypot(rx,rz)||1;rx/=rl;rz/=rl;const ry=0;
  const ux=ry*fz-rz*fy,uy=rz*fx-rx*fz,uz=rx*fy-ry*fx,F=Math.min(W,Hh*1.6)*0.9*OR,cx=W/2,cy=Hh/2;
  V3={ex,ey,ez,fx,fy,fz,rx,rz,ux,uy,uz,F,cx,cy,C,G};
  const P=(x,y,z)=>{const dx=x-ex,dy=y-ey,dz=z-ez,zz=dx*fx+dy*fy+dz*fz;if(zz<0.05)return null;return[cx+(dx*rx+dz*rz)*F/zz,cy-(dx*ux+dy*uy+dz*uz)*F/zz,zz]};
  const line=(a,b,col,lw,dash)=>{if(!a||!b)return;g.strokeStyle=col;g.lineWidth=lw;if(dash)g.setLineDash(dash);g.beginPath();g.moveTo(a[0],a[1]);g.lineTo(b[0],b[1]);g.stroke();if(dash)g.setLineDash([])};
  // пол, сетка 1 м
  const gx0=Math.floor(GE.x0-3),gx1=Math.ceil(GE.x1+3),gz0=Math.floor(GE.z0-3),gz1=Math.ceil(GE.z1+5);
  for(let x=gx0;x<=gx1;x++)line(P(x,0,gz0),P(x,0,gz1),x===0?'rgba(255,176,32,.16)':'rgba(255,255,255,.055)',1);
  for(let z=gz0;z<=gz1;z++)line(P(gx0,0,z),P(gx1,0,z),z===0?'rgba(255,176,32,.16)':'rgba(255,255,255,.055)',1);
  const fr=P(GE.mx,0,gz1-0.4);if(fr){g.fillStyle='rgba(255,176,32,.45)';g.font='11px system-ui';g.textAlign='center';g.fillText('▼ зритель',fr[0],fr[1]);g.textAlign='left'}
  // человек 1.8 м для масштаба
  const hz=GE.z1+1.6,hx=GE.x0-1.2,hd=P(hx,1.62,hz),ft=P(hx,0,hz);if(hd&&ft&&(ft[1]-hd[1])/1.62>3){const sc=(ft[1]-hd[1])/1.62;g.strokeStyle='rgba(138,148,163,.55)';g.lineWidth=Math.max(1,sc*0.09);g.beginPath();g.moveTo(ft[0]-sc*.18,ft[1]);g.lineTo(ft[0],ft[1]-sc*.85);g.lineTo(ft[0]+sc*.18,ft[1]);g.moveTo(ft[0],ft[1]-sc*.85);g.lineTo(ft[0],ft[1]-sc*1.42);g.moveTo(ft[0]-sc*.25,ft[1]-sc*1.05);g.lineTo(ft[0],ft[1]-sc*1.32);g.lineTo(ft[0]+sc*.25,ft[1]-sc*1.05);g.stroke();g.fillStyle='rgba(138,148,163,.55)';g.beginPath();g.arc(hd[0],hd[1]-sc*.02,sc*.13,0,7);g.fill();g.font='10px system-ui';g.fillText('1,8 м',ft[0]+sc*.3,ft[1]-sc*.9)}
  const items=[],k=0.3;
  // моторы включены — лебёдки едут со своей скоростью (как на деле); выключены — сразу видно, куда их выставили
  for(const wv of show.winches){const t=(st?.armed?st?.est?.[wv.id]:null)??st?.pos?.[wv.id]??0;v3disp[wv.id]=v3disp[wv.id]==null?t:v3disp[wv.id]+(t-v3disp[wv.id])*k}
  const hook=id=>Math.max(0.05,(G[id]?G[id].y:C.H)-0.3-(v3disp[id]??0)/100*(+fixOf(wById(id)||{}).travel||C.T));
  // потолок: фермы по рядам (сетка) или контур подвеса (свободная расстановка)
  if(!GE.spatial){[...new Set(Object.values(G).map(o=>o.z))].forEach(z=>{const row=Object.values(G).filter(o=>o.z===z),ty=row.length?Math.max(...row.map(o=>o.y)):C.H,a=P(GE.x0-0.6,ty,z),b=P(GE.x1+0.6,ty,z);if(a&&b)items.push({z:(a[2]+b[2])/2+0.5,f:()=>{const lw=Math.max(2,0.16*F/((a[2]+b[2])/2));line(a,b,'#3d4652',lw);line(a,b,'#5a6574',Math.max(1,lw*0.35))}})})}
  else{const q=[[GE.x0-0.6,GE.z0-0.6],[GE.x1+0.6,GE.z0-0.6],[GE.x1+0.6,GE.z1+0.6],[GE.x0-0.6,GE.z1+0.6]].map(([x,z])=>P(x,HM,z));
    for(let i=0;i<4;i++){const a=q[i],b=q[(i+1)%4];if(a&&b)items.push({z:(a[2]+b[2])/2+1,f:()=>line(a,b,'rgba(90,101,116,.55)',Math.max(1.5,0.08*F/((a[2]+b[2])/2)))})}}
  const inObj={};show.objects.forEach((o,oi)=>o.members.forEach(m=>inObj[m]=oi));
  v3pick=[];
  for(const wv of show.winches){const o=G[wv.id];if(!o)continue;const top=P(o.x,o.y,o.z),hk=P(o.x,hook(wv.id),o.z);if(!top||!hk)continue;const tc=tiltCh(wv);if(tc){const a=tiltDeg(wv)*Math.PI/180,hy=hook(wv.id),B=sv=>P(o.x+sv*Math.cos(a),hy-sv*Math.sin(a),o.z),e1=B(-0.5),e2=B(0.5),k1=B(-0.25),k2=B(0.25),t1=P(o.x-0.25,o.y,o.z),t2=P(o.x+0.25,o.y,o.z);if(e1&&e2&&k1&&k2&&t1&&t2){const fxOn0=!!st?.fxOf?.[wv.id];items.push({z:(top[2]+hk[2])/2,f:()=>{const lw=Math.max(1,0.012*F/hk[2]),cc=fxOn0?'rgba(61,214,198,.9)':'rgba(170,180,195,.75)';line(t1,k1,cc,lw);line(t2,k2,cc,lw)}});items.push({z:hk[2]-0.02,f:()=>{g.strokeStyle=fixColor(wv.fixture);g.lineCap='round';g.lineWidth=Math.max(2,0.05*F/hk[2]);g.beginPath();g.moveTo(e1[0],e1[1]);g.lineTo(e2[0],e2[1]);g.stroke()}})}}const fxOn=!!st?.fxOf?.[wv.id],sl=sel.has(wv.id);
    if(v3arr){const fl0=P(o.x,0,o.z);if(fl0)items.push({z:fl0[2]+0.2,f:()=>{line(hk,fl0,sl?'rgba(255,176,32,.5)':'rgba(255,255,255,.12)',1,[3,4]);g.fillStyle=sl?'#ffb020':'rgba(255,255,255,.35)';g.beginPath();g.arc(fl0[0],fl0[1],sl?4:2.5,0,7);g.fill();
      if(sl&&wv.id===Math.min(...sel)){g.font='10px system-ui';g.fillText(`x ${o.x.toFixed(2)}  z ${o.z.toFixed(2)}  y ${o.y.toFixed(2)}`,fl0[0]+6,fl0[1]+12)}}})}
    items.push({z:(top[2]+hk[2])/2,f:()=>{if(!tc)line(top,hk,fxOn?'rgba(61,214,198,.9)':'rgba(170,180,195,.75)',Math.max(1,0.012*F/hk[2]));const b=Math.max(2.5,0.09*F/top[2]);g.fillStyle=sl?'#ffb020':'#8a94a3';g.fillRect(top[0]-b,top[1]-b*0.6,b*2,b*1.2)}});
    if(inObj[wv.id]==null){const r=Math.max(3,0.17*F/hk[2]);items.push({z:hk[2]-0.01,f:()=>{const gr=g.createRadialGradient(hk[0]-r*.35,hk[1]-r*.35,r*.1,hk[0],hk[1],r);gr.addColorStop(0,'#fff');const wc=fixColor(wv.fixture);gr.addColorStop(.35,fxOn?'#8ff3ea':mixW(wc,.45));gr.addColorStop(1,fxOn?'#13a395':darkC(wc,.2));g.fillStyle=gr;g.beginPath();g.arc(hk[0],hk[1],r,0,7);g.fill();if(sl){g.strokeStyle='#fff';g.lineWidth=2;g.stroke()}}});
      v3pick.push({ids:[wv.id],x:hk[0],y:hk[1],r:Math.max(10,r+4),z:hk[2]},{ids:[wv.id],x:top[0],y:top[1],r:9,z:top[2]})}
    if(F/hk[2]>16){const lb=P(o.x,o.y+0.25,o.z);if(lb)items.push({z:lb[2]-1,f:()=>{g.fillStyle=sl?'#ffb020':'rgba(231,234,239,.8)';g.font=`600 ${Math.min(13,Math.max(9,0.22*F/lb[2]))}px system-ui`;g.textAlign='center';g.fillText(wv.name,lb[0],lb[1]);g.textAlign='left'}})}}
  show.objects.forEach((ob,oi)=>{const ms=ob.members.filter(m=>G[m]);if(!ms.length)return;
    const A=G[ms[0]],B=G[ms[ms.length-1]],pad=ms.length>1?0.18*C.S:0.4,dx=B.x-A.x,dz=B.z-A.z,L=Math.hypot(dx,dz)||1,ux_=ms.length>1?dx/L:1,uz_=ms.length>1?dz/L:0;
    const y1=hook(ms[0]),y2=hook(ms[ms.length-1]),x1=A.x-ux_*pad,z1=A.z-uz_*pad,x2=B.x+ux_*pad,z2=B.z+uz_*pad;
    const q=[P(x1,y1,z1),P(x2,y2,z2),P(x2,y2-C.P,z2),P(x1,y1-C.P,z1)];if(q.some(p=>!p))return;
    const zz=(q[0][2]+q[1][2]+q[2][2]+q[3][2])/4,col=OC[oi%OC.length],sl=ob.members.some(m=>sel.has(m)),fxOn=ob.members.some(m=>st?.fxOf?.[m]);
    items.push({z:zz,f:()=>{g.beginPath();q.forEach((p,i)=>i?g.lineTo(p[0],p[1]):g.moveTo(p[0],p[1]));g.closePath();
      const gr=g.createLinearGradient(q[0][0],q[0][1],q[3][0],q[3][1]);gr.addColorStop(0,col);gr.addColorStop(1,col+'99');g.fillStyle=gr;g.shadowColor=col;g.shadowBlur=fxOn?18:8;g.fill();g.shadowBlur=0;
      g.strokeStyle=sl?'#ffffff':'rgba(0,0,0,.45)';g.lineWidth=sl?2.5:1.5;g.stroke();
      g.strokeStyle='rgba(0,0,0,.18)';g.lineWidth=1;const nc=Math.max(1,Math.round(Math.hypot(x2-x1,z2-z1)/0.5));for(let i=1;i<nc;i++){const t=i/nc;g.beginPath();g.moveTo(q[0][0]+(q[1][0]-q[0][0])*t,q[0][1]+(q[1][1]-q[0][1])*t);g.lineTo(q[3][0]+(q[2][0]-q[3][0])*t,q[3][1]+(q[2][1]-q[3][1])*t);g.stroke()}
      const mx=(q[0][0]+q[1][0]+q[2][0]+q[3][0])/4,my=(q[0][1]+q[1][1]+q[2][1]+q[3][1])/4,fs=Math.min(14,Math.max(8,0.24*F/zz));if(fs>8.5){g.fillStyle='rgba(10,12,16,.75)';g.font=`700 ${fs}px system-ui`;g.textAlign='center';g.fillText(ob.name,mx,my+fs/3);g.textAlign='left'}}});
    v3pick.push({ids:ob.members.slice(),poly:q,z:zz})});
  // вид сверху — план: лебёдки кружками с номерами, экраны цветными полосами
  if(cam.ortho&&cam.view==='t'){
    show.objects.forEach((ob,oi)=>{const ms=ob.members.filter(m=>G[m]);if(!ms.length)return;const A=G[ms[0]],B=G[ms[ms.length-1]];let dx=B.x-A.x,dz=B.z-A.z;const L=Math.hypot(dx,dz);
      if(L<1e-6){dx=1;dz=0}else{dx/=L;dz/=L}const pad=ms.length>1?0.25:0.35,th=0.16,nx=-dz*th,nz=dx*th,yy=ms.reduce((a,m)=>a+G[m].y,0)/ms.length;
      const q=[P(A.x-dx*pad+nx,yy,A.z-dz*pad+nz),P(B.x+dx*pad+nx,yy,B.z+dz*pad+nz),P(B.x+dx*pad-nx,yy,B.z+dz*pad-nz),P(A.x-dx*pad-nx,yy,A.z-dz*pad-nz)];if(q.some(p=>!p))return;
      const col=OC[oi%OC.length],sl=ob.members.some(m=>sel.has(m));
      items.push({z:-2,f:()=>{g.beginPath();q.forEach((p,i)=>i?g.lineTo(p[0],p[1]):g.moveTo(p[0],p[1]));g.closePath();g.fillStyle=col+'cc';g.fill();g.strokeStyle=sl?'#fff':'rgba(0,0,0,.5)';g.lineWidth=sl?2.5:1;g.stroke();
        const mx=(q[0][0]+q[2][0])/2,my=(q[0][1]+q[2][1])/2;g.font='600 11px system-ui';g.textAlign='center';g.fillStyle='rgba(231,234,239,.9)';const off=Math.hypot(q[0][0]-q[3][0],q[0][1]-q[3][1])/2+11;
        const nl=Math.hypot(q[3][0]-q[0][0],q[3][1]-q[0][1])||1;g.fillText(ob.name,mx+(q[3][0]-q[0][0])/nl*off,my+(q[3][1]-q[0][1])/nl*off+4);g.textAlign='left'}});
      v3pick.push({ids:ob.members.slice(),poly:q,z:-2})});
    for(const wv of show.winches){const o=G[wv.id];if(!o)continue;const p=P(o.x,o.y,o.z);if(!p)continue;const r=Math.max(7,0.13*F/p[2]),sl=sel.has(wv.id),fxOn=!!st?.fxOf?.[wv.id],dep=v3disp[wv.id]??0;
      items.push({z:-3,f:()=>{g.beginPath();g.arc(p[0],p[1],r,0,7);g.fillStyle=sl?'#ffb020':'#2b323c';g.fill();g.lineWidth=2;g.strokeStyle=fxOn?'#3dd6c6':(sl?'#fff':'#8a94a3');g.stroke();
        g.beginPath();g.moveTo(p[0],p[1]);g.arc(p[0],p[1],r*0.55,-Math.PI/2,-Math.PI/2+2*Math.PI*dep/100);g.closePath();g.fillStyle=sl?'rgba(20,16,5,.45)':'rgba(255,176,32,.55)';g.fill();
        g.font=`700 ${Math.max(9,Math.min(12,r*0.95))}px system-ui`;g.textAlign='center';g.fillStyle=sl?'#141005':'#e7eaef';g.fillText(wv.name,p[0],p[1]-r-4>0?p[1]+r+12:p[1]+4);g.textAlign='left'}});
      v3pick.push({ids:[wv.id],x:p[0],y:p[1],r:r+3,z:-3})}
  }
  items.sort((a,b)=>b.z-a.z).forEach(it=>it.f());
}
function v3hit(x,y){let best=null;for(const p of v3pick){let hit=false;if(p.poly){let ins=false;const q=p.poly;for(let i=0,j=3;i<4;j=i++){if(((q[i][1]>y)!==(q[j][1]>y))&&(x<(q[j][0]-q[i][0])*(y-q[i][1])/(q[j][1]-q[i][1])+q[i][0]))ins=!ins}hit=ins}else hit=Math.hypot(x-p.x,y-p.y)<=p.r;
  if(hit&&(!best||p.z<best.z))best=p}return best}
function v3ray(sx,sy,py){return v3plane(sx,sy,[0,1,0],py)}
function v3plane(sx,sy,n,d){const V=V3;if(!V)return null;const a=(sx-V.cx)/V.F,b=-(sy-V.cy)/V.F,dx=V.fx+a*V.rx+b*V.ux,dy=V.fy+b*V.uy,dz=V.fz+a*V.rz+b*V.uz;
  const den=n[0]*dx+n[1]*dy+n[2]*dz;if(Math.abs(den)<1e-9)return null;const t=(d-(n[0]*V.ex+n[1]*V.ey+n[2]*V.ez))/den;if(t<=0)return null;return{x:V.ex+dx*t,y:V.ey+dy*t,z:V.ez+dz*t}}
/* расстановка в пространстве */
let arrP='',arrN=3;
function arrUnits(onlySel){const out=[],seen=new Set();show.winches.forEach(w=>{if(seen.has(w.id)||(onlySel&&!sel.has(w.id)))return;const o=single?null:objOf(w.id);
  if(o){o.members.forEach(m=>seen.add(m));out.push({ids:o.members.slice(),name:o.name})}else{seen.add(w.id);out.push({ids:[w.id],name:'Лебёдка '+w.name})}});return out}
function unitPose(u,G){const ps=u.ids.map(i=>G[i]).filter(Boolean),cx=ps.reduce((a,p)=>a+p.x,0)/ps.length,cz=ps.reduce((a,p)=>a+p.z,0)/ps.length;
  const A=ps[0],B=ps[ps.length-1],ang=ps.length>1?Math.atan2(B.z-A.z,B.x-A.x)*180/Math.PI:0;return{cx,cz,ang}}
function placeUnit(u,cx,cz,ang,S,out){const a=ang*Math.PI/180,n=u.ids.length;u.ids.forEach((id,k)=>{const o=(k-(n-1)/2)*S;out[id]={x:+(cx+Math.cos(a)*o).toFixed(3),z:+(cz+Math.sin(a)*o).toFixed(3)}})}
function saveSpatial(pos,msg,refit){saveCfg({winches:show.winches.map(w=>{const q=pos[w.id];if(q===undefined)return w;if(q===null)return{...w,px:null,pz:null,py:null};const o={...w,px:q.x,pz:q.z};if(q.y!==undefined)o.py=q.y;return o})}).then(r=>{if(r.ok){v3over={};if(msg)toast(msg);if(refit)setTimeout(()=>{cam.fitted=false},250)}})}
function arrLayout(kind){const C=v3cfg(),onlySel=sel.size>0,U=arrUnits(onlySel);if(!U.length)return;const p=+$('#arrp').value||0,gap=0.6,wid=u=>(u.ids.length-1)*C.S+0.8,out={};
  const tot=U.reduce((a,u)=>a+wid(u),0)+gap*(U.length-1);
  if(kind==='grid'){U.forEach(u=>u.ids.forEach(i=>out[i]=null));return saveSpatial(out,'Возвращено по сетке',true)}
  if(kind==='line'){let x=-tot/2;U.forEach(u=>{const w=wid(u);placeUnit(u,x+w/2,0,0,C.S,out);x+=w+gap})}
  else if(kind==='arc'){const R=p>0?p:Math.max(3,tot/(2*Math.PI/3));let s0=-tot/2;U.forEach(u=>{const w=wid(u),th=(s0+w/2)/R;placeUnit(u,R*Math.sin(th),R*(1-Math.cos(th)),th*180/Math.PI,C.S,out);s0+=w+gap})}
  else if(kind==='circle'){const R=p>0?p:Math.max(2,(tot+gap)/(2*Math.PI));U.forEach((u,i)=>{const th=2*Math.PI*i/U.length;placeUnit(u,R*Math.sin(th),R*Math.cos(th),-th*180/Math.PI,C.S,out)})}
  else if(kind==='rows'){const dz=p>0?p:2,h=Math.ceil(U.length/2);[U.slice(0,h),U.slice(h)].forEach((row,ri)=>{const t=row.reduce((a,u)=>a+wid(u),0)+gap*(row.length-1);let x=-t/2+(ri?wid(row[0]||{ids:[1]})/2:0);row.forEach(u=>{const w=wid(u);placeUnit(u,x+w/2,ri?dz/2:-dz/2,0,C.S,out);x+=w+gap})})}
  else if(kind==='nrows'){const n=clamp(+$('#arrn').value|0||3,2,20),dz=p>0?p:2,per=Math.ceil(U.length/n);
    for(let r=0;r<n;r++){const row=U.slice(r*per,(r+1)*per);if(!row.length)break;const t=row.reduce((a,u)=>a+wid(u),0)+gap*(row.length-1);let x=-t/2;const z=(r-(n-1)/2)*dz;row.forEach(u=>{const w=wid(u);placeUnit(u,x+w/2,z,0,C.S,out);x+=w+gap})}}
  else if(kind==='rect'){const P=tot+gap;let W=p>0?p:P/3.2,D=Math.max(0.8,P/2-W);if(p<=0)D=W*0.6;const L=2*(W+D),k=L/P;let t=0;
    // по периметру: перёд слева направо, правый бок, зад справа налево, левый бок
    const at=s=>{s=((s%L)+L)%L;if(s<W)return[-W/2+s,-D/2,0];s-=W;if(s<D)return[W/2,-D/2+s,90];s-=D;if(s<W)return[W/2-s,D/2,180];s-=W;return[-W/2,D/2-s,270]};
    U.forEach(u=>{const w=wid(u),c=at((t+w/2)*k);placeUnit(u,c[0],c[1],c[2],C.S,out);t+=w+gap})}
  else if(kind==='vee'){const ang=35*Math.PI/180,h=Math.ceil(U.length/2),arm=(row,sg)=>{let d=p>0?p/2:0.4;row.forEach(u=>{const w=wid(u),c=d+w/2;placeUnit(u,sg*c*Math.cos(ang),c*Math.sin(ang),sg*ang*180/Math.PI,C.S,out);d+=w+gap})};
    arm(U.slice(0,h),-1);arm(U.slice(h),1)}
  else if(kind==='spiral'){const b=(p>0?p:1.4)/(2*Math.PI);let th=Math.PI;U.forEach(u=>{const w=wid(u),r0=b*th;th+=(w/2)/Math.max(0.5,r0);const r=b*th;placeUnit(u,r*Math.cos(th),r*Math.sin(th),th*180/Math.PI+90,C.S,out);th+=(w/2+gap)/Math.max(0.5,r)})}
  else if(kind==='circles2'){const no=Math.ceil(U.length*0.6),O=U.slice(0,no),I=U.slice(no),ring=(list,R)=>list.forEach((u,i)=>{const th=2*Math.PI*i/list.length;placeUnit(u,R*Math.sin(th),R*Math.cos(th),-th*180/Math.PI,C.S,out)}),need=l=>(l.reduce((a,u)=>a+wid(u),0)+gap*l.length)/(2*Math.PI);
    const Ri=Math.max(1,need(I)),Ro=p>0?Math.max(p,Ri+1):Math.max(need(O),Ri*1.8,Ri+1.5);ring(O,Ro);ring(I,Ri)}
  else if(kind==='scatter'){const A=p>0?p:Math.max(4,tot*0.6);U.forEach(u=>placeUnit(u,(Math.random()-.5)*A,(Math.random()-.5)*A*0.6,(Math.random()-.5)*80,C.S,out))}
  if(onlySel){const G=v3geo(C).G,cx0=U.reduce((a,u)=>a+unitPose(u,G).cx,0)/U.length,cz0=U.reduce((a,u)=>a+unitPose(u,G).cz,0)/U.length;Object.values(out).forEach(o=>{o.x=+(o.x+cx0).toFixed(3);o.z=+(o.z+cz0).toFixed(3)})}
  saveSpatial(out,(onlySel?'Выделенные':'Все')+' расставлены',true)}
function renderArr(){const p=$('#v3arr');if(!p)return;p.hidden=!(view3d&&v3arr);$('#v3arrbtn')?.classList.toggle('tglon',v3arr);if(p.hidden)return;
  const U=arrUnits(true),one=U.length===1?U[0]:null;
  p.innerHTML=`<b>Расстановка в пространстве</b>
  <div class="hint">Тяните экран или лебёдку мышью (шаг 5 см, с Alt — без шага). <b>Сверху</b> и 3/4 — по площадке (X, Z); <b>Спереди</b> — X и высота подвеса; <b>Сбоку</b> — глубина Z и высота. Клик — выделить.</div>
  ${one?`<div class="t" style="margin-top:8px">${esc(one.name)}</div><div class="row" style="margin:6px 0"><span class="t">X</span><input type="number" step="0.05" id="arrx" class="num"><span class="t">Z</span><input type="number" step="0.05" id="arrz" class="num"><span class="t">Y</span><input type="number" step="0.05" id="arry" class="num" title="Высота подвеса, м">${one.ids.length>1?'<span class="t">Угол°</span><input type="number" step="5" id="arra" class="num">':''}<button id="arrok">OK</button></div>`
   :`<div class="t" style="margin:8px 0 4px">${U.length?'Выделено объектов: '+U.length:'Ничего не выделено — раскладка применится ко всем'}</div>`}
  <div class="row" style="margin:6px 0 4px;gap:4px"><button data-l="line">Линия</button><button data-l="arc">Дуга</button><button data-l="circle">Круг</button><button data-l="rows">2 ряда</button><button data-l="nrows" title="Число рядов — в поле «Рядов»">N рядов</button><button data-l="rect" title="По периметру прямоугольника">Прямоугольник</button><button data-l="vee" title="Клин «ёлочкой»">Клин V</button><button data-l="spiral">Спираль</button><button data-l="circles2" title="Внешний и внутренний круг">Два круга</button><button data-l="scatter">Разброс</button><button data-l="grid" title="Вернуть положение по сетке сцены">По сетке</button></div>
  <div class="row" style="margin:0;flex-wrap:wrap"><span class="t">Радиус / расстояние, м</span><input type="number" id="arrp" class="num" min="0" step="0.5" placeholder="авто" value="${arrP}"><span class="t">Рядов</span><input type="number" id="arrn" class="num" min="2" max="20" value="${arrN}"></div>
  <p class="hint" style="margin:6px 0 0">Поле в метрах: круг, дуга, два круга — радиус (внешнего); 2 ряда и N рядов — расстояние между рядами; прямоугольник — ширина; клин — зазор у вершины; спираль — шаг между витками; разброс — размер площадки.</p>`;
  $('#arrp').oninput=e=>arrP=e.target.value;$('#arrn').oninput=e=>arrN=e.target.value;
  $$('#v3arr [data-l]').forEach(b=>b.onclick=()=>arrLayout(b.dataset.l));
  if(one){liveArr(true);$('#arrok').onclick=()=>{const C=v3cfg(),out={};placeUnit(one,+$('#arrx').value||0,+$('#arrz').value||0,one.ids.length>1?(+$('#arra').value||0):0,C.S,out);const yy=+$('#arry').value;if(yy>0)Object.values(out).forEach(o=>o.y=+clamp(yy,0.5,200).toFixed(3));saveSpatial(out,'Положение сохранено')};
    $$('#v3arr input.num').forEach(i=>i.onkeydown=e=>{if(e.key==='Enter')$('#arrok').click()})}}
function liveArr(force){const U=arrUnits(true);if(U.length!==1||!V3)return;const x=$('#arrx');if(!x)return;if(!force&&$('#v3arr').contains(document.activeElement))return;
  const ps=unitPose(U[0],V3.G);x.value=ps.cx.toFixed(2);$('#arrz').value=ps.cz.toFixed(2);const yv=U[0].ids.map(i=>V3.G[i]?.y).filter(v=>v!=null);if($('#arry'))$('#arry').value=(yv.reduce((a,b)=>a+b,0)/yv.length).toFixed(2);const a=$('#arra');if(a)a.value=Math.round(ps.ang)}
(()=>{const c=$('#c3d');
  c.onpointerdown=e=>{c.setPointerCapture(e.pointerId);v3drag={x:e.clientX,y:e.clientY,x0:e.clientX,y0:e.clientY,pan:e.button===2||e.shiftKey};c.classList.add('drag');
    if(v3arr&&!v3drag.pan&&V3){const r=c.getBoundingClientRect(),h=v3hit(e.clientX-r.left,e.clientY-r.top);if(h){const idsx=single?h.ids:expand(h.ids);if(!idsx.every(i=>sel.has(i))){sel.clear();idsx.forEach(i=>sel.add(i));markSel()}
      const g0=V3.G[idsx[0]]||{x:0,y:V3.C.H,z:0},vert=cam.ortho&&(cam.view==='f'||cam.view==='s');let n=[0,1,0],dd=g0.y;
      if(vert){const hl=Math.hypot(V3.fx,V3.fz)||1;n=[V3.fx/hl,0,V3.fz/hl];dd=n[0]*g0.x+n[2]*g0.z}
      const p0=v3plane(e.clientX-r.left,e.clientY-r.top,n,dd);if(p0){const sp={};[...sel].forEach(i=>{if(V3.G[i])sp[i]={...V3.G[i]}});v3drag.move={p0,sp,n,dd,vert}}}}};
  c.onpointermove=e=>{if(!v3drag)return;const dx=e.clientX-v3drag.x,dy=e.clientY-v3drag.y;v3drag.x=e.clientX;v3drag.y=e.clientY;
    if(v3drag.move){const M=v3drag.move,r=c.getBoundingClientRect(),p=v3plane(e.clientX-r.left,e.clientY-r.top,M.n,M.dd);if(!p)return;
      const q=v=>e.altKey?v:Math.round(v/0.05)*0.05;let mx=q(p.x-M.p0.x),mz=q(p.z-M.p0.z),my=M.vert?q(p.y-M.p0.y):0;
      for(const i in M.sp){const s0=M.sp[i];v3over[i]={x:+(s0.x+mx).toFixed(3),z:+(s0.z+mz).toFixed(3),y:+clamp(s0.y+my,0.5,200).toFixed(3)}}v3drag.moved=true;return}
    if(v3drag.pan){const s=cam.dist/Math.max(400,c.clientWidth)*1.3;cam.tx-=(Math.cos(cam.yaw)*dx)*s;cam.tz-=(-Math.sin(cam.yaw)*dx)*s;cam.ty+=dy*s}
    else{if(cam.ortho){cam.ortho=false;cam.view='';$$('.v3ui [data-v]').forEach(b=>b.classList.remove('tglon'))}cam.yaw-=dx*0.008;cam.pitch=clamp(cam.pitch+dy*0.006,-0.05,1.52)}};
  c.onpointerup=e=>{c.classList.remove('drag');if(!v3drag)return;const d=v3drag;v3drag=null;
    if(d.move&&d.moved){const out={};for(const i in v3over)out[i]=v3over[i];saveSpatial(out,'Перемещено');return}
    const moved=Math.hypot(e.clientX-d.x0,e.clientY-d.y0);
    if(e.button===2){if(moved<4){const r=c.getBoundingClientRect(),h=v3hit(e.clientX-r.left,e.clientY-r.top);if(h)ctxPick(single?h.ids:expand(h.ids));openCtx(e.clientX,e.clientY)}return}
    if(moved<4){const r=c.getBoundingClientRect(),h=v3hit(e.clientX-r.left,e.clientY-r.top),add=e.shiftKey||e.ctrlKey||e.metaKey;
      if(h){const ids=single?h.ids:expand(h.ids);if(add&&ids.every(i=>sel.has(i)))ids.forEach(i=>sel.delete(i));else{if(!add)sel.clear();ids.forEach(i=>sel.add(i))}markSel()}else if(!add)setSel([])}};
  c.oncontextmenu=e=>e.preventDefault();
  c.addEventListener('wheel',e=>{e.preventDefault();cam.dist=clamp(cam.dist*Math.exp(e.deltaY*0.0012),1.5,400)},{passive:false});
  $$('.v3ui [data-v]').forEach(b=>b.onclick=()=>v3view(b.dataset.v));
  $('#v3arrbtn').onclick=()=>{v3arr=!v3arr;if(v3arr){$('#v3set').hidden=true;if(cam.pitch<0.5)cam.pitch=0.75}renderArr()};
  $('#v3cfg').onclick=()=>{const p=$('#v3set'),C=v3cfg();p.hidden=!p.hidden;$('#v3h').value=C.H;$('#v3t').value=C.T;$('#v3s').value=C.S;$('#v3r').value=C.R;$('#v3p').value=C.P};
  $('#v3save').onclick=()=>{const v={height:+$('#v3h').value||12,travel:+$('#v3t').value||6,step:+$('#v3s').value||1,row:+$('#v3r').value||2,panel:+$('#v3p').value||1.5};
    saveCfg({layout:{...show.layout,v3d:v}}).then(r=>{if(r.ok){toast('Размеры сохранены');$('#v3set').hidden=true;cam.fitted=false}})};
})();

/* ---------- выбор ---------- */
function setSel(arr,add){if(!add)sel.clear();arr.forEach(i=>sel.add(i));markSel()}
function markSel(){if(view3d&&v3arr)setTimeout(renderArr,0);if(tab==='prog')setTimeout(progResel,0);if(tab==='lim'&&st&&st.teach.length)api('/api/teach',{on:true,ids:ids()});Object.entries(cells).forEach(([id,c])=>c.el.classList.toggle('sel',sel.has(+id)));$('#selc').textContent=sel.size;$$('.nsel').forEach(e=>e.textContent=sel.size);syncMpos(true);if(tab==='ch')renderTab()}
function renderSelBar(){
  $('#selbar').innerHTML=`<span class="t">Выбор:</span><button data-s="all">Все <kbd>Ctrl+A</kbd></button><button data-s="none">Нет</button><button data-s="inv">Инверт</button><button data-s="odd">Нечёт</button><button data-s="even">Чёт</button>
  <span class="t" style="margin-left:10px">Группы:</span>${show.groups.map(g=>`<button class="chip" data-g="${g.id}" title="Shift — добавить к выделению">${esc(g.name)}<span class="x" data-del="${g.id}">✕</span></button>`).join('')}<button class="ghost" id="gadd">+ группа из выделенных</button>
  <span class="t" style="margin-left:10px">Экраны:</span><button class="ghost" id="olink" title="Связать выделенные лебёдки в один объект — экран будет двигаться целиком">⛓ Связать</button><button class="ghost" id="ounlink" title="Убрать связь у выделенных">Разъединить</button>
  <span class="zoom"><span class="seg"><button id="v2dbtn">2D</button><button id="v3dbtn">3D</button><button id="vshbtn" title="2D и 3D рядом (окно пополам слева и справа)" aria-label="2D и 3D рядом"><svg width="16" height="12" viewBox="0 0 16 12" aria-hidden="true"><rect x=".75" y=".75" width="14.5" height="10.5" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M8 1v10" stroke="currentColor" stroke-width="1.5"/></svg></button><button id="vsvbtn" title="2D сверху, 3D снизу (окно пополам сверху и снизу)" aria-label="2D сверху, 3D снизу"><svg width="16" height="12" viewBox="0 0 16 12" aria-hidden="true"><rect x=".75" y=".75" width="14.5" height="10.5" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M1 6h14" stroke="currentColor" stroke-width="1.5"/></svg></button></span><span class="t">В ряд</span><input type="number" class="num" id="cols" min="1" max="64" value="${show.layout.cols}" title="Сколько лебёдок в одном ряду сцены (как висят физически)"><span class="t">Ширина</span><input type="range" id="cwz" min="22" max="120" step="1" title="Ширина ячейки лебёдки"><button class="ghost" id="cwauto" title="Подобрать ширину под окно">Авто</button><button class="ghost" id="ordbtn" title="Чтобы порядок лебёдок в 2D и 3D совпадал. Вручную: в 2D перетащите номер лебёдки на другое место">⇅ Порядок</button></span>`;
  $$('#selbar [data-s]').forEach(b=>b.onclick=()=>{const all=show.winches.map(w=>w.id),s=b.dataset.s;
    if(s==='all')setSel(all);else if(s==='none')setSel([]);else if(s==='inv')setSel(all.filter(i=>!sel.has(i)));
    else setSel(all.filter((_,i)=>(i%2===0)===(s==='odd')))});
  $$('#selbar [data-g]').forEach(b=>b.onclick=async e=>{const id=e.target.dataset.del;const g=show.groups.find(x=>x.id===b.dataset.g);
    if(id){if(await ask('Удалить группу «'+g.name+'»?'))saveCfg({groups:show.groups.filter(x=>x.id!==id)});return}
    setSel(g.members,e.shiftKey)});
  $('#olink').onclick=()=>{if(sel.size<2)return toast('Выделите 2–3 лебёдки одного экрана',true);const objs=show.objects.map(o=>({...o,members:o.members.filter(m=>!sel.has(m))})).filter(o=>o.members.length);
    objs.push({id:'o'+Date.now().toString(36),name:'Экран '+(objs.length+1),members:ids()});saveCfg({objects:objs}).then(r=>r.ok&&toast('Связано: '+sel.size+' лебёдки'))};
  $('#ounlink').onclick=()=>{if(!sel.size)return toast('Выделите экран',true);saveCfg({objects:show.objects.filter(o=>!o.members.some(m=>sel.has(m)))})};
  $('#v2dbtn').onclick=()=>setMode('2d');$('#v3dbtn').onclick=()=>setMode('3d');$('#vshbtn').onclick=()=>setMode('sh');$('#vsvbtn').onclick=()=>setMode('sv');setMode(vmode);
  $('#cwz').oninput=e=>{cwPref=e.target.value;try{localStorage.setItem('cellW',cwPref)}catch(x){}fitStage()};
  $('#cwauto').onclick=()=>{cwPref='auto';try{localStorage.setItem('cellW','auto')}catch(x){}fitStage()};
  $('#ordbtn').onclick=e=>ordMenu(e.currentTarget);
  $('#cols').onchange=e=>{const c=clamp(+e.target.value|0,1,64);saveCfg({layout:{...show.layout,cols:c}})};
  $('#gadd').onclick=async()=>{if(!sel.size)return toast('Сначала выделите лебёдки',true);const n=await askText('Название группы','Группа '+(show.groups.length+1));if(n)saveCfg({groups:[...show.groups,{id:'g'+Date.now(),name:n,members:ids()}]})};
}

/* ---------- 1.14: меню по правой кнопке на сцене (2D и 3D): связать / разъединить / группа ---------- */
function closeCtx(){const m=$('#ctx');if(m)m.hidden=true}
function openCtx(x,y){const m=$('#ctx'),n=sel.size,linked=show.objects.some(o=>o.members.some(i=>sel.has(i)));
  const it=[['link','⛓ Связать в экран',n>=2],['unlink','Разъединить',linked],['group','+ Группа из выделенных…',n>0],null,['all','Выделить все',true],['none','Снять выделение',n>0]];
  m.innerHTML=`<div class="h">${n?'Выделено: '+n:'Ничего не выделено'}</div>`+it.map(x=>x?`<button role="menuitem" data-c="${x[0]}"${x[2]?'':' disabled'}>${x[1]}</button>`:'<hr>').join('');
  m.hidden=false;const W=m.offsetWidth,H=m.offsetHeight;m.style.left=Math.min(x,innerWidth-W-6)+'px';m.style.top=Math.min(y,innerHeight-H-6)+'px';
  m.querySelectorAll('[data-c]').forEach(b=>b.onclick=()=>{closeCtx();const c=b.dataset.c;
    if(c==='link')$('#olink').click();else if(c==='unlink')$('#ounlink').click();else if(c==='group')$('#gadd').click();
    else if(c==='all')setSel(show.winches.map(w=>w.id));else setSel([])});
  m.querySelector('[data-c]:not(:disabled)')?.focus()}
function ctxPick(ids){if(ids&&ids.length&&!ids.every(i=>sel.has(i))){sel.clear();ids.forEach(i=>sel.add(i));markSel()}}
addEventListener('pointerdown',e=>{if(!e.target.closest('#ctx'))closeCtx()},true);
addEventListener('keydown',e=>{if(e.key==='Escape')closeCtx()});addEventListener('blur',closeCtx);addEventListener('resize',closeCtx);
$('#stage').addEventListener('contextmenu',e=>{e.preventDefault();const c=e.target.closest('.cell');if(c){const id=+c.dataset.id;ctxPick(single?[id]:expand([id]))}openCtx(e.clientX,e.clientY)});

/* ---------- сцена ---------- */
function renderStage(){
  const s=$('#stage'),n=show.winches.length,cols=Math.max(1,Math.min(show.layout.cols,n));
  s.style.gridTemplateColumns=`repeat(${cols},var(--cw,44px))`;
  s.innerHTML=show.winches.map((w,i)=>{const oi=objInfo(w,i);const wc=fixColor(w.fixture),wst=`--wc:${wc};--wl:${mixW(wc,.45)};--wd:${darkC(wc,.2)};--wg:${wc}55;`;return`<div class="cell${w.enabled?'':' off'}${oi.cls}" data-id="${w.id}"${oi.sty?oi.sty.replace('style="','style="'+wst):` style="${wst}"`}><div class="lbl" title="Клик — выделить/снять. Адрес ${w.universe}.${w.address}">${esc(w.name)}</div><div class="track">${(lo=>lo>0?`<div class="lim" style="top:0;height:${Math.min(100,lo)}%"></div>`:'')(w.min-(w.trim||0))}${(hi=>hi<100?`<div class="lim${autoMax(w)<w.max?' auto':''}" style="top:${Math.max(0,hi)}%;bottom:0" title="${autoMax(w)<w.max?'Пол: висит на '+hangOf(w)+' м, ход '+TRVw(w).toFixed(2)+' м — низ обрезан с запасом 25 см':'Нижний предел'}"></div>`:'')(effMax(w)-(w.trim||0))}<div class="cable"></div><div class="ball"></div></div><div class="val">–</div>${show.objects.length?`<div class="otag">${oi.tag}</div>`:''}</div>`}).join('')||'<p class="hint">Нет лебёдок — добавьте их в «Настройки → Патч».</p>';
  cells={};$$('#stage .cell').forEach(el=>{const id=+el.dataset.id;cells[id]={el,ball:el.querySelector('.ball'),cable:el.querySelector('.cable'),val:el.querySelector('.val')};
    const lb=el.querySelector('.lbl');lb.onclick=()=>{const on=!sel.has(id);expand([id]).forEach(i=>on?sel.add(i):sel.delete(i));markSel()};
    lb.draggable=true;lb.ondragstart=e=>{ordDrag=id;el.classList.add('odrag');try{e.dataTransfer.setData('text/plain','w'+id);e.dataTransfer.effectAllowed='move'}catch(_){}};
    lb.ondragend=()=>{ordDrag=null;$$('#stage .cell').forEach(c=>c.classList.remove('odrag','odl','odr'))};
    el.ondragover=e=>{if(ordDrag==null||ordDrag===id)return;e.preventDefault();const r=el.getBoundingClientRect(),af=e.clientX>r.left+r.width/2;el.classList.toggle('odr',af);el.classList.toggle('odl',!af)};
    el.ondragleave=()=>el.classList.remove('odl','odr');
    el.ondrop=e=>{if(ordDrag==null||ordDrag===id)return;e.preventDefault();const r=el.getBoundingClientRect(),af=e.clientX>r.left+r.width/2,mv=ordDrag;ordDrag=null;
      const ws=show.winches.filter(w=>w.id!==mv),k=ws.findIndex(w=>w.id===id);ws.splice(af?k+1:k,0,wById(mv));
      saveCfg({winches:ws}).then(r=>r.ok&&toast(`Лебёдка ${wById(mv)?.name??mv} переставлена · 2D-порядок = порядок эффектов «по номеру»`))};
    const tr=el.querySelector('.track');tr.onpointerdown=e=>startDrag(e,id,tr);
    tr.ondblclick=e=>{const r=tr.getBoundingClientRect(),p=clamp((e.clientY-r.top)/r.height*100,0,100);if(!sel.has(id))setSel(expand([id]));apiMove({ids:ids(),pos:p,fade:fadeVal()})}});
  s.onpointerdown=e=>{if(e.target===s)setSel([])};
  fitStage();markSel();
}
let ordDrag=null;
// 2D как в 3D: ряды — по глубине (z), в ряду — слева направо (x); если лебёдки стоят не рядами (круг, спираль) — по кругу
function ord2dFrom3d(){const C=v3cfg(),{G}=v3geo(C),ws=show.winches.slice();if(ws.length<2)return toast('Мало лебёдок',true);
  const pts=ws.map(w=>({w,x:G[w.id].x,z:G[w.id].z})).sort((a,b)=>a.z-b.z),rows=[];
  for(const p of pts){const r=rows[rows.length-1];if(r&&Math.abs(p.z-r.z)<0.3){r.a.push(p)}else rows.push({z:p.z,a:[p]})}
  let out,cols;
  if(rows.length>1&&rows.length>ws.length/2){const cx=pts.reduce((a,p)=>a+p.x,0)/pts.length,cz=pts.reduce((a,p)=>a+p.z,0)/pts.length;
    out=pts.map(p=>({...p,ang:(Math.atan2(p.x-cx,p.z-cz)+2*Math.PI)%(2*Math.PI)})).sort((a,b)=>a.ang-b.ang).map(p=>p.w);cols=ws.length}
  else{out=rows.flatMap(r=>r.a.sort((a,b)=>a.x-b.x).map(p=>p.w));cols=Math.max(...rows.map(r=>r.a.length))}
  // 3D-места запоминаем, чтобы 3D не перестроилось вслед за новым 2D-порядком
  out=out.map(w=>({...w,px:G[w.id].x,pz:G[w.id].z}));
  saveCfg({winches:out,layout:{...show.layout,cols}}).then(r=>r.ok&&toast(`2D расставлено как в 3D: ${rows.length>1&&rows.length>ws.length/2?'по кругу':rows.length+' ряд(а) по '+cols}`))}
function ord3dFrom2d(){for(const k in v3over)delete v3over[k];
  saveCfg({winches:show.winches.map(w=>({...w,px:null,pz:null}))}).then(r=>r.ok&&toast('3D расставлено как в 2D: ряды по '+show.layout.cols+' («В ряд»), высота подвеса сохранена'))}
function ordMenu(btn){let m=$('#ordmenu');if(m){m.remove();return}m=document.createElement('div');m.id='ordmenu';m.className='ordmenu';
  m.innerHTML=`<button data-o="2">2D как в 3D<small>порядок и ряды в 2D — как лебёдки стоят в 3D</small></button><button data-o="3">3D как в 2D<small>3D расставится рядами в порядке 2D (сбросит ручные места в 3D)</small></button><p>Вручную: в 2D перетащите номер лебёдки на другое место · в 3D — «✥ Расставить» и тяните мышью</p>`;
  document.body.appendChild(m);const r=btn.getBoundingClientRect();m.style.top=(r.bottom+6)+'px';m.style.left=Math.max(8,Math.min(innerWidth-m.offsetWidth-8,r.right-m.offsetWidth))+'px';
  m.querySelector('[data-o="2"]').onclick=()=>{m.remove();ord2dFrom3d()};m.querySelector('[data-o="3"]').onclick=async()=>{m.remove();if(await ask('Расставить 3D рядами в порядке 2D?\nРучные места лебёдок в 3D сбросятся, высота подвеса останется.'))ord3dFrom2d()};
  setTimeout(()=>document.addEventListener('pointerdown',function f(e){if(!m.contains(e.target)&&e.target!==btn){m.remove();document.removeEventListener('pointerdown',f)}}),0)}
let cwPref=(()=>{try{return localStorage.getItem('cellW')||'auto'}catch(e){return'auto'}})();
/* колесо мыши над лебёдкой в 2D — точная подстройка её высоты (экран — целиком, если не включён выбор отдельных) */
const nudge={};let nudgeTip=null;
$('#stage').addEventListener('wheel',e=>{const c=e.target.closest('.cell');if(!c||!st)return;e.preventDefault();
  const id=+c.dataset.id,w=wById(id);if(!w)return;const d=e.deltaY||e.deltaX;if(!d)return;
  const base=sel.has(id)&&sel.size>1?[...sel]:[id];   // курсор над выделенной — двигаем все выделенные
  if(e.ctrlKey){const grp=expand(base).filter(i=>tiltCh(wById(i)));if(!grp.length){return toast('У этой лебёдки нет наклона',true)}
    const step=e.shiftKey?1:5,dir=d>0?1:-1,now=Date.now(),abs={};grp.forEach(i=>{const n=nudge['t'+i],base=n&&now-n.t<1500?n.v:tiltOf(wById(i)),v=clamp(Math.round(base+dir*step),-100,100);nudge['t'+i]={v,t:now};abs[i]=v});
    apiTilt({abs,fade:0});const v=abs[id]??abs[grp[0]];if(!nudgeTip){nudgeTip=document.createElement('div');nudgeTip.className='nudgetip';document.body.appendChild(nudgeTip)}
    nudgeTip.textContent=`${grp.length>1?'Выделенные ('+grp.length+')':w.name}: наклон ${grp.length>1?(dir>0?'▶ +':'◀ −')+step+'%':v<0?'◀ '+(-v)+'%':v>0?v+'% ▶':'ровно'}  · шаг ${step}%`;nudgeTip.style.left=(e.clientX+14)+'px';nudgeTip.style.top=(e.clientY+12)+'px';nudgeTip.hidden=false;clearTimeout(nudgeTip.tm);nudgeTip.tm=setTimeout(()=>nudgeTip.hidden=true,1200);return}
  if(isCmdW(w)&&base.length<2)return;
  const cm=100/(TRVw(w)*100),step=e.shiftKey?(e.altKey?10*cm:cm):e.altKey?2:0.5,cmTxt=e.shiftKey?(e.altKey?'10 см':'1 см'):step+'%',dir=d>0?1:-1,now=Date.now(),grp=expand(base).filter(i=>!isCmdW(wById(i)));
  const abs={};grp.forEach(i=>{const n=nudge[i],base=n&&now-n.t<1500?n.v:(st.pos[i]??0);const v=Math.round(clamp(base+dir*step,0,100)*10000)/10000;nudge[i]={v,t:now};abs[i]=v});
  api('/api/move',{abs,fade:0});
  const v=abs[id]??Object.values(abs)[0];if(v==null)return;c.title='';if(!nudgeTip){nudgeTip=document.createElement('div');nudgeTip.className='nudgetip';document.body.appendChild(nudgeTip)}
  nudgeTip.textContent=`${base.length>1?'Выделенные ('+grp.length+')':w.name+(grp.length>1?' (экран, '+grp.length+')':'')}: ${base.length>1?(dir>0?'▼ ':'▲ ')+cmTxt:fmtM(posM(w,v))+' ('+v.toFixed(1)+'%)'}  · шаг ${cmTxt}`;nudgeTip.style.left=(e.clientX+14)+'px';nudgeTip.style.top=(e.clientY+12)+'px';nudgeTip.hidden=false;
  clearTimeout(nudgeTip.tm);nudgeTip.tm=setTimeout(()=>nudgeTip.hidden=true,1200)},{passive:false});
function fitStage(){if(!show)return;const s=$('#stage'),n=show.winches.length||1,cols=Math.min(show.layout.cols,n),rows=Math.ceil(n/cols);
  const auto=clamp(Math.floor((s.clientWidth-24-(cols-1)*4)/cols),24,64),cw=cwPref==='auto'?auto:+cwPref;
  s.style.setProperty('--cw',cw+'px');s.classList.toggle('narrow',cw<36);s.style.setProperty('--th',clamp((s.clientHeight-28)/rows-70,70,380)+'px');
  const z=$('#cwz');if(z&&document.activeElement!==z)z.value=cw;const za=$('#cwauto');if(za)za.classList.toggle('tglon',cwPref==='auto')}
new ResizeObserver(()=>fitStage()).observe($('#stage'));
const sendMove=throttle(t=>apiMove({abs:t,fade:0}),45);
function startDrag(e,id,tr){
  e.preventDefault();
  if(!sel.has(id))setSel(expand([id]),e.shiftKey||e.ctrlKey||e.metaKey);
  const h=tr.getBoundingClientRect().height,y0=e.clientY,start={};sel.forEach(i=>start[i]=st?.pos?.[i]??0);
  tr.setPointerCapture(e.pointerId);
  tr.onpointermove=ev=>{const d=(ev.clientY-y0)/h*100,t={};for(const i in start)t[i]=clamp(start[i]+d,0,100);sendMove(t)};
  tr.onpointerup=tr.onpointercancel=()=>{tr.onpointermove=null};
}
function syncMpos(force){if(mposDrag||!st||!sel.size)return;const a=ids().map(i=>st.pos[i]??0),v=a.reduce((x,y)=>x+y,0)/a.length;$('#mpos').value=v;$('#mposv').textContent=Math.round(v)+'%'}
const sendMpos=throttle(v=>apiMove({ids:ids(),pos:v,fade:0}),45);
$('#mpos').oninput=e=>{mposDrag=true;$('#mposv').textContent=Math.round(e.target.value)+'%';if(sel.size)sendMpos(+e.target.value)};
$('#mpos').onchange=()=>{mposDrag=false};
$$('.move [data-p]').forEach(b=>b.onclick=()=>{if(!sel.size)return toast('Выделите лебёдки',true);apiMove({ids:ids(),pos:+b.dataset.p,fade:fadeVal()})});

/* ---------- верхняя панель ---------- */
$('#arm').onclick=async()=>{if(!st)return;if(!st.armed&&!await ask('Включить моторы (Safety)?\nЛебёдки поедут к текущим позициям на пульте.'))return;api('/api/arm',{on:!st.armed})};
const askReset=async()=>{const ws=sel.size?show.winches.filter(w=>sel.has(w.id)):show.winches;if(!ws.length)return toast('Нет лебёдок',true);
  const hold=w=>Math.max(+show.device.reset_time||0,...fixOf(w).ch.filter(c=>((c.role==='safety'||c.role==='mode')&&c.reset!=null)||c.role==='reset').map(c=>+c.hold||0)),hs=[...new Set(ws.map(hold))].sort((a,b)=>a-b);
  const who=sel.size?(ws.length<=8?'лебёдки '+ws.map(w=>w.name).join(', '):ws.length+' выделенных лебёдок'):'ВСЕ лебёдки ('+ws.length+')';
  if(await ask(`Reset на ${who}?\nСигнал сброса держится ${hs.join(' / ')} с, значение — из прибора в библиотеке.${ws.some(w=>fixOf(w).ch.some(c=>c.role==='reset'&&c.arm))?'\nНа время сброса мотор (Safety) этих лебёдок включится сам — лебёдки поедут вверх искать ноль.':''}${sel.size?'':'\n\nНичего не выделено — сброс уйдёт на все.'}`))api('/api/reset',{ids:ws.map(w=>w.id)}).then(r=>r.ok&&toast('Reset: '+(sel.size?ws.map(w=>w.name).slice(0,8).join(', ')+(ws.length>8?'…':''):'все')))};
$('#hrst').onclick=()=>askReset();
$('#home').onclick=()=>api('/api/home',{ids:sel.size?ids():null,fade:fadeVal()});
$('#stop').onclick=()=>{api('/api/stop');toast('СТОП — всё замерло на месте')};
const sendMaster=throttle(v=>api('/api/master',{value:v}),60);
$('#master').oninput=e=>{$('#masterv').textContent=e.target.value+'%';sendMaster(e.target.value/100)};

/* ---------- live ---------- */
function live(){
  if(!show||!st)return;
  const sn=$('#showname');if(sn&&sn.textContent!==st.show){sn.textContent=st.show||'—';document.title=(st.show?st.show+' — ':'')+'Кинетика '+UI_VERSION}
  const a=st.stats,net=$('#net');
  if(!show.artnet.enabled){net.className='pill';net.textContent='Art-Net: отправка выключена'}
  else if(a.error){net.className='pill bad';net.textContent='Art-Net: '+a.error}
  else{net.className='pill ok';net.textContent=`Art-Net → ${show.artnet.ip} · ${a.fps} fps · U ${a.universes.join(', ')||'–'}`}
  const arm=$('#arm');arm.className=st.armed?'on':'';arm.textContent=st.armed?'● МОТОРЫ ВКЛ':'МОТОРЫ ВЫКЛ';
  if(document.activeElement!==$('#master')){$('#master').value=Math.round(st.master*100);$('#masterv').textContent=Math.round(st.master*100)+'%'}
  const CM=st.cmd||{};
  for(const id in cells){const c=cells[id],p=st.pos[id]??0,tc=tiltCh(wById(+id));c.el.classList.toggle('tl',!!tc);if(tc)c.el.style.setProperty('--tilt',tiltDeg(wById(+id)).toFixed(1)+'deg');c.ball.style.top=p+'%';c.cable.style.height=p+'%';
    {const ww=wById(+id);c.val.textContent=isCmdW(ww)?(CMDS[CM[id]]||'■'):fixOf(ww).travel?posM(ww,p).toFixed(2)+'м':(Math.abs(p-Math.round(p))<0.05?Math.round(p):p.toFixed(1))+'%'}c.el.classList.toggle('fx',!!st.fxOf[id]);c.el.classList.toggle('pg',PG.ids.has(+id))}
  syncMpos();
  if($('#tab .cmdbox')){const cw=ids().find(i=>isCmdW(wById(i))),cur=cw!=null?(CM[cw]||''):null;$$('#tab [data-cmd]').forEach(b=>b.classList.toggle('on',b.dataset.cmd===cur&&cur!==''))}
  {const T=st.tc,h=$('#tchdr');if(h&&T){const live=T.t!=null&&(T.src!=='internal'||T.run),src={ltc:'LTC',artnet:'Art-Net',internal:'Часы',mtc:'MTC'}[T.src]||String(T.src||'TC').toUpperCase();
    $('#tchv').textContent=T.t==null?'--:--:--:--':fmtTC(T.t,show.timecode.fps);
    $('#tchs').textContent=!T.en?src+' · выкл':T.t==null?src+' · нет сигнала':src+(T.fps?' · '+T.fps+' fps':'')+(T.src==='internal'&&!T.run?' · пауза':'');
    h.classList.toggle('live',!!(T.en&&live));h.classList.toggle('off',!T.en);h.classList.toggle('nosig',!!(T.en&&T.t==null));
    if(OUTON){$('#outtcv').textContent=$('#tchv').textContent;$('#outtcs').textContent=$('#tchs').textContent;$('#outtc').classList.toggle('live',!!(T.en&&live));$('#outtc').classList.toggle('nosig',!!(T.en&&T.t==null))}}}
  if(tab==='prog')liveProg();else if(tab==='fx')liveFx();else if(tab==='seq')liveSeq();else if(tab==='tc')liveTc();else if(tab==='lim')liveLim();else if(tab==='ch')liveCh();else if(tab==='presets')$$('.ptile').forEach(t=>t.classList.toggle('last',t.dataset.id===st.lastPreset));
}

/* ---------- вкладки ---------- */
(()=>{let r=false;try{r=localStorage.getItem('panelSide')==='right'}catch(e){}document.querySelector('main').classList.toggle('pright',r);
  $('#pside').onclick=()=>{const m=document.querySelector('main');m.classList.toggle('pright');try{localStorage.setItem('panelSide',m.classList.contains('pright')?'right':'left')}catch(e){}setTimeout(fitStage,50)}})();
function renderTabs(){$('#tabs').innerHTML=TABS.map(([k,n])=>`<button data-t="${k}" class="${tab===k?'on':''}">${n}</button>`).join('');$$('#tabs button').forEach(b=>b.onclick=()=>{if(tab==='lim'&&b.dataset.t!=='lim'){single=false;if(st&&st.teach.length)api('/api/teach',{on:false})}tab=b.dataset.t;renderTabs();renderTab()})}
function renderTab(){({prog:tabProg,presets:tabPresets,fx:tabFx,shapes:tabShapes,seq:tabSeq,tc:tabTc,lim:tabLim,ch:tabCh,set:tabSet})[tab]();live()}
function rng(o,k,label,min,max,step,unit){const v=O[o][k];return`<div class="rng"><span>${label}</span><input type="range" data-o="${o}" data-k="${k}" min="${min}" max="${max}" step="${step}" value="${v}"><output>${fmtv(v,unit)}</output></div>`}
function fmtv(v,u){v=+v;return(Number.isInteger(v)?v:v.toFixed(2).replace(/0$/,''))+(u||'')}
function bindRng(root,cb){$$('input[type=range][data-o]',root).forEach(r=>r.oninput=()=>{O[r.dataset.o][r.dataset.k]=+r.value;const u=r.closest('.rng').querySelector('output');u.textContent=fmtv(r.value,u.textContent.replace(/[\d.\-]/g,''));cb&&cb(r.dataset.k)})}
const ordSel=(id,v)=>`<select id="${id}">${ORD.map(([k,n])=>`<option value="${k}"${k===v?' selected':''}>${n}</option>`).join('')}</select>`;

/* Программатор: выбрал лебёдки → задал DMX-положение и скорость → записал в пресет */
const PG={ids:new Set(),edit:null};let pgSig='';
function apiMove(b){pgAdd(b.abs?Object.keys(b.abs):(b.ids||[]));return api('/api/move',b)}
function pgAdd(arr){let ch=false;(arr||[]).forEach(i=>{i=+i;if(!PG.ids.has(i)){PG.ids.add(i);ch=true}});if(ch&&tab==='prog')renderTab()}
const posBits=w=>fixOf(w).ch.some(c=>c.role==='pos_hi')?16:8,posMax=w=>posBits(w)===16?65535:255;
const pos2dmx=(w,p)=>Math.round((w.invert?1-p/100:p/100)*posMax(w));
const dmx2pos=(w,d)=>{let r=clamp(d/posMax(w),0,1);if(w.invert)r=1-r;return r*100};
const spdCh=w=>fixOf(w).ch.find(c=>c.role==='speed');
const spd2dmx=(w,sp)=>{const c=spdCh(w);return c?Math.round(c.slow+(c.fast-c.slow)*sp/100):null};
const dmx2spd=(w,d)=>{const c=spdCh(w);if(!c||c.fast===c.slow)return 100;return clamp((d-c.slow)/(c.fast-c.slow)*100,1,100)};
const wById=i=>show.winches.find(w=>w.id===+i);
const safCh=w=>fixOf(w).ch.find(c=>c.role==='safety');
const modeCh=w=>w&&fixOf(w).ch.find(c=>c.role==='mode'),tiltCh=w=>w&&fixOf(w).ch.find(c=>c.role==='tilt');
const modeOf=w=>{const c=modeCh(w);if(!c)return null;const m=st&&st.mode&&st.mode[w.id];return m==null?c.def:m};
const tiltOf=w=>(st&&st.tilt&&st.tilt[w.id])||0;
// повтор стрелок наклона: панель Программатора может перерисоваться под пальцем — останавливаем по отпусканию где угодно
const TREP={tm:null,iv:null},TACC={};
function tiltStop(){clearTimeout(TREP.tm);clearInterval(TREP.iv);TREP.tm=TREP.iv=null}
['pointerup','pointercancel','blur'].forEach(ev=>window.addEventListener(ev,tiltStop));
// угол наклона для картинки, градусы: знак подобран по лебёдке (в 1.27 картинка шла в обратную сторону)
const TILT_VIS=1;   // 1.30: «▶ вправо» — правый конец перекладины опускается (по пользователю)
// инверт наклона меняет только DMX (влево↔вправо на самой лебёдке), картинка показывает заданное значение
const tiltDeg=w=>{const tc=tiltCh(w);return tc?TILT_VIS*tiltOf(w)/100*tc.deg:0};
// мини-модель T5F: корпус, два троса (0,5 м), перекладина 1 м под углом
function tiltSvg(deg,label,inv){const a=deg*Math.PI/180,cx=120,cy=66,h=62,d=32,ca=Math.cos(a),sa=Math.sin(a),P=s=>[cx+s*ca,cy+s*sa];
  const [l1,l2]=[P(-d),P(d)],[b1,b2]=[P(-h),P(h)];
  return`<svg viewBox="0 0 240 96" class="tiltsvg"><rect x="${cx-48}" y="4" width="96" height="16" rx="3" class="tb"/><line x1="${cx-d}" y1="20" x2="${l1[0].toFixed(1)}" y2="${l1[1].toFixed(1)}" class="tc"/><line x1="${cx+d}" y1="20" x2="${l2[0].toFixed(1)}" y2="${l2[1].toFixed(1)}" class="tc"/>
  <line x1="${b1[0].toFixed(1)}" y1="${b1[1].toFixed(1)}" x2="${b2[0].toFixed(1)}" y2="${b2[1].toFixed(1)}" class="tbar"/><line x1="${cx-h}" y1="${cy}" x2="${cx+h}" y2="${cy}" class="tlev"/><text x="${cx}" y="92" class="tt">${label}</text></svg>`}
function apiTilt(b){pgAdd(b.abs?Object.keys(b.abs):(b.ids||[]));return api('/api/tilt',b)}
function apiMode(b){pgAdd(b.ids||[]);return api('/api/mode',b)}
const safTxt=w=>{const c=safCh(w);return w.enabled?(c?c.on+' вкл':'вкл'):(c?c.off+' стоп':'стоп')};
function setEn(list,on){pgAdd(list);const S=new Set(list.map(Number));return saveCfg({winches:show.winches.map(w=>S.has(w.id)?{...w,enabled:on}:w)}).then(r=>{if(r.ok)toast(on?'Мотор включён (Safety)':'Мотор — СТОП (Safety)')})}
function tabProg(){
  const el=$('#tab'),I=ids(),w0=wById(I[0]),pl=[...PG.ids].map(wById).filter(Boolean),ed=PG.edit&&show.presets.find(p=>p.id===PG.edit);
  const pmx=w0?posMax(w0):255,sc=w0&&spdCh(w0);
  el.innerHTML=`<h4>Выделено: <span class="nsel">${sel.size}</span><span class="sp"></span><span class="hint" style="text-transform:none;letter-spacing:0">выберите лебёдки или экраны на сцене</span></h4>
  ${I.some(i=>isCmdW(wById(i)))?`<div class="cmdbox"><div><b>Подъём по командам</b> <span class="hint">позиции 1–3 записаны на блоке прибора</span></div>
  <div class="cmdrow"><button data-cmd="up">▲ Вверх</button><button data-cmd="" class="bad">■ Стоп</button><button data-cmd="down">▼ Вниз</button></div>
  <div class="cmdrow"><button data-cmd="p1">Позиция 1</button><button data-cmd="p2">Позиция 2</button><button data-cmd="p3">Позиция 3</button></div>
  <p class="hint" style="margin:0">Команда держится, пока не нажата другая или «Стоп». Скорость — ползунок ниже. Записывается в пресет.</p></div>`:''}
  <div class="pgsec">↕ Подъём / опускание</div>
  <div class="pgbig"><button id="pgtop" title="В верхнее положение (с учётом предела ⤒)">⤒ Верх</button><button id="pgmid">Середина</button><button id="pgbot" title="В нижнее положение (с учётом предела ⤓)">⤓ Низ</button></div>
  <div class="pgrow"><span>Положение</span><input type="range" id="pgpos" min="0" max="100" step="0.1"><input type="number" class="num" id="pgposd" min="0" max="${pmx}" step="1" title="DMX-значение позиции"></div>
  <div class="pgsub">DMX 0–${pmx}${w0&&posBits(w0)===16?' (16 бит: грубо + fine)':''} · 0 = верх${w0&&w0.invert?' (инверсия)':''}</div>
  ${w0?`<div class="pgrow"><span>Высота</span><span class="pgm" id="pgmeter" title="Опускание от верха, м">—</span><input type="number" class="num" id="pgmv" min="0" max="${TRVw(w0).toFixed(2)}" step="0.01" title="Вбейте метры от верха и Enter"></div>
  <div class="pgsub">м от верха · ход ${TRVw(w0).toFixed(2)} м${fixOf(w0).travel?' (прибор)':' (общий, «⚙ Размеры» в 3D)'} · Shift + колесо — 1 см</div>
`:''}
  <div class="pgrow"><span>Скорость ↕</span><input type="range" id="pgspd" min="1" max="100" step="1" title="Скорость подъёма и опускания"><input type="number" class="num" id="pgspdd" min="0" max="255" step="1" title="DMX-значение скорости подъёма"></div>
  <div class="pgsub">${sc?`подъём и опускание · DMX ${sc.fast} = быстро · ${sc.slow} = медленно`:'у прибора нет канала скорости'}</div>
  ${w0&&fixOf(w0).vmax?`<div class="calc" id="pgcalc"><div class="calch">Расстояние · скорость · время<span class="hint">связаны: вбейте любое — остальное посчитается</span></div>
   <label class="cf"><span>Расстояние</span><div class="cin"><input type="number" id="cdist" step="0.01" title="− вверх · + вниз, м — для расчёта времени"><b>м</b></div><small>− вверх · + вниз</small></label>
   <label class="cf"><span>Скорость</span><div class="cin"><input type="number" id="cvel" step="1" min="0" max="${fixOf(w0).vmax}" title="Скорость подъёма/опускания, см/с — меняет «Скорость ↕»"><b>см/с</b></div><small>до ${fixOf(w0).vmax} см/с</small></label>
   <label class="cf"><span>Время</span><div class="cin"><input type="number" id="ctime" step="0.1" min="0" title="За сколько секунд проехать — скорость подберётся сама"><b>с</b></div><small id="ctmin">—</small></label>
   <div class="cgo"><span class="hint" id="cinfo">расчёт без учёта разгона и торможения</span></div>
   <div class="pgsub" id="pgeta"></div></div>`:''}
  ${(()=>{const mws=I.map(wById).filter(w=>modeCh(w));if(!mws.length||mws.every(w=>tiltCh(w)))return'';const mw=mws[0];const c=modeCh(mw);return`<div class="pgrow"><span>Режим</span><div class="seg pgseg" id="pgmode">${c.opts.map((o,i)=>`<button data-md="${i}">${esc(o[0])}</button>`).join('')}</div></div>
  <div class="pgsub">характер движения · DMX ${c.opts.map(o=>o[1]).join(' / ')}${I.some(i=>!modeCh(wById(i)))?' · только у лебёдок с этим каналом':''}</div>`})()}
  ${(()=>{const tw=I.map(wById).filter(w=>tiltCh(w));if(!tw.length)return'';const ni=tw.filter(w=>w.tinv).length;
   const mc=I.map(wById).filter(w=>modeCh(w)).every(w=>tiltCh(w))?tw.map(w=>modeCh(w)).find(Boolean):null;
   return`<div class="pgsec">⤢ Наклон</div>
  ${mc?`<div class="pgrow"><span>Скорость наклона</span><div class="seg pgseg" id="pgmode">${mc.opts.map((o,i)=>`<button data-md="${i}">${esc(o[0])}</button>`).join('')}</div></div>
  <div class="pgsub">только для наклона · DMX ${mc.opts.map(o=>o[1]).join(' / ')} (канал «${esc(mc.name)}»)</div>`:''}
  <div class="pgrow"><span>Наклон</span><div class="tiltctl"><button data-tst="-10" title="Влево на 10 % (держите — непрерывно)">◀◀</button><button data-tst="-1" title="Влево на 1 %">◀</button><input type="number" id="pgtiltv" min="-100" max="100" step="1" title="−100 влево … 0 ровно … +100 вправо, %. Впишите и Enter"><button data-tst="1" title="Вправо на 1 %">▶</button><button data-tst="10" title="Вправо на 10 % (держите — непрерывно)">▶▶</button></div></div>
  <div class="tiltmodel" id="pgtmodel"></div>
  <div class="pgsub tiltsub"><button id="pgtlev">0 — ровно</button><button id="pgtinv" class="${ni===tw.length?'tglon':''}" title="Лебёдка висит развёрнутой — поменять влево/вправо у выделенных">⇄ Инверт${ni&&ni<tw.length?' ('+ni+' из '+tw.length+')':ni?' вкл':''}</button><span>% · − влево, + вправо · уходит сразу · Ctrl + колесо</span></div>
  ${tw.some(w=>{const c=modeCh(w);return c&&c.kick})?(()=>{const k=show.device.tkick||{m:'mode',d:0.1,t:0.3};return`<div class="pgrow"><span>Толчок</span><select id="pgkm" style="grid-column:2 / 4" title="Что делать при каждом новом наклоне, чтобы лебёдка взяла скорость заново">
    ${[['mode','Сменой режима (Быстро → Средне → назад)'],['brake','Через тормоз (CH4 → 0 → назад)'],['nudge','Сдвиг CH4 на 1–2'],['speed','Скоростью (CH3 на 1–2)'],['off','Выкл']].map(([v,n])=>`<option value="${v}"${k.m===v?' selected':''}>${n}</option>`).join('')}</select></div>
  <div class="pgsub tiltsub">задержка <input class="num" type="number" id="pgkd" min="0" max="2000" step="50" value="${Math.round(k.d*1000)}" style="width:62px"> мс · длительность <input class="num" type="number" id="pgkt" min="50" max="2000" step="50" value="${Math.round(k.t*1000)}" style="width:62px"> мс · для всех T5F шоу</div>`})():''}`})()}
  <div class="pgrow"><span>Мотор</span><div class="row" style="margin:0;gap:6px"><button id="pgen" title="Safety: мотор включён">▶ Вкл</button><button id="pgdis" class="pgstop" title="Safety: мотор выключен — лебёдка стоит, даже когда моторы включены">■ Стоп</button></div><span class="hint" id="pgsaf"></span></div>
  <div class="pgsub">Safety: ${w0&&safCh(w0)?`DMX ${safCh(w0).on} = вкл · ${safCh(w0).off} = стоп`:'у прибора нет канала Safety'}${st&&!st.armed?' · общая кнопка «МОТОРЫ» сейчас выключена':''}</div>
  <div class="pgrow"><span>Сброс</span><button id="pgrst" title="Reset выделенных лебёдок (значение из прибора)">⟲ Reset выделенных</button><span class="hint">поиск нуля / сброс мотора</span></div>
  <div class="pgrow"><span>Переход</span><span class="hint">для кнопок Верх/Середина/Низ и наклона</span><input type="number" class="num" id="pgfade" min="0" step="0.5" value="${$('#fade')?.value||3}"></div>
  <h4>В программаторе (${pl.length})<span class="sp"></span><button class="ghost" id="pgclr" style="padding:2px 8px">Очистить</button></h4>
  ${pl.length?`<div style="overflow-x:auto"><table id="pgtab"><thead><tr><th>Лб</th><th>Экран</th><th class="n">%</th><th>DMX поз.</th><th>DMX скор.</th><th title="Safety: мотор вкл / стоп">Safety</th><th></th></tr></thead><tbody>
  ${pl.map(w=>{const o=objOf(w.id);return`<tr data-id="${w.id}"${sel.has(w.id)?' class="cur"':''}><td>${esc(w.name)}</td><td>${o?esc(o.name):'–'}</td><td class="n" data-c="p">–</td><td><input class="num" data-c="pd" type="number" min="0" max="${posMax(w)}"></td><td><input class="num" data-c="sd" type="number" min="0" max="255"${spdCh(w)?'':' disabled'}></td><td><button class="saf ${w.enabled?'on':'off'}" data-a="saf" title="Нажмите, чтобы переключить">${safTxt(w)}</button></td><td><button class="ghost" data-a="rm" title="Убрать из программатора" style="padding:2px 6px">✕</button></td></tr>`}).join('')}</tbody></table></div>`
   :'<p class="hint">Пусто. Выделите лебёдки и задайте положение/скорость — они попадут сюда. Перетаскивание на сцене, «Глубина» и «Формы» тоже добавляют в программатор.</p>'}
  <h4>Запись в пресет</h4>
  ${ed?`<div class="pgedit">Редактируется пресет <b>«${esc(ed.name)}»</b><div class="row" style="margin:8px 0 0"><button class="pri" id="pgupd">↻ Обновить пресет</button><button id="pgcancel">Закончить</button></div></div>`:''}
  <div class="row"><input id="pgname" placeholder="Название нового пресета"><input id="pgpfade" type="number" class="num" value="3" min="0" step="0.5" title="Время перехода пресета, с"><button class="${ed?'':'pri'}" id="pgstore">● Записать новый</button></div>
  <label class="chk" title="Работающие эффекты на этих лебёдках тоже запишутся в пресет"><input type="checkbox" id="pgfx"> с эффектами</label>
  <p class="hint">В пресет записываются только лебёдки из программатора: их DMX-положение и скорость. Пустой программатор — запишутся все. Открыть пресет для правки: ⇥ на плитке во вкладке «Пресеты».</p>`;
  pgSig=ids().join(',');
  const F=()=>Math.max(0,+$('#pgfade').value||0),need=()=>{if(!sel.size){toast('Выделите лебёдки на сцене',true);return false}return true};
  $('#pgtop').onclick=()=>need()&&apiMove({ids:ids(),pos:0,fade:F()});
  $('#pgrst').onclick=()=>need()&&askReset();
  $$('#pgmode [data-md]').forEach(b=>b.onclick=()=>need()&&apiMode({ids:ids(),mode:+b.dataset.md}));
  if($('#pgtiltv')){const tws=()=>ids().map(wById).filter(w=>tiltCh(w)),tacc={};
    const step=d=>{if(tab!=='prog'||!sel.size)return tiltStop();const now=Date.now(),abs={};tws().forEach(w=>{const n=TACC[w.id],b=n&&now-n.t<800?n.v:tiltOf(w),v=clamp(Math.round(b+d),-100,100);TACC[w.id]={v,t:now};abs[w.id]=v});
      if(Object.keys(abs).length){apiTilt({abs,fade:0});const vs=Object.values(abs),el=$('#pgtiltv');if(el)el.value=Math.round(vs.reduce((a,b)=>a+b,0)/vs.length)}};
    $$('.tiltctl [data-tst]').forEach(b=>{const d=+b.dataset.tst;
      b.onpointerdown=e=>{if(!need())return;e.preventDefault();tiltStop();step(d);TREP.tm=setTimeout(()=>{TREP.iv=setInterval(()=>step(Math.abs(d)>1?d*2:d*3),Math.abs(d)>1?220:150)},350)}});
    $('#pgtiltv').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();e.target.blur()}};
    // наклон уходит сразу: лебёдка сама едет к углу со скоростью CH3/CH4 (дробление на шаги её только тормозит)
    $('#pgtiltv').onchange=e=>{if(!need())return;const v=clamp(Math.round(+e.target.value||0),-100,100);e.target.value=v;apiTilt({ids:ids(),tilt:v,fade:0})};
    $('#pgtlev').onclick=()=>{if(!need())return;$('#pgtiltv').value=0;apiTilt({ids:ids(),tilt:0,fade:0})};
    const kSave=()=>{const k={m:$('#pgkm').value,d:clamp((+$('#pgkd').value||0)/1000,0,2),t:clamp((+$('#pgkt').value||300)/1000,0.05,2)};
      saveCfg({device:{...show.device,tkick:k}}).then(r=>r.ok&&toast('Толчок: '+$('#pgkm').selectedOptions[0].textContent+(k.m!=='off'?` · задержка ${Math.round(k.d*1000)} мс · ${Math.round(k.t*1000)} мс`:'')))};
    if($('#pgkm')){$('#pgkm').onchange=kSave;$('#pgkd').onchange=kSave;$('#pgkt').onchange=kSave}
    $('#pgtinv').onclick=()=>{if(!need())return;const tw=tws(),on=!tw.every(w=>w.tinv),idset=new Set(tw.map(w=>w.id));
      saveCfg({winches:show.winches.map(w=>idset.has(w.id)?{...w,tinv:on}:w)}).then(r=>{if(r.ok){toast((on?'Инверт наклона включён: ':'Инверт наклона выключен: ')+tw.map(w=>w.name).join(', '));renderTab()}})}}
  $('#pgmid').onclick=()=>need()&&apiMove({ids:ids(),pos:50,fade:F()});
  $('#pgbot').onclick=()=>need()&&apiMove({ids:ids(),pos:100,fade:F()});
  const sp=throttle(v=>apiMove({ids:ids(),pos:v,fade:0}),45);
  $('#pgpos').oninput=e=>{if(need())sp(+e.target.value)};
  $('#pgmv')&&($('#pgmv').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();e.target.blur()}},$('#pgmv').onchange=e=>{if(!need())return;const m=+e.target.value,t={};
    ids().forEach(i=>{const w=wById(i);if(w&&!isCmdW(w))t[i]=clamp(m/TRVw(w)*100,0,100)});apiMove({abs:t,fade:F()})});
  $('#pgposd').onchange=e=>{if(!need())return;const d=+e.target.value,t={};ids().forEach(i=>{const w=wById(i);t[i]=dmx2pos(w,d*posMax(w)/pmx)});apiMove({abs:t,fade:F()})};
  const ss=throttle(v=>{pgAdd(ids());api('/api/speed',{ids:ids(),value:v})},60);
  if($('#pgcalc')){const w0=wById(ids()[0]),vm=+fixOf(w0).vmax,vmaxNow=()=>vm*clamp(+(st.master??1),0,1);
    const setV=v=>{const mx=vmaxNow();if(!mx){toast('Общая скорость вверху на 0 — лебёдки стоят',true);return false}
      const sp=clamp(v/mx*100,1,100);pgAdd(ids());api('/api/speed',{ids:ids(),value:+sp.toFixed(3)});CALC.vset=mx*sp/100;CALC.vt=Date.now();return true};
    const ent=e=>{if(e.key==='Enter'){e.preventDefault();e.target.blur();}};
    ['cdist','cvel','ctime'].forEach(i=>$('#'+i).onkeydown=ent);
    $('#cdist').onchange=e=>{const d=+e.target.value;if(!isFinite(d))return;CALC.d=d;CALC.w=w0.id;CALC.tick=0};
    $('#cvel').onchange=e=>{if(!need())return;const v=+e.target.value;if(!(v>0))return toast('Скорость больше 0',true);const mx=vmaxNow();if(v>mx)toast(`Быстрее ${Math.round(mx)} см/с не может`,true);setV(Math.min(v,mx))};
    $('#ctime').onchange=e=>{if(!need())return;const t=+e.target.value,d=Math.abs(CALC.d||0);if(!d)return toast('Сначала задайте расстояние',true);if(!(t>0))return;
      let v=d*100/t;const mx=vmaxNow();if(v>mx){toast(`Так быстро нельзя: ${fmtM(d)} — не быстрее ${fmtT(d*100/mx)} (${Math.round(mx)} см/с)`,true);v=mx}setV(v)};
  }
  $('#pgspd').oninput=e=>{if(need())ss(+e.target.value)};
  $('#pgspdd').onchange=e=>{if(!need())return;const d=+e.target.value,by={};ids().forEach(i=>{const v=+dmx2spd(wById(i),d).toFixed(3);(by[v]=by[v]||[]).push(i)});pgAdd(ids());for(const v in by)api('/api/speed',{ids:by[v],value:+v})};
  $('#pgclr').onclick=()=>{PG.ids.clear();PG.edit=null;renderTab()};
  $('#pgen').onclick=()=>need()&&setEn(ids(),true);$('#pgdis').onclick=()=>need()&&setEn(ids(),false);
  $$('#pgtab tr[data-id]').forEach(tr=>{const id=+tr.dataset.id,w=wById(id);
    tr.querySelector('[data-c=pd]').onchange=e=>apiMove({abs:{[id]:dmx2pos(w,+e.target.value)},fade:F()});
    tr.querySelector('[data-c=sd]').onchange=e=>api('/api/speed',{ids:[id],value:+dmx2spd(w,+e.target.value).toFixed(3)});
    tr.querySelector('[data-a=rm]').onclick=()=>{PG.ids.delete(id);renderTab()};
    tr.querySelector('[data-a=saf]').onclick=()=>setEn([id],!w.enabled);
    tr.children[0].onclick=()=>setSel([id])});
  const store=async(id)=>{const r=await api('/api/preset/store',{id,name:$('#pgname').value,fade:+$('#pgpfade').value,ids:PG.ids.size?[...PG.ids]:null,fx:$('#pgfx').checked});
    if(r.ok){toast(id?'Пресет обновлён':'Пресет записан'+(PG.ids.size?' ('+PG.ids.size+' лб)':' (все лебёдки)'));if(!id)$('#pgname').value=''}};
  $('#pgstore').onclick=()=>store(null);
  if(ed){$('#pgupd').onclick=()=>store(ed.id);$('#pgcancel').onclick=()=>{PG.edit=null;PG.ids.clear();renderTab()}}
}
const CALC={d:0};
// 1.32: Программатор «залипал» на прежнем типе лебёдок — после любого нажатия кнопки фокус оставался внутри
// и перерисовка при смене выделения пропускалась. Теперь ждём только, пока вбивают число/текст, и дорисовываем после.
const pgEditing=()=>{const a=document.activeElement;return !!(a&&$('#tab').contains(a)&&(a.tagName==='TEXTAREA'||a.tagName==='SELECT'||(a.tagName==='INPUT'&&!['button','checkbox','radio','range','submit'].includes(a.type))))};
function progResel(){if(tab!=='prog'||ids().join(',')===pgSig)return;
  if(pgEditing()){const a=document.activeElement;if(!a._resel){a._resel=1;a.addEventListener('blur',()=>{a._resel=0;setTimeout(progResel,0)},{once:true})}return}
  const a=document.activeElement;if(a&&$('#tab').contains(a))a.blur();renderTab()}
function liveProg(){if(ids().join(',')!==pgSig){progResel();if(ids().join(',')!==pgSig)return}const I=ids(),f=document.activeElement;
  const sf=$('#pgsaf');if(sf){const ws=I.map(wById).filter(Boolean),n=ws.filter(w=>w.enabled).length;sf.textContent=!ws.length?'':n===ws.length?'все вкл':n?`вкл ${n} из ${ws.length}`:'все СТОП';$('#pgen').classList.toggle('tglon',!!ws.length&&n===ws.length);$('#pgdis').classList.toggle('stopon',!!ws.length&&n===0)}
  if(I.length){const w0=wById(I[0]),ps=I.map(i=>st.pos[i]??0),av=ps.reduce((a,b)=>a+b,0)/ps.length,sp=st.spd[I[0]]??60;
    if(f!==$('#pgpos'))$('#pgpos').value=av;
    if($('#pgmeter')){const pm=st.pos[I[0]]??0,mm=posM(w0,pm);$('#pgmeter').textContent=fmtM(mm)+(I.length>1?' (лебёдка '+w0.name+')':'');if(f!==$('#pgmv'))$('#pgmv').value=mm.toFixed(2)
      if($('#pgcalc')){const v=Date.now()-(CALC.vt||0)<700&&CALC.vset!=null?CALC.vset:vNow(w0),now=Date.now();
        // расстояние — последнее перемещение этой лебёдки (ползунок, колесо, высота, пресет…), пока не вбито вручную
        if(CALC.w!==w0.id){CALC.w=w0.id;CALC.p=pm;CALC.d=CALC.d??0}
        if(Math.abs(pm-CALC.p)>1e-6){if(now-(CALC.tick||0)>1200)CALC.p0=CALC.p;CALC.tick=now;CALC.d=+(posM(w0,pm)-posM(w0,CALC.p0)).toFixed(3);CALC.p=pm}
        const d=CALC.d||0;if(f!==$('#cdist'))$('#cdist').value=d?d.toFixed(2):'0';
        if(f!==$('#cvel'))$('#cvel').value=v?(v<10?v.toFixed(1):Math.round(v)):0;
        if(f!==$('#ctime'))$('#ctime').value=v&&d?(Math.abs(d)*100/v).toFixed(1):'';
        const mx=+fixOf(w0).vmax*clamp(+(st.master??1),0,1);$('#ctmin').textContent=d&&mx?'не быстрее '+fmtT(Math.abs(d)*100/mx):'—';
        const ev=st.est?.[I[0]];if(v&&st.armed&&ev!=null&&Math.abs(ev-pm)>0.15){const rm=Math.abs(posM(w0,pm)-posM(w0,ev));$('#pgeta').textContent=`едет ${pm>ev?'▼':'▲'} сейчас ≈ ${fmtM(posM(w0,ev))} → цель ${fmtM(mm)} · осталось ${fmtM(rm)} ≈ ${fmtT(rm*100/v)}`}else if(v)$('#pgeta').textContent=`сейчас ${fmtM(mm)} · вниз до конца (${fmtM(TRVw(w0)-mm)}) ≈ ${fmtT((TRVw(w0)-mm)*100/v)} · вверх (${fmtM(mm)}) ≈ ${fmtT(mm*100/v)}`;else $('#pgeta').textContent='скорость 0 — лебёдка стоит'}}if(f!==$('#pgposd'))$('#pgposd').value=pos2dmx(w0,st.pos[I[0]]??0);
    if(f!==$('#pgspd'))$('#pgspd').value=sp;const sd=spd2dmx(w0,sp);if(f!==$('#pgspdd'))$('#pgspdd').value=sd??'';
    const tw=I.map(wById).filter(w=>tiltCh(w));if(tw.length&&$('#pgtiltv')&&f!==$('#pgtiltv')){const tv=Math.round(tw.reduce((a,w)=>a+tiltOf(w),0)/tw.length);$('#pgtiltv').value=tv}
    if(tw.length&&$('#pgtmodel')){const w=tw[0],t=Math.round(tiltOf(w)),dg=Math.abs(tiltOf(w)/100*tiltCh(w).deg),lab=t<0?`◀ влево ${dg.toFixed(1)}° · ${t}%`:t>0?`вправо ${dg.toFixed(1)}° ▶ · +${t}%`:'ровно · 0°',key=t+'|'+tiltDeg(w).toFixed(1);
      const m=$('#pgtmodel');if(m.dataset.k!==key){m.dataset.k=key;m.innerHTML=tiltSvg(tiltDeg(w),lab+(tw.length>1?` · ${w.name}`:''))}}
    const mw=I.map(wById).filter(w=>modeCh(w));if(mw.length)$$('#pgmode [data-md]').forEach(b=>b.classList.toggle('on',mw.every(w=>modeOf(w)===+b.dataset.md)))}
  $$('#pgtab tr[data-id]').forEach(tr=>{const id=tr.dataset.id,w=wById(id);if(!w)return;const p=st.pos[id]??0,sp=st.spd[id]??60;
    tr.querySelector('[data-c=p]').textContent=p.toFixed(1);const pd=tr.querySelector('[data-c=pd]'),sd=tr.querySelector('[data-c=sd]');
    if(f!==pd)pd.value=pos2dmx(w,p);if(f!==sd)sd.value=spd2dmx(w,sp)??'';tr.classList.toggle('cur',sel.has(+id))})}

/* Пресеты */
function tabPresets(){
  const el=$('#tab');
  el.innerHTML=`<h4>Записать текущие позиции</h4>
  <div class="row"><input id="pname" placeholder="Название (необязательно)"><input id="pfade" type="number" class="num" value="3" min="0" step="0.5" title="Время перехода, с"><button class="pri" id="pstore">● Записать</button></div>
  <div class="row" style="gap:14px"><label class="chk"><input type="checkbox" id="ponly"> только выделенные (<span class="nsel">${sel.size}</span>)</label><label class="chk" title="Работающие эффекты запишутся в пресет и запустятся при его вызове"><input type="checkbox" id="pfx" checked> с эффектами</label></div>
  <h4>Пресеты <span class="sp"></span><span class="hint" style="text-transform:none;letter-spacing:0">клавиши 1–9</span></h4>
  <div class="ptiles">${show.presets.map((p,i)=>`<div class="ptile" data-id="${p.id}"><span class="pk">${i<9?i+1:''}</span><button class="pgo"><b>${esc(p.name)}</b><small>${Object.keys(p.pos).length} лб · ${p.fade} с${p.fx&&p.fx.length?` · <span class="fxb">${p.fx.map(e=>FXN[e.params.type]||'эффект').join(', ')}</span>`:''}</small>${presetTCs(p.id).length?`<small class="tcb">TC ${presetTCs(p.id).map(t=>fmtTC(t,show.timecode.fps)).join(', ')}</small>`:''}</button><div class="pact"><button data-a="edit" title="Открыть в программаторе для правки">⇥</button><button data-a="upd" title="Перезаписать текущими позициями">↻</button><button data-a="ren" title="Переименовать">✎</button><button data-a="fade" title="Время перехода">⏱</button><button data-a="tc" title="Запуск по таймкоду">TC</button><button data-a="del" title="Удалить">✕</button></div></div>`).join('')}</div>
  ${show.presets.length?'':'<p class="hint">Расставьте лебёдки (перетаскивайте шарики, двойной клик — сразу в точку) и нажмите «Записать».</p>'}`;
  $('#pstore').onclick=async()=>{const only=$('#ponly').checked;if(only&&!sel.size)return toast('Нет выделенных',true);const r=await api('/api/preset/store',{name:$('#pname').value,fade:+$('#pfade').value,ids:only?ids():null,fx:$('#pfx').checked});if(r.ok)toast('Пресет записан'+(st&&st.fx.length&&$('#pfx').checked?' вместе с эффектами':''))};
  $$('.ptile').forEach(t=>{const p=show.presets.find(x=>x.id===t.dataset.id);
    t.querySelector('.pgo').onclick=()=>api('/api/preset/recall',{id:p.id});
    t.querySelectorAll('[data-a]').forEach(b=>b.onclick=async()=>{const a=b.dataset.a,list=show.presets.map(x=>({...x}));const q=list.find(x=>x.id===p.id);
      if(a==='tc'){const fps=show.timecode.fps,cur=presetTCs(p.id).map(t=>fmtTC(t,fps)).join(', ');
        const v=await askText('Запуск пресета «'+p.name+'» по таймкоду.\nВремя ЧЧ:ММ:СС:КК, несколько — через запятую. Пусто — убрать.\nТекущий TC: '+fmtTC(st?.tc?.t,fps),cur||fmtTC(st?.tc?.t??0,fps));if(v===null)return;
        const ts=v.split(/[,;]+/).map(x=>x.trim()).filter(Boolean).map(x=>parseTC(x,fps));if(ts.some(t=>t==null||t<0))return toast('Формат таймкода: ЧЧ:ММ:СС:КК',true);
        const ev=show.timecode.events.filter(e=>!(e.action==='preset'&&e.ref===p.id)).concat(ts.map((t,i)=>({id:'e'+Date.now().toString(36)+i,t,action:'preset',ref:p.id,fade:null})));
        const r=await saveCfg({timecode:{...show.timecode,events:ev}});if(!r.ok)return;
        if(ts.length&&!show.timecode.enabled){if(await ask('Таймкод назначен. Включить «Запуск по таймкоду» сейчас?'))api('/api/tc_enable',{on:true})}else toast(ts.length?'Пресет запустится по TC':'TC у пресета убран');return}
      if(a==='edit'){await api('/api/preset/recall',{id:p.id});PG.ids=new Set(Object.keys(p.pos).map(Number));PG.edit=p.id;setSel([...PG.ids]);tab='prog';renderTabs();renderTab();toast('Пресет «'+p.name+'» в программаторе');return}
      if(a==='upd'){if(await ask('Перезаписать «'+p.name+'» текущими позициями?'))api('/api/preset/store',{id:p.id,ids:Object.keys(p.pos).map(Number),fx:true});return}
      if(a==='ren'){const n=await askText('Название',p.name);if(!n)return;q.name=n}
      if(a==='fade'){const f=await askText('Время перехода, секунд',p.fade);if(f===null)return;q.fade=+f||0}
      if(a==='del'){if(!await ask('Удалить «'+p.name+'»?'))return;list.splice(list.indexOf(q),1)}
      saveCfg({presets:list})})});
}

/* Эффекты */
const pushFx=throttle(()=>{if(editFx&&st&&st.fx.some(f=>f.id===editFx))api('/api/fx/update',{id:editFx,params:O.fxp})},80);
function tabFx(){
  const el=$('#tab'),p=O.fxp;
  el.innerHTML=`<h4>Групповое движение<span class="sp"></span><span class="hint" style="text-transform:none;letter-spacing:0">${FX.length} эффектов</span></h4><div class="fxgrid">${FX.map(f=>`<button class="fxcard${p.type===f.t?' on':''}" data-t="${f.t}" title="${esc(f.d)}"><b>${f.n}</b><canvas class="fxprev" data-t="${f.t}" width="216" height="64"></canvas></button>`).join('')}</div>
  <p class="hint" style="margin:8px 0 0">${esc(FX.find(f=>f.t===p.type)?.d||'')}</p>
  <h4>Параметры</h4>
  <div class="row"><span class="t" style="width:110px">Движение</span><select id="frel" style="flex:1">${[['off','Между верхней и нижней точкой'],['center','От опорных позиций ± (вверх и вниз)'],['down','От опорных позиций — вниз'],['up','От опорных позиций — вверх']].map(([k,n])=>`<option value="${k}"${(p.rel||'off')===k?' selected':''}>${n}</option>`).join('')}</select></div>
  ${(p.rel||'off')==='off'?rng('fxp','lo','Верхняя точка',0,100,1,'%')+rng('fxp','hi','Нижняя точка',0,100,1,'%')
    :rng('fxp','amp','Амплитуда',1,60,0.5,'%')+'<div class="hint" style="margin:-2px 0 6px">Опорные позиции — где лебёдки стоят (выставлены программатором или пресетом) в момент запуска. Эффект качает каждую вокруг своей точки.</div>'}${rng('fxp','period','Период цикла',0.5,60,0.5,' с')}${rng('fxp','rate','Скорость эффекта',10,400,5,'%')}<div class="hint" id="fcyc" style="margin:-2px 0 6px 126px"></div>
  ${NOSPREAD.includes(p.type)?'':rng('fxp','spread',['mirror','ripple'].includes(p.type)?'Волн до края':'Сдвиг фазы',0,4,0.05,'×')}
  ${p.type==='chase'?rng('fxp','width','Ширина капли',0.03,0.5,0.01,''):''}
  ${rng('fxp','mspeed','Скорость моторов',0,100,1,'%')}
  ${rng('fxp','fadein','Плавный вход',0,20,0.5,' с')}
  <div class="row">${ordSel('ford',p.order)}<label class="chk"><input type="checkbox" id="frev"${p.reverse?' checked':''}> реверс</label></div>
  ${show.objects.length?`<div class="row"><label class="chk"><input type="checkbox" id="flink"${p.linked!==false?' checked':''}> экраны движутся целиком (${show.objects.length} шт.)</label></div>`:''}
  <div class="row"><button class="pri" id="fgo">▶ Запустить на выделенных (<span class="nsel">${sel.size}</span>)</button><button id="fnew" title="Следующие изменения не трогают запущенный эффект">Новый</button></div>
  <div class="hint" id="fedit"></div><div class="fxlag" id="fxlag" hidden></div>
  <h4>Работают сейчас<span class="sp"></span><button class="ghost" id="fstopall" style="padding:2px 8px">■ Стоп все</button></h4><div class="list" id="flist"></div>`;
  fxSig='';
  const fxInfo=()=>{const c=O.fxp.period*100/O.fxp.rate;$('#fcyc').textContent='Один цикл ≈ '+(c<10?c.toFixed(1):Math.round(c))+' с';
    const mo=$('#tab input[data-k=mspeed]')?.closest('.rng')?.querySelector('output');if(mo&&!+O.fxp.mspeed)mo.textContent='как есть'};
  bindRng(el,()=>{fxInfo();pushFx()});fxInfo();
  $$('.fxcard',el).forEach(b=>b.onclick=()=>{p.type=b.dataset.t;renderTab();pushFx()});
  $('#ford').onchange=e=>{p.order=e.target.value;pushFx()};
  $('#frev').onchange=e=>{p.reverse=e.target.checked;pushFx()};
  $('#frel').onchange=e=>{p.rel=e.target.value;renderTab();pushFx()};
  if($('#flink'))$('#flink').onchange=e=>{p.linked=e.target.checked;pushFx()};
  $('#fgo').onclick=async()=>{if(!sel.size)return toast('Выделите лебёдки',true);const r=await api('/api/fx/start',{ids:ids(),params:p});if(r.ok){editFx=r.id;fxSig=''}};
  $('#fnew').onclick=()=>{editFx=null;fxSig=''};
  $('#fstopall').onclick=()=>api('/api/fx/stop',{all:true});
}
function liveFx(){
  if(editFx&&!st.fx.some(f=>f.id===editFx))editFx=null;
  const sig=JSON.stringify([editFx,st.fx.map(f=>[f.id,f.members.length,f.params.type,f.params.rel])]);
  $('#fedit').textContent=editFx?`✎ Правка эффекта #${editFx} — ползунки меняют его вживую`:'Настройте и запустите на выделенных лебёдках';
  {const lag=$('#fxlag');if(lag){let mx=0,nm=[];for(const f of st.fx)for(const m of f.members){const e=st.est?.[m];if(e==null)continue;const w=wById(m),d=Math.abs(posM(w,(st.pos[m]??0))-posM(w,e));if(d>0.08){nm.push(w.name);mx=Math.max(mx,d)}}
    lag.hidden=!nm.length;if(nm.length)lag.textContent=`⚠ Лебёдки не успевают за эффектом с их реальной скоростью (отстают до ${fmtM(mx)}): ${[...new Set(nm)].slice(0,8).join(', ')}${nm.length>8?'…':''}. На лебёдки уходит то, что они успевают — эффект будет мельче и медленнее. Увеличьте период, уменьшите амплитуду или поднимите «Скорость».`}}
  if(sig===fxSig)return;fxSig=sig;
  $('#flist').innerHTML=st.fx.map(f=>`<div class="it${f.id===editFx?' on':''}" data-id="${f.id}"><b>#${f.id} ${FXN[f.params.type]}${f.params.rel&&f.params.rel!=='off'?' <span class="hint">· от опорных</span>':''}</b><span class="hint">${f.members.length} лб</span><button data-a="sel" title="Выделить его лебёдки">◎</button><button data-a="ed" title="Править">✎</button><button data-a="st" title="Остановить">■</button></div>`).join('')||'<p class="hint">Нет активных эффектов.</p>';
  $$('#flist .it').forEach(it=>{const f=st.fx.find(x=>x.id===+it.dataset.id);it.querySelectorAll('button').forEach(b=>b.onclick=()=>{
    if(b.dataset.a==='sel')setSel(f.members);else if(b.dataset.a==='st')api('/api/fx/stop',{id:f.id});else{editFx=f.id;Object.assign(O.fxp,f.params);renderTab()}})});
}

/* Формы */
function shapeV(t,u,i){switch(t){case'flat':return 0;case'line':return u;case'v':return 1-Math.abs(2*u-1);case'a':return Math.abs(2*u-1);case'sine':return .5-.5*Math.cos(2*Math.PI*u);case'arc':return Math.sqrt(Math.max(0,1-(2*u-1)**2));case'checker':return i%2;default:return[.3,.9,.1,.6,.8,.2,.5,1,.4][i]}}
function tabShapes(){
  const el=$('#tab'),p=O.shp;
  el.innerHTML=`<h4>Выстроить фигуру из выделенных (<span class="nsel">${sel.size}</span>)</h4>
  <div class="shapes">${SH.map(([t,n])=>`<button class="shape" data-t="${t}"><div class="mini">${[...Array(9)].map((_,i)=>`<i style="height:${3+shapeV(t,i/8,i)*26}px"></i>`).join('')}</div>${n}</button>`).join('')}</div>
  <h4>Параметры</h4>${rng('shp','lo','Верх фигуры',0,100,1,'%')}${rng('shp','hi','Низ фигуры',0,100,1,'%')}${rng('shp','fade','Переход',0,30,0.5,' с')}
  <div class="row">${ordSel('sord',p.order)}<label class="chk"><input type="checkbox" id="srev"${p.reverse?' checked':''}> реверс</label></div>
  ${show.objects.length?`<div class="row"><label class="chk"><input type="checkbox" id="slink"${p.linked!==false?' checked':''}> экраны целиком (фигура строится из экранов)</label></div>`:''}
  <p class="hint">«Ровно» ставит все в верхнюю точку. Порядок «По столбцам / рядам / от центра» учитывает сетку сцены (Настройки → Колонок).</p>`;
  bindRng(el);
  $('#sord').onchange=e=>p.order=e.target.value;$('#srev').onchange=e=>p.reverse=e.target.checked;if($('#slink'))$('#slink').onchange=e=>p.linked=e.target.checked;
  $$('.shape',el).forEach(b=>b.onclick=()=>{if(!sel.size)return toast('Выделите лебёдки',true);pgAdd(ids());api('/api/shape',{ids:ids(),shape:b.dataset.t,...p})});
}

/* Шоу */
function tabSeq(){
  const el=$('#tab');
  if(!show.sequences.find(s=>s.id===curSeq))curSeq=show.sequences[0]?.id||null;
  const s=show.sequences.find(x=>x.id===curSeq);
  const popt=v=>`<option value="">—</option>`+show.presets.map(p=>`<option value="${p.id}"${p.id===v?' selected':''}>${esc(p.name)}</option>`).join('');
  el.innerHTML=`<div class="row"><select id="ssel" style="flex:1">${show.sequences.map(q=>`<option value="${q.id}"${q.id===curSeq?' selected':''}>${esc(q.name)}</option>`).join('')||'<option>— нет шоу —</option>'}</select><button id="snew">+ Шоу</button>${s?'<button id="sren">✎</button><button id="sdel">✕</button>':''}</div>
  ${s?`<div class="row"><button id="sback" title="Назад">◀</button><button class="pri" id="splay">▶ Старт</button><button id="sgo">GO ▶▶<kbd>G</kbd></button><button id="sstop">■</button><label class="chk"><input type="checkbox" id="sloop"${s.loop?' checked':''}> по кругу</label></div>
  <div class="hint" id="sstat">Остановлено</div><div class="prog"><i id="sprog"></i></div>
  <table><thead><tr><th>#</th><th>Пресет</th><th>Переход, с</th><th>Пауза, с</th><th></th></tr></thead><tbody>
  ${s.cues.map((c,i)=>`<tr data-i="${i}"><td><button class="ghost" data-a="go" title="Запустить с этого шага" style="padding:2px 6px">${i+1}</button></td><td><select data-f="preset">${popt(c.preset)}</select></td><td><input class="num" data-f="fade" type="number" min="0" step="0.5" value="${c.fade}"></td><td><input class="num" data-f="hold" type="number" min="0" step="0.5" placeholder="GO" value="${c.hold??''}"></td><td style="white-space:nowrap"><button class="ghost" data-a="up">↑</button><button class="ghost" data-a="dn">↓</button><button class="ghost" data-a="del">✕</button></td></tr>`).join('')}
  </tbody></table><div class="row" style="margin-top:8px"><button id="cadd">+ Шаг</button></div>
  <p class="hint">Шаг = вызов пресета за «Переход» секунд, затем «Пауза». Пустая пауза — шоу ждёт кнопку GO (клавиша G).${show.presets.length?'':' <span class="warn">Сначала запишите пресеты.</span>'}</p>`:'<p class="hint">Шоу — это цепочка пресетов с переходами и паузами. Создайте первое.</p>'}`;
  const upd=fn=>{const list=JSON.parse(JSON.stringify(show.sequences));fn(list.find(x=>x.id===curSeq),list);saveCfg({sequences:list})};
  $('#ssel').onchange=e=>{curSeq=e.target.value;renderTab()};
  $('#snew').onclick=async()=>{const n=await askText('Название шоу','Шоу '+(show.sequences.length+1));if(!n)return;const id='s'+Date.now();curSeq=id;saveCfg({sequences:[...show.sequences,{id,name:n,loop:false,cues:show.presets.slice(0,3).map(p=>({preset:p.id,fade:p.fade,hold:2}))}]})};
  if(!s)return;
  $('#sren').onclick=async()=>{const n=await askText('Название',s.name);if(n)upd(q=>q.name=n)};
  $('#sdel').onclick=async()=>{if(await ask('Удалить шоу «'+s.name+'»?'))upd((q,l)=>l.splice(l.indexOf(q),1))};
  $('#sloop').onchange=e=>upd(q=>q.loop=e.target.checked);
  $('#splay').onclick=()=>api('/api/seq/play',{id:s.id});$('#sgo').onclick=()=>api('/api/seq/go');$('#sback').onclick=()=>api('/api/seq/back');$('#sstop').onclick=()=>api('/api/seq/stop');
  $('#cadd').onclick=()=>upd(q=>q.cues.push({preset:show.presets[0]?.id||'',fade:3,hold:2}));
  $$('#tab tr[data-i]').forEach(tr=>{const i=+tr.dataset.i;
    tr.querySelectorAll('[data-f]').forEach(inp=>inp.onchange=()=>upd(q=>{const f=inp.dataset.f;q.cues[i][f]=f==='preset'?inp.value:(inp.value===''&&f==='hold'?null:+inp.value)}));
    tr.querySelectorAll('[data-a]').forEach(b=>b.onclick=()=>{const a=b.dataset.a;
      if(a==='go')return api('/api/seq/play',{id:s.id,idx:i});
      upd(q=>{const c=q.cues;if(a==='del')c.splice(i,1);else{const j=a==='up'?i-1:i+1;if(j>=0&&j<c.length)[c[i],c[j]]=[c[j],c[i]]}})})});
}
function liveSeq(){
  const s=st.seq,on=s&&s.id===curSeq;$$('#tab tr[data-i]').forEach(tr=>tr.classList.toggle('cur',on&&+tr.dataset.i===s.idx));
  const stat=$('#sstat');if(!stat)return;
  if(!s){stat.textContent='Остановлено';$('#sprog').style.width='0'}
  else if(!on){stat.textContent='Играет другое шоу'}
  else{stat.textContent=`Шаг ${s.idx+1} · ${s.t.toFixed(1)} с`+(s.dur===null?' · ждёт GO':'');$('#sprog').style.width=(s.dur?clamp(s.t/s.dur,0,1)*100:100)+'%'}
}

/* Таймкод */
const presetTCs=pid=>(show.timecode?.events||[]).filter(e=>e.action==='preset'&&e.ref===pid).map(e=>e.t);
const TCA=[['preset','Пресет'],['seq','Запустить шоу'],['seq_stop','Остановить шоу'],['fx','Эффект'],['fx_stop','Стоп всех эффектов'],['stop','СТОП (замереть)'],['home','Домой']];
const TCAN=Object.fromEntries(TCA);
let tcForm={t:'00:00:00:00',action:'preset',ref:'',fade:''};
function fmtTC(t,fps){if(t==null)return'--:--:--:--';const neg=t<0;t=Math.abs(t)+1e-6;const p=n=>String(n).padStart(2,'0');const f=Math.min(Math.floor((t%1)*fps),Math.ceil(fps)-1);return(neg?'-':'')+p(Math.floor(t/3600))+':'+p(Math.floor(t/60)%60)+':'+p(Math.floor(t)%60)+':'+p(f)}
function parseTC(str,fps){const p=String(str).trim().split(/[:;.,]/).filter(x=>x!=='').map(Number);if(!p.length||p.some(isNaN))return null;let h=0,m=0,s=0,f=0;if(p.length>=4)[h,m,s,f]=p.slice(-4);else if(p.length===3)[h,m,s]=p;else if(p.length===2)[m,s]=p;else[s]=p;return h*3600+m*60+s+f/fps}
function evLabel(e){const P=show.presets.find(p=>p.id===e.ref),Q=show.sequences.find(q=>q.id===e.ref);
  if(e.action==='preset')return'Пресет «'+(P?esc(P.name):'<span class="warn">удалён</span>')+'»';
  if(e.action==='seq')return'Шоу «'+(Q?esc(Q.name):'<span class="warn">удалено</span>')+'»';
  if(e.action==='fx')return(FXN[e.params?.type]||'Эффект')+' · '+(e.members||[]).length+' лб';
  return TCAN[e.action]}
function tabTc(){
  const el=$('#tab'),c=show.timecode,fps=c.fps,a=tcForm.action;
  const refSel=a==='preset'?`<select id="eref" style="flex:1">${show.presets.map(p=>`<option value="${p.id}"${p.id===tcForm.ref?' selected':''}>${esc(p.name)}</option>`).join('')||'<option value="">— нет пресетов —</option>'}</select>`
    :a==='seq'?`<select id="eref" style="flex:1">${show.sequences.map(q=>`<option value="${q.id}"${q.id===tcForm.ref?' selected':''}>${esc(q.name)}</option>`).join('')||'<option value="">— нет шоу —</option>'}</select>`
    :a==='fx'?`<span class="hint" style="flex:1">${FXN[O.fxp.type]} с настройками из вкладки «Эффекты» на выделенных (<span class="nsel">${sel.size}</span>)</span>`:'';
  el.innerHTML=`<div class="tcbox"><div class="tcbig" id="tcbig">--:--:--:--</div><div class="hint mono" id="tcraw" style="margin:4px 0 8px"></div><span class="pill" id="tcsig">…</span></div>
  <div class="row"><button id="tcen" class="${c.enabled?'pri':''}" style="flex:1">${c.enabled?'● Запуск по таймкоду ВКЛ':'Запуск по таймкоду ВЫКЛ'}</button></div>
  <div class="row"><span class="t" style="width:72px">Источник</span><select id="tcsrc" style="flex:1"><option value="artnet"${c.source==='artnet'?' selected':''}>Art-Net Timecode (вход по сети)</option><option value="ltc"${c.source==='ltc'?' selected':''}>LTC (аудиовход)</option><option value="internal"${c.source==='internal'?' selected':''}>Внутренние часы (репетиция)</option></select></div>
  ${c.source==='internal'?`<div class="row"><button class="pri" id="tcplay">▶ Пуск</button><button id="tcstop" title="В начало">⏹</button><input id="tcseek" class="mono" placeholder="00:01:30:00"><button id="tcgo">Перейти</button></div>`:''}
  ${c.source==='ltc'?`<div class="row"><select id="ltcdev" style="flex:1"><option value="">Звуковой вход по умолчанию</option>${LT.devs.map(d=>`<option value="${esc(d.id)}"${d.id===LT.cfg.dev?' selected':''}>${esc(d.label)}</option>`).join('')}</select><select id="ltcch"><option value="0"${LT.cfg.ch===0?' selected':''}>Канал 1 (L)</option><option value="1"${LT.cfg.ch===1?' selected':''}>Канал 2 (R)</option></select></div>
  <div class="row"><button id="ltcbtn" class="${LT.on?'':'pri'}">${LT.on?'■ Остановить приём':'Слушать вход LTC'}</button><span class="t">Уровень</span><div class="meter"><i id="ltclvl"></i></div></div>
  <div class="hint" id="ltcst" style="margin-bottom:8px"></div>`:''}
  <h4>Новое событие<span class="sp"></span><span class="hint" style="text-transform:none;letter-spacing:0">клавиша T — на текущем TC</span></h4>
  <div class="row"><input id="etc" class="mono" value="${esc(tcForm.t)}" style="width:118px;flex:none"><button id="enow" title="Взять текущий таймкод">⟳ сейчас</button><select id="eact" style="flex:1">${TCA.map(([k,n])=>`<option value="${k}"${k===a?' selected':''}>${n}</option>`).join('')}</select></div>
  ${refSel||a==='preset'||a==='home'?`<div class="row">${refSel}${a==='preset'||a==='home'?`<input id="efade" class="num" type="number" min="0" step="0.5" placeholder="${a==='home'?'3':'пресет'}" value="${esc(tcForm.fade)}" title="Время перехода, с (пусто — как в пресете)"><span class="t">с</span>`:''}</div>`:''}
  <button class="pri" id="eadd">+ Добавить событие</button>
  <h4>События (${c.events.length})</h4>
  <div style="overflow-x:auto"><table id="etab"><thead><tr><th>Таймкод</th><th>Действие</th><th>Пер., с</th><th></th></tr></thead><tbody>
  ${c.events.map(e=>`<tr data-id="${e.id}"><td><input data-f="t" class="mono" value="${fmtTC(e.t,fps)}" style="width:104px"></td><td>${evLabel(e)}</td><td>${e.action==='preset'||e.action==='home'?`<input data-f="fade" class="num" type="number" min="0" step="0.5" value="${e.fade??''}" placeholder="—" style="width:54px">`:''}</td><td style="white-space:nowrap"><button class="ghost" data-a="test" title="Выполнить сейчас">▶</button><button class="ghost" data-a="del" title="Удалить">✕</button></td></tr>`).join('')}
  </tbody></table></div>${c.events.length?'':'<p class="hint">Пока нет событий. Выберите время и действие и нажмите «Добавить», или во время прогона жмите T.</p>'}
  <h4>Настройки таймкода</h4>
  <div class="row"><span class="t">Начало шоу</span><input id="tcoff" class="mono" value="${fmtTC(c.offset,fps)}" style="width:110px;flex:none"><span class="t">FPS</span><select id="tcfps">${[24,25,30].map(f=>`<option${f===fps?' selected':''}>${f}</option>`).join('')}</select></div>
  <div class="row"><span class="t">UDP порт</span><input id="tcport" class="num" type="number" value="${c.port}"><label class="chk"><input type="checkbox" id="tcchase"${c.chase?' checked':''}> догонять при перемотке</label><button id="tcsave">Сохранить</button></div>
  <p class="hint">«Начало шоу»: если таймкод трека стартует с 01:00:00:00, укажите это время, и события будут отсчитываться от нуля. «Догонять»: после перемотки, старта с середины или возврата сигнала сразу выполняется последнее прошедшее событие. Источник Art-Net Timecode: Resolume, grandMA, Madrix, ShowKontrol, TimeLord и т.п. отправляют его на порт 6454.</p>`;
  const save=part=>saveCfg({timecode:{...show.timecode,...part}});
  const keepForm=()=>{tcForm.t=$('#etc').value;const f=$('#efade');if(f)tcForm.fade=f.value;const r=$('#eref');if(r)tcForm.ref=r.value};
  $('#tcen').onclick=()=>api('/api/tc_enable',{on:!c.enabled});
  $('#tcsrc').onchange=e=>save({source:e.target.value});
  if($('#tcplay')){$('#tcplay').onclick=()=>api('/api/tc',{cmd:st.tc.run?'pause':'play'});$('#tcstop').onclick=()=>api('/api/tc',{cmd:'stop'});
    $('#tcgo').onclick=()=>{const t=parseTC($('#tcseek').value,fps);if(t==null)return toast('Формат: ЧЧ:ММ:СС:КК',true);api('/api/tc',{cmd:'seek',t})}}
  if($('#ltcbtn')){$('#ltcbtn').onclick=()=>{if(LT.on){ltcStop();try{localStorage.removeItem('ltcAuto')}catch(e){}renderTab()}else ltcStart()};
    $('#ltcdev').onchange=e=>{LT.cfg.dev=e.target.value;ltcSave();if(LT.on)ltcStart()};
    $('#ltcch').onchange=e=>{LT.cfg.ch=+e.target.value;ltcSave()};if(!LT.devsAsked){LT.devsAsked=true;ltcDevices()}}
  $('#enow').onclick=()=>{$('#etc').value=fmtTC(st?.tc?.t??0,fps)};
  $('#eact').onchange=e=>{keepForm();tcForm.action=e.target.value;tcForm.ref='';renderTab()};
  $('#eadd').onclick=()=>{keepForm();const t=parseTC(tcForm.t,fps);if(t==null||t<0)return toast('Формат таймкода: ЧЧ:ММ:СС:КК',true);
    const ev={id:'e'+Date.now().toString(36)+Math.random().toString(36).slice(2,5),t,action:a,ref:'',fade:null};
    if(a==='preset'||a==='seq'){ev.ref=$('#eref').value;if(!ev.ref)return toast(a==='preset'?'Сначала запишите пресет':'Сначала создайте шоу',true)}
    if((a==='preset'||a==='home')&&tcForm.fade!=='')ev.fade=+tcForm.fade;
    if(a==='fx'){if(!sel.size)return toast('Выделите лебёдки для эффекта',true);ev.params={...O.fxp};ev.members=ids()}
    save({events:[...c.events,ev]}).then(r=>r.ok&&toast('Событие на '+fmtTC(t,fps)))};
  $$('#etab tr[data-id]').forEach(tr=>{const id=tr.dataset.id,upd=fn=>save({events:c.events.map(e=>e.id===id?fn({...e}):e)});
    tr.querySelectorAll('[data-f]').forEach(inp=>inp.onchange=()=>{if(inp.dataset.f==='t'){const t=parseTC(inp.value,fps);if(t==null)return toast('Формат: ЧЧ:ММ:СС:КК',true);upd(e=>(e.t=t,e))}else upd(e=>(e.fade=inp.value===''?null:+inp.value,e))});
    tr.querySelector('[data-a=test]').onclick=()=>api('/api/tc_fire',{id});
    tr.querySelector('[data-a=del]').onclick=()=>save({events:c.events.filter(e=>e.id!==id)})});
  $('#tcsave').onclick=()=>{const off=parseTC($('#tcoff').value,+$('#tcfps').value);if(off==null)return toast('Формат: ЧЧ:ММ:СС:КК',true);save({offset:off,fps:+$('#tcfps').value,port:+$('#tcport').value,chase:$('#tcchase').checked}).then(r=>r.ok&&toast('Сохранено'))};
}
function liveTc(){
  const T=st.tc,c=show.timecode;if(!T||!$('#tcbig'))return;
  const big=$('#tcbig');big.textContent=fmtTC(T.t,c.fps);big.classList.toggle('live',T.t!=null&&(T.src==='artnet'||T.run));
  $('#tcraw').textContent=T.raw!=null&&c.offset>0?'вход '+fmtTC(T.raw,c.fps):'';
  const sg=$('#tcsig');
  if(T.src==='internal'){sg.className='pill ok';sg.textContent='Внутренние часы · '+(T.run?'идут':'пауза');const b=$('#tcplay');if(b)b.textContent=T.run?'⏸ Пауза':'▶ Пуск'}
  else if(T.src==='ltc'){sg.className='pill '+(T.t==null?'bad':'ok');sg.textContent=T.t==null?'Нет LTC':'LTC · '+T.fps+' fps';
    const lv=$('#ltclvl');if(lv){lv.style.width=Math.min(100,LT.level*140)+'%';lv.style.background=LT.level>0.95?'var(--bad)':'var(--ok)'}
    const ls=$('#ltcst');if(ls)ls.innerHTML=LT.err?`<span class="warn">${esc(LT.err)}</span>`:!LT.on?'Приём выключен. Подайте LTC в линейный вход и нажмите «Слушать».':performance.now()-LT.lastAt<500?`Декодируется ${fmtTC(LT.last,LT.fps)} · ${LT.fps} fps`:LT.level<0.01?'Тишина на входе — проверьте кабель и канал':'Звук есть, но LTC не распознан — проверьте канал L/R'}
  else if(T.err){sg.className='pill bad';sg.textContent=T.err}
  else if(T.t==null){sg.className='pill bad';sg.textContent='Нет сигнала Art-Net TC (порт '+c.port+')'}
  else{sg.className='pill ok';sg.textContent='Art-Net Timecode · '+T.fps+' fps'}
  const nx=T.t==null?null:c.events.find(e=>e.t>T.t+1e-6);
  $$('#etab tr[data-id]').forEach(tr=>{tr.classList.toggle('cur',tr.dataset.id===T.last);tr.classList.toggle('next',!!nx&&tr.dataset.id===nx.id)});
}

/* LTC: декодер biphase-mark со звукового входа (работает в этой вкладке браузера) */
class LTCDecoder{
  constructor(sr,onFrame){this.sr=sr;this.on=onFrame;this.T=sr/2000;this.n=0;this.st=0;this.half=false;this.bits=[];this.peak=0}
  push(buf){for(let i=0;i<buf.length;i++){const x=buf[i],a=x<0?-x:x;this.peak=a>this.peak?a:this.peak*0.99997;const th=Math.max(0.004,this.peak*0.2);this.n++;
    if(this.st>=0&&x<-th){this.st=-1;this.edge(this.n);this.n=0}else if(this.st<=0&&x>th){this.st=1;this.edge(this.n);this.n=0}}}
  edge(d){const T=this.T;
    if(d>T*1.6||d<T*0.25){this.half=false;this.bits.length=0;return}
    if(d>T*0.75){if(this.half){this.half=false;this.bits.length=0}this.T=T*0.9+d*0.1;this.bit(0)}
    else{this.T=T*0.9+2*d*0.1;if(this.half){this.half=false;this.bit(1)}else this.half=true}
    this.T=Math.min(this.sr/1700,Math.max(this.sr/2600,this.T))}
  bit(b){const B=this.bits;B.push(b);if(B.length>80)B.shift();if(B.length<80)return;
    const S=[0,0,1,1,1,1,1,1,1,1,1,1,1,1,0,1];for(let k=0;k<16;k++)if(B[64+k]!==S[k])return;
    const v=(s,n)=>{let r=0;for(let k=0;k<n;k++)r|=B[s+k]<<k;return r};
    const f=v(0,4)+10*v(8,2),sc=v(16,4)+10*v(24,3),m=v(32,4)+10*v(40,3),h=v(48,4)+10*v(56,2);B.length=0;
    if(f>=30||sc>=60||m>=60||h>=24)return;
    const r=this.sr/(80*this.T),fps=[24,25,30].reduce((a,b)=>Math.abs(b-r)<Math.abs(a-r)?b:a);
    this.on(h,m,sc,f,fps)}
}
const LT={ctx:null,stream:null,node:null,on:false,level:0,last:null,lastAt:-1e9,fps:25,err:'',devs:[],cfg:{dev:'',ch:0}};
try{Object.assign(LT.cfg,JSON.parse(localStorage.getItem('ltcCfg')||'{}'))}catch(e){}
const ltcSave=()=>{try{localStorage.setItem('ltcCfg',JSON.stringify(LT.cfg))}catch(e){}};
const sendLtc=throttle((t,fps)=>api('/api/ltc',{t,fps}),35);
async function ltcDevices(){try{const d=await navigator.mediaDevices.enumerateDevices();LT.devs=d.filter(x=>x.kind==='audioinput'&&x.deviceId&&x.deviceId!=='default').map((x,i)=>({id:x.deviceId,label:x.label||'Вход '+(i+1)}));if(tab==='tc')renderTab()}catch(e){}}
function ltcStop(){try{LT.node&&LT.node.disconnect();LT.stream&&LT.stream.getTracks().forEach(t=>t.stop());LT.ctx&&LT.ctx.close()}catch(e){}Object.assign(LT,{ctx:null,stream:null,node:null,on:false,level:0})}
async function ltcStart(){
  ltcStop();LT.err='';
  try{
    if(window.WC_DEMO)throw Error('В демо-окне Claude звуковой вход недоступен: Claude не даёт страницам микрофон. LTC со звука работает в установленной программе (Windows). Здесь можно проверить таймкод по сети (Art-Net) или внутренний.');
    if(!navigator.mediaDevices?.getUserMedia)throw Error('Браузер не даёт доступ к звуку. Откройте пульт по адресу 127.0.0.1 в Chrome/Edge/Firefox.');
    const stream=await navigator.mediaDevices.getUserMedia({audio:{deviceId:LT.cfg.dev?{exact:LT.cfg.dev}:undefined,echoCancellation:false,noiseSuppression:false,autoGainControl:false,channelCount:{ideal:2}}});
    const ctx=new(window.AudioContext||window.webkitAudioContext)();await ctx.resume();
    const src=ctx.createMediaStreamSource(stream),node=ctx.createScriptProcessor(2048,2,1);
    const dec=new LTCDecoder(ctx.sampleRate,(h,m,s,f,fps)=>{const t=h*3600+m*60+s+(f+1)/fps;LT.last=t;LT.lastAt=performance.now();LT.fps=fps;sendLtc(t,fps)});
    node.onaudioprocess=e=>{const ib=e.inputBuffer,d=ib.getChannelData(Math.min(LT.cfg.ch,ib.numberOfChannels-1));dec.push(d);let pk=0;for(let i=0;i<d.length;i+=4){const a=Math.abs(d[i]);if(a>pk)pk=a}LT.level=Math.max(pk,LT.level*0.7)};
    src.connect(node);node.connect(ctx.destination);
    Object.assign(LT,{ctx,stream,node,on:true});try{localStorage.setItem('ltcAuto','1')}catch(e){}
    ltcDevices();toast('Приём LTC включён');
  }catch(e){LT.err=e.name==='NotAllowedError'?'Нет доступа к звуковому входу — разрешите микрофон для этой страницы (значок замка/микрофона в адресной строке окна пульта) и в Windows: Параметры → Конфиденциальность → Микрофон.'
    :e.name==='NotReadableError'?'Windows не смогла открыть звуковой вход. Чаще всего его держит другая программа в монопольном режиме (TC Sync, LTC2OSC, звуковой редактор) — закройте её и нажмите ещё раз. Если не помогло — выберите другой вход или переподключите звуковую карту.'
    :e.name==='OverconstrainedError'||e.name==='NotFoundError'?'Выбранный вход не найден — выберите другой в списке (звуковую карту могли отключить).'
    :(e.message||String(e));ltcStop()}
  if(tab==='tc')renderTab();
}
/* если LTC уже слушали раньше — снова включить по первому клику (браузер требует жест) */
document.addEventListener('pointerdown',()=>{let auto=false;try{auto=localStorage.getItem('ltcAuto')==='1'}catch(e){}if(auto&&!LT.on&&show?.timecode?.source==='ltc')ltcStart()},{once:true});

/* Пределы: настройка по выставленной лебёдке */
let jog=null;
function jogStart(dir,fast){jogStop();if(!sel.size)return toast('Выделите лебёдку на сцене',true);const base={};ids().forEach(i=>base[i]=st?.pos?.[i]??0);
  jog={dir,rate:fast?15:3,t0:performance.now(),base,moved:false};
  jog.timer=setInterval(()=>{const dt=(performance.now()-jog.t0)/1000-0.25;if(dt<=0)return;const t={};for(const i in jog.base)t[i]=clamp(jog.base[i]+jog.dir*jog.rate*dt,0,100);jog.moved=true;apiMove({abs:t,fade:0})},40)}
function jogStop(){if(!jog)return;clearInterval(jog.timer);if(!jog.moved){const t={};for(const i in jog.base)t[i]=clamp(jog.base[i]+jog.dir*0.1,0,100);apiMove({abs:t,fade:0})}jog=null}
const TRV=()=>+(show.layout.v3d?.travel??6);
// ход конкретной лебёдки, м: свой у прибора (T5F: 11,28 м на весь DMX по замеру, 1 м ≈ CH1 22,7) или общий «Ход лебёдки» из «⚙ Размеры»
const TRVw=w=>(w&&+fixOf(w).travel)||TRV();
const posM=(w,p)=>(p/100*TRVw(w));
// высота подвеса лебёдки (пусто — общая из «⚙ Размеры», по умолчанию 12 м) и нижний предел от пола (запас 25 см)
const hangOf=w=>w&&w.py!=null?+w.py:v3cfg().H;
const autoMax=w=>{const free=hangOf(w)-0.25,t=TRVw(w);return free>=t?100:clamp(free/t*100,0,100)};
const effMax=w=>Math.min(w.max,autoMax(w));
const fmtM=m=>m.toFixed(2)+' м';
// скорость лебёдки, см/с: скорость прибора (T5F 40 см/с) × «Скорость» лебёдки × общий множитель
const vNow=w=>{const vm=+fixOf(w).vmax;if(!vm||!st)return 0;return vm*clamp((st.spd?.[w.id]??60),0,100)/100*clamp(+(st.master??1),0,1)};
const fmtT=s=>s<60?s.toFixed(1)+' с':Math.floor(s/60)+' мин '+Math.round(s%60)+' с';
function tabLim(){
  const el=$('#tab'),on=!!(st&&st.teach.length);
  el.innerHTML=`<h4>Пределы по выставленной лебёдке</h4>
  <ol class="hint steps"><li>Выделите лебёдку или экран на сцене и нажмите «Начать настройку».</li><li>Удерживая ▲, доведите до крайнего верхнего положения и нажмите «Запомнить верх».</li><li>Удерживая ▼, опустите до крайнего нижнего положения и нажмите «Запомнить низ».</li><li>Нажмите «Готово».</li></ol>
  <div class="row"><button id="tteach" style="flex:1" class="${on?'teachon':'pri'}">${on?'● Идёт настройка — пределы временно сняты':'Начать настройку (<span class="nsel">'+sel.size+'</span>)'}</button></div>
  ${show.objects.length?`<label class="chk" style="margin-bottom:8px"><input type="checkbox" id="tsingle"${single?' checked':''}> выделять отдельные лебёдки внутри экрана (чтобы выровнять экран)</label>`:''}
  <div class="tcbox"><div class="tcbig" id="tpos">—</div><div class="hint" id="tinfo">Выделите лебёдку</div></div>
  <div class="jog"><button data-j="-1" data-f="1" title="Вверх быстро">▲▲</button><button data-j="-1" title="Вверх медленно">▲</button><button data-j="1" title="Вниз медленно">▼</button><button data-j="1" data-f="1" title="Вниз быстро">▼▼</button></div>
  <p class="hint" style="margin-top:0">Удерживайте кнопку — лебёдка едет, отпустили — стоит. Короткое нажатие — шаг 0,1%. Клавиши ↑ ↓, с Shift — быстро. Моторы должны быть включены.</p>
  <div class="row"><button class="pri" id="tsetT" style="flex:1">⤒ Запомнить верх</button><button class="pri" id="tsetB" style="flex:1">⤓ Запомнить низ</button></div>
  <div class="row"><button id="tclr">Сбросить пределы выделенных</button><button id="tdone"${on?'':' disabled'}>Готово</button></div>
  <h4>Выравнивание экрана (ферма висит ровно)</h4>
  <ol class="hint steps"><li>Выделите экран и включите «выделять отдельные лебёдки внутри экрана» (выше).</li><li>Кнопками ▲ / ▼ доведите каждую лебёдку, пока ферма не повиснет ровно.</li><li>Выделите весь экран и нажмите «Запомнить выравнивание». Дальше экран ездит ровно — в эффектах, пресетах и по таймкоду.</li></ol>
  <div class="row"><button class="pri" id="talign" style="flex:1">⚖ Запомнить выравнивание</button><button id="tunalign">Сбросить выравнивание</button></div>
  <h4>Пределы всех лебёдок</h4>
  <div style="overflow-x:auto"><table><thead><tr><th>Лб</th><th>Экран</th><th>Верх ⤒</th><th>Низ ⤓</th><th>Ход</th><th title="Поправка выравнивания, % хода (≈ см при ходе ${TRV()} м)">Попр.</th></tr></thead><tbody>
  ${show.winches.map(w=>{const o=objOf(w.id),set=w.min>0||w.max<100;return`<tr data-id="${w.id}"${sel.has(w.id)?' class="cur"':''}><td>${esc(w.name)}</td><td>${o?esc(o.name):'–'}</td><td class="n">${w.min>0?w.min.toFixed(1)+'%':'–'}</td><td class="n">${w.max<100?w.max.toFixed(1)+'%':'–'}</td><td class="n">${set?(w.max-w.min).toFixed(1)+'%':'<span class="hint">не задан</span>'}</td><td class="n">${w.trim?(w.trim>0?'+':'')+w.trim.toFixed(1)+'% <span class="hint">≈'+Math.round(w.trim*TRV())+' см</span>':'–'}</td></tr>`}).join('')}</tbody></table></div>`;
  $('#talign').onclick=async()=>{if(!sel.size)return toast('Выделите экран',true);const r=await api('/api/align',{ids:ids()});if(r.ok){toast('Выравнивание записано: '+Object.keys(r.trim).length+' лебёдки');single=false;setSel(expand(ids()));setTimeout(renderTab,150)}};
  $('#tunalign').onclick=async()=>{if(!sel.size)return toast('Выделите экран',true);if(st&&st.armed)return toast('Сначала выключите моторы',true);if(!await ask('Сбросить выравнивание у выделенных?\nПоправки обнулятся. После включения моторов лебёдки встанут без поправок — ферма может повиснуть с перекосом.'))return;const r=await api('/api/align_reset',{ids:ids()});if(r.ok){toast('Выравнивание сброшено');setTimeout(renderTab,150)}};
  $('#tteach').onclick=()=>{if(on)return;if(!sel.size)return toast('Выделите лебёдку на сцене',true);api('/api/teach',{on:true,ids:ids()}).then(()=>setTimeout(renderTab,150))};
  $('#tdone').onclick=()=>api('/api/teach',{on:false}).then(()=>{toast('Настройка пределов завершена');setTimeout(renderTab,150)});
  if($('#tsingle'))$('#tsingle').onchange=e=>{single=e.target.checked;if(!single)setSel(expand(ids()))};
  $$('.jog button',el).forEach(b=>{const d=+b.dataset.j,f=!!b.dataset.f;b.onpointerdown=e=>{e.preventDefault();b.setPointerCapture(e.pointerId);jogStart(d,f)};b.onpointerup=b.onpointercancel=b.onlostpointercapture=()=>jogStop()});
  const setLim=(fn,msg)=>{if(!sel.size)return toast('Выделите лебёдку',true);const ch=[];
    saveCfg({winches:show.winches.map(w=>{if(!sel.has(w.id))return w;const p=Math.round(Math.min(100,Math.max(0,(st.pos[w.id]??0)+(w.trim||0)))*10)/10;ch.push(w.name);return fn({...w},p)})}).then(r=>r.ok&&toast(msg+' ('+ch.join(', ')+')'))};
  $('#tsetT').onclick=()=>setLim((w,p)=>{w.min=p;if(w.max<=p)w.max=100;return w},'Верхний предел записан');
  $('#tsetB').onclick=()=>setLim((w,p)=>{w.max=p;if(w.min>=p)w.min=0;return w},'Нижний предел записан');
  $('#tclr').onclick=async()=>{if(!sel.size)return toast('Выделите лебёдку',true);if(await ask('Сбросить пределы у выделенных лебёдок ('+sel.size+')?'))setLim(w=>(w.min=0,w.max=100,w),'Пределы сброшены')};
}
function liveLim(){const tp=$('#tpos');if(!tp)return;const I=ids();
  if(!I.length){tp.textContent='—';$('#tinfo').textContent='Выделите лебёдку на сцене';return}
  const ps=I.map(i=>st.pos[i]??0),avg=ps.reduce((a,b)=>a+b,0)/ps.length,w=show.winches.find(x=>x.id===I[0]);
  tp.textContent=avg.toFixed(1)+'%';tp.classList.toggle('live',!!st.teach.length);
  const spread=Math.max(...ps)-Math.min(...ps);
  $('#tinfo').textContent=(I.length>1?`${I.length} лебёдок`+(spread>0.15?` · разброс ${spread.toFixed(1)}%`:'')+' · ':'Лебёдка '+w.name+' · ')+`верх ${w.min>0?w.min.toFixed(1)+'%':'не задан'} · низ ${w.max<100?w.max.toFixed(1)+'%':'не задан'}`+(st.armed?'':' · моторы выключены');
  const b=$('#tteach');if(b&&!!st.teach.length!==b.classList.contains('teachon'))renderTab()}

/* Библиотека приборов */
function roleParams(c,i){const n=(k,v,t)=>`<input class="num" type="number" min="0" max="255" data-p="${k}" value="${v}" title="${t}" style="width:62px">`;
  if(c.role==='safety')return`<span class="t">вкл</span>${n('on',c.on??130,'Значение «мотор включён»')}<span class="t">выкл</span>${n('off',c.off??0,'Значение «мотор выключен»')}`;
  if(c.role==='speed')return`<span class="t">быстро</span>${n('fast',c.fast??255,'DMX при скорости 100%')}<span class="t">медл.</span>${n('slow',c.slow??0,'DMX при минимальной скорости')}`;
  if(c.role==='reset')return`<span class="t">сброс</span>${n('val',c.val??255,'DMX при сбросе')}<span class="t">покой</span>${n('idle',c.idle??0,'DMX в покое')}<span class="t">держать, с</span>${n('hold',c.hold??'','Сколько секунд держать сброс (пусто — общее время)')}<label class="t" title="На время сброса включить Safety (мотор), даже если «МОТОРЫ» выключены"><input type="checkbox" data-b="arm"${c.arm?' checked':''}> мотор</label>`;
  if(c.role==='fixed')return n('val',c.val??0,'Постоянное значение');
  if(c.role.startsWith('cmd_'))return`<span class="t">команда</span>${n('on',c.on??255,'Значение, пока команда действует')}<span class="t">нет</span>${n('off',c.off??0,'Значение без команды')}`;
  return'<span class="hint">от пульта</span>'}
function libEditor(){const f=libEdit,ro=!!f.builtin;
  return`<div class="tcbox" style="text-align:left" id="led"><div class="row" style="justify-content:space-between"><b>${ro?'Встроенный прибор (только просмотр)':f.id?'Редактирование прибора':'Новый прибор'}</b></div>
  <div class="row"><input id="le_maker" placeholder="Производитель" value="${esc(f.maker||'')}"${ro?' disabled':''}><input id="le_model" placeholder="Модель" value="${esc(f.model||'')}"${ro?' disabled':''}></div>
  <div class="row"><input id="le_mode" placeholder="Режим, например 5CH" value="${esc(f.mode||'')}"${ro?' disabled':''}></div>
  <div id="letab">${f.ch.map((c,i)=>`<div class="lch" data-i="${i}"><div class="row"><b class="lnum">${i+1}</b><input data-k="name" value="${esc(c.name)}" style="flex:1;min-width:70px"${ro?' disabled':''}><select data-k="role" style="flex:1.3;min-width:0"${ro?' disabled':''}>${ROLE.map(([k,n])=>`<option value="${k}"${k===c.role?' selected':''}>${n}</option>`).join('')}</select></div>
  <div class="row lpar"><fieldset${ro?' disabled':''}>${roleParams(c,i)}</fieldset><span style="flex:1"></span>${ro?'':'<button class="ghost" data-a="up" title="Выше">↑</button><button class="ghost" data-a="dn" title="Ниже">↓</button><button class="ghost" data-a="del" title="Удалить канал">✕</button>'}</div></div>`).join('')}</div>
  <p class="hint">Порядок строк = порядок DMX-каналов от стартового адреса. Для позиции 16 бит нужны оба канала: «грубо» и «fine». У скорости «быстро» — значение при 100% (у EastSun это 1), «медл.» — при минимуме.</p>
  <div class="row">${ro?'':'<button id="le_add">+ Канал</button>'}<span class="sp" style="flex:1"></span><button id="le_cancel">${ro?'Закрыть':'Отмена'}</button>${ro?'':'<button class="pri" id="le_save">Сохранить прибор</button>'}</div></div>`}
function readLib(){if(!libEdit||libEdit.builtin||!$('#led'))return;libEdit.maker=$('#le_maker').value;libEdit.model=$('#le_model').value;libEdit.mode=$('#le_mode').value;
  libEdit.ch=$$('#letab .lch').map(tr=>{const c={name:tr.querySelector('[data-k=name]').value,role:tr.querySelector('[data-k=role]').value};tr.querySelectorAll('[data-p]').forEach(i=>{if(i.value!=='')c[i.dataset.p]=+i.value});tr.querySelectorAll('[data-b]').forEach(i=>{if(i.checked)c[i.dataset.b]=true});return c})}
function bindLib(){
  const fx=()=>fixtures();
  $$('#flib .it').forEach(it=>{const f=fx().find(x=>x.id===it.dataset.id);it.querySelectorAll('[data-a]').forEach(b=>b.onclick=async()=>{const a=b.dataset.a;
    if(a==='view'||a==='dup'){if(fwOpen(f,a==='dup'?'copy':f.builtin?'view':'edit'))return}else if(a==='del'){if(f.builtin)return;return fwDel(f)}
    if(a==='view')libEdit=JSON.parse(JSON.stringify(f));
    else if(a==='dup'){libEdit=JSON.parse(JSON.stringify(f));delete libEdit.builtin;libEdit.id=null;libEdit.model+=' (копия)'}
    else if(a==='del'){const n=show.winches.filter(w=>w.fixture===f.id).length;if(n)return toast(`Прибор используется в патче (${n} лебёдок) — сначала замените его`,true);if(!await ask('Удалить прибор «'+fixLabel(f)+'»?'))return;libEdit=null;return saveCfg({library:show.library.filter(x=>x.id!==f.id)})}
    renderTab();setTimeout(()=>$('#led')?.scrollIntoView({block:'nearest',behavior:'smooth'}),30)})});
  $('#lnew').onclick=()=>fwOpen();
  if(!$('#led'))return;
  $('#le_cancel').onclick=()=>{libEdit=null;renderTab()};
  if(libEdit.builtin)return;
  $$('#letab [data-k=role]').forEach(s=>s.onchange=()=>{readLib();renderTab()});
  $$('#letab [data-a]').forEach(b=>b.onclick=()=>{readLib();const i=+b.closest('.lch').dataset.i,c=libEdit.ch,a=b.dataset.a;if(a==='del')c.splice(i,1);else{const j=a==='up'?i-1:i+1;if(j>=0&&j<c.length)[c[i],c[j]]=[c[j],c[i]]}renderTab()});
  $('#le_add').onclick=()=>{readLib();libEdit.ch.push({name:'Канал '+(libEdit.ch.length+1),role:'fixed',val:0});renderTab()};
  $('#le_save').onclick=()=>{readLib();const f=libEdit;if(!f.ch.length)return toast('Добавьте хотя бы один канал',true);
    const pos=f.ch.filter(c=>['pos_hi','pos8'].includes(c.role)).length;if(!pos&&!f.ch.some(c=>c.role.startsWith('cmd_')))return toast('Нужен канал позиции (8 или 16 бит) или каналы-команды',true);
    if(f.ch.some(c=>c.role==='pos_hi')!==f.ch.some(c=>c.role==='pos_lo'))return toast('Для 16 бит нужны оба канала: «грубо» и «fine»',true);
    let lib=[...show.library];if(f.id&&lib.some(x=>x.id===f.id))lib=lib.map(x=>x.id===f.id?f:x);else{f.id='u'+Date.now().toString(36);lib.push(f)}
    libEdit=null;saveCfg({library:lib}).then(r=>r.ok&&toast('Прибор сохранён — выберите его в патче'))};
}

/* Каналы */
function tabCh(){
  const el=$('#tab'),f=ids()[0],maxc=Math.max(1,...show.winches.map(w=>fixOf(w).ch.length));
  if(f&&st)O.chp.spd=st.spd[f]??60;
  el.innerHTML=`<h4>Выделенные (<span class="nsel">${sel.size}</span>)</h4>
  ${rng('chp','spd','Скорость мотора',1,100,1,'%')}
  <div class="row"><button id="climgo">Настроить пределы →</button></div>
  <div class="row"><button id="cen">Safety вкл</button><button id="cdis">Safety выкл</button><button id="crst">⟲ Reset мотора</button></div>
  <p class="hint">Скорость 100% — самое быстрое значение прибора (у EastSun ES-L32 это DMX 1), минимум — самое медленное. Общий множитель — «Скорость» вверху. Safety выкл держит конкретную лебёдку выключенной, даже когда моторы включены.</p>
  <h4>DMX выход</h4>
  <div style="overflow-x:auto"><table class="dmx"><thead><tr><th>Лб</th><th>U.Адр</th>${[...Array(maxc)].map((_,i)=>`<th class="n">${i+1}</th>`).join('')}</tr></thead><tbody>
  ${show.winches.map(w=>{const fx=fixOf(w);return`<tr data-id="${w.id}"${sel.has(w.id)?' class="cur"':''} title="${esc(fixLabel(fx))}"><td>${esc(w.name)}</td><td>${w.universe}.${w.address}</td>${[...Array(maxc)].map((_,i)=>`<td class="n"${fx.ch[i]?` title="${esc(fx.ch[i].name)}"`:''}>${fx.ch[i]?'–':''}</td>`).join('')}</tr>`}).join('')}</tbody></table></div>
  <p class="hint">Наведите на ячейку — название канала прибора. Жёлтые ячейки — ручной тест.</p>
  ${(()=>{const w=wById(f);if(!w)return'<h4>Ручной тест каналов</h4><p class="hint">Выделите одну лебёдку — здесь можно вручную задать любой её канал (проверка прибора на площадке).</p>';const fx=fixOf(w),ov=(st&&st.ovr&&st.ovr[w.id])||{};
   return`<h4>Ручной тест каналов — ${esc(w.name)}</h4><p class="hint">Значение уходит в канал как есть, поверх программы, пока включены моторы. «Стоп» и «Моторы выкл» снимают тест. Пример для T5F: CH3 255 (скорость макс), CH4 230 (быстро), CH5 130 (наклон).</p>
   <table class="ovrt">${fx.ch.map((c,i)=>`<tr><td class="n">CH${i+1}</td><td>${esc(c.name)}</td><td><input class="num" type="number" min="0" max="255" data-ovc="${i+1}" value="${ov[i+1]??''}" placeholder="—"></td><td><button class="ghost" data-ovx="${i+1}" title="Снять">✕</button></td></tr>`).join('')}</table>
   <div class="row"><button id="ovclr">Снять ручной тест со всех</button></div>`})()}`;
  const ovw=wById(f);
  $$('#tab [data-ovc]').forEach(x=>{const go=()=>{if(x.value===''){api('/api/override',{id:ovw.id,ch:+x.dataset.ovc,value:null});return}
    if(!st.armed)toast('Тест действует при включённых моторах',true);api('/api/override',{id:ovw.id,ch:+x.dataset.ovc,value:clamp(Math.round(+x.value),0,255)})};
    x.onchange=go;x.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();go()}}});
  $$('#tab [data-ovx]').forEach(b=>b.onclick=()=>{const x=$(`#tab [data-ovc="${b.dataset.ovx}"]`);if(x)x.value='';api('/api/override',{id:ovw.id,ch:+b.dataset.ovx,value:null})});
  $('#ovclr')&&($('#ovclr').onclick=()=>api('/api/override',{clear:true}).then(()=>{toast('Ручной тест снят');renderTab()}));
  const sendSpd=throttle(v=>api('/api/speed',{ids:ids(),value:v}),60);
  bindRng(el,()=>{if(sel.size)sendSpd(O.chp.spd)});
  const en=v=>{if(!sel.size)return toast('Выделите лебёдки',true);saveCfg({winches:show.winches.map(w=>sel.has(w.id)?{...w,enabled:v}:w)})};
  const setLim=fn=>{if(!sel.size)return toast('Выделите лебёдки',true);saveCfg({winches:show.winches.map(w=>sel.has(w.id)?fn({...w},Math.round((st.pos[w.id]??0)*10)/10):w)}).then(r=>r.ok&&toast('Пределы сохранены'))};
  $('#climgo').onclick=()=>{tab='lim';renderTabs();renderTab()};
  $('#cen').onclick=()=>en(true);$('#cdis').onclick=()=>en(false);
  $('#crst').onclick=askReset;
}
function liveCh(){$$('.dmx tr[data-id]').forEach(tr=>{const o=st.out[tr.dataset.id]||[],ov=(st.ovr&&st.ovr[tr.dataset.id])||{};[...tr.children].slice(2).forEach((td,i)=>{td.textContent=o[i]??'';td.classList.toggle('ov',ov[i+1]!=null)})})}

/* Поиск Art-Net гейтов (ArtPoll) */
let pollLast=null;
const DEMO_NODES={nodes:[{ip:'2.0.0.21',short:'DMX Gate 1',long:'Пример: 4-портовый гейт (в браузере сеть недоступна)',outs:[0,1,2,3],ins:[],mac:'00:1A:2B:3C:4D:01',bi:1},
  {ip:'2.0.0.22',short:'DMX Gate 2',long:'Пример: 2-портовый гейт',outs:[4,5],ins:[],mac:'00:1A:2B:3C:4D:02',bi:1},
  {ip:'2.0.0.50',short:'Resolume',long:'Пример: программа без DMX-выходов',outs:[],ins:[],mac:'',bi:1}],targets:['255.255.255.255','2.255.255.255'],demo:true};
function bcastOf(ip){const a=ip.split('.');return a[0]==='2'||a[0]==='10'?a[0]+'.255.255.255':a.slice(0,3).join('.')+'.255'}
function ifaceFor(ip){const a=ip.split('.'),cls=a[0]==='2'||a[0]==='10'?1:3;return (show_state_ifaces||[]).find(i=>i.split('.').slice(0,cls).join('.')===a.slice(0,cls).join('.'))||''}
let show_state_ifaces=[];
async function artPoll(){const b=$('#apoll'),box=$('#pollres');b.disabled=true;b.textContent='Ищу… 3 с';box.innerHTML='<p class="hint">Рассылаю ArtPoll по всем сетям компьютера…</p>';
  let r;try{r=window.WC_DEMO?(await new Promise(z=>setTimeout(z,700)),{ok:true,...DEMO_NODES}):await api('/api/artpoll',{bind:$('#abind').value})}catch(e){r={ok:false,error:String(e)}}
  b.disabled=false;b.textContent='🔍 Найти Art-Net гейты';if(!r.ok){box.innerHTML=`<p class="hint" style="color:var(--bad)">Поиск не удался: ${esc(r.error||'')}</p>`;return}
  pollLast=r;renderPoll()}
function renderPoll(){const box=$('#pollres'),r=pollLast;if(!box||!r)return;const used=[...new Set(show.winches.map(w=>w.universe))].sort((a,b)=>a-b),gates=r.nodes.filter(n=>n.outs.length&&!n.self);
  const covered=new Set(gates.flatMap(n=>n.outs)),miss=used.filter(u=>!covered.has(u)),cur=$('#aip')?.value||'';
  const uchip=u=>`<span class="uchip${used.includes(u)?' on':''}" title="${used.includes(u)?'Этот universe есть в патче':'В патче не используется'}">U${u}</span>`;
  const bc=[...new Set(gates.map(n=>bcastOf(n.ip)))];
  box.innerHTML=`${r.demo?'<p class="hint" style="color:var(--ac)">В браузере сеть недоступна — ниже пример. В установленной программе здесь будут ваши гейты.</p>':''}
  ${r.nodes.length?`<table class="ptab polltab"><tr><th>Гейт</th><th>IP</th><th>Выходы DMX</th><th></th></tr>${r.nodes.map((n,i)=>`<tr${n.self?' class="dim"':''}><td><b>${esc(n.short||'—')}</b><div class="hint">${esc(n.long||'')}${n.mac?' · '+n.mac:''}</div></td><td>${n.ip}${n.self?'<div class="hint">этот компьютер</div>':''}</td><td>${n.outs.length?n.outs.map(uchip).join(' '):'<span class="hint">нет — программа или вход</span>'}</td><td>${n.outs.length&&!n.self?`<button data-pick="${i}"${cur===n.ip?' class="tglon"':''}>${cur===n.ip?'✓ выбран':'Выбрать'}</button>`:''}</td></tr>`).join('')}</table>`
   :`<p class="hint">Никто не ответил. Проверьте: гейт включён и в той же сети (например, 2.x.x.x и маска 255.0.0.0), выбрана нужная сетевая карта, брандмауэр пропускает программу.</p>`}
  ${gates.length>1&&bc.length===1?`<div class="row"><button data-bc="${bc[0]}"${cur===bc[0]?' class="tglon"':''}>Всем гейтам сразу — ${bc[0]}</button><span class="hint">Несколько гейтов: шлите broadcast в их сеть, тогда каждый возьмёт свои universe.</span></div>`:''}
  ${used.length?`<p class="hint">В патче universe: ${used.map(u=>'U'+u).join(', ')}.${gates.length?(miss.length?` <b style="color:var(--bad)">Нет гейта с выходом: ${miss.map(u=>'U'+u).join(', ')}</b> — проверьте номера universe на гейте (Net/SubNet/Universe).`:' Все есть на найденных гейтах ✓'):''}</p>`:''}`;
  $$('#pollres [data-pick]').forEach(b=>b.onclick=()=>pollUse(r.nodes[+b.dataset.pick].ip));
  $$('#pollres [data-bc]').forEach(b=>b.onclick=()=>pollUse(b.dataset.bc))}
function pollUse(ip){$('#aip').value=ip;const f=ip==='255.255.255.255'?'':ifaceFor(ip);if(f&&$('#abind'))$('#abind').value=f;
  saveCfg({artnet:{ip,bind:$('#abind').value,port:+$('#aport').value,fps:+$('#afps').value,enabled:$('#aen').checked}}).then(r=>{if(r.ok){toast('Art-Net → '+ip+($('#abind').value?' через '+$('#abind').value:''));renderPoll()}})}
/* Настройки */
let patchFix=null,patchN=8,patchH=12;
// следующий свободный DMX-адрес после всех стоящих лебёдок
function nextFree(ws){let u=0,a=1;for(const w of ws){const e=w.address+fixOf(w).ch.length;if(w.universe>u||(w.universe===u&&e>a)){u=w.universe;a=e}}if(a>512){u++;a=1}return{u,a}}
function tabSet(){
  const el=$('#tab'),a=show.artnet,d=show.device,FX=fixtures(),nch=w=>fixOf(w).ch.length;
  const pfix=FX.find(f=>f.id===patchFix)||FX.find(f=>f.id===(show.winches[show.winches.length-1]?.fixture))||FX[0],cc=pfix.ch.length;
  const nf=nextFree(show.winches);
  const used={};show.winches.forEach(w=>{for(let i=0;i<nch(w);i++){const k=w.universe+':'+(w.address+i);used[k]=(used[k]||0)+1}});
  const bad=w=>{for(let i=0;i<nch(w);i++)if(used[w.universe+':'+(w.address+i)]>1||w.address+i>512)return true;return false};
  const fxOpts=v=>FX.map(f=>`<option value="${f.id}"${f.id===v?' selected':''}>${esc(fixLabel(f))}</option>`).join('');
  const useCount=id=>show.winches.filter(w=>w.fixture===id).length;
  el.innerHTML=`<h4>Art-Net</h4>
  <div class="row"><span class="t" style="width:110px">IP / broadcast</span><input id="aip" list="iplist" value="${esc(a.ip)}"><datalist id="iplist"><option value="255.255.255.255"><option value="2.255.255.255"><option value="10.255.255.255"><option value="192.168.1.255"><option value="192.168.0.255"><option value="127.0.0.1"></datalist></div>
  <div class="row"><span class="t" style="width:110px">Сетевая карта</span><select id="abind" style="flex:1"><option value="">авто</option>${[...new Set([...st.ifaces,a.bind].filter(Boolean))].map(i=>`<option${i===a.bind?' selected':''}>${i}</option>`).join('')}</select></div>
  <div class="row"><span class="t">Порт</span><input class="num" id="aport" type="number" value="${a.port}"><span class="t">FPS</span><input class="num" id="afps" type="number" min="1" max="44" value="${a.fps}"><label class="chk"><input type="checkbox" id="aen"${a.enabled?' checked':''}> отправлять</label></div>
  <div class="row"><button class="pri" id="asave">Сохранить Art-Net</button><button id="apoll" title="Разослать ArtPoll и показать, кто ответил">🔍 Найти Art-Net гейты</button></div>
  <div id="pollres"></div>
  <h4>Общее для лебёдок</h4>
  <div class="row"><span class="t">Reset держать</span><input class="num" id="drt" type="number" min="0.2" step="0.1" value="${d.reset_time}"><span class="t">с</span><span class="t" style="margin-left:10px">Скорость новых</span><input class="num" id="dspd" type="number" min="1" max="100" value="${d.speed}"><span class="t">%</span><button class="pri" id="dsave">Сохранить</button></div>
  <h4>Библиотека приборов</h4>
  <div class="list" id="flib">${FX.map(f=>`<div class="it" data-id="${f.id}"><b>${fdot(f.id)}${esc(f.maker)} ${esc(f.model)} <span class="hint" style="font-weight:400">· ${esc(f.mode)} · ${f.ch.length} кан.${useCount(f.id)?' · в патче: '+useCount(f.id):''}</span></b>${f.builtin?'<span class="hint">встроен</span>':''}<button class="ghost" data-a="view" title="${f.builtin?'Посмотреть каналы':'Редактировать'}">${f.builtin?'👁':'✎'}</button><button class="ghost" data-a="dup" title="Создать копию для своих значений">⧉</button>${f.builtin?'':'<button class="ghost" data-a="del" title="Удалить">✕</button>'}</div>`).join('')}</div>
  <div class="row"><button id="lnew">+ Новый прибор</button><span class="hint">Другая модель или режим — создайте прибор по таблице каналов из инструкции. ✎ — изменить свой прибор, ✕ — удалить.</span></div>
  ${libEdit?libEditor():''}
  <h4>Патч</h4>
  <div class="row"><span class="t">Прибор</span><span id="pfdot">${fdot(pfix.id)}</span><select id="pfix" style="flex:1">${fxOpts(pfix.id)}</select></div>
  <div class="row"><span class="t">Кол-во</span><input class="num" id="pn" type="number" min="1" max="512" value="${patchN}"><span class="t">Universe</span><input class="num" id="pu" type="number" min="0" value="${nf.u}"><span class="t">Старт</span><input class="num" id="pa" type="number" min="1" max="512" value="${nf.a}"><span class="t">Высота, м</span><input class="num" id="ph" type="number" min="1" max="60" step="0.5" value="${patchH}"><button class="pri" id="pgen" title="Добавить лебёдки к патчу со следующего свободного адреса">Патч</button></div>
  <p class="hint" style="margin-top:0">Выберите прибор и количество → «Патч»: лебёдки добавятся после уже стоящих, адреса подставятся сами (шаг = каналы прибора, при нехватке места — следующий universe). Потом выберите другой прибор и снова «Патч».</p>
  <div class="row"><span class="t">Колонок на сцене</span><input class="num" id="pc" type="number" min="1" max="64" value="${show.layout.cols}"><span class="sp" style="flex:1"></span>${show.winches.length?'<button class="bad" id="pclr">Очистить патч</button>':''}</div>
  <div style="overflow-x:auto"><table id="ptab"><thead><tr><th>Имя</th><th>Прибор</th><th>Univ</th><th>Адрес</th><th title="Инвертировать направление подъёма">Инв</th><th title="Лебёдка не поднимется выше этой точки, % хода (0 = самый верх)">Предел ↑</th><th title="Лебёдка не опустится ниже этой точки, % хода (100 = самый низ)">Предел ↓</th><th>Home</th><th title="Поправка выравнивания экрана, % хода: + ниже, − выше. Задаётся кнопкой «Запомнить выравнивание» во вкладке «Пределы»">Попр.</th><th title="На какой высоте от пола висит лебёдка, м. Если ниже, чем ход троса, — низ обрезается автоматически с запасом 25 см">Высота, м</th><th></th></tr></thead><tbody>
  ${show.winches.map(w=>`<tr data-id="${w.id}"${bad(w)?' class="bad" title="Каналы пересекаются или выходят за 512"':''}><td><input data-f="name" value="${esc(w.name)}" style="width:62px"></td><td style="white-space:nowrap">${fdot(w.fixture)}<select data-f="fixture" style="width:150px">${fxOpts(w.fixture)}</select></td><td><input data-f="universe" type="number" min="0" value="${w.universe}" style="width:46px"></td><td><input data-f="address" type="number" min="1" max="512" value="${w.address}" style="width:54px"></td><td><input data-f="invert" type="checkbox"${w.invert?' checked':''}></td><td><input data-f="min" type="number" min="0" max="100" value="${w.min}" style="width:46px"></td><td><input data-f="max" type="number" min="0" max="100" value="${w.max}" style="width:46px"></td><td><input data-f="home" type="number" min="0" max="100" value="${w.home}" style="width:46px"></td><td><input data-f="trim" type="number" min="-50" max="50" step="0.1" value="${w.trim||0}" style="width:52px"></td><td style="white-space:nowrap"><input data-f="py" type="number" min="1" max="60" step="0.1" value="${w.py!=null?w.py:''}" placeholder="${v3cfg().H}" style="width:54px">${autoMax(w)<100?`<div class="hint" title="Ход ${TRVw(w).toFixed(2)} м длиннее, чем до пола">низ ≤ ${(hangOf(w)-0.25).toFixed(2)} м (${autoMax(w).toFixed(1)}%)</div>`:''}</td><td><button class="ghost" data-a="del" style="padding:2px 6px">✕</button></td></tr>`).join('')}</tbody></table></div>
  ${show.winches.some(bad)?'<p class="warn">Красные строки: адреса пересекаются или выходят за 512.</p>':''}
  <p class="hint">Пределы ↑/↓ — граница зоны, за которую лебёдка не зайдёт ни вручную, ни в эффектах, ни по таймкоду (0% — верх, 100% — низ). На сцене запретные зоны заштрихованы. Удобнее задавать по выставленной лебёдке — вкладка «Пределы». У связанного экрана действует самый строгий предел его лебёдок.</p>
  <div class="row" style="margin-top:8px"><button id="padd">+ Лебёдка</button><button class="pri" id="psave">Сохранить патч</button></div>
  <h4>Экраны (связанные лебёдки)</h4>
  <p class="hint">Лебёдки одного экрана связываются в объект: выделяются вместе, а в эффектах и формах экран движется целиком — волна идёт по экранам, а не по отдельным лебёдкам.</p>
  <div class="row"><span class="t">Лебёдок на экран</span><input id="opat" value="2" title="Одно число или список по порядку: 2,3,2,2,3" style="width:130px;flex:none"><input id="oname" value="Экран" style="width:84px;flex:none"><button id="obuild">Собрать по порядку</button></div>
  ${show.objects.length?`<div style="overflow-x:auto"><table id="otab"><thead><tr><th>Экран</th><th>Лебёдки</th><th></th></tr></thead><tbody>
  ${show.objects.map((o,i)=>`<tr data-i="${i}"><td><input data-f="name" value="${esc(o.name)}" style="width:110px;border-left:4px solid ${OC[i%OC.length]}"></td><td><input data-f="members" value="${esc(o.members.map(m=>show.winches.find(w=>w.id===m)?.name??m).join(', '))}"></td><td><button class="ghost" data-a="del" style="padding:2px 6px">✕</button></td></tr>`).join('')}
  </tbody></table></div><div class="row" style="margin-top:8px"><button class="pri" id="osave">Сохранить экраны</button></div>`:'<p class="hint">Пока нет экранов. Выделите лебёдки экрана на сцене и нажмите «⛓ Связать», или соберите все по схеме.</p>'}
  <h4>Файл шоу</h4>
  <div class="row"><button id="fmenu" class="pri">📁 Шоу: новое, открыть, сохранить…</button></div>
  <p class="hint">Каждое шоу — отдельный файл в папке Shows рядом с программой. Открытое шоу сохраняется автоматически.</p>`;
  show_state_ifaces=st.ifaces||[];$('#apoll').onclick=()=>artPoll();renderPoll();
  $('#asave').onclick=()=>saveCfg({artnet:{ip:$('#aip').value,bind:$('#abind').value,port:+$('#aport').value,fps:+$('#afps').value,enabled:$('#aen').checked}}).then(r=>r.ok&&toast('Art-Net сохранён'));
  $('#dsave').onclick=()=>saveCfg({device:{reset_time:+$('#drt').value,speed:+$('#dspd').value}}).then(r=>r.ok&&toast('Сохранено'));
  bindLib();
  const readRows=()=>$$('#ptab tbody tr').map(tr=>{const w={id:+tr.dataset.id};tr.querySelectorAll('[data-f]').forEach(i=>w[i.dataset.f]=i.type==='checkbox'?i.checked:(i.type==='number'?(i.dataset.f==='py'&&i.value===''?null:+i.value):i.value));const o=show.winches.find(x=>x.id===w.id);w.enabled=o?o.enabled:true;return o?{...o,...w}:w});   // 3D-место, высота, поправка — из лебёдки, не из таблицы
  $('#psave').onclick=()=>saveCfg({winches:readRows(),layout:{cols:+$('#pc').value}}).then(r=>r.ok&&toast('Патч сохранён'));
  $('#padd').onclick=()=>{const ws=readRows(),last=ws[ws.length-1],fx=last?fixOf(last):pfix,lc=last?fixOf(last).ch.length:0;let u=last?last.universe:0,ad=last?last.address+lc:1;if(ad+fx.ch.length-1>512){u++;ad=1}const id=Math.max(0,...ws.map(w=>w.id))+1;ws.push({id,name:String(id),fixture:fx.id,universe:u,address:ad,invert:false,min:0,max:100,home:0,enabled:true,py:patchH});saveCfg({winches:ws})};
  $$('#ptab [data-a=del]').forEach(b=>b.onclick=()=>{const id=+b.closest('tr').dataset.id;saveCfg({winches:readRows().filter(w=>w.id!==id)})});
  $('#ph').oninput=e=>{patchH=clamp(+e.target.value||12,1,60)};
  $('#pfix').onchange=e=>{patchFix=e.target.value;$('#pfdot').innerHTML=fdot(patchFix)};
  $('#pn').oninput=e=>{patchN=clamp(+e.target.value|0,1,512)};
  $('#pgen').onclick=()=>{const n=clamp(+$('#pn').value|0,1,512),fx=FX.find(f=>f.id===$('#pfix').value)||pfix,cc=fx.ch.length;patchFix=fx.id;patchN=n;
    const ws=readRows();let u=Math.max(0,+$('#pu').value|0),ad=clamp(+$('#pa').value|0,1,512),id=Math.max(0,...ws.map(w=>w.id)),first=null;
    for(let i=0;i<n;i++){if(ad+cc-1>512){u++;ad=1}id++;ws.push({id,name:String(id),fixture:fx.id,universe:u,address:ad,invert:false,min:0,max:100,home:0,enabled:true,py:patchH});first=first||u+'.'+ad;ad+=cc}
    const last=ws[ws.length-1];
    saveCfg({winches:ws,layout:{cols:+$('#pc').value}}).then(r=>r.ok&&toast(`Добавлено ${n} × ${fixLabel(fx)}: адреса ${first} … ${last.universe}.${last.address}`))};
  $('#pclr')&&($('#pclr').onclick=async()=>{if(!await ask(`Удалить из патча все лебёдки (${show.winches.length})? Связи экранов тоже уберутся.`))return;saveCfg({winches:[],objects:[]}).then(r=>r.ok&&toast('Патч очищен — добавьте лебёдки кнопкой «Патч»'))});
  $('#obuild').onclick=async()=>{const pat=$('#opat').value.split(/[^0-9]+/).map(Number).filter(n=>n>0);if(!pat.length)return toast('Укажите число лебёдок на экран, например 2 или 2,3,2',true);
    const ws=show.winches,objs=[];let i=0,k=0;while(i<ws.length){const c=pat[k%pat.length];const mem=ws.slice(i,i+c).map(w=>w.id);if(mem.length<2&&pat.length===1&&c>1)break;objs.push({id:'o'+k+Date.now().toString(36),name:($('#oname').value||'Экран')+' '+(k+1),members:mem});i+=c;k++}
    if(!await ask(`Собрать ${objs.length} экранов? Текущие связи будут заменены.`))return;saveCfg({objects:objs}).then(r=>r.ok&&toast('Экранов: '+objs.length))};
  const byName=t=>{const w=show.winches.find(w=>w.name===t)||show.winches.find(w=>String(w.id)===t);return w?w.id:null};
  if($('#osave'))$('#osave').onclick=()=>{const objs=$$('#otab tbody tr').map(tr=>{const o=show.objects[+tr.dataset.i];return{...o,name:tr.querySelector('[data-f=name]').value,members:tr.querySelector('[data-f=members]').value.split(/[,;\s]+/).filter(Boolean).map(byName).filter(x=>x!=null)}});saveCfg({objects:objs}).then(r=>r.ok&&toast('Экраны сохранены'))};
  $$('#otab [data-a=del]').forEach(b=>b.onclick=()=>{const i=+b.closest('tr').dataset.i;saveCfg({objects:show.objects.filter((_,j)=>j!==i)})});
  $('#fmenu').onclick=()=>openShows();
  el.insertAdjacentHTML('beforeend',`<div class="danger"><h4>Полный сброс</h4><p class="hint">Удаляет все лебёдки, экраны, группы, пресеты, последовательности и события таймкода. Остаются библиотека приборов и настройки Art-Net. Копия шоу до сброса сохранится в папке «Удалённые».</p><div class="row"><button id="freset" class="bad">Полный сброс…</button></div></div>`);
  $('#freset').onclick=async()=>{if(st&&st.armed)return toast('Сначала выключите моторы',true);
    if(!await ask('Полный сброс шоу «'+(st?.show||'')+'»?\nУдалятся все лебёдки ('+show.winches.length+'), экраны, группы, пресеты, последовательности и события таймкода.\nБиблиотека приборов и Art-Net останутся. Копия — в «Удалённые».'))return;
    const r=await api('/api/full_reset');if(r.ok){sel.clear();toast('Сброс выполнен. Копия: '+r.backup)}};
}

/* ---------- меню «Шоу» ---------- */
let shNew=false;
const fdate=t=>{const d=new Date(t*1000),p=n=>String(n).padStart(2,'0');return`${p(d.getDate())}.${p(d.getMonth()+1)}.${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`};
function closeShows(){$('#sdlg').hidden=true;shNew=false}
async function openShows(){$('#sdlg').hidden=false;await renderShows()}
async function renderShows(){
  let I;try{I=await (await fetch('/api/shows',{cache:'no-store'})).json()}catch(e){return toast('Нет связи с программой',true)}
  const b=$('#sbox');
  b.innerHTML=`<div class="row" style="justify-content:space-between;margin-bottom:4px"><b style="font-size:15px">Шоу: ${esc(I.current.name)}</b><button class="ghost" id="sclose">✕</button></div>
  <div class="hint" style="margin-bottom:12px;word-break:break-all">${esc(I.current.path)} · сохраняется автоматически</div>
  <div class="row"><button class="pri" id="snew">+ Новое</button><button id="sopenf">Открыть файл…</button><button id="ssave">Сохранить <kbd>Ctrl+S</kbd></button><button id="ssaveas">Сохранить как…</button><button id="sfolder" title="Открыть папку Shows">Папка</button></div>
  ${shNew?`<div class="tcbox" style="text-align:left;margin-top:6px"><div class="row"><input id="snname" placeholder="Название нового шоу" value="Новое шоу"></div>
    <label class="chk" style="margin-bottom:8px"><input type="checkbox" id="snkeep" checked> взять патч, экраны, группы и Art-Net из текущего шоу (пресеты и шоу — пустые)</label>
    <div class="row" style="justify-content:flex-end;margin:0"><button id="sncancel">Отмена</button><button class="pri" id="sncreate">Создать</button></div>
    <p class="hint" style="margin:6px 0 0">Текущее шоу «${esc(I.current.name)}» останется сохранённым — его можно открыть из списка.</p></div>`:''}
  <h4>Последние</h4>
  <div>${I.recent.filter(r=>r.exists).slice(0,6).map(r=>`<div class="sh-it${r.current?' cur':''}" data-path="${esc(r.path)}"><b>${esc(r.name)}</b>${r.current?'<span class="hint">открыто</span>':''}</div>`).join('')||'<p class="hint">Пока пусто.</p>'}</div>
  <h4>Все шоу в папке<span class="sp"></span><span class="hint" style="text-transform:none;letter-spacing:0">${I.list.length}</span></h4>
  <div>${I.list.map(f=>`<div class="sh-it${f.current?' cur':''}" data-path="${esc(f.path)}"><b>${esc(f.name)}</b><span class="hint">${f.broken?'<span class="warn">повреждён</span>':`${f.winches} лб · ${f.objects} экр · ${f.presets} пр`} · ${fdate(f.mtime)}</span><button class="ghost" data-a="ren" title="Переименовать">✎</button>${f.current?'<button class="ghost" data-a="dup" title="Сохранить копию">⧉</button>':''}${f.current?'':'<button class="ghost" data-a="del" title="Удалить (в папку «Удалённые»)">✕</button>'}</div>`).join('')}</div>
  <h4>Ещё</h4>
  <div class="row"><button id="sexport" title="Скачать файл текущего шоу">⬇ Экспорт .json</button><button id="sexample" title="10 экранов на 23 лебёдках, группы, пресеты, шоу — как в демо">Открыть пример</button><input type="file" id="sfile" accept=".json,application/json" hidden></div>`;
  const done=(r,msg)=>{if(r&&r.ok){toast(msg);closeShows()}};
  $('#sclose').onclick=closeShows;
  $('#snew').onclick=()=>{shNew=!shNew;renderShows().then(()=>{const n=$('#snname');if(n){n.focus();n.select()}})};
  if($('#sncreate')){$('#sncancel').onclick=()=>{shNew=false;renderShows()};
    const create=async()=>{const r=await api('/api/show_new',{name:$('#snname').value,keep_rig:$('#snkeep').checked});done(r,'Новое шоу: '+(r.name||''))};
    $('#sncreate').onclick=create;$('#snname').onkeydown=e=>{if(e.key==='Enter')create()}}
  $('#ssave').onclick=async()=>{const r=await api('/api/show_save');if(r.ok)toast('Сохранено: '+r.name)};
  $('#ssaveas').onclick=async()=>{const n=await askText('Сохранить текущее шоу под новым названием (откроется копия):',I.current.name+' копия');if(n===null)return;const r=await api('/api/show_saveas',{name:n});done(r,'Сохранено как «'+(r.name||'')+'»')};
  $('#sfolder').onclick=async()=>{const r=await api('/api/show_folder');if(r.ok)toast('Открыта папка Shows')};
  $('#sopenf').onclick=()=>$('#sfile').click();
  $('#sfile').onchange=async e=>{const f=e.target.files[0];if(!f)return;let d;try{d=JSON.parse(await f.text())}catch(x){return toast('Файл не читается',true)}
    const r=await api('/api/show_import',{name:f.name.replace(/\.json$/i,''),data:d});done(r,'Открыто: '+(r.name||''))};
  $('#sexport').onclick=()=>{const o={...show};delete o._fixtures;const bl=new Blob([JSON.stringify(o,null,1)],{type:'application/json'});const l=document.createElement('a');l.href=URL.createObjectURL(bl);l.download=I.current.name+'.json';l.click()};
  $('#sexample').onclick=async()=>{const r=await api('/api/example');done(r,'Открыт пример: '+(r.name||''))};
  $$('#sbox .sh-it').forEach(it=>{const path=it.dataset.path;
    it.onclick=async e=>{if(e.target.closest('button')||it.classList.contains('cur'))return;if(st&&st.armed&&!await ask('Моторы включены. При открытии другого шоу они выключатся.\nОткрыть?'))return;
      const r=await api('/api/show_open',{path});done(r,'Открыто: '+(r.name||''))};
    it.querySelectorAll('[data-a]').forEach(bt=>bt.onclick=async()=>{const a=bt.dataset.a,name=it.querySelector('b').textContent;
      if(a==='ren'){const n=await askText('Новое название шоу:',name);if(n===null||n===name)return;const r=await api('/api/show_rename',{path,name:n});if(r.ok){toast('Переименовано');renderShows()}}
      else if(a==='del'){if(!await ask('Удалить шоу «'+name+'»?\nФайл переместится в папку Shows/Удалённые.'))return;const r=await api('/api/show_delete',{path});if(r.ok){toast('Удалено');renderShows()}}
      else if(a==='dup'){const n=await askText('Название копии:',name+' копия');if(n===null)return;const r=await api('/api/show_saveas',{name:n});done(r,'Копия: '+(r.name||''))}})});
}
$('#showbtn').onclick=()=>openShows();
$('#tchdr').onclick=()=>{tab='tc';renderTabs();renderTab()};
/* ======================= ВИДЕОВЫХОД — наше фирменное окно, как в VLP и ProStage Timer =======================
   Кнопка в шапке → дисплеи (щелчок — вывести во весь экран, ещё щелчок — выключить), «Что выводить» (3D / 2D / 3D + 2D / только TC),
   камера 3D, таймкод сверху/снизу, «Картинка на экране» (Вписать / Заполнить / Растянуть / Точно), «Затемнить», «Тестовая таблица»,
   «Выключить экран · Ctrl+Shift+D». Окно выхода — та же страница с ?out=1: показывает только сцену и таймкод, управлять в нём нельзя.
   Настройки общие для обоих окон (localStorage), меняются на выходе сразу. */
const KN=window.KIN_NATIVE||null,OUTWIN=new URLSearchParams(location.search).get('out')==='1';
const OCFG0={view:'3d',cam:'q',tc:'top',fit:'fill',rect:{x:0,y:0,w:1920,h:1080},black:false,test:false};
let OCFG=(()=>{try{return{...OCFG0,...JSON.parse(localStorage.getItem('kinOut')||'{}')}}catch(e){return{...OCFG0}}})();
const OST={open:false,display:null,info:null,win:null,prev:null};let outDisps=[];
function saveOcfg(){try{localStorage.setItem('kinOut',JSON.stringify(OCFG))}catch(e){}if(OUTON)outApply()}
addEventListener('storage',e=>{if(e.key==='kinOut'){try{OCFG={...OCFG0,...JSON.parse(e.newValue||'{}')}}catch(x){}if(OUTON)outApply()}});
function outEnter(){if(OUTON)return;OUTON=true;OST.prev={vmode,yaw:cam.yaw,pitch:cam.pitch,ortho:cam.ortho,view:cam.view};document.body.classList.add('outmode');$('#outframe').hidden=false;$('#outslot').appendChild($('#views'));outApply()}
function outLeave(){if(!OUTON)return;OUTON=false;document.body.classList.remove('outmode');$('#selbar').after($('#views'));$('#outframe').hidden=true;$('#outblack').hidden=true;$('#outtest').hidden=true;
  const p=OST.prev;if(p){Object.assign(cam,{yaw:p.yaw,pitch:p.pitch,ortho:p.ortho,view:p.view,fitted:false});setMode(p.vmode)}setTimeout(fitStage,50)}
function outGeom(){const W=innerWidth,H=innerHeight,f=OCFG.fit,dpr=devicePixelRatio||1;
  if(f==='exact'){const r=OCFG.rect;return{x:r.x/dpr,y:r.y/dpr,w:Math.max(1,r.w)/dpr,h:Math.max(1,r.h)/dpr}}
  if(f==='contain'||f==='cover'){const k=f==='contain'?Math.min(W/16,H/9):Math.max(W/16,H/9),w=16*k,h=9*k;return{x:(W-w)/2,y:(H-h)/2,w,h}}return{x:0,y:0,w:W,h:H}}
function outApply(){if(!OUTON)return;const fr=$('#outframe'),g=outGeom();Object.assign(fr.style,{left:g.x+'px',top:g.y+'px',width:g.w+'px',height:g.h+'px'});
  fr.classList.toggle('tco',OCFG.view==='tc');fr.classList.toggle('tcb',OCFG.tc==='bottom');fr.classList.toggle('tcn',OCFG.tc==='none'&&OCFG.view!=='tc');
  $('#outtc').style.fontSize=(OCFG.view==='tc'?Math.min(g.w*0.14,g.h*0.42):Math.min(g.h*0.085,g.w*0.06))+'px';
  if(OCFG.view!=='tc'){const m={'3d':'3d','2d':'2d','both':'sh'}[OCFG.view]||'3d';if(vmode!==m)setMode(m);if(OCFG.view!=='2d'&&cam.view!==OCFG.cam){v3view(OCFG.cam);cam.fitted=false}}
  $('#outblack').hidden=!OCFG.black;const t=$('#outtest');t.hidden=!OCFG.test;if(OCFG.test)outTest(t,g);setTimeout(()=>{fitStage();cam.fitted=false},30)}
function outTest(c,g){const dpr=devicePixelRatio||1;Object.assign(c.style,{left:g.x+'px',top:g.y+'px',width:g.w+'px',height:g.h+'px'});c.width=Math.round(g.w*dpr);c.height=Math.round(g.h*dpr);
  const x=c.getContext('2d'),W=c.width,H=c.height;x.fillStyle='#000';x.fillRect(0,0,W,H);const cols=['#fff','#ff0','#0ff','#0f0','#f0f','#f00','#00f'];cols.forEach((k,i)=>{x.fillStyle=k;x.fillRect(i*W/7,H*0.62,W/7+1,H*0.16)});
  x.strokeStyle='#555';x.lineWidth=1;const st_=Math.max(20,Math.round(H/12));for(let i=0;i<=W;i+=st_){x.beginPath();x.moveTo(i+.5,0);x.lineTo(i+.5,H);x.stroke()}for(let j=0;j<=H;j+=st_){x.beginPath();x.moveTo(0,j+.5);x.lineTo(W,j+.5);x.stroke()}
  x.strokeStyle='#fff';x.lineWidth=Math.max(2,H/300);x.strokeRect(1,1,W-2,H-2);x.beginPath();x.arc(W/2,H/2,H*0.4,0,7);x.stroke();x.beginPath();x.moveTo(0,0);x.lineTo(W,H);x.moveTo(W,0);x.lineTo(0,H);x.stroke();
  x.fillStyle='#fff';x.font=`700 ${Math.round(H/14)}px system-ui`;x.textAlign='center';x.fillText(`${W}×${H}`,W/2,H*0.5);x.font=`${Math.round(H/30)}px system-ui`;x.fillText('Кинетика · видеовыход',W/2,H*0.56)}
addEventListener('resize',()=>{if(OUTON)outApply()});
// окно выхода: Esc — погасить; остальные клавиши не доходят до пульта (Пробел не остановит лебёдки)
addEventListener('keydown',e=>{if(!OUTWIN)return;e.stopImmediatePropagation();e.preventDefault();if(e.key==='Escape'){KN?KN.closeOutput():window.close()}},true);
// пульт: Ctrl+Shift+D — выключить выход; Esc — закрыть предпросмотр
addEventListener('keydown',e=>{if(OUTWIN)return;if((e.ctrlKey||e.metaKey)&&e.shiftKey&&(e.key==='D'||e.key==='d'||e.code==='KeyD')){e.preventDefault();outClose();toast('Видеовыход выключен (Ctrl+Shift+D)')}else if(e.key==='Escape'&&OUTON){e.preventDefault();outClose()}},true);
async function outDisplays(){if(KN){try{outDisps=await KN.displays()}catch(e){outDisps=[]}return outDisps}return null}
function outBtn(){const b=$('#outbtn');if(!b)return;const on=OST.open||(OUTON&&!OUTWIN);b.classList.toggle('live',on);$('#outlabel').textContent=!on?'Видеовыход: выкл':OUTON&&!OUTWIN?'Выход: предпросмотр':'Выход: '+(OST.info?`экран ${OST.info.index} · ${OST.info.w}×${OST.info.h}`:'окно')}
async function outOpen(d){if(d&&d.current&&!(await ask('Вывести на этот же экран?\nОкно выхода закроет программу целиком. Погасить: Ctrl+Shift+D или Esc.')))return;
  if(KN){const r=await KN.openOutput(d.id);if(!r||!r.ok)return toast((r&&r.error)||'Не удалось открыть выход',true);OST.open=true;OST.display=d.id;OST.info=d}
  OCFG.test=false;saveOcfg();outBtn();$('#outmenu').hidden=true}
function outClose(){if(KN)KN.closeOutput();if(OST.win&&!OST.win.closed)try{OST.win.close()}catch(e){}if(OUTON&&!OUTWIN)outLeave();OST.open=false;OST.display=null;OST.info=null;OST.win=null;outBtn();if(!$('#outmenu').hidden)outMenu()}
function outPreview(){$('#outmenu').hidden=true;outEnter();outBtn();toast('Предпросмотр выхода — Esc, чтобы вернуться')}
function outWindow(){const w=window.open(location.href.split('?')[0].split('#')[0]+'?out=1','KinetikaOut','popup,width=1280,height=720');if(!w)return toast('Браузер не дал открыть окно — разрешите всплывающие окна',true);OST.win=w;OST.open=true;OST.info=null;outBtn();
  clearInterval(outWindow.t);outWindow.t=setInterval(()=>{if(!OST.win||OST.win.closed){clearInterval(outWindow.t);OST.win=null;OST.open=false;outBtn()}},700)}
async function outMenu(){const m=$('#outmenu'),ds=await outDisplays();const seg=(cur,items,fn)=>`<div class="oseg">${items.map(([v,t])=>`<button data-v="${v}"${v===cur?' class="on"':''}>${t}</button>`).join('')}</div>`;
  let h='';
  if(ds){h+=`<h4>Дисплеи — подключено ${ds.length}</h4>`+ds.map(d=>{const on=OST.open&&OST.display===d.id;return`<div class="disp${on?' on':''}" data-d="${esc(d.id)}" title="${on?'Сейчас вывод сюда. Нажмите, чтобы выключить':'Вывести сюда во весь экран'}"><div class="scr">${d.index}</div><div style="flex:1;min-width:0"><div>${esc(d.label)}${d.primary?' (основной)':''}</div><div class="dim">${d.w}×${d.h}${d.scale&&d.scale!==1?' · масштаб '+Math.round(d.scale*100)+'%':''}${d.hz?' · '+Math.round(d.hz)+' Гц':''}</div>${d.current?'<div class="dim">здесь окно программы</div>':''}</div>${on?'<span class="tag">ВЫХОД</span>':''}</div>`}).join('');
    if(ds.length<2)h+=`<div class="hint">Подключите второй монитор, проектор или LED-процессор (HDMI / DP) — он сразу появится в этом списке.</div>`}
  else h+=`<h4>Дисплеи</h4><div class="hint">Вывод на второй дисплей — в программе Кинетика для Windows. Здесь можно посмотреть, как будет выглядеть выход.</div><div class="row"><button class="pri" id="oprev">Предпросмотр на этом экране</button>${typeof WC_DEMO==='undefined'?'<button class="ghost" id="owin">Открыть окно выхода</button>':''}</div>`;
  h+=`<div class="sub"><h4>Что выводить</h4>${seg(OCFG.view,[['3d','3D'],['2d','2D'],['both','3D + 2D'],['tc','Только TC']],'view')}</div>`;
  if(OCFG.view==='3d'||OCFG.view==='both')h+=`<div class="sub"><h4>Камера 3D</h4>${seg(OCFG.cam,[['q','3/4'],['f','Спереди'],['s','Сбоку'],['t','Сверху']])}</div>`;
  if(OCFG.view!=='tc')h+=`<div class="sub"><h4>Таймкод</h4>${seg(OCFG.tc,[['top','Сверху'],['bottom','Снизу'],['none','Нет']])}</div>`;
  h+=`<div class="sub"><h4>Картинка на экране</h4>${seg(OCFG.fit,[['contain','Вписать'],['cover','Заполнить'],['fill','Растянуть'],['exact','Точно']])}`;
  h+=OCFG.fit==='exact'?`<div class="exact"><label>Ширина, px<input type="number" data-r="w" value="${OCFG.rect.w}"></label><label>Высота, px<input type="number" data-r="h" value="${OCFG.rect.h}"></label><label>X<input type="number" data-r="x" value="${OCFG.rect.x}"></label><label>Y<input type="number" data-r="y" value="${OCFG.rect.y}"></label></div><div class="hint">В пикселях экрана${OST.info?` (${OST.info.w}×${OST.info.h})`:''}. Картинка встаёт точно в этот прямоугольник.</div><div class="row"><button class="ghost" id="ofull">Во весь экран</button></div>`
    :`<div class="hint">${OCFG.fit==='fill'?'Сцена на весь экран.':OCFG.fit==='contain'?'Кадр 16:9 целиком, по краям — чёрные поля.':'Кадр 16:9 на весь экран, лишнее обрезается.'}</div>`;
  h+=`</div>`;const live=OST.open||OUTON;
  h+=`<div class="row"><button class="${OCFG.black?'danger':'ghost'}" id="oblack"${live?'':' disabled'}>${OCFG.black?'■ Убрать чёрный':'■ Затемнить'}</button><button class="${OCFG.test?'danger':'ghost'}" id="otest"${live?'':' disabled'}>Тестовая таблица</button>${live?'<button class="danger" id="ooff" title="Ctrl+Shift+D — работает, даже если выход закрыл программу">Выключить экран · Ctrl+Shift+D</button>':''}</div>
   <div class="hint">На выходе — только картинка: управлять с него нельзя. Если выход закрыл программу — Ctrl+Shift+D или Esc выключит его.</div>`;
  m.innerHTML=h;
  const keys=['view','cam','tc','fit'];$$('.oseg',m).forEach((sg,i)=>{const k=sg.closest('.sub').querySelector('h4').textContent;const key={'Что выводить':'view','Камера 3D':'cam','Таймкод':'tc','Картинка на экране':'fit'}[k];
    $$('button',sg).forEach(b=>b.onclick=()=>{OCFG[key]=b.dataset.v;saveOcfg();outMenu()})});
  $$('.disp',m).forEach(el=>el.onclick=()=>{const d=ds.find(x=>x.id===el.dataset.d);(OST.open&&OST.display===d.id)?outClose():outOpen(d)});
  $$('[data-r]',m).forEach(i=>i.oninput=()=>{OCFG.rect[i.dataset.r]=Math.round(+i.value||0);if(i.dataset.r==='w'||i.dataset.r==='h')OCFG.rect[i.dataset.r]=Math.max(1,OCFG.rect[i.dataset.r]);saveOcfg()});
  $('#ofull')&&($('#ofull').onclick=()=>{const d=OST.info||ds?.find(x=>!x.current)||ds?.[0];OCFG.rect={x:0,y:0,w:d?d.w:1920,h:d?d.h:1080};saveOcfg();outMenu()});
  $('#oblack')&&($('#oblack').onclick=()=>{OCFG.black=!OCFG.black;saveOcfg();outMenu()});$('#otest')&&($('#otest').onclick=()=>{OCFG.test=!OCFG.test;saveOcfg();outMenu()});
  $('#ooff')&&($('#ooff').onclick=outClose);$('#oprev')&&($('#oprev').onclick=outPreview);$('#owin')&&($('#owin').onclick=()=>{outWindow();m.hidden=true});
  const r=$('#outbtn').getBoundingClientRect();m.style.top=(r.bottom+6)+'px';m.style.left=Math.max(8,Math.min(innerWidth-m.offsetWidth-8,r.left))+'px'}
$('#outbtn').onclick=e=>{e.stopPropagation();const m=$('#outmenu');m.hidden=!m.hidden;if(!m.hidden)outMenu()};
document.addEventListener('pointerdown',e=>{const m=$('#outmenu');if(!m.hidden&&!m.contains(e.target)&&!$('#outbtn').contains(e.target))m.hidden=true});
if(KN){KN.onOutputState(s=>{OST.open=!!s.open;OST.display=s.open?s.displayId:null;if(!s.open){OST.info=null;OCFG.test=false;saveOcfg()}outBtn();if(!$('#outmenu').hidden)outMenu()});
  KN.onDisplayEvent(ev=>{toast(ev.kind==='added'?`Подключён дисплей ${ev.label||''}`:`Отключён дисплей ${ev.label||''}`);if(!$('#outmenu').hidden)outMenu()})}
if(OUTWIN){document.title='Видеовыход — Кинетика';outEnter()}
outBtn();
$('#sdlg').onclick=e=>{if(e.target.id==='sdlg')closeShows()};

/* ---------- клавиши ---------- */
document.addEventListener('keydown',e=>{
  if((e.ctrlKey||e.metaKey)&&e.code==='KeyS'){e.preventDefault();api('/api/show_save').then(r=>r.ok&&toast('Сохранено: '+r.name));return}
  if((e.ctrlKey||e.metaKey)&&e.code==='KeyO'){e.preventDefault();openShows();return}
  if(e.key==='Escape'&&!$('#sdlg').hidden){closeShows();return}
  if(e.target.matches('input:not([type=range]):not([type=checkbox]),select,textarea'))return;
  if(tab==='lim'&&(e.code==='ArrowUp'||e.code==='ArrowDown')){e.preventDefault();if(!e.repeat)jogStart(e.code==='ArrowUp'?-1:1,e.shiftKey);return}
  if(e.code==='Space'){e.preventDefault();$('#stop').click()}
  else if(e.key==='Escape')setSel([]);
  else if((e.ctrlKey||e.metaKey)&&e.code==='KeyA'){e.preventDefault();setSel(show.winches.map(w=>w.id))}
  else if(e.code==='KeyG'&&!e.ctrlKey&&!e.metaKey)api('/api/seq/go');
  else if(e.code==='KeyT'&&tab==='tc'&&!e.ctrlKey&&!e.metaKey){$('#etc').value=fmtTC(st?.tc?.t??0,show.timecode.fps);$('#eadd').click()}
  else if(/^Digit[1-9]$/.test(e.code)&&!e.ctrlKey&&!e.metaKey){const p=show?.presets[+e.code.slice(5)-1];if(p)api('/api/preset/recall',{id:p.id})}
});
document.addEventListener('keyup',e=>{if(e.code==='ArrowUp'||e.code==='ArrowDown')jogStop()});
addEventListener('blur',()=>jogStop());

/* ---------- 1.14: обновления — фирменная кнопка «⟳ версия» (как в других программах VIDEO LAND) ----------
   Проверка: через 3 с после запуска, каждые 15 минут и при возврате в окно (не чаще раза в 2 минуты).
   Есть новая — кнопка мигает; при запуске окно «Обновить / Позже» («Позже» — до завтра).
   Обновить — только при выключенных моторах: программа скачивает установщик, ставит и запускается снова. */
let UPDI=null,updLast=0,updAsked=false,updBusy=false;
const lsG=k=>{try{return localStorage.getItem(k)}catch(e){return null}},lsS=(k,v)=>{try{localStorage.setItem(k,v)}catch(e){}};
function verUi(){const b=$('#verbtn');if(!b)return;b.classList.toggle('has-upd',!!UPDI&&!updBusy);b.classList.toggle('busy',updBusy);
  if(!updBusy)$('#verno').textContent=UI_VERSION;
  b.title=UPDI?'Доступна версия '+UPDI.ver+' — нажмите, чтобы обновить'+(UPDI.notes?'\n'+UPDI.notes:''):'Версия '+UI_VERSION+' — нажмите, чтобы проверить обновления'}
async function updFetch(){const r=await fetch('/api/update_check',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});const j=await r.json();if(!j.ok)throw new Error(j.error||'нет связи');return j.update}
async function pollUpd(force,startup){if(updBusy||(!force&&Date.now()-updLast<12e4))return;updLast=Date.now();try{UPDI=await updFetch()}catch(e){return}verUi();
  if(startup&&UPDI&&!updAsked&&!(st&&st.armed)&&lsG('winch.updLater')!==UPDI.ver+'|'+new Date().toDateString()){updAsked=true;askUpd()}}
function choose(title,text,ok,no){return new Promise(res=>{const d=$('#udlg');$('#udt').textContent=title;$('#udm').textContent=text;$('#udok').textContent=ok;$('#udno').textContent=no;$('#udno').hidden=!no;d.hidden=false;$('#udok').focus();
  const done=v=>{d.hidden=true;res(v)};$('#udok').onclick=()=>done(true);$('#udno').onclick=()=>done(false);d.onclick=e=>{if(e.target===d)done(false)};d.onkeydown=e=>{if(e.key==='Escape')done(false)}})}
async function askUpd(){const u=UPDI;if(!u)return;
  const how=u.auto?'Программа скачает установщик, установит новую версию и запустится снова. Моторы выключатся, шоу сохранится.':'Откроется страница новой версии.';
  const ok=await choose('Доступна версия '+u.ver,'У вас '+UI_VERSION+'.\n'+(u.notes?u.notes+'\n\n':'')+how,'Обновить','Позже');
  if(!ok){lsS('winch.updLater',u.ver+'|'+new Date().toDateString());return}runUpd()}
async function runUpd(){const u=UPDI;if(!u||updBusy)return;
  if(st&&st.armed){await choose('Сначала выключите моторы','Обновление ставится только при выключенных моторах — чтобы пульт не закрылся, пока лебёдки едут.','Понятно','');return}
  updBusy=true;verUi();const b=$('#verbtn');b.disabled=true;$('#verno').textContent='Скачиваю…';
  const r=await fetch('/api/update_run',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});let j;try{j=await r.json()}catch(e){j={ok:false,error:'нет ответа'}}
  if(!j.ok){updBusy=false;b.disabled=false;verUi();
    if(/скачать|urlopen|WinError|timed out|getaddrinfo|SSL/i.test(j.error||'')){const go=await choose('Не удалось скачать обновление',
      'Сервер GitHub с файлами не ответил этому компьютеру (бывает из-за провайдера, антивируса или прокси).\n\nОткройте страницу версии '+u.ver+' в браузере, скачайте Kinetika_Setup_'+u.ver+'.exe и запустите — он встанет поверх, шоу сохранятся.\n\nПодробности: '+(j.error||'').slice(0,300),'Открыть страницу','Закрыть');
      if(go)api('/api/open_url',{url:u.page})}else toast(j.error||'Ошибка обновления',true);return}
  if(j.ok&&j.installing){$('#off').innerHTML='Устанавливаю Кинетику '+esc(u.ver)+'…<br>Программа запустится сама.';$('#verno').textContent='Устанавливаю…';return}
  updBusy=false;b.disabled=false;verUi();if(j.ok&&j.opened)toast('Открыта страница версии '+u.ver)}
async function checkUpd(){updLast=Date.now();const b=$('#verbtn');b.classList.add('busy');
  try{UPDI=await updFetch()}catch(e){b.classList.remove('busy');return toast('Не удалось проверить обновления — нет интернета?',true)}
  b.classList.remove('busy');verUi();if(!UPDI)return toast('У вас последняя версия — '+UI_VERSION);askUpd()}
$('#verbtn').onclick=()=>UPDI?askUpd():checkUpd();
setInterval(()=>{if(updBusy&&st&&st.updp!=null)$('#verno').textContent=st.updp>=0?'Скачиваю… '+Math.round(st.updp*100)+'%':'Скачиваю…'},300);
setTimeout(()=>pollUpd(true,true),3000);setInterval(()=>pollUpd(true),15*60e3);addEventListener('focus',()=>pollUpd(false));
verUi();

/* ---------- 1.14: простой редактор нового прибора ----------
   Вопросами вместо таблицы ролей: позиция 8/16 бит, есть ли Safety / скорость / Reset, постоянные каналы.
   Внизу — DMX-каналы по порядку (перетаскивание или ◀ ▶). Сохраняет в тот же формат библиотеки. */
const FWT={
  es5:{maker:'EastSun',model:'ES-L32',bits:16,saf:[1,130,0],spd:[1,1,255],rst:[1,248,0,5,1],fix:[],order:['safety','pos_hi','pos_lo','speed','reset']},
  es4:{maker:'EastSun',model:'ES-L32',bits:8,saf:[1,130,0],spd:[1,1,255],rst:[1,248,0,5,1],fix:[],order:['safety','pos8','speed','reset']},
  vdf3:{maker:'VDF',model:'Kinetic H2',bits:16,saf:[0,130,0],spd:[1,255,1],brk:0,rst:[0,255,0],fix:[],mod:[1,[['Медленно',230],['Средне',153],['Быстро',77]],1,0,[252,8],0],order:['pos_hi','pos_lo','speed','mode']},
  vdf5:{maker:'VDF',model:'T5F',trv:11.28,vmx:40,hang:12,bits:16,saf:[0,130,0],spd:[1,255,1],brk:0,rst:[0,255,0],fix:[],mod:[1,[['Медленно',230],['Средне',153],['Быстро',77]],1,0,[252,8],1],tlt:[1,128,128,1,128,255,25,0],order:['pos_hi','pos_lo','speed','mode','tilt']},
  zero:{maker:'',model:'',bits:16,saf:[0,255,0],spd:[1,255,0],rst:[0,255,0],fix:[],order:['pos_hi','pos_lo','speed']},
  roll:{maker:'Gerriets',model:'RollUp',bits:0,saf:[0,255,0],spd:[1,255,0],rst:[0,255,0],fix:[],cmd:{cmd_up:[1,255,0],cmd_down:[1,255,0],cmd_p1:[1,255,0],cmd_p2:[1,255,0],cmd_p3:[1,255,0]},order:['cmd_up','cmd_down','speed','cmd_p1','cmd_p2','cmd_p3']}};
const FWCK=['cmd_up','cmd_down','cmd_p1','cmd_p2','cmd_p3'];
const fwCmd0=()=>({cmd_up:[0,255,0],cmd_down:[0,255,0],cmd_p1:[0,255,0],cmd_p2:[0,255,0],cmd_p3:[0,255,0]});
const fwCmd=()=>FW.cmd||(FW.cmd=fwCmd0());
const FWN={safety:'Safety',pos_hi:'Мотор',pos_lo:'Мотор fine',pos8:'Мотор',speed:'Скорость',reset:'Reset',cmd_up:'Подъём',cmd_down:'Спуск',cmd_p1:'Позиция 1',cmd_p2:'Позиция 2',cmd_p3:'Позиция 3',mode:'Режим движения',tilt:'Наклон',tilt2:'Наклон вправо'};
const FWC={safety:'var(--bad)',pos_hi:'var(--ac)',pos_lo:'var(--ac)',pos8:'var(--ac)',speed:'var(--ac2)',reset:'#8b9dff',fix:'#8a94a3',cmd_up:'#e0a84a',cmd_down:'#e0a84a',cmd_p1:'#d68ae0',cmd_p2:'#d68ae0',cmd_p3:'#d68ae0',cmd:'#e0a84a',mode:'#5ec8ff',tilt:'#7bd88f',tilt2:'#7bd88f'};
const fwM0=()=>[0,[['Медленно',77],['Средне',153],['Быстро',230]],1,null,null,0],fwT0=()=>[0,128,128,1,128,255,25,0];
const fwM=()=>FW.mod||(FW.mod=fwM0()),fwT=()=>FW.tlt||(FW.tlt=fwT0());
let FW=null,fwFix=0,fwDrag=null,fwDelOn=false;
const fwUse=id=>show.winches.filter(w=>w.fixture===id).length;
const b8=v=>Math.max(0,Math.min(255,Math.round(+v||0)));
// прибор из библиотеки → состояние окна; null — если не укладывается в простую схему (тогда старый подробный редактор)
function fwFrom(f){const F={trv:+f.travel||'',vmx:+f.vmax||'',hang:+f.hang||'',maker:f.maker||'',model:f.model||'',bits:16,saf:[0,130,0],spd:[0,255,0],rst:[0,248,0],fix:[],order:[],nm:{},cmd:fwCmd0(),mod:fwM0(),tlt:fwT0()},seen={};
  for(const c of f.ch){let k=c.role;
    if(k==='fixed'){k='fix'+(++fwFix);F.fix.push({k,n:c.name||'Канал',v:b8(c.val)})}
    else{if(seen[k]||!FWN[k])return null;seen[k]=1;
      if(k.startsWith('cmd_'))F.cmd[k]=[1,b8(c.on??255),b8(c.off??0)];else if(k==='mode')F.mod=[1,(c.opts||[]).map(o=>[String(o[0]),b8(o[1])]),c.def|0,c.off!=null?b8(c.off):null,c.reset!=null?[b8(c.reset),+c.hold||2]:null,c.kick?1:0];else if(k==='tilt'){const sp=F.tlt[7];F.tlt=[1,b8(c.level),b8(c.lmin),b8(c.lmax),sp?F.tlt[4]:b8(c.rmin),sp?F.tlt[5]:b8(c.rmax),+c.deg||25,sp]}else if(k==='tilt2'){F.tlt[0]=1;F.tlt[4]=b8(c.rmin);F.tlt[5]=b8(c.rmax);F.tlt[7]=1}else if(k==='safety'){F.saf=[1,b8(c.on),b8(c.off)];if(c.reset!=null)F.srst=[b8(c.reset),+c.hold||2]}else if(k==='speed'){F.spd=[1,b8(c.fast),b8(c.slow)];if(c.brake!=null)F.brk=b8(c.brake)}else if(k==='reset')F.rst=[1,b8(c.val),b8(c.idle),+c.hold||'',c.arm?1:0];
      if(c.name&&c.name!==FWN[k])F.nm[k]=c.name}
    F.order.push(k)}
  const hasCmd=FWCK.some(k=>seen[k]),hasPos=seen.pos_hi||seen.pos_lo||seen.pos8;
  if(hasCmd&&hasPos)return null;if(hasCmd)F.bits=0;else if(seen.pos_hi&&seen.pos_lo&&!seen.pos8)F.bits=16;else if(seen.pos8&&!seen.pos_hi&&!seen.pos_lo)F.bits=8;else return null;
  return F}
// mode: new | edit (свой прибор) | copy | view (встроенный, только смотреть). Возвращает false — открыт старый редактор.
function fwOpen(f,mode){mode=mode||'new';fwDelOn=false;
  if(mode==='new'){FW=JSON.parse(JSON.stringify(FWT.zero));FW.tpl='zero';FW.nm={}}
  else{const F=fwFrom(f);
    if(!F){libEdit=JSON.parse(JSON.stringify(f));if(mode==='copy'){delete libEdit.builtin;libEdit.id=null;libEdit.model+=' (копия)'}renderTab();setTimeout(()=>$('#led')?.scrollIntoView({block:'nearest',behavior:'smooth'}),30);toast('Этот прибор правится в подробном редакторе ниже');return false}
    FW=F;if(mode==='edit')FW.id=f.id;if(mode==='copy')FW.model+=' (копия)';FW.ro=mode==='view';FW.src=f}
  FW.mode=mode;$('#fw').hidden=false;fwRender();setTimeout(()=>(FW.ro?$('#fw_c'):$('#fw_md'))?.focus(),30);return true}
function fwClose(){FW=null;fwDelOn=false;$('#fw').hidden=true}
function fwKeys(){const want=new Set(FW.bits===16?['pos_hi','pos_lo']:FW.bits===8?['pos8']:[]);if(FW.bits===0)FWCK.forEach(k=>fwCmd()[k][0]&&want.add(k));if(FW.saf[0])want.add('safety');if(FW.spd[0])want.add('speed');if(FW.rst[0])want.add('reset');if(fwM()[0])want.add('mode');if(fwT()[0]){want.add('tilt');if(fwT()[7])want.add('tilt2')}FW.fix.forEach(f=>want.add(f.k));
  const o=FW.order.filter(k=>want.has(k));want.forEach(k=>o.includes(k)||o.push(k));return FW.order=o}
function fwSub(k){if(k==='mode'){const M=fwM();return M[1].map(o=>o[0].slice(0,4)+' '+o[1]).join(' · ')+(M[3]!=null?' · выкл '+M[3]:'')+(M[4]?' · reset '+M[4][0]:'')}if(k==='tilt'){const T=fwT();return T[7]?'ровно '+T[1]+' · ◀ '+T[2]+'–'+T[3]:'ровно '+T[1]+' · ◀ '+T[2]+'–'+T[3]+' · ▶ '+T[4]+'–'+T[5]}if(k==='tilt2'){const T=fwT();return'ровно '+T[1]+' · ▶ '+T[4]+'–'+T[5]}if(k==='safety')return'вкл '+FW.saf[1]+' · выкл '+FW.saf[2]+(FW.srst?' · reset '+FW.srst[0]:'');if(k==='speed')return(FW.brk!=null?'тормоз '+FW.brk+' · ':'')+'быстро '+FW.spd[1]+' · медл. '+FW.spd[2];if(k==='reset')return'сброс '+FW.rst[1];if(k==='pos_hi')return'грубо';if(k==='pos_lo')return'точно';if(k==='pos8')return'8 бит';if(k.startsWith('cmd_'))return'вкл '+fwCmd()[k][1]+' · выкл '+fwCmd()[k][2];const f=FW.fix.find(x=>x.k===k);return f?'всегда '+f.v:''}
function fwName(k){if(FW.nm&&FW.nm[k])return FW.nm[k];if(FWN[k])return FWN[k];const f=FW.fix.find(x=>x.k===k);return f?(f.n||'Канал'):k}
function fwMode(){return fwKeys().length+'CH · '+(FW.bits?FW.bits+' бит':'команды')}
function fwStrip(){const ks=fwKeys();$('#fw_n').textContent=ks.length+' '+(ks.length%10===1&&ks.length%100!==11?'канал':ks.length%10>=2&&ks.length%10<=4&&(ks.length%100<10||ks.length%100>=20)?'канала':'каналов');$('#fw_mstr').textContent=fwMode();
  $('#fwstrip').innerHTML=ks.map((k,i)=>`<div class="fwc" draggable="${FW.ro?'false':'true'}" data-k="${esc(k)}" style="--c:${FWC[k]||FWC.fix}"><i>DMX ${i+1}</i><span>${esc(fwName(k))}</span><small>${esc(fwSub(k))}</small><nav><button class="ghost" data-mv="-1" title="Левее"${i?'':' disabled'}>◀</button><button class="ghost" data-mv="1" title="Правее"${i<ks.length-1?'':' disabled'}>▶</button></nav></div>`).join('');
  $$('#fwstrip .fwc').forEach(c=>{const k=c.dataset.k;
    c.querySelectorAll('[data-mv]').forEach(b=>b.onclick=()=>{const o=FW.order,i=o.indexOf(k),j=i+ +b.dataset.mv;if(j<0||j>=o.length)return;[o[i],o[j]]=[o[j],o[i]];fwStrip()});
    c.ondragstart=e=>{fwDrag=k;c.classList.add('drag');try{e.dataTransfer.setData('text/plain',k)}catch(_){}};c.ondragend=()=>{fwDrag=null;c.classList.remove('drag')};
    c.ondragover=e=>{e.preventDefault();c.classList.add('over')};c.ondragleave=()=>c.classList.remove('over');
    c.ondrop=e=>{e.preventDefault();c.classList.remove('over');if(!fwDrag||fwDrag===k)return;const o=FW.order;o.splice(o.indexOf(fwDrag),1);o.splice(o.indexOf(k),0,fwDrag);fwStrip()}})}
function fwRender(){const F=FW,num=(id,v)=>`<input class="num" type="number" min="0" max="255" id="${id}" value="${v}">`,
  card=(key,title,on,body,hint)=>`<div class="fwk${on?'':' off'}" style="--c:${FWC[key]}"><h5>${on===null?esc(title):`<label><input type="checkbox" id="fw_${key}"${on?' checked':''}> ${esc(title)}</label>`}</h5>${body}${hint?`<p class="hint">${hint}</p>`:''}</div>`;
  $('#fwbox').innerHTML=`<div class="fwh"><b id="fwt">${F.mode==='new'?'Новый прибор':F.mode==='copy'?'Копия прибора':F.ro?'Встроенный прибор — только просмотр':'Изменить прибор'}</b><button class="ghost" id="fw_x" title="Закрыть">✕</button></div>
  ${F.mode!=='new'?'':`<div class="fwq">Начать с: ${[['es5','EastSun ES-L32 · 5 кан.'],['es4','EastSun ES-L32 · 4 кан.'],['vdf3','VDF Kinetic H2 · 4 кан.'],['vdf5','VDF T5F · 5 кан.'],['roll','Gerriets RollUp · команды'],['zero','С нуля']].map(([k,n])=>`<button data-t="${k}"${F.tpl===k?' class="pri"':''}>${n}</button>`).join('')}</div>`}
  ${F.mode==='edit'&&fwUse(F.id)?`<p class="hint" style="margin:0">Прибор стоит у ${fwUse(F.id)} лебёдок в патче — изменения применятся к ним сразу.</p>`:''}
  <fieldset class="fwfs"${F.ro?' disabled':''}>
  <div class="fwr"><label class="f">Производитель<input id="fw_mk" value="${esc(F.maker)}" placeholder="например, EastSun"></label><label class="f">Модель<input id="fw_md" value="${esc(F.model)}" placeholder="например, ES-L32"></label></div>
  ${F.bits?`<div class="fwpass${+F.vmx>0?'':' empty'}"><div class="fwpt">Скорость по паспорту</div>
   <div class="fwpv"><input class="num" type="number" min="0" step="${F.vmu==='m'?0.01:1}" id="fw_vmx" value="${+F.vmx>0?(F.vmu==='m'?+(F.vmx/100).toFixed(3):F.vmx):''}" placeholder="—"><div class="seg" id="fw_vmu"><button data-u="cm"${F.vmu!=='m'?' class="on"':''}>см/с</button><button data-u="m"${F.vmu==='m'?' class="on"':''}>м/с</button></div></div>
   <div class="hint" id="fw_vmxh">${+F.vmx>0?`= ${F.vmx} см/с при «Скорость ↕» 100% · 1 м за ${(100/F.vmx).toFixed(1)} с`:'Максимальная скорость подъёма из паспорта лебёдки. По ней 2D и 3D показывают, как лебёдка реально едет, считаются время в Программаторе и эффекты. Пусто — расчётов не будет.'}</div></div>`:''}
  <div class="fwg">
  ${card('pos_hi','Позиция мотора',null,`<div class="seg"><button data-b="16"${F.bits===16?' class="on"':''}>16 бит · 2 канала</button><button data-b="8"${F.bits===8?' class="on"':''}>8 бит · 1 канал</button><button data-b="0"${F.bits===0?' class="on"':''}>Нет — только команды</button></div>${F.bits?`<div class="v" style="margin-top:6px"><span>Ход троса <input class="num" type="number" min="0" max="100" step="0.1" id="fw_trv" value="${F.trv||''}" placeholder="общий"> м</span><span class="hint" id="fw_trvh">${F.trv?'1 м ≈ DMX '+(256/F.trv).toFixed(1)+' (грубо)':'пусто — «Ход лебёдки» из «⚙ Размеры»'}</span></div>
    <div class="v"><span>Висит на высоте <input class="num" type="number" min="0" max="100" step="0.5" id="fw_hang" value="${F.hang||''}" placeholder="общая"> м</span><span class="hint">от пола, в 3D</span></div>`:''}`,F.bits?'16 бит — плавнее: канал «грубо» и канал «точно» (fine). Смотрите режим в инструкции лебёдки.':'Прибор без канала позиции — едет по командам (как рулонный подъём RollUp): пульт держит значение команды, пока она действует.')}
  ${F.bits?'':card('cmd','Команды',null,'<div class="fwcr fwch"><span></span><span>вкл</span><span>выкл</span></div>'+FWCK.map(k=>{const c=fwCmd()[k];return`<div class="fwcr"><label><input type="checkbox" data-ck="${k}"${c[0]?' checked':''}> ${FWN[k]}</label>${c[0]?`<input class="num" type="number" min="0" max="255" data-con="${k}" value="${c[1]}" title="Значение, пока команда действует"><input class="num" type="number" min="0" max="255" data-coff="${k}" value="${c[2]}" title="Значение без команды">`:'<i></i><i></i>'}</div>`}).join(''),'Отметьте команды, для которых у прибора есть свой DMX-канал. У Gerriets RollUp: вкл 255, выкл 0; позиции 1–3 записываются на самом блоке RollUp.')}
  ${card('safety','Safety — включение мотора',F.saf[0],`<div class="v"><span>Вкл ${num('fw_s1',F.saf[1])}</span><span>Выкл ${num('fw_s2',F.saf[2])}</span></div><div class="v"><span><label><input type="checkbox" id="fw_sr"${F.srst?' checked':''}> Reset здесь же</label></span>${F.srst?`<span>${num('fw_srv',F.srst[0])}</span><span>держать <input class="num" type="number" min="0.5" max="30" step="0.5" id="fw_srh" value="${F.srst[1]}"> с</span>`:''}</div>`,'У EastSun: вкл 130, выкл 0. У VDF с наклоном: вкл 153 (77 / 153 / 230 — медленно / средне / быстро), выкл 0, Reset 252 на 8 с.')}
  ${card('speed','Скорость',F.spd[0],`<div class="v"><span>Быстро ${num('fw_v1',F.spd[1])}</span><span>Медленно ${num('fw_v2',F.spd[2])}</span></div><div class="v"><span><label><input type="checkbox" id="fw_brk"${F.brk!=null?' checked':''}> Тормоз здесь же</label></span>${F.brk!=null?'<span>'+num('fw_bv',F.brk)+'</span>':''}</div>`,'У EastSun наоборот: 1 — быстро, 255 — медленно. У VDF: 0 — тормоз, пока моторы выключены; 1 — медленно, 255 — быстро.')}
  ${card('reset','Reset — сброс мотора',F.rst[0],`<div class="v"><span>Сброс ${num('fw_r1',F.rst[1])}</span><span>В покое ${num('fw_r2',F.rst[2])}</span></div><div class="v"><span>Держать, с <input class="num" type="number" id="fw_r3" min="0.2" max="30" step="0.5" value="${F.rst[3]??''}" placeholder="${show.device.reset_time}" style="width:62px"></span><span><label title="Многие лебёдки (EastSun) принимают сброс только при включённом моторе"><input type="checkbox" id="fw_r4"${F.rst[4]?' checked':''}> включить мотор на время сброса</label></span></div>`,'У EastSun: сброс 248, держать 5 с, с включённым мотором.')}
  ${(M=>card('mode','Режим движения',M[0],`<div class="fwcr fwch fwmr"><span>по умолч.</span><span>название</span><span>DMX</span><span></span></div>${M[1].map((o,i)=>`<div class="fwcr fwmr"><input type="radio" name="fw_mdef" data-mdef="${i}"${M[2]===i?' checked':''}><input data-mn="${i}" value="${esc(o[0])}"><input class="num" type="number" min="0" max="255" data-mval="${i}" value="${o[1]}"><button class="ghost" data-mdel="${i}" title="Убрать"${M[1].length>1?'':' disabled'}>✕</button></div>`).join('')}
    <div class="row" style="margin:4px 0">${M[1].length<6?'<button id="fw_madd">+ Вариант</button>':''}</div>
    <div class="v"><span><label><input type="checkbox" id="fw_moffc"${M[3]!=null?' checked':''}> При выкл. моторах</label></span>${M[3]!=null?`<span>${num('fw_moff',M[3])}</span>`:'<span class="hint">держится выбранный</span>'}</div>
    <div class="v"><span><label><input type="checkbox" id="fw_mr"${M[4]?' checked':''}> Reset здесь же</label></span>${M[4]?`<span>${num('fw_mrv',M[4][0])}</span><span>держать <input class="num" type="number" min="0.5" max="30" step="0.5" id="fw_mrh" value="${M[4][1]}"> с</span>`:''}</div>
    <div class="v"><span><label title="Лебёдка берёт скорость только при изменении этого канала (VDF T5F): при каждом новом наклоне значение на 0,3 с сдвигается на 1–2, режим не меняется"><input type="checkbox" id="fw_mkick"${M[5]?' checked':''}> Подталкивать при наклоне</label></span><span class="hint">для T5F</span></div>`,
    'Варианты переключаются в Программаторе и пишутся в пресеты. VDF T5F: медленно 230 / средне 153 / быстро 77, при выкл. моторах 0 (тормоз), Reset 252 на 8 с. VDF Kinetic H2 — так же, как T5F.'))(fwM())}
  ${(T=>card('tilt','Наклон',T[0],`<div class="v"><span><label><input type="radio" name="fw_tsp" data-tsp="0"${T[7]?'':' checked'}> Один канал</label></span><span><label><input type="radio" name="fw_tsp" data-tsp="1"${T[7]?' checked':''}> Два: влево и вправо</label></span></div>
    <div class="v"><span>Ровно ${num('fw_t0',T[1])}</span><span>Угол на 100% <input class="num" type="number" min="1" max="90" id="fw_tdeg" value="${T[6]}">°</span></div>
    <div class="v"><span>◀ Влево от ${num('fw_t1',T[2])}</span><span>до ${num('fw_t2',T[3])}</span></div><div class="v"><span>▶ Вправо от ${num('fw_t3',T[4])}</span><span>до ${num('fw_t4',T[5])}</span></div>`,
    'Наклон −100…+100 % в Программаторе переводится в эти диапазоны. VDF T5F 5CH: один канал, ровно 128, влево до 1, вправо до 255 (25°). T5F 6CH: два канала — CH5 влево 1–255, CH6 вправо 1–255 (40°). Угол — для картинки в 2D/3D.'))(fwT())}
  ${card('fix','Постоянные каналы',null,`${F.fix.map(f=>`<div class="fwfix" data-k="${esc(f.k)}"><input data-n value="${esc(f.n)}" placeholder="Название"><input class="num" data-v type="number" min="0" max="255" value="${f.v}"><button class="ghost" data-del title="Убрать">✕</button></div>`).join('')}<div class="row" style="margin:0"><button id="fw_fadd">+ Постоянный канал</button></div>`,'Канал, где всегда одно значение — например, выбор режима.')}
  </div>
  <div class="fwsh">DMX-каналы по порядку — <b id="fw_n"></b>, от стартового адреса лебёдки. Перетащите карточку или нажмите ◀ ▶, чтобы поменять порядок как в инструкции.</div>
  <div class="fwstrip" id="fwstrip"></div></fieldset>
  <div id="fwdel"></div>
  <div class="fwf">${F.mode==='edit'?'<button class="bad" id="fw_del">Удалить прибор</button>':''}<span class="fwsh">Режим: <b id="fw_mstr"></b></span><span class="sp"></span>
  ${F.ro?'<button id="fw_c">Закрыть</button><button class="pri" id="fw_cp">Сделать копию для своих значений</button>':`<button id="fw_c">Отмена</button><button class="pri" id="fw_ok">${F.mode==='edit'?'Сохранить':'Создать прибор'}</button>`}</div>`;
  fwStrip();
  $('#fw_x').onclick=$('#fw_c').onclick=fwClose;
  $$('#fwbox [data-t]').forEach(b=>b.onclick=()=>{FW=JSON.parse(JSON.stringify(FWT[b.dataset.t]));FW.tpl=b.dataset.t;FW.nm=FW.tpl==='vdf5'?{pos_hi:'Подъём',pos_lo:'Подъём fine',speed:'Тормоз и скорость',mode:'Скорость и Reset'}:FW.tpl==='vdf3'?{pos_hi:'Подъём',pos_lo:'Подъём fine',speed:'Тормоз и скорость',mode:'Скорость и Reset'}:{};FW.mode='new';fwRender()});
  $('#fw_mk').oninput=e=>F.maker=e.target.value;$('#fw_md').oninput=e=>F.model=e.target.value;
  $$('#fwbox [data-b]').forEach(b=>b.onclick=()=>{const nb=+b.dataset.b;if(nb===F.bits)return;const o=F.order,pk=['pos_hi','pos_lo','pos8',...FWCK];
    let i=o.findIndex(k=>pk.includes(k));if(i<0)i=0;F.order=o.filter(k=>!pk.includes(k));
    if(nb===0&&!FWCK.some(k=>fwCmd()[k][0]))['cmd_up','cmd_down'].forEach(k=>fwCmd()[k][0]=1);
    F.order.splice(Math.min(i,F.order.length),0,...(nb===16?['pos_hi','pos_lo']:nb===8?['pos8']:FWCK.filter(k=>fwCmd()[k][0])));
    F.bits=nb;fwRender()});
  $$('#fwbox [data-ck]').forEach(x=>x.onchange=()=>{fwCmd()[x.dataset.ck][0]=x.checked?1:0;fwRender()});
  $$('#fwbox [data-con]').forEach(x=>x.oninput=()=>{fwCmd()[x.dataset.con][1]=b8(x.value);fwStrip()});
  $$('#fwbox [data-coff]').forEach(x=>x.oninput=()=>{fwCmd()[x.dataset.coff][2]=b8(x.value);fwStrip()});
  [['safety','saf'],['speed','spd'],['reset','rst']].forEach(([k,a])=>{$('#fw_'+k).onchange=e=>{F[a][0]=e.target.checked?1:0;fwRender()}});
  [['fw_s1','saf',1],['fw_s2','saf',2],['fw_v1','spd',1],['fw_v2','spd',2],['fw_r1','rst',1],['fw_r2','rst',2]].forEach(([id,a,i])=>{$('#'+id).oninput=e=>{F[a][i]=b8(e.target.value);fwStrip()}});
  if($('#fw_r3')){$('#fw_r3').oninput=e=>{F.rst[3]=e.target.value===''?'':Math.max(0.2,Math.min(30,+e.target.value||0))};$('#fw_r4').onchange=e=>{F.rst[4]=e.target.checked?1:0}}
  $('#fw_sr')&&($('#fw_sr').onchange=e=>{F.srst=e.target.checked?[252,8]:null;fwRender()});
  $('#fw_brk')&&($('#fw_brk').onchange=e=>{F.brk=e.target.checked?0:null;fwRender()});
  $('#fw_srv')&&($('#fw_srv').oninput=e=>{F.srst[0]=b8(e.target.value);fwStrip()});
  $('#fw_srh')&&($('#fw_srh').oninput=e=>{F.srst[1]=Math.max(0.5,Math.min(30,+e.target.value||2))});
  $('#fw_bv')&&($('#fw_bv').oninput=e=>{F.brk=b8(e.target.value);fwStrip()});
  $('#fw_mode')&&($('#fw_mode').onchange=e=>{fwM()[0]=e.target.checked?1:0;fwRender()});
  $('#fw_tilt')&&($('#fw_tilt').onchange=e=>{fwT()[0]=e.target.checked?1:0;fwRender()});
  $$('#fwbox [data-mdef]').forEach(x=>x.onchange=()=>{fwM()[2]=+x.dataset.mdef;fwStrip()});
  $$('#fwbox [data-mn]').forEach(x=>x.oninput=()=>{fwM()[1][+x.dataset.mn][0]=x.value.slice(0,16);fwStrip()});
  $$('#fwbox [data-mval]').forEach(x=>x.oninput=()=>{fwM()[1][+x.dataset.mval][1]=b8(x.value);fwStrip()});
  $$('#fwbox [data-mdel]').forEach(x=>x.onclick=()=>{const M=fwM();M[1].splice(+x.dataset.mdel,1);M[2]=Math.min(M[2],M[1].length-1);fwRender()});
  $('#fw_madd')&&($('#fw_madd').onclick=()=>{fwM()[1].push(['Режим '+(fwM()[1].length+1),0]);fwRender()});
  $('#fw_moffc')&&($('#fw_moffc').onchange=e=>{fwM()[3]=e.target.checked?0:null;fwRender()});
  $('#fw_moff')&&($('#fw_moff').oninput=e=>{fwM()[3]=b8(e.target.value);fwStrip()});
  $('#fw_mr')&&($('#fw_mr').onchange=e=>{fwM()[4]=e.target.checked?[255,8]:null;fwRender()});
  $('#fw_mrv')&&($('#fw_mrv').oninput=e=>{fwM()[4][0]=b8(e.target.value);fwStrip()});
  $('#fw_hang')&&($('#fw_hang').oninput=e=>{F.hang=+e.target.value||''});
  $('#fw_vmx')&&($('#fw_vmx').oninput=e=>{const v=+e.target.value;F.vmx=v>0?+(F.vmu==='m'?v*100:v).toFixed(1):'';const h=$('#fw_vmxh');if(h)h.textContent=F.vmx?`= ${F.vmx} см/с при «Скорость ↕» 100% · 1 м за ${(100/F.vmx).toFixed(1)} с`:'Пусто — расчётов не будет.';e.target.closest('.fwpass').classList.toggle('empty',!F.vmx)});
  $$('#fw_vmu button').forEach(b=>b.onclick=()=>{F.vmu=b.dataset.u;$$('#fw_vmu button').forEach(x=>x.classList.toggle('on',x===b));const i=$('#fw_vmx');i.step=F.vmu==='m'?0.01:1;i.value=+F.vmx>0?(F.vmu==='m'?+(F.vmx/100).toFixed(3):F.vmx):''});
  $('#fw_trv')&&($('#fw_trv').oninput=e=>{F.trv=+e.target.value||'';$('#fw_trvh').textContent=F.trv?'1 м ≈ DMX '+(256/F.trv).toFixed(1)+' (грубо)':'пусто — «Ход лебёдки» из «⚙ Размеры»'});
  $('#fw_mkick')&&($('#fw_mkick').onchange=e=>{fwM()[5]=e.target.checked?1:0});
  $('#fw_mrh')&&($('#fw_mrh').oninput=e=>{fwM()[4][1]=Math.max(0.5,Math.min(30,+e.target.value||2))});
  [['fw_t0',1],['fw_t1',2],['fw_t2',3],['fw_t3',4],['fw_t4',5]].forEach(([id,i])=>{$('#'+id)&&($('#'+id).oninput=e=>{fwT()[i]=b8(e.target.value);fwStrip()})});
  $$('#fwbox [data-tsp]').forEach(x=>x.onchange=()=>{const T=fwT();T[7]=+x.dataset.tsp;if(T[7]){T[1]=0;T[2]=1;T[3]=255;T[4]=1;T[5]=255;T[6]=40}else{T[1]=128;T[2]=128;T[3]=1;T[4]=128;T[5]=255;T[6]=25}fwRender()});
  $('#fw_tdeg')&&($('#fw_tdeg').oninput=e=>{fwT()[6]=Math.max(1,Math.min(90,+e.target.value||30))});
  $('#fw_fadd').onclick=()=>{F.fix.push({k:'fix'+(++fwFix),n:'Режим',v:0});fwRender()};
  $$('#fwbox .fwfix').forEach(r=>{const f=F.fix.find(x=>x.k===r.dataset.k);r.querySelector('[data-n]').oninput=e=>{f.n=e.target.value;fwStrip()};r.querySelector('[data-v]').oninput=e=>{f.v=b8(e.target.value);fwStrip()};
    r.querySelector('[data-del]').onclick=()=>{F.fix=F.fix.filter(x=>x!==f);fwRender()}});
  if($('#fw_ok'))$('#fw_ok').onclick=fwSave;
  if($('#fw_cp'))$('#fw_cp').onclick=()=>fwOpen(F.src,'copy');
  if($('#fw_del'))$('#fw_del').onclick=()=>fwDel(F.src);
  if(fwDelOn)fwDelPanel(F.src);
  $('#fw').onkeydown=e=>{if(e.key==='Escape')fwClose()}}
function fwSave(){const F=FW;if(!F.maker.trim()&&!F.model.trim()){toast('Впишите производителя или модель',true);$('#fw_md').focus();return}
  if(F.bits===0&&!FWCK.some(k=>fwCmd()[k][0])){toast('Отметьте хотя бы одну команду',true);return}
  const ch=fwKeys().map(k=>k==='mode'?(M=>({name:fwName(k),role:'mode',opts:M[1].map(o=>[o[0]||'Режим',o[1]]),def:M[2],...(M[3]!=null?{off:M[3]}:{}),...(M[4]?{reset:M[4][0],hold:M[4][1]}:{}),...(M[5]?{kick:true}:{})}))(fwM()):k==='tilt'?(T=>({name:fwName(k),role:'tilt',level:T[1],lmin:T[2],lmax:T[3],rmin:T[7]?T[1]:T[4],rmax:T[7]?T[1]:T[5],deg:T[6]}))(fwT())
    :k==='tilt2'?(T=>({name:fwName(k),role:'tilt2',level:T[1],lmin:T[1],lmax:T[1],rmin:T[4],rmax:T[5],deg:T[6]}))(fwT()):k.startsWith('cmd_')?{name:fwName(k),role:k,on:fwCmd()[k][1],off:fwCmd()[k][2]}:k==='safety'?{name:fwName(k),role:'safety',on:F.saf[1],off:F.saf[2],...(F.srst?{reset:F.srst[0],hold:F.srst[1]}:{})}:k==='speed'?{name:fwName(k),role:'speed',fast:F.spd[1],slow:F.spd[2],...(F.brk!=null?{brake:F.brk}:{})}:k==='reset'?{name:fwName(k),role:'reset',val:F.rst[1],idle:F.rst[2],...(+F.rst[3]>0?{hold:+F.rst[3]}:{}),...(F.rst[4]?{arm:true}:{})}
    :FWN[k]?{name:fwName(k),role:k}:(f=>({name:f.n||'Канал',role:'fixed',val:f.v}))(F.fix.find(x=>x.k===k)));
  const f={id:F.id||'u'+Date.now().toString(36),maker:F.maker.trim(),model:F.model.trim(),mode:fwMode(),ch,...(+F.trv>0&&F.bits?{travel:+F.trv}:{}),...(+F.vmx>0&&F.bits?{vmax:+F.vmx}:{}),...(+F.hang>0&&F.bits?{hang:+F.hang}:{})};
  const lib=F.id?show.library.map(x=>x.id===F.id?f:x):[...show.library,f],n=F.id?fwUse(F.id):0,moved=n&&F.src&&F.src.ch.length!==ch.length;
  saveCfg({library:lib}).then(r=>{if(!r.ok)return;fwClose();
    toast(F.id?'Прибор «'+fixLabel(f)+'» сохранён'+(moved?' — число каналов изменилось, проверьте адреса в патче':''):'Прибор «'+fixLabel(f)+'» создан — выберите его в патче',!!moved)})}
// удаление: свободный — с подтверждением; стоящий в патче — с заменой у этих лебёдок на другой прибор
async function fwDel(f){const n=fwUse(f.id);
  if(!n){if(!await ask('Удалить прибор «'+fixLabel(f)+'»?\nВ патче он не используется.'))return;
    return saveCfg({library:show.library.filter(x=>x.id!==f.id)}).then(r=>{if(r.ok){fwClose();libEdit=null;toast('Прибор удалён')}})}
  if(!FW||FW.src!==f){if(!fwOpen(f,'edit')){FW=null;libEdit=null;fwOpenBare(f)}}
  fwDelOn=true;fwDelPanel(f)}
function fwOpenBare(f){FW={...JSON.parse(JSON.stringify(FWT.zero)),mode:'del',src:f,nm:{}};$('#fw').hidden=false;$('#fwbox').innerHTML=`<div class="fwh"><b>Удалить прибор «${esc(fixLabel(f))}»</b><button class="ghost" id="fw_x">✕</button></div><div id="fwdel"></div>`;$('#fw_x').onclick=fwClose}
function fwDelPanel(f){const n=fwUse(f.id),others=fixtures().filter(x=>x.id!==f.id),box=$('#fwdel');if(!box)return;
  box.innerHTML=`<div class="danger" style="margin:0"><h4>Удалить «${esc(fixLabel(f))}»</h4><p class="hint">Прибор стоит у ${n} лебёдок. Выберите, на какой прибор их перевести — остальные настройки лебёдок (адрес, пределы, Home) останутся.</p>
  <div class="row"><span class="t">Заменить на</span><select id="fw_rep" style="flex:1">${others.map(x=>`<option value="${x.id}">${esc(fixLabel(x))} · ${x.ch.length} кан.</option>`).join('')}</select></div>
  <div class="row" style="justify-content:flex-end"><button id="fw_dno">Отмена</button><button class="bad" id="fw_dyes">Заменить и удалить</button></div></div>`;
  box.scrollIntoView({block:'nearest'});
  $('#fw_dno').onclick=()=>{fwDelOn=false;if(FW&&FW.mode==='del')fwClose();else box.innerHTML=''};
  $('#fw_dyes').onclick=()=>{const rid=$('#fw_rep').value,r=fixtures().find(x=>x.id===rid);if(!r)return;
    const ws=show.winches.map(w=>w.fixture===f.id?{...w,fixture:rid}:w),moved=r.ch.length!==f.ch.length;
    saveCfg({winches:ws,library:show.library.filter(x=>x.id!==f.id)}).then(x=>{if(!x.ok)return;fwDelOn=false;fwClose();libEdit=null;
      toast('Прибор удалён, '+n+' лебёдок переведены на «'+fixLabel(r)+'»'+(moved?' — другое число каналов, проверьте адреса в патче':''),moved)})}}

poll();
</script></body></html>'''

if __name__ == '__main__':
    main()
