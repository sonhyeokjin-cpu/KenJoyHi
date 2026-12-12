"""Run against an isolated WaveLab server at 127.0.0.1:9840 without a DB."""
import os
from pathlib import Path

import numpy as np
import rasterio
from playwright.sync_api import sync_playwright


def run(tmp_path):
    src = tmp_path / "slope.tif"
    with rasterio.open(src, "w", driver="GTiff", width=120, height=100,
                       count=1, crs="EPSG:32652", dtype="float32",
                       transform=rasterio.transform.from_origin(390000, 4158000, 30, 30)) as dst:
        dst.write(np.tile(np.linspace(100, 300, 120, dtype="float32"), (100, 1)), 1)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM"),
                                     args=["--enable-unsafe-swiftshader"])
        page = browser.new_page(viewport={"width": 1380, "height": 840})
        page.set_default_timeout(15000)
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.goto("http://127.0.0.1:9840")
        page.evaluate("document.querySelector('#flight-replay-open').click()")
        page.locator("#wr-planner").click()
        get = page.frame_locator('iframe[title="Flight Planner"]').locator
        get("#model option").first.wait_for(state="attached")
        get("#file").set_input_files(src)
        get("#name").filter(has_text=src.name).wait_for()
        assert get("#unit").input_value() == "ft"
        top = get("#top")
        for x, y, alt in [(240, 170, 10), (410, 270, 2000), (300, 300, 1500)]:
            top.click(position={"x": x, "y": y})
            get("#alt").fill(str(alt))
            if alt == 10:
                assert "지형고도 이하" in get("#warn").inner_text()
            get("#form .primary").click()
        get("#unit").select_option("m")
        assert "609.6 m" in get("#list").inner_text()
        rect = top.bounding_box()

        def drag(a, b):
            page.mouse.move(rect["x"] + a[0], rect["y"] + a[1])
            page.mouse.down()
            page.mouse.move(rect["x"] + b[0], rect["y"] + b[1], steps=4)
            page.mouse.up()

        drag((240, 170), (410, 270))
        first = get("#list button").first
        assert "609.6 m" in first.inner_text()
        get("#undo").click()
        assert "3.0 m" in first.inner_text()
        top.click(position={"x": 240, "y": 170})
        get("#alt").fill("550")
        get("#form .primary").click()
        get("#generate").click()
        old = get("#stats").inner_text()
        # The fitted route includes 25% padding around the bounding box.
        width, height = rect["width"], rect["height"]
        scale = min(width / 170, height / 130) / 1.25
        xy = (width / 2 - 85 * scale, height / 2 - 65 * scale)
        drag(xy, (340, 190))
        assert old != get("#stats").inner_text()
        with page.expect_download() as download:
            get("#export").click()
        target = tmp_path / "flight.html"
        download.value.save_as(target)
        page.context.set_offline(True)
        page.goto(target.as_uri())
        page.locator("#end").click()
        assert "457.2 m" in page.locator("#current").inner_text()
        page.locator("#start").click()
        assert "550.0 m" in page.locator("#current").inner_text()
        assert not errors, errors
        browser.close()


if __name__ == "__main__":
    from tempfile import TemporaryDirectory
    with TemporaryDirectory() as tmp:
        run(Path(tmp))
    print("Flight Planner editing and offline export OK")
