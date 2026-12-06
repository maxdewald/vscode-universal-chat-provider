# /// script
# requires-python = ">=3.10"
# dependencies = ["pillow>=11", "numpy>=2"]
# ///
"""Turns the raw VS Code screencast from generate-showcase.mjs into media/showcase.avif.

Adds the backdrop, window chrome, camera zooms, and captions, and streams the frames to
ffmpeg, which encodes them as an animated AVIF (AV1).
"""

import json
import math
import subprocess
import sys
from bisect import bisect_right
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

FONT = '/System/Library/Fonts/SFNS.ttf'

BACKDROP_SCALE = 2
WINDOW_MARGIN = 40
WINDOW_RADIUS = 14
CAMERA_PADDING = 72
MAX_ZOOM = 1.4
CAMERA_SECONDS = 0.7
# Camera moves smaller than this are skipped, so the frame doesn't twitch between nearby targets.
MIN_CAMERA_ZOOM_CHANGE = 0.12
MIN_CAMERA_PAN = 80
MAX_STATIC_SECONDS = 1.6
END_HOLD_SECONDS = 1.0
LOOP_FADE_SECONDS = 0.4
CAPTION_OUT_SECONDS = 0.16
CAPTION_IN_SECONDS = 0.3
AV1_CRF = 30

ACCENT = (156, 192, 255)
TEXT = (244, 247, 255)


def font(size, weight):
    result = ImageFont.truetype(FONT, size)
    values = []
    for axis in result.get_variation_axes():
        value = {b'Weight': weight, b'Optical Size': size}.get(axis['name'], axis['default'])
        values.append(clamp(value, axis['minimum'], axis['maximum']))
    result.set_variation_by_axes(values)
    return result


def ease(p):
    return 4 * p ** 3 if p < 0.5 else 1 - (-2 * p + 2) ** 3 / 2


def ease_out(p):
    return 1 - (1 - p) ** 3


def clamp(value, low, high):
    return min(max(value, low), high)


def rounded_mask(size, box, radius, supersample=3):
    width, height = size
    canvas = Image.new('L', (width * supersample, height * supersample), 0)
    x0, y0, x1, y1 = (value * supersample for value in box)
    ImageDraw.Draw(canvas).rounded_rectangle((x0, y0, x1 - 1, y1 - 1), radius * supersample, fill=255)
    return canvas.resize(size, Image.LANCZOS)


