"""Independent Decimal checks for the two export negotiation routes.

--self-test runs without the application or Node.  Default mode also checks
export-quote.js and replays its proposed prepayment rates in evaluate().
"""
import argparse
import hashlib
import json
import random
import re
import subprocess
import sys
from collections import Counter
from decimal import Decimal as D, ROUND_FLOOR, ROUND_HALF_UP, localcontext
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
SEED = 27027
CENT = D("0.01")
HALF_CENT = D("0.005")
ZERO = D(0)
KEYS = ("cap", "cut", "extra", "other", "required", "minRate", "fullGap")
F = dict(currency="USD", fx="7.10", qty="100", unit="件", price="120", goods="70000",
         common="2000", target="15", deadline="20", feeA="3000", daysA="22", feeB="5000",
         daysB="17", deposit="30")
T = dict(currency="EUR", fx="7.80", qty="600", unit="只", price="20", goods="72000",
         common="2400", target="12", deadline="16", feeA="4200", daysA="14", scopeA="partial",
         feeB="6900", daysB="16", scopeB="full", deposit="20", funds="60000")


def number(raw, key, places=2, *, positive=False):
    value = raw.get(key, "").strip().replace("，", ",")
    if len(value) > 24 or not re.fullmatch(r"(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)(?:\.[0-9]+)?", value):
        return None
    whole, _, fraction = value.replace(",", "").partition(".")
    if len(whole) > 12 or len(fraction) > places:
        return None
    amount = D(value.replace(",", ""))
    return None if positive and not amount else amount


def sale(raw):
    currency = raw.get("currency", "").strip() or "CNY"
    if currency not in ("CNY", "USD", "EUR", "GBP", "JPY", "HKD"):
        return None
    qty = number(raw, "qty", 3, positive=True)
    price = number(raw, "price", positive=True)
    fx = D(1) if currency == "CNY" else number(raw, "fx", 6, positive=True)
    if None in (qty, price, fx):
        return None
    return qty * price * fx


def money(value):
    return None if value is None else format(value, ".2f")


def received(revenue, percent):
    return (revenue * percent / 100).quantize(CENT, rounding=ROUND_HALF_UP)


def minimum_rate(revenue, required):
    # Search the allowed 0.01 percentage point grid using rounded cash receipts.
    if received(revenue, 100) < required:
        return None
    lo, hi = 0, 10000
    while lo < hi:
        mid = (lo + hi) // 2
        if received(revenue, mid * CENT) >= required:
            hi = mid
        else:
            lo = mid + 1
    return lo * CENT


def expected(raw, side):
    result = dict.fromkeys(KEYS)
    revenue = sale(raw)
    goods, common, fee = (number(raw, k) for k in ("goods", "common", "fee" + side))
    if raw.get("scope" + side, "").strip() not in ("", "full") or None in (revenue, goods, common, fee):
        return result
    fixed = goods + common
    cost = fixed + fee
    target = number(raw, "target")
    if target is not None and target < 100:
        cap = (revenue * (1 - target / 100)).quantize(CENT, rounding=ROUND_FLOOR)
        result.update(cap=money(cap), cut=money(max(ZERO, cost - cap)),
                      extra=money(cap - fixed) if cap >= fixed else None,
                      other=money(max(ZERO, fixed - cap)))
    funds = number(raw, "funds")
    if funds is not None:
        required = max(ZERO, cost - funds)
        result.update(required=money(required), minRate=money(minimum_rate(revenue, required)),
                      fullGap=money(max(ZERO, required - received(revenue, 100))))
    return result


