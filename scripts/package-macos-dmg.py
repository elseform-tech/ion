"""Build the Finder installer around the already-signed Tauri app."""
import html
from pathlib import Path
import subprocess
import sys
import tempfile

import dmgbuild
from PIL import Image, ImageDraw, ImageFont


def product_name(app_name):
    return app_name[0].upper() + app_name[1:]


def render_guide(path, app_name, scale):
    canvas = Image.new("RGB", (640 * scale, 428 * scale), "#10131b")
    draw = ImageDraw.Draw(canvas)

    def label(x, y, value, size, color, bold=False):
        font = ImageFont.truetype("/System/Library/Fonts/HelveticaNeue.ttc", size * scale, index=int(bold))
        draw.text((x * scale, y * scale), value, fill=color, font=font, anchor="lt")

    def box(bounds, fill, outline):
        draw.rounded_rectangle(tuple(point * scale for point in bounds), 13 * scale, fill=fill, outline=outline, width=scale)

    label(32, 24, f"Install {product_name(app_name)}", 25, "#f2f4ff", bold=True)
    label(32, 55, f"Drag {product_name(app_name)} to Applications, then open it from there.", 14, "#c8cddd")
    box((32, 82, 608, 196), "#787d8e", "#8d94a8")
    draw.line([(x * scale, y * scale) for x, y in ((183, 125), (258, 125), (250, 117))], fill="#f3f5ff", width=2 * scale)
    draw.line([(258 * scale, 125 * scale), (250 * scale, 133 * scale)], fill="#f3f5ff", width=2 * scale)

    box((32, 216, 608, 375), "#181d2b", "#363d54")
    label(52, 236, "If macOS blocks the first launch", 19, "#f2f4ff", bold=True)
    label(52, 267, "System Settings, then Privacy & Security", 16, "#cbd2ff", bold=True)
    label(52, 294, f"Scroll to Security, then click Open Anyway next to {app_name}.", 14, "#f2f4ff")
    label(52, 318, "Confirm to open the app. Follow any macOS authentication prompt.", 14, "#c8cddd")
    label(52, 344, "Open Ion on macOS has the full steps.", 13, "#c8cddd")
    canvas.save(path)


def write_help(path, app_name, signed):
    name = html.escape(app_name)
    signing_notice = "" if signed else "<p>This build is ad hoc signed and has not been notarized.</p>"
    document = f"""<!doctype html>
<html lang="en"><meta charset="utf-8">
<title>Open Ion on macOS</title>
<body style="font-family:Helvetica Neue,sans-serif;font-size:15px">
<h1>Open Ion on macOS</h1>
{signing_notice}
<h2>Install {name}</h2>
<ol>
<li>Drag <strong>{name}</strong> to <strong>Applications</strong>.</li>
<li>Open <strong>{name}</strong> from Applications.</li>
</ol>
<h2>If macOS blocks the first launch</h2>
<p>If you trust this copy of {name}, you can approve it in System Settings.</p>
<ol>
<li>Dismiss the alert and open <strong>System Settings → Privacy &amp; Security</strong>.</li>
<li>Scroll to <strong>Security</strong>. Next to the message about <strong>{name}</strong>, click <strong>Open Anyway</strong>.</li>
<li>Confirm that you want to open {name}. Use Touch ID or your Mac password if macOS asks.</li>
</ol>
<p><a href="https://support.apple.com/en-us/102445">Apple’s guide to opening downloaded apps</a></p>
</body></html>"""
    subprocess.run(
        ["textutil", "-convert", "rtf", "-format", "html", "-stdin", "-output", str(path)],
        input=document, encoding="utf-8", check=True,
    )


def build_dmg(app, output, signed):
    with tempfile.TemporaryDirectory(prefix="ion-dmg-guide-") as directory:
        work = Path(directory)
        help_file = work / "Open Ion on macOS.rtf"
        background = work / "installation.png"
        write_help(help_file, app.stem, signed)
        render_guide(background, app.stem, 1)
        render_guide(work / "installation@2x.png", app.stem, 2)
        icon = Path(__file__).resolve().parents[1] / "apps/desktop/src-tauri/icons/icon.icns"
        settings = {
            "files": [str(app), str(help_file)],
            "symlinks": {"Applications": "/Applications"},
            "icon": str(icon),
            "background": str(background),
            "format": "UDZO",
            "filesystem": "HFS+",
            "window_rect": ((150, 150), (640, 428)),
            "icon_size": 58,
            "text_size": 13,
            "icon_locations": {app.name: (124, 125), "Applications": (325, 125), help_file.name: (516, 125)},
            "show_icon_preview": False,
        }
        dmgbuild.build_dmg(str(output), f"Install {product_name(app.stem)}", settings=settings)

        # Verify the generated installer before the caller includes it in release checksums.
        mount = work / "mounted"
        subprocess.run(["hdiutil", "attach", "-readonly", "-nobrowse", "-mountpoint", str(mount), str(output)], check=True)
        try:
            if (
                (mount / help_file.name).read_bytes() != help_file.read_bytes()
                or (mount / "Applications").readlink() != Path("/Applications")
                or not (mount / ".DS_Store").is_file()
                or not (mount / ".background.tiff").is_file()
            ):
                raise ValueError(f"{output.name} is missing the installer guide, help file or shortcut.")
            subprocess.run(["codesign", "--verify", "--deep", "--strict", str(mount / app.name)], check=True)
        finally:
            subprocess.run(["hdiutil", "detach", str(mount)], check=True)


if __name__ == "__main__":
    app, output, signed = sys.argv[1:]
    build_dmg(Path(app).resolve(), Path(output).resolve(), signed == "1")