class Composer:
    def __init__(self, job):
        self.job = job
        self.width, self.height = job['size']['width'], job['size']['height']
        self.fps = job['fps']
        self.output_size = (job['outputSize']['width'], job['outputSize']['height'])
        viewport = job['viewport']
        self.window_scale = min((self.width - 2 * WINDOW_MARGIN) / viewport['width'], (self.height - 2 * WINDOW_MARGIN) / viewport['height'])
        self.window = (
            (self.width - viewport['width'] * self.window_scale) / 2,
            (self.height - viewport['height'] * self.window_scale) / 2,
            viewport['width'] * self.window_scale,
            viewport['height'] * self.window_scale,
        )
        self.frames_dir = Path(job['framesDir'])
        self.records = job['records']
        self.timeline = sorted(job['timeline'], key=lambda event: event['time'])
        self.build_clock()
        self.build_camera()
        self.captions = [event for event in self.timeline if event['type'] == 'caption']
        self.caption_times = [self.warp(event['time']) for event in self.captions]
        self.backdrop = self.render_backdrop()
        self.chrome = self.render_chrome()
        self.cards = [self.render_card(event) for event in self.captions]
        self.mask_cache = {}
        self.source_cache = (None, None)
        self.view_cache = (None, None)

    def build_clock(self):
        self.capture_times = [record['timestamp'] for record in self.records]
        speeds = [(event['time'], event['factor']) for event in self.timeline if event['type'] == 'speed']
        self.speed_times = [time for time, _ in speeds]
        self.speed_factors = [factor for _, factor in speeds]
        self.scene_times = [0.0]
        for current, following in zip(self.capture_times, self.capture_times[1:]):
            self.scene_times.append(self.scene_times[-1] + min((following - current) / self.speed_at(current), MAX_STATIC_SECONDS))
        self.scene_duration = self.scene_times[-1] + END_HOLD_SECONDS

    def speed_at(self, time):
        index = bisect_right(self.speed_times, time) - 1
        return self.speed_factors[index] if index >= 0 else 1

    def warp(self, time):
        index = max(0, bisect_right(self.capture_times, time) - 1)
        elapsed = max(time - self.capture_times[index], 0) / self.speed_at(self.capture_times[index])
        return self.scene_times[index] + min(elapsed, MAX_STATIC_SECONDS)

    def build_camera(self):
        self.camera_segments = []
        for event in (event for event in self.timeline if event['type'] == 'camera'):
            start = self.warp(event['time'])
            origin, target = self.camera_at(start), self.camera_target(event.get('rect'))
            last = self.camera_segments[-1][2] if self.camera_segments else origin
            zoom_change = abs(math.log(target[2]) - math.log(last[2]))
            pan = math.hypot(target[0] - last[0], target[1] - last[1])
            if zoom_change < MIN_CAMERA_ZOOM_CHANGE and pan < MIN_CAMERA_PAN:
                continue
            self.camera_segments.append((start, origin, target))

    def camera_target(self, rect):
        if rect is None:
            return (self.width / 2, self.height / 2, 1.0)
        wx, wy, _, _ = self.window
        x = wx + rect['x'] * self.window_scale - CAMERA_PADDING
        y = wy + rect['y'] * self.window_scale - CAMERA_PADDING
        width = rect['width'] * self.window_scale + 2 * CAMERA_PADDING
        height = rect['height'] * self.window_scale + 2 * CAMERA_PADDING
        zoom = clamp(min(self.width / width, self.height / height), 1.0, MAX_ZOOM)
        view_width, view_height = self.width / zoom, self.height / zoom
        return (
            clamp(x + width / 2, view_width / 2, self.width - view_width / 2),
            clamp(y + height / 2, view_height / 2, self.height - view_height / 2),
            zoom,
        )

    def camera_at(self, time):
        state = (self.width / 2, self.height / 2, 1.0)
        for start, origin, target in self.camera_segments:
            if time < start:
                break
            p = ease(min(1.0, (time - start) / CAMERA_SECONDS))
            state = (
                origin[0] + (target[0] - origin[0]) * p,
                origin[1] + (target[1] - origin[1]) * p,
                math.exp(math.log(origin[2]) + (math.log(target[2]) - math.log(origin[2])) * p),
            )
        return state

    def render_backdrop(self):
        width, height = self.width * BACKDROP_SCALE, self.height * BACKDROP_SCALE
        ys, xs = np.mgrid[0:height, 0:width].astype(np.float32)
        u, v = xs / width, ys / height
        diagonal = np.clip((u + v) / 2, 0, 1)[..., None]
        image = np.array((10, 16, 36), np.float32) * (1 - diagonal) + np.array((5, 8, 18), np.float32) * diagonal
        distance = np.sqrt(((u - 0.18) * width / height) ** 2 + (v - 0.10) ** 2) / 0.62
        glow = (np.clip(1 - distance, 0, 1) ** 2 * 0.35)[..., None]
        image = image * (1 - glow) + np.array((29, 66, 150), np.float32) * glow
        image += np.random.default_rng(7).uniform(-0.6, 0.6, image.shape).astype(np.float32)
        backdrop = Image.fromarray(np.clip(image, 0, 255).astype(np.uint8), 'RGB')

        x, y, window_width, window_height = (value * BACKDROP_SCALE for value in self.window)
        shadow = Image.new('L', backdrop.size, 0)
        ImageDraw.Draw(shadow).rounded_rectangle((x, y + 28, x + window_width, y + window_height + 28), WINDOW_RADIUS * BACKDROP_SCALE, fill=int(255 * 0.45))
        backdrop.paste((0, 0, 0), (0, 0), shadow.filter(ImageFilter.GaussianBlur(60)))
        return backdrop

    def render_chrome(self):
        scale = BACKDROP_SCALE
        chrome = Image.new('RGBA', (self.width * scale, self.height * scale), (0, 0, 0, 0))
        draw = ImageDraw.Draw(chrome)
        x, y, window_width, window_height = (value * scale for value in self.window)
        draw.rounded_rectangle((x, y, x + window_width - 1, y + window_height - 1), WINDOW_RADIUS * scale, outline=(255, 255, 255, 24), width=2)
        title_center = y + 16 * self.window_scale * scale
        for index, (fill, edge) in enumerate([((255, 95, 87), (226, 70, 63)), ((254, 188, 46), (215, 154, 32)), ((40, 200, 64), (30, 165, 50))]):
            cx = x + (20 + index * 20) * self.window_scale * scale
            r = 6 * self.window_scale * scale
            draw.ellipse((cx - r, title_center - r, cx + r, title_center + r), fill=fill, outline=edge, width=1)
        return chrome

    def render_card(self, event):
        title_font = font(20, 590)
        padding_x, padding_y = 18, 12
        probe = ImageDraw.Draw(Image.new('RGBA', (1, 1)))
        width = int(max(probe.textlength(event['title'], font=title_font), 260) + 2 * padding_x)
        height = padding_y + 24 + 10 + 2 + padding_y
        card = Image.new('RGBA', (width, height), (0, 0, 0, 0))
        draw = ImageDraw.Draw(card)
        draw.rounded_rectangle((0, 0, width - 1, height - 1), 12, fill=(10, 15, 34, 205), outline=(255, 255, 255, 30), width=1)
        draw.text((padding_x, padding_y - 2), event['title'], font=title_font, fill=TEXT + (255,))
        y, gap = padding_y + 24 + 10, 4
        segment = (width - 2 * padding_x - gap * (event['total'] - 1)) / event['total']
        for index in range(event['total']):
            x0 = padding_x + index * (segment + gap)
            fill = ACCENT + (255,) if index < event['step'] else (255, 255, 255, 34)
            draw.rounded_rectangle((x0, y, x0 + segment, y + 2), 1, fill=fill)
        return card, rounded_mask((width, height), (0, 0, width, height), 12)

    def source(self, index):
        cached_index, cached = self.source_cache
        if cached_index != index:
            cached = Image.open(self.frames_dir / self.records[index]['filename']).convert('RGB')
            self.source_cache = (index, cached)
        return cached

    def view(self, camera):
        key = tuple(round(value, 3) for value in camera)
        cached_key, cached = self.view_cache
        if cached_key == key:
            return cached
        cx, cy, zoom = camera
        view_width, view_height = self.width / zoom, self.height / zoom
        x0 = clamp(cx - view_width / 2, 0, self.width - view_width)
        y0 = clamp(cy - view_height / 2, 0, self.height - view_height)
        box = tuple(value * BACKDROP_SCALE for value in (x0, y0, x0 + view_width, y0 + view_height))
        backdrop = self.backdrop.resize((self.width, self.height), Image.LANCZOS, box=box)
        chrome = self.chrome.resize((self.width, self.height), Image.LANCZOS, box=box)
        wx, wy, ww, wh = self.window
        placement = ((wx - x0) * zoom, (wy - y0) * zoom, ww * zoom, wh * zoom)
        result = (backdrop, chrome, placement, zoom)
        self.view_cache = (key, result)
        return result

    def scene(self, time):
        index = clamp(bisect_right(self.scene_times, time) - 1, 0, len(self.records) - 1)
        camera = self.camera_at(time)
        backdrop, chrome, (ox, oy, ow, oh), zoom = self.view(camera)
        frame = backdrop.copy()
        x0, y0 = max(0, math.floor(ox)), max(0, math.floor(oy))
        x1, y1 = min(self.width, math.ceil(ox + ow)), min(self.height, math.ceil(oy + oh))
        source = self.source(index)
        box = (
            clamp((x0 - ox) / ow * source.width, 0, source.width),
            clamp((y0 - oy) / oh * source.height, 0, source.height),
            clamp((x1 - ox) / ow * source.width, 0, source.width),
            clamp((y1 - oy) / oh * source.height, 0, source.height),
        )
        window = source.resize((x1 - x0, y1 - y0), Image.LANCZOS, box=box)
        mask_key = (x1 - x0, y1 - y0, round(ox - x0, 2), round(oy - y0, 2), round(ow, 2), round(oh, 2))
        if mask_key not in self.mask_cache:
            self.mask_cache = {mask_key: rounded_mask((x1 - x0, y1 - y0), (ox - x0, oy - y0, ox - x0 + ow, oy - y0 + oh), WINDOW_RADIUS * zoom)}
        frame.paste(window, (x0, y0), self.mask_cache[mask_key])
        frame.paste(chrome, (0, 0), chrome)
        self.draw_caption(frame, time)
        return frame

    def caption_state(self, time):
        index = bisect_right(self.caption_times, time) - 1
        if index < 0:
            return None
        since = time - self.caption_times[index]
        if since < CAPTION_OUT_SECONDS:
            return (index - 1, 1 - since / CAPTION_OUT_SECONDS) if index > 0 else None
        p = min(1.0, (since - CAPTION_OUT_SECONDS) / CAPTION_IN_SECONDS)
        remaining = self.scene_duration - LOOP_FADE_SECONDS - time
        return (index, ease_out(p) * clamp(remaining / CAPTION_OUT_SECONDS, 0, 1))

    def draw_caption(self, frame, time):
        state = self.caption_state(time)
        if state is None or state[1] <= 0:
            return
        index, opacity = state
        card, mask = self.cards[index]
        wx, wy, _, wh = self.window
        x = int(wx + (self.window[2] - card.width) / 2)
        y = int(wy + wh - 32 * self.window_scale - 22 - card.height + (1 - opacity) * 10)
        margin = 24
        region = frame.crop((x - margin, y - margin, x + card.width + margin, y + card.height + margin)).filter(ImageFilter.GaussianBlur(18))
        glass = region.crop((margin, margin, margin + card.width, margin + card.height)).convert('RGBA')
        glass.alpha_composite(card)
        frame.paste(glass.convert('RGB'), (x, y), mask.point(lambda value: int(value * opacity)))

    def render(self, time):
        frame = self.scene(min(time, self.scene_duration))
        # Crossfading into the first frame hides the cut when the README loops the video.
        fade_start = self.scene_duration - LOOP_FADE_SECONDS
        if time > fade_start:
            return Image.blend(frame, self.first_frame, ease((time - fade_start) / LOOP_FADE_SECONDS))
        return frame

    def encode(self, output):
        self.first_frame = self.scene(0)
        total = self.scene_duration
        count = math.ceil(total * self.fps)
        width, height = self.output_size
        temporary = Path(f'{output}.tmp.avif')
        encoder = subprocess.Popen([
            'ffmpeg', '-nostdin', '-y', '-hide_banner', '-loglevel', 'error',
            '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{width}x{height}', '-r', str(self.fps), '-i', '-',
            '-vf', 'format=yuv420p', '-c:v', 'libsvtav1', '-preset', '4', '-crf', str(AV1_CRF), '-g', str(self.fps * 10),
            '-svtav1-params', 'tune=0:enable-overlays=1', '-f', 'avif', str(temporary),
        ], stdin=subprocess.PIPE)
        for index in range(count):
            frame = self.render(index / self.fps)
            if frame.size != self.output_size:
                frame = frame.resize(self.output_size, Image.LANCZOS)
            encoder.stdin.write(frame.convert('RGB').tobytes())
            if index % 300 == 0:
                print(f'  {index / self.fps:.0f}s / {total:.0f}s', flush=True)
        encoder.stdin.close()
        if encoder.wait() != 0:
            raise SystemExit('ffmpeg failed to encode the showcase')
        temporary.replace(output)
        print(f'Encoded {count} frames ({total:.1f}s at {self.fps} fps) to {output}')

def main():
    job = json.loads(Path(sys.argv[1]).read_text())
    Composer(job).encode(job['output'])


if __name__ == '__main__':
    main()