def examples():
    funded = dict(F, funds="60000")
    yield "F", F
    yield "F 资金六万", funded
    yield "T 到港", T
    yield "T 补齐", dict(T, scopeA="full", feeA="7600", daysA="17")
    yield "T 预付改为25%", dict(T, deposit="25")
    yield "只谈另付费仍不足", dict(F, price="100", funds="0")
    yield "拟付100%不改变最低比例", dict(funded, deposit="100")
    yield "目标未填", dict(funded, target="")
    yield "未填预付", dict(funded, deposit="")
    yield "预付填错", dict(funded, deposit="101")
    yield "原金额分组", dict(funded, goods="70,000", common="2，000", feeB="5,000.00", funds="60,000")
    yield "到仓天数缺失", dict(funded, daysA="", daysB="", deadline="")
    yield "零目标零成本", dict(qty="1", price="1", goods="0", common="0", feeA="0", target="0", funds="0")
    yield "仅有费用无目标无资金", dict(F, target="", funds="")
    yield "收入尾数不能先取分", dict(funded, price="124.27")
    yield "B 低一美分", dict(funded, price="127.58")
    yield "B 刚够", dict(funded, price="127.59")
    yield "自有资金覆盖至分", dict(funded, funds="76999.99")
    yield "恰好不用预付", dict(funded, funds="77000")
    yield "上限恰等于共同支出", dict(funded, goods="70420")
    yield "共同支出超上限一分", dict(funded, goods="70420.01")
    yield "明确人民币忽略旧汇率", dict(funded, currency="CNY", fx="invalid")
    yield "十二位整数和最高精度", dict(funded, qty="999999999999.999", price="999999999999.99",
                                     fx="999999999999.999999", target="99.99", funds="0")
    for key in ("qty", "price", "goods", "fx", "common", "feeA", "feeB", "funds", "target"):
        yield "缺 " + key, {k: v for k, v in funded.items() if k != key}
    for key, bad in (("qty", "0"), ("qty", "0.0001"), ("fx", "0"), ("fx", "1.0000001"),
                     ("currency", "CAD"), ("price", "0"), ("price", "1.001"), ("goods", "-1"),
                     ("goods", "0,11"), ("common", "1e3"), ("feeA", "-0.1"), ("feeB", "12.001"),
                     ("scopeA", "unknown"), ("scopeB", "partial"), ("scopeA", "port"),
                     ("target", "100"), ("target", "0.001"), ("funds", "-1"), ("daysB", "x")):
        yield "错误 " + key + "=" + bad, dict(funded, **{key: bad})
    tiny = dict(currency="USD", price="10", qty="0.001", goods="0", common="0", feeA="0.01",
                feeB="0", target="0", funds="0")
    for fx in ("0.499999", "0.500000", "0.500001", "0.999999", "1.000000"):
        yield "整批半分 " + fx, dict(tiny, fx=fx)
    for fx in ("49.999999", "50.000000", "50.000001"):
        yield "预付半分 " + fx, dict(tiny, qty="1", price="1", fx=fx)


def randomized():
    rng = random.Random(SEED)
    for i in range(4096):
        currency = rng.choice(("USD", "JPY", "CNY", "EUR", "GBP", "HKD"))
        raw = dict(currency=currency, qty=str(D(rng.randint(1, 2_000_000)) / 1000),
                   price=money(D(rng.randint(1, 200_000)) / 100),
                   fx="1" if currency == "CNY" else str(D(rng.randint(1, 9_999_999)) / 1_000_000),
                   target=money(D(rng.randrange(10000)) / 100), deposit=str(rng.randrange(101)))
        revenue = sale(raw)
        unit = max(1, int(revenue * 100))
        base = rng.randrange(unit + 1)
        total = base + rng.randrange(unit + 1)
        funds = rng.randrange(unit + 1)
        mode = i % 4
        if mode == 1:
            # Two routes within a cent of the maximum affordable fee.
            total = int(revenue * (100 - D(raw["target"])))
            base = rng.randrange(total + 1)
        elif mode == 2:
            # Costs straddle the cash receipt at a randomly selected rate.
            total = funds + int(received(revenue, D(rng.randrange(10001)) / 100) * 100)
            base = rng.randrange(total + 1)
        elif mode == 3:
            # Neither a rate above 100% nor a negative fee is a remedy.
            total = funds + int(received(revenue, 100) * 100)
            base = total
        goods = rng.randrange(base + 1)
        raw.update(goods=money(goods * CENT), common=money((base - goods) * CENT),
                   feeA=money((total - base) * CENT), feeB=money((total - base + 1) * CENT),
                   funds=money(funds * CENT))
        yield "随机 " + str(i), raw


def require(condition, message):
    if not condition:
        raise AssertionError(message)


def verify_math(name, raw, side, row):
    """Check inverse results by forward inequalities, including exact half cents."""
    if row["cap"] is None and row["required"] is None:
        return
    revenue = sale(raw)
    cost = sum(number(raw, k) for k in ("goods", "common", "fee" + side))
    if row["cap"] is not None:
        cap = D(row["cap"])
        target_profit = revenue * number(raw, "target") / 100
        require(revenue - cap >= target_profit > revenue - (cap + CENT), (name, side, row))
        cut, fee = D(row["cut"]), number(raw, "fee" + side)
        require(cost - cut <= cap and (cut == 0 or cost - cut + CENT > cap), (name, side, row))
        require(cost - fee + D(row["extra"] or 0) - D(row["other"]) == cap, (name, side, row))
    if row["required"] is not None:
        funds = number(raw, "funds")
        need = D(row["required"])
        require(funds + need >= cost and (need == 0 or funds + need - CENT < cost), (name, side, row))
        # Half a cent is sufficient to round up to a whole cent. No rounding in this check.
        threshold = (need - HALF_CENT) * 100
        if row["minRate"] is not None:
            rate = D(row["minRate"])
            require(0 <= rate <= 100 and revenue * rate >= threshold, (name, side, row))
            require(rate == 0 or revenue * (rate - CENT) < threshold, (name, side, row))
            require(row["fullGap"] == "0.00", (name, side, row))
        else:
            gap = D(row["fullGap"])
            require(100 * revenue < threshold and gap > 0, (name, side, row))
            require(need - gap - HALF_CENT <= revenue < need - gap + HALF_CENT, (name, side, row))


