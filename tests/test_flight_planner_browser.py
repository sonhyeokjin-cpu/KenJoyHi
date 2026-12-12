"""Run against an isolated WaveLab server at 127.0.0.1:9840 without a DB."""
import os
import json
import re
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
        page.on("dialog", lambda dialog: dialog.accept())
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
        def check_focus(view):
            view.dblclick(position={"x": 240, "y": 170})
            page.wait_for_timeout(450)
            assert not get("#editor").is_visible()
            assert view.evaluate("""el => {
              const c=el.querySelectorAll('canvas')[1];
              const rgba=c.getContext('2d').getImageData(c.width/2-12,c.height/2-12,24,24).data;
              let black=0;
              for(let i=0;i<rgba.length;i+=4)
                if(rgba[i]+rgba[i+1]+rgba[i+2]===0 && rgba[i+3]===255)black++;
              return black>180;
            }""")

        top.click(position={"x": 240, "y": 170})
        get("#ground").click()
        get("#form .primary").click()
        check_focus(top)
        get("#undo").click()
        get("#fit").click()
        for x, y, alt in [(240, 170, 10), (410, 270, 2000), (300, 300, 1500)]:
            top.click(position={"x": x, "y": y})
            if alt == 10:
                get("#ground").click()
                assert 320 < float(get("#alt").input_value()) < 990
                assert "지형고도 이하" in get("#warn").inner_text()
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
        for value, label in [("7500", "Finish"), ("2500", "Begin")]:
            get("#position").fill(value)
            get("#addAt").click()
            get("#missionText").fill(label)
            get("#missionForm .primary").click()
        assert "Begin" in get("#missions button").first.inner_text()
        # Freehand outline followed by a marker and a polygon.
        rect = top.bounding_box()
        get('[data-tool="caution"]').click()
        for i, (x, y) in enumerate([(230, 190), (270, 145), (300, 175), (282, 204), (260, 212)]):
            page.mouse.move(rect["x"] + x, rect["y"] + y)
            if i == 0:
                page.mouse.down()
        page.mouse.up()
        get("#caption").fill("Test area")
        get("#tint").fill("#225588")
        get("#markForm .primary").click()
        get('[data-tool="pin"]').click()
        top.click(position={"x": 310, "y": 222})
        get("#caption").fill("A </script> & B")
        get("#markForm .primary").click()
        get('[data-tool="avoid"]').click()
        for x, y in [(310, 185), (378, 166), (355, 200)]:
            top.click(position={"x": x, "y": y})
        get("#finish").click()
        get("#markForm .primary").click()
        get('[data-tool="airspace"]').click()
        for x, y in [(145, 200), (210, 170), (225, 276)]:
            top.click(position={"x": x, "y": y})
        get("#finish").click()
        assert not get("#filled").is_checked()
        get("#caption").fill("Airspace A")
        get("#markForm .primary").click()
        get("#marks").select_option("2")
        get("#removeMark").click()
        assert get("#marks option").count() == 4
        get("#undo").click()
        assert get("#marks option").count() == 5
        with page.expect_download() as download:
            get("#mapExport").click()
        annotated = tmp_path / "map.html"
        download.value.save_as(annotated)
        raw = annotated.read_text(encoding="utf-8")
        payload = json.loads(re.search(r'<script id="payload" type="application/json">(.*?)</script>', raw)[1])
        assert "missions" not in payload and "bends" not in payload
        assert "model" not in payload and "points" not in payload
        airspace = payload["annotations"][3]
        assert airspace["kind"] == "airspace" and airspace["color"] == "#000000"
        assert not airspace.get("filled")
        assert payload["annotations"][0]["color"] == "#225588"
        assert payload["annotations"][1]["label"] == "A </script> & B"
        with page.expect_download() as download:
            get("#export").click()
        target = tmp_path / "flight.html"
        download.value.save_as(target)
        get("#file").set_input_files(annotated)
        get("#count").filter(has_text="00").wait_for()
        assert get("#marks option").count() == 5
        get("#file").set_input_files(target)
        get("#count").filter(has_text="03").wait_for()
        assert get("#unit").input_value() == "m"
        assert get("#model").input_value() == "imported"
        assert get("#marks option").count() == 5
        assert "Finish" in get("#missions button").last.inner_text()
        page.context.set_offline(True)
        page.goto(annotated.as_uri())
        page.locator("#message").filter(has_text="구역과 핀").wait_for()
        page.locator("#showAirspace").uncheck()
        assert page.locator("#showPin").is_checked()
        assert not page.locator("#scrub").is_visible()
        page.goto(target.as_uri())
        page.locator("#missions button").first.wait_for()
        assert not page.locator("#showWP").is_checked()
        assert not page.locator("#list").is_visible()
        assert "Begin" in page.locator("#missions button").first.inner_text()
        page.locator("#showWP").check()
        assert page.locator("#list").is_visible()
        page.locator("#showMission").uncheck()
        assert not page.locator("#missions").is_visible()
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
