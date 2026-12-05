"""Verify historical workbook imports and comparison choices in isolated browser profiles."""
import argparse
import json
from playwright.sync_api import sync_playwright


OLD = "hainan_trade_desk_v11"
NEW = "hainan_trade_desk_v16"


def order(name, base):
    return {
        "id": name, "product": "阀门测试件", "sale": "140000", "quantity": "100",
        "materials": [], "checks": {}, "tasks": [], "options": {}, "history": [],
        "route": {"baseLabel": base, "baseDuty": "1234", "useRates": False,
                  "hLogistics": "8765", "baseLogistics": "4321"}
    }


def state(o):
    return json.dumps({"version": "1.1", "active": o["id"], "orders": [o]}, ensure_ascii=False)


def stored_route(page):
    return page.evaluate("""key => {
        const saved=JSON.parse(localStorage.getItem(key));
        return saved.orders.find(o=>o.id===saved.active).route;
    }""", NEW)


def import_backup(page, url, version, specimen):
    page.goto(url + "#orders")
    payload = json.dumps({"format": "hainan-trade-workbook", "version": version, "order": specimen})
    page.locator("#orderFile").set_input_files({
        "name": "legacy.json", "mimeType": "application/json", "buffer": payload.encode()
    })
    page.locator("#okImport").click()
    page.locator('a[href="#routes"]').first.click()
    page.locator("#liveRoutes").wait_for()


def check(browser, url):
    for version, label, mode in [("1.2","原上海工厂","mainland"), ("1.5","海南现行待遇","island")]:
        page = browser.new_page()
        import_backup(page, url, version, order("old-" + version, label))
        assert stored_route(page)["compareMode"] == mode
        assert page.locator(f'input[name=routeCompare][value={mode}]').is_checked()
        assert page.locator('[data-bind="route.hLogistics"]').input_value() == "8765"
        other = "mainland" if mode == "island" else "island"
        page.locator(f'input[name=routeCompare][value={other}]').check()
        page.locator(f'input[name=routeCompare][value={mode}]').check()
        assert page.locator('[data-bind="route.baseLogistics"]').input_value() == "4321"
        assert stored_route(page)["baseDuty"] == "1234"
        page.close()

    page = browser.new_page()
    fresh = order("unclassified", "")
    fresh["route"]["compareMode"] = ""
    import_backup(page, url, "1.6", fresh)
    assert page.locator('input[name=routeCompare]:checked').count() == 0
    page.locator('input[name=routeCompare][value=mainland]').check()
    route = stored_route(page)
    assert (route["hLogistics"], route["baseDuty"], route["useRates"]) == ("8765","1234",False)
    page.close()

    page = browser.new_page()
    old_state = state(order("quota-failed", "内地工厂"))
    # Keep the source value, then emulate a browser that can read but cannot allocate more storage.
    page.add_init_script(f"""(() => {{
        localStorage.setItem({json.dumps(OLD)},{json.dumps(old_state)});
        Storage.prototype.setItem = function() {{throw new DOMException('test','QuotaExceededError');}};
    }})()""")
    page.goto(url + "#routes")
    assert page.locator('[data-bind="route.hLogistics"]').input_value() == "8765"
    assert page.evaluate("(k)=>localStorage.getItem(k)", OLD) == old_state
    assert page.evaluate("(k)=>localStorage.getItem(k)", NEW) is None
    page.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--url",default="http://127.0.0.1:18766/")
    args = parser.parse_args()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome",headless=True)
        check(browser,args.url.rstrip("/") + "/")
        browser.close()
    print("PASS: v1.2/v1.5 workbooks, mode snapshots, unnamed first choice and storage quota isolation.")