def anchors(rows):
    def check(name, side, *values):
        actual = rows[name][side]
        require(actual == dict(zip(KEYS, values)), (name, side, values, actual))

    check("F", "A", "72420.00", "2580.00", "420.00", "0.00", None, None, None)
    check("F", "B", "72420.00", "4580.00", "420.00", "0.00", None, None, None)
    check("F 资金六万", "A", "72420.00", "2580.00", "420.00", "0.00", "15000.00", "17.61", "0.00")
    check("F 资金六万", "B", "72420.00", "4580.00", "420.00", "0.00", "17000.00", "19.96", "0.00")
    check("T 到港", "A", *([None] * 7))
    check("T 到港", "B", "82368.00", "0.00", "7968.00", "0.00", "21300.00", "22.76", "0.00")
    check("T 补齐", "A", "82368.00", "0.00", "7968.00", "0.00", "22000.00", "23.51", "0.00")
    check("只谈另付费仍不足", "B", "60350.00", "16650.00", None, "11650.00", "77000.00", None, "6000.00")
    check("目标未填", "B", None, None, None, None, "17000.00", "19.96", "0.00")
    check("零目标零成本", "A", "1.00", "0.00", "1.00", "0.00", "0.00", "0.00", "0.00")
    check("整批半分 0.499999", "A", "0.00", "0.01", "0.00", "0.00", "0.01", None, "0.01")
    check("整批半分 0.500000", "A", "0.00", "0.01", "0.00", "0.00", "0.01", "100.00", "0.00")
    for fx, rate in (("49.999999", "0.02"), ("50.000000", "0.01"), ("50.000001", "0.01")):
        require(rows["预付半分 " + fx]["A"]["minRate"] == rate, fx)
    require(rows["收入尾数不能先取分"]["A"]["cut"] == "3.06", "USD 124.27")
    require(rows["B 低一美分"]["B"]["cut"] == "5.47", "USD 127.58")
    require(rows["B 刚够"]["B"]["cap"] == "77000.56" and rows["B 刚够"]["B"]["cut"] == "0.00", "USD 127.59")
    require(rows["自有资金覆盖至分"]["B"]["minRate"] == "0.01", "资金少一分")
    require(rows["恰好不用预付"]["B"]["minRate"] == "0.00", "自有资金已覆盖")
    require(rows["上限恰等于共同支出"]["B"]["extra"] == "0.00", "允许明确零费用")
    require(rows["共同支出超上限一分"]["B"]["other"] == "0.01", "其他成本仍需少一分")
    empty = dict.fromkeys(KEYS)
    for field in ("qty", "price", "goods", "fx", "common"):
        require(rows["缺 " + field] == {"A": empty, "B": empty}, field)
    for side, other in (("A", "B"), ("B", "A")):
        missing = rows["缺 fee" + side]
        require(missing[side] == empty and missing[other] == rows["F 资金六万"][other], side)
    require(rows["缺 funds"] == rows["F"] and rows["缺 target"] == rows["目标未填"], "独立缺项")
    for name in ("拟付100%不改变最低比例", "未填预付", "预付填错", "原金额分组", "到仓天数缺失"):
        require(rows[name] == rows["F 资金六万"], name)
    require(rows["T 预付改为25%"] == rows["T 到港"], "T 不改变原成本")


def probe_values(raw, side, row):
    if row["required"] is None:
        return []
    rate = row["minRate"]
    grid = [D(100)] if rate is None else [D(rate), D(rate) - CENT]
    cost = sum(number(raw, k) for k in ("goods", "common", "fee" + side))
    probes = []
    for index, percent in enumerate(grid):
        if percent < 0:  # Below 0% the existing evaluator must reject a negative deposit.
            probes.append(["-0.01", None, None, True])
            continue
        advance = received(sale(raw), percent)
        headroom = number(raw, "funds") - max(ZERO, cost - advance)
        require((headroom >= 0) == (rate is not None and index == 0), (raw, side, row, percent))
        probes.append([money(percent), money(advance), money(headroom), False])
    return probes


