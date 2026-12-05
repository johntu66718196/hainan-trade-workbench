"""Exercise the served PostgreSQL lookup and the live public-record dsh tool together."""
import argparse
import json
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, urlopen
from uuid import UUID


def send(base, route, body=None):
    request = Request(base.rstrip("/") + "/api/trade/" + route, headers={"Content-Type":"application/json"},
                      data=None if body is None else json.dumps(body).encode("utf-8"))
    try:
        with urlopen(request,timeout=70) as response:
            return response.status,json.load(response)
    except HTTPError as error:
        return error.code,json.load(error)


def verify(base, proof_dir):
    checks = []
    for source, direction, code in (("provisional","import","84811000"),("licence-export","export","0102290000")):
        status,data = send(base,"search?" + urlencode({"q":code,"direction":direction}))
        assert status == 200 and data["catalog"]["backend"] == "PostgreSQL",data
        row = next(item for item in data["items"] if item["sourceId"] == source)
        status,answer = send(base,"explain",{"ref":row["ref"]})
        assert status == 200 and answer["ok"] and answer["engine"] == "deepseek-harness",answer
        assert answer["receipt"]["tools"] == ["get_trade_record"],answer
        UUID(answer["receipt"]["id"])
        assert answer["source"] == {k: row[k] for k in ("title","page","url")},answer
        assert ("暂定" if direction=="import" else "出口方向") in answer["guidance"],answer
        checks.append({"sourceId":source,"ref":row["ref"],"edition":row["edition"],"result":answer})
    for body in ({"ref":"0"*32},{"ref":"unexpected"},{"ref":row["ref"],"order":"测试额外字段"}):
        status,answer = send(base,"explain",body)
        assert 400 <= status < 500 and "receipt" not in answer,(status,answer)
        checks.append({"invalidFieldOrRef":True,"httpStatus":status})
    if proof_dir:
        proof_dir.mkdir(parents=True,exist_ok=True)
        (proof_dir/"数据库到Harness-真实回执.json").write_text(json.dumps({"site":base,"checks":checks},ensure_ascii=False,indent=2),"utf-8")
    print("PASS PostgreSQL to DeepSeek Harness for import provisional and export licence records, and all three invalid request paths.")


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url",required=True)
    parser.add_argument("--proof-dir",type=Path)
    args=parser.parse_args()
    verify(args.url,args.proof_dir)