# Only raw cases go to Node. The expected answers and Decimal checks stay in Python.
NODE = r"""
'use strict';
const fs = require('node:fs');
const quote = require('./export-quote.js');
if (typeof quote.boundaries !== 'function' || typeof quote.evaluate !== 'function')
  throw new Error('export-quote.js must export boundaries(raw) and evaluate(raw)');
function probes(raw, id, row) {
  if (row?.required == null && row?.minRate == null) return [];
  let rates;
  if (row.minRate == null) {
    rates = ['100.00'];
  } else {
    if (typeof row.minRate !== 'string' || !/^\d{1,3}\.\d{2}$/.test(row.minRate))
      throw new Error('invalid minRate for ' + id);
    const n = Number(row.minRate.replace('.', ''));
    const lower = String(n - 1).padStart(3, '0');
    rates = [row.minRate, n === 0 ? '-0.01' : lower.slice(0, -2) + '.' + lower.slice(-2)];
  }
  return rates.map(deposit => {
    const result = quote.evaluate(Object.freeze({...raw, deposit}));
    const option = result.options.find(x => x.id === id);
    return [deposit, result.advance, option.headroom, Boolean(result.errors.deposit)];
  });
}
const results = JSON.parse(fs.readFileSync(0, 'utf8')).map(raw => {
  try {
    const rows = quote.boundaries(Object.freeze(raw));
    return {rows, checks:{A:probes(raw, 'A', rows.A), B:probes(raw, 'B', rows.B)}};
  } catch (e) {
    return {error:String(e)};
  }
});
process.stdout.write(JSON.stringify(results));
"""


def product(cases):
    payload = json.dumps(list(cases.values()), ensure_ascii=True)
    process = subprocess.run(["node", "-e", NODE], input=payload, cwd=ROOT, timeout=120,
                             capture_output=True, text=True, encoding="utf-8")
    if process.returncode:
        raise RuntimeError(process.stderr.strip() or f"Node exited {process.returncode}")
    results = json.loads(process.stdout)
    require(isinstance(results, list) and len(results) == len(cases), "产品结果数量不符")
    return results


def compare(cases, expected_rows, checks):
    results = product(cases)
    mismatches = 0
    for (name, raw), actual in zip(cases.items(), results):
        rows = actual.get("rows")
        for side in "AB":
            got = rows.get(side) if isinstance(rows, dict) else None
            want = expected_rows[name][side]
            probes = actual.get("checks", {}).get(side)
            if (isinstance(got, dict) and all(k in got and got[k] == want[k] for k in KEYS)
                    and probes == checks[name][side]):
                continue
            mismatches += 1
            print(json.dumps(dict(case=name, side=side, raw=raw, expected=want, actual=got,
                                  expectedChecks=checks[name][side], actualChecks=probes,
                                  error=actual.get("error")), ensure_ascii=False), file=sys.stderr)
    print(f"boundaries + evaluate 逐路线对照共 {2 * len(cases)} 条，差异 {mismatches} 条")
    return int(bool(mismatches))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--self-test", action="store_true", help="只运行独立 Decimal 验算，无需产品模块")
    args = parser.parse_args()
    fixed = list(examples())
    generated = list(randomized())
    cases = dict(fixed + generated)
    require(len(cases) == len(fixed) + len(generated), "重复用例名")
    rows, checks, stats = {}, {}, Counter()
    for name, raw in cases.items():
        rows[name], checks[name] = {}, {}
        for side in "AB":
            row = expected(raw, side)
            rows[name][side] = row
            verify_math(name, raw, side, row)
            checks[name][side] = probe_values(raw, side, row)
            stats["有上限"] += row["cap"] is not None
            stats["另付降至零仍不足"] += row["other"] not in (None, "0.00")
            stats["有最低预付比例"] += row["minRate"] is not None
            stats["预付零即可"] += row["minRate"] == "0.00"
            stats["全额仍不足"] += row["fullGap"] not in (None, "0.00")
            stats["全待核"] += all(v is None for v in row.values())
            stats["预付复算点"] += len(checks[name][side])
    anchors(rows)
    require(checks["F 资金六万"]["B"] == [
        ["19.96", "17005.92", "5.92", False], ["19.95", "16997.40", "-2.60", False]
    ], "F 的最低预付比例及前一档")
    digest = hashlib.sha256(json.dumps([cases, rows, checks], sort_keys=True).encode()).hexdigest()
    print(f"Decimal 自检通过，定向 {len(fixed)}，随机 {len(generated)}，共 {len(cases)} 单，"
          f"{2 * len(cases)} 条路线，种子 {SEED}")
    print(json.dumps(stats, ensure_ascii=False))
    for name in ("F 资金六万", "T 到港", "T 补齐", "只谈另付费仍不足"):
        print(name, json.dumps(rows[name], ensure_ascii=False))
    print("F B 预付核对", checks["F 资金六万"]["B"])
    print("输入、预期及复算点 SHA256", digest, flush=True)
    if args.self_test:
        print("仅核算独立预期，未加载产品，未调用 Node。")
        return 0
    return compare(cases, rows, checks)


if __name__ == "__main__":
    with localcontext() as context:
        context.prec = 90
        sys.exit(main())
